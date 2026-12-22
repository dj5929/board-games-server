import { describe, expect, it } from 'vitest';
import { playerId, type IRandomProvider } from '@packages/engine-core';
import {
  ALL_CLUE_CARDS,
  BOARD_ROOMS,
  BOARD_SIZE,
  BONUS_SPACES,
  CluedoEngine,
  ROOM_DEF_MAP,
  SUSPECT_IDS,
  WEAPON_IDS,
  buildOccupiedCorridorSet,
  getDistancesToSpaces,
  getReachableTargets,
  getRoomAtCoord,
  isWalkableCorridor,
  type CluedoAction,
  type CluedoState,
  type ClueCardId
} from '../src';

function makeSeededRng(seed: number): IRandomProvider {
  let s = seed >>> 0;
  return {
    next() {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
  };
}

function fixedRng(values: number[]): IRandomProvider {
  let idx = 0;
  return {
    next() {
      const v = values[idx % values.length] ?? 0;
      idx++;
      return v;
    }
  };
}

describe('Cluedo board topology', () => {
  it('defines non-overlapping rooms and CENTER within 24x24 grid with valid doorways', () => {
    const claimed = new Set<string>();
    for (const room of BOARD_ROOMS) {
      expect(room.bounds.r0).toBeGreaterThanOrEqual(0);
      expect(room.bounds.c0).toBeGreaterThanOrEqual(0);
      expect(room.bounds.r1).toBeLessThan(BOARD_SIZE);
      expect(room.bounds.c1).toBeLessThan(BOARD_SIZE);
      for (let r = room.bounds.r0; r <= room.bounds.r1; r++) {
        for (let c = room.bounds.c0; c <= room.bounds.c1; c++) {
          const key = `${r},${c}`;
          expect(claimed.has(key)).toBe(false);
          claimed.add(key);
          expect(getRoomAtCoord({ row: r, col: c })).toBe(room.id);
        }
      }
      for (const door of room.doors) {
        expect(isWalkableCorridor(door)).toBe(true);
        const adjacentToRoom =
          door.row >= room.bounds.r0 - 1 &&
          door.row <= room.bounds.r1 + 1 &&
          door.col >= room.bounds.c0 - 1 &&
          door.col <= room.bounds.c1 + 1;
        expect(adjacentToRoom).toBe(true);
      }
    }
    for (const bonus of BONUS_SPACES) {
      expect(isWalkableCorridor(bonus)).toBe(true);
      for (const room of BOARD_ROOMS) {
        expect(room.doors.some(d => d.row === bonus.row && d.col === bonus.col)).toBe(false);
      }
    }
  });

  it('connects CENTER and all 9 rooms via walkable corridors and encodes Hasbro 2011 passages', () => {
    const distances = getDistancesToSpaces({ room: 'CENTER', coord: null }, new Set());
    for (const room of BOARD_ROOMS) {
      expect(distances[room.id]).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(distances[room.id])).toBe(true);
    }
    expect(ROOM_DEF_MAP.KITCHEN.passageTo).toBe('GARAGE');
    expect(ROOM_DEF_MAP.GARAGE.passageTo).toBe('KITCHEN');
    expect(ROOM_DEF_MAP.BEDROOM.passageTo).toBe('LIVING_ROOM');
    expect(ROOM_DEF_MAP.LIVING_ROOM.passageTo).toBe('BEDROOM');
    expect(ROOM_DEF_MAP.KITCHEN.joiningDoorTo).toBe('DINING_ROOM');
    expect(ROOM_DEF_MAP.DINING_ROOM.joiningDoorTo).toBe('KITCHEN');
    expect(ROOM_DEF_MAP.BEDROOM.joiningDoorTo).toBe('BATHROOM');
    expect(ROOM_DEF_MAP.BATHROOM.joiningDoorTo).toBe('BEDROOM');
  });

  it('supports early stop on rooms and bonus spaces while blocking occupied corridor squares', () => {
    const targets = getReachableTargets(
      { room: 'KITCHEN', coord: null },
      6,
      new Set(['6,4']), // Kitchen's only door blocked
      true
    );
    expect(targets).toHaveLength(0);

    const openTargets = getReachableTargets(
      { room: 'KITCHEN', coord: null },
      6,
      new Set(),
      true
    );
    // Door (6,4) is 1 step; (6,7) is a bonus space at 4 steps; Dining Room door (6,10) unreachable in 6? (6,10) is 7 steps -> needs 8 steps to enter Dining Room.
    expect(openTargets.some(t => t.destination.kind === 'BONUS' && t.steps === 4)).toBe(true);
    // Cannot re-enter Kitchen itself in the same move
    expect(openTargets.some(t => t.destination.kind === 'ROOM' && t.destination.roomId === 'KITCHEN')).toBe(false);
  });
});

describe('CluedoEngine setup & dealing', () => {
  it.each([2, 3, 4, 5, 6])('partitions all 21 Clue cards cleanly for %i players', (count) => {
    const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
    const state = CluedoEngine.getInitialState(ids, makeSeededRng(100 + count));

    expect(state.status).toBe('IN_PROGRESS');
    expect(state.phase).toBe('TURN_START');
    expect(state.caseFile).not.toBeNull();

    const collected = new Set<ClueCardId>([
      state.caseFile!.suspect,
      state.caseFile!.weapon,
      state.caseFile!.room
    ]);

    for (const p of state.players) {
      expect(p.handCount).toBe(p.hand.length);
      for (const card of p.hand) {
        expect(collected.has(card)).toBe(false);
        collected.add(card);
      }
    }
    for (const card of state.faceupLeftoverCards) {
      expect(collected.has(card)).toBe(false);
      collected.add(card);
    }
    for (const card of state.twoPlayerSideCards) {
      expect(card).not.toBeNull();
      expect(collected.has(card!)).toBe(false);
      collected.add(card!);
    }

    expect(collected.size).toBe(ALL_CLUE_CARDS.length);
    if (count === 2) {
      expect(state.twoPlayerSideCards).toHaveLength(4);
      expect(state.faceupLeftoverCards).toHaveLength(0);
      expect(state.useRedBonusCards).toBe(false);
      expect(state.redBonusDeck).toHaveLength(0);
    } else {
      expect(state.twoPlayerSideCards).toHaveLength(0);
      expect(state.useRedBonusCards).toBe(true);
      expect(state.redBonusDeck).toHaveLength(13);
      expect(state.faceupLeftoverCards).toHaveLength(18 % count);
    }

    for (const s of SUSPECT_IDS) {
      expect(state.suspectLocations[s].room).toBe('CENTER');
    }
    for (const w of WEAPON_IDS) {
      expect(state.weaponLocations[w]).toBe('CENTER');
    }
  });
});

describe('CluedoEngine gameplay, disproof, passages, and accusations', () => {
  it('runs dice roll, room entry, suggestion token pull, clockwise disproof, and STAY_AND_SUGGEST', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    const rng = makeSeededRng(42);
    let state = CluedoEngine.getInitialState(ids, rng);
    const first = state.activePlayerId!;

    // Roll high enough to reach a room from CENTER (min room distance from CENTER is ~4-6)
    const rollRes = CluedoEngine.reduce(state, { type: 'ROLL_DICE', playerId: first }, fixedRng([0.99, 0.99]));
    expect(rollRes.success).toBe(true);
    if (!rollRes.success) return;
    state = rollRes.data.nextState;
    expect(state.lastDiceRoll).toEqual([6, 6]);

    const actor = state.players.find(p => p.id === first)!;
    const reachable = getReachableTargets(
      state.suspectLocations[actor.suspect],
      state.remainingSteps,
      buildOccupiedCorridorSet(state.suspectLocations, actor.suspect),
      state.useRedBonusCards
    );
    const roomTarget = reachable.find(t => t.destination.kind === 'ROOM');
    expect(roomTarget).toBeDefined();

    const moveRes = CluedoEngine.reduce(state, {
      type: 'MOVE',
      playerId: first,
      destination: roomTarget!.destination
    }, rng);
    expect(moveRes.success).toBe(true);
    if (!moveRes.success) return;
    state = moveRes.data.nextState;
    expect(state.phase).toBe('SUGGEST');

    const enteredRoom = state.suspectLocations[actor.suspect].room;
    expect(enteredRoom).not.toBeNull();
    expect(enteredRoom).not.toBe('CENTER');

    // Pick another player's suspect + a weapon held by an opponent so someone disproves
    const nextIdx = (state.currentPlayerIndex + 1) % 3;
    const secondPlayer = state.players[nextIdx]!;
    const cardFromSecond = secondPlayer.hand[0]!;
    const sugSuspect = secondPlayer.suspect;
    const sugWeapon = WEAPON_IDS.includes(cardFromSecond as typeof WEAPON_IDS[number])
      ? (cardFromSecond as typeof WEAPON_IDS[number])
      : 'ROPE';

    const sugRes = CluedoEngine.reduce(state, {
      type: 'MAKE_SUGGESTION',
      playerId: first,
      suspect: sugSuspect,
      weapon: sugWeapon,
      room: enteredRoom! as Exclude<typeof enteredRoom, 'CENTER' | null>
    }, rng);
    expect(sugRes.success).toBe(true);
    if (!sugRes.success) return;
    state = sugRes.data.nextState;

    // Moved suspect and weapon should now be inside enteredRoom, and secondPlayer marked movedBySuggestion
    expect(state.suspectLocations[sugSuspect].room).toBe(enteredRoom);
    expect(state.weaponLocations[sugWeapon]).toBe(enteredRoom);
    expect(state.players.find(p => p.id === secondPlayer.id)!.movedBySuggestion).toBe(true);

    if (state.phase === 'DISPROVE') {
      const responder = state.players.find(p => p.id === state.activeResponderId)!;
      const validCard = responder.hand.find(
        c => c === sugSuspect || c === sugWeapon || c === enteredRoom
      )!;
      expect(validCard).toBeDefined();

      // Reject showing an unrelated card
      const unrelated = responder.hand.find(c => c !== sugSuspect && c !== sugWeapon && c !== enteredRoom);
      if (unrelated) {
        expect(CluedoEngine.isValidAction(state, {
          type: 'SHOW_CARD',
          playerId: responder.id,
          cardId: unrelated
        })).toBe(false);
      }

      const showRes = CluedoEngine.reduce(state, {
        type: 'SHOW_CARD',
        playerId: responder.id,
        cardId: validCard
      }, rng);
      expect(showRes.success).toBe(true);
      if (!showRes.success) return;
      state = showRes.data.nextState;
      expect(state.phase).toBe('TURN_END');
      expect(state.privateKnowledge[first]!.seenCards.some(r => r.cardId === validCard)).toBe(true);
    }

    const endRes = CluedoEngine.reduce(state, { type: 'END_TURN', playerId: first }, rng);
    expect(endRes.success).toBe(true);
    if (!endRes.success) return;
    state = endRes.data.nextState;
    expect(state.activePlayerId).toBe(secondPlayer.id);

    // Second player was pulled by suggestion and may STAY_AND_SUGGEST without rolling!
    const stayRes = CluedoEngine.reduce(state, { type: 'STAY_AND_SUGGEST', playerId: secondPlayer.id }, rng);
    expect(stayRes.success).toBe(true);
    if (!stayRes.success) return;
    expect(stayRes.data.nextState.phase).toBe('SUGGEST');
  });

  it('supports secret passages and joining doors without rolling', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    const rng = makeSeededRng(7);
    let state = CluedoEngine.getInitialState(ids, rng);
    const active = state.players.find(p => p.id === state.activePlayerId)!;

    // Place active player in KITCHEN
    state = {
      ...state,
      suspectLocations: {
        ...state.suspectLocations,
        [active.suspect]: { room: 'KITCHEN', coord: null }
      }
    };

    // Joining door to DINING_ROOM works; direct passage to BEDROOM fails
    expect(CluedoEngine.isValidAction(state, {
      type: 'USE_PASSAGE',
      playerId: active.id,
      targetRoom: 'BEDROOM'
    })).toBe(false);

    const joinRes = CluedoEngine.reduce(state, {
      type: 'USE_PASSAGE',
      playerId: active.id,
      targetRoom: 'DINING_ROOM'
    }, rng);
    expect(joinRes.success).toBe(true);
    if (!joinRes.success) return;
    expect(joinRes.data.nextState.phase).toBe('SUGGEST');
    expect(joinRes.data.nextState.suspectLocations[active.suspect].room).toBe('DINING_ROOM');
  });

  it('enforces 2-player mystery side peek when suggestion is unanswered', () => {
    const ids = [playerId('p1'), playerId('p2')];
    const rng = makeSeededRng(99);
    let state = CluedoEngine.getInitialState(ids, rng);
    const p1 = state.activePlayerId!;
    const p1Player = state.players.find(p => p.id === p1)!;

    state = {
      ...state,
      phase: 'SUGGEST',
      suspectLocations: {
        ...state.suspectLocations,
        [p1Player.suspect]: { room: state.caseFile!.room, coord: null }
      }
    };

    // Ask about the actual caseFile cards so p2 cannot answer!
    const sugRes = CluedoEngine.reduce(state, {
      type: 'MAKE_SUGGESTION',
      playerId: p1,
      suspect: state.caseFile!.suspect,
      weapon: state.caseFile!.weapon,
      room: state.caseFile!.room
    }, rng);
    expect(sugRes.success).toBe(true);
    if (!sugRes.success) return;
    state = sugRes.data.nextState;
    expect(state.phase).toBe('TWO_PLAYER_PEEK');

    const peekRes = CluedoEngine.reduce(state, {
      type: 'PEEK_MYSTERY_CARD',
      playerId: p1,
      slotIndex: 2
    }, rng);
    expect(peekRes.success).toBe(true);
    if (!peekRes.success) return;
    state = peekRes.data.nextState;
    expect(state.phase).toBe('TURN_END');
    expect(state.privateKnowledge[p1]!.seenCards).toHaveLength(1);
    expect(state.privateKnowledge[p1]!.seenCards[0]!.cardId).toBe(state.twoPlayerSideCards[2]);
  });

  it('requires being in CENTER to accuse, eliminates wrong accusers (who still disprove), and ends unsolved if all fail', () => {
    const ids = [playerId('p1'), playerId('p2')];
    const rng = makeSeededRng(15);
    let state = CluedoEngine.getInitialState(ids, rng);
    const first = state.players.find(p => p.id === state.activePlayerId)!;
    const second = state.players.find(p => p.id !== first.id)!;

    // Cannot accuse outside CENTER
    const outsideState: CluedoState = {
      ...state,
      suspectLocations: {
        ...state.suspectLocations,
        [first.suspect]: { room: 'GARAGE', coord: null }
      }
    };
    expect(CluedoEngine.isValidAction(outsideState, {
      type: 'MAKE_ACCUSATION',
      playerId: first.id,
      suspect: state.caseFile!.suspect,
      weapon: state.caseFile!.weapon,
      room: state.caseFile!.room
    })).toBe(false);

    // Wrong accusation in CENTER eliminates first player without revealing caseFile
    const wrongSuspect = SUSPECT_IDS.find(s => s !== state.caseFile!.suspect)!;
    const wrongRes = CluedoEngine.reduce(state, {
      type: 'MAKE_ACCUSATION',
      playerId: first.id,
      suspect: wrongSuspect,
      weapon: state.caseFile!.weapon,
      room: state.caseFile!.room
    }, rng);
    expect(wrongRes.success).toBe(true);
    if (!wrongRes.success) return;
    state = wrongRes.data.nextState;
    expect(state.status).toBe('IN_PROGRESS');
    expect(state.players.find(p => p.id === first.id)!.eliminated).toBe(true);
    expect(state.activePlayerId).toBe(second.id);

    // Eliminated first player must STILL answer second player's suggestion if holding a card
    const firstHeldCard = first.hand[0]!;
    const roomToUse = ROOM_DEF_MAP.KITCHEN.id as Exclude<typeof ROOM_DEF_MAP.KITCHEN.id, 'CENTER'>;
    const suggestState: CluedoState = {
      ...state,
      phase: 'SUGGEST',
      suspectLocations: {
        ...state.suspectLocations,
        [second.suspect]: { room: roomToUse, coord: null }
      }
    };
    const sugAction: CluedoAction = {
      type: 'MAKE_SUGGESTION',
      playerId: second.id,
      suspect: SUSPECT_IDS.includes(firstHeldCard as typeof SUSPECT_IDS[number])
        ? (firstHeldCard as typeof SUSPECT_IDS[number])
        : 'PLUM',
      weapon: WEAPON_IDS.includes(firstHeldCard as typeof WEAPON_IDS[number])
        ? (firstHeldCard as typeof WEAPON_IDS[number])
        : 'ROPE',
      room: roomToUse
    };
    const disproofCheck = CluedoEngine.reduce(suggestState, sugAction, rng);
    expect(disproofCheck.success).toBe(true);
    if (disproofCheck.success && (firstHeldCard === sugAction.suspect || firstHeldCard === sugAction.weapon || firstHeldCard === sugAction.room)) {
      expect(disproofCheck.data.nextState.phase).toBe('DISPROVE');
      expect(disproofCheck.data.nextState.activeResponderId).toBe(first.id);
    }

    // Second player also accuses wrongly -> unsolved game over
    const secondWrong = CluedoEngine.reduce(state, {
      type: 'MAKE_ACCUSATION',
      playerId: second.id,
      suspect: wrongSuspect,
      weapon: state.caseFile!.weapon,
      room: state.caseFile!.room
    }, rng);
    expect(secondWrong.success).toBe(true);
    if (!secondWrong.success) return;
    expect(secondWrong.data.nextState.status).toBe('FINISHED');
    expect(secondWrong.data.nextState.unsolved).toBe(true);
    expect(secondWrong.data.nextState.winners).toEqual([]);
  });

  it('resolves all 6 Red Bonus card effects and deck reshuffle', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    const rng = makeSeededRng(12);
    const base = CluedoEngine.getInitialState(ids, rng);
    const active = base.players.find(p => p.id === base.activePlayerId)!;
    const other = base.players.find(p => p.id !== active.id)!;

    const bonusCoord = BONUS_SPACES[0]!;
    const makeMoveToBonusState = (cardType: CluedoState['redBonusDeck'][number]['type']): CluedoState => ({
      ...base,
      phase: 'MOVE',
      remainingSteps: 10,
      suspectLocations: {
        ...base.suspectLocations,
        [active.suspect]: { room: null, coord: { row: bonusCoord.row, col: bonusCoord.col - 1 } }
      },
      redBonusDeck: [
        { id: 'test-card', type: cardType, title: cardType, description: cardType }
      ]
    });

    // 1. ADD_SIX
    const addSix = CluedoEngine.reduce(
      makeMoveToBonusState('ADD_SIX'),
      { type: 'MOVE', playerId: active.id, destination: { kind: 'BONUS', coord: bonusCoord } },
      rng
    );
    expect(addSix.success && addSix.data.nextState.phase === 'MOVE').toBe(true);
    expect(addSix.success && addSix.data.nextState.remainingSteps === 6).toBe(true);

    // 2. EXTRA_TURN
    const extraTurn = CluedoEngine.reduce(
      makeMoveToBonusState('EXTRA_TURN'),
      { type: 'MOVE', playerId: active.id, destination: { kind: 'BONUS', coord: bonusCoord } },
      rng
    );
    expect(extraTurn.success && extraTurn.data.nextState.extraTurnPending).toBe(true);
    if (extraTurn.success) {
      const endTurn = CluedoEngine.reduce(extraTurn.data.nextState, { type: 'END_TURN', playerId: active.id }, rng);
      expect(endTurn.success && endTurn.data.nextState.activePlayerId === active.id).toBe(true);
    }

    // 3. MOVE_ANYWHERE
    const moveAny = CluedoEngine.reduce(
      makeMoveToBonusState('MOVE_ANYWHERE'),
      { type: 'MOVE', playerId: active.id, destination: { kind: 'BONUS', coord: bonusCoord } },
      rng
    );
    expect(moveAny.success && moveAny.data.nextState.phase === 'BONUS_MOVE_ANYWHERE').toBe(true);
    if (moveAny.success) {
      const resolved = CluedoEngine.reduce(
        moveAny.data.nextState,
        { type: 'RESOLVE_BONUS_MOVE_ANYWHERE', playerId: active.id, targetSpace: 'STUDY' },
        rng
      );
      expect(resolved.success && resolved.data.nextState.phase === 'SUGGEST').toBe(true);
      expect(resolved.success && resolved.data.nextState.suspectLocations[active.suspect].room).toBe('STUDY');
    }

    // 4. BONUS_QUESTION
    const bonusQ = CluedoEngine.reduce(
      makeMoveToBonusState('BONUS_QUESTION'),
      { type: 'MOVE', playerId: active.id, destination: { kind: 'BONUS', coord: bonusCoord } },
      rng
    );
    expect(bonusQ.success && bonusQ.data.nextState.bonusQuestionActive).toBe(true);
    if (bonusQ.success) {
      const ask = CluedoEngine.reduce(
        bonusQ.data.nextState,
        { type: 'MAKE_SUGGESTION', playerId: active.id, suspect: 'PLUM', weapon: 'ROPE', room: 'GARAGE' },
        rng
      );
      expect(ask.success).toBe(true);
    }

    // 5. REVEAL_CARD
    const revealCard = CluedoEngine.reduce(
      makeMoveToBonusState('REVEAL_CARD'),
      { type: 'MOVE', playerId: active.id, destination: { kind: 'BONUS', coord: bonusCoord } },
      rng
    );
    expect(revealCard.success && revealCard.data.nextState.phase === 'BONUS_REVEAL_TARGET').toBe(true);
    if (revealCard.success) {
      const pickedTarget = CluedoEngine.reduce(
        revealCard.data.nextState,
        { type: 'RESOLVE_BONUS_TARGET', playerId: active.id, targetPlayerId: other.id },
        rng
      );
      expect(pickedTarget.success && pickedTarget.data.nextState.phase === 'REVEAL_CARD_PICK').toBe(true);
      if (pickedTarget.success) {
        const shown = CluedoEngine.reduce(
          pickedTarget.data.nextState,
          { type: 'SHOW_CARD', playerId: other.id, cardId: other.hand[0]! },
          rng
        );
        expect(shown.success && shown.data.nextState.phase === 'TURN_END').toBe(true);
        expect(shown.success && shown.data.nextState.privateKnowledge[active.id]!.seenCards.some(c => c.cardId === other.hand[0])).toBe(true);
      }
    }

    // 6. SNEAKY_PEEK
    const peekCard = CluedoEngine.reduce(
      makeMoveToBonusState('SNEAKY_PEEK'),
      { type: 'MOVE', playerId: active.id, destination: { kind: 'BONUS', coord: bonusCoord } },
      rng
    );
    expect(peekCard.success && peekCard.data.nextState.phase === 'BONUS_PEEK').toBe(true);
    if (peekCard.success) {
      const peeked = CluedoEngine.reduce(
        peekCard.data.nextState,
        { type: 'RESOLVE_BONUS_PEEK', playerId: active.id, targetPlayerId: other.id, cardIndex: 0 },
        rng
      );
      expect(peeked.success && peeked.data.nextState.phase === 'TURN_END').toBe(true);
      expect(peeked.success && peeked.data.nextState.privateKnowledge[active.id]!.seenCards.some(c => c.cardId === other.hand[0])).toBe(true);
    }
  });

  it('handles FORCE_TIMEOUT_STEP and RESTART_GAME (including classic mode without Red Bonus cards)', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    const rng = makeSeededRng(77);
    let state = CluedoEngine.getInitialState(ids, rng);
    const active = state.activePlayerId!;

    const timeoutTurn = CluedoEngine.reduce(state, { type: 'FORCE_TIMEOUT_STEP', playerId: active }, rng);
    expect(timeoutTurn.success).toBe(true);
    if (!timeoutTurn.success) return;
    expect(timeoutTurn.data.nextState.activePlayerId).not.toBe(active);
    expect(timeoutTurn.data.events.some(e => e.type === 'TURN_TIMED_OUT')).toBe(true);

    const restartClassic = CluedoEngine.reduce(
      timeoutTurn.data.nextState,
      { type: 'RESTART_GAME', playerId: playerId('p2'), useRedBonusCards: false },
      rng
    );
    expect(restartClassic.success).toBe(true);
    if (!restartClassic.success) return;
    expect(restartClassic.data.nextState.useRedBonusCards).toBe(false);
    expect(restartClassic.data.nextState.redBonusDeck).toHaveLength(0);
    expect(restartClassic.data.events).toEqual([{ type: 'GAME_RESTARTED' }]);
  });
});
