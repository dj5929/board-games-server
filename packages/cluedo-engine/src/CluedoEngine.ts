import {
  shuffleArray,
  type IGameEngine,
  type IRandomProvider,
  type IStateTransition,
  type PlayerId,
  type Result
} from '@packages/engine-core';
import {
  ROOM_IDS,
  SUSPECT_IDS,
  WEAPON_IDS,
  buildRedBonusDeck,
  isBoardSpaceId,
  isRoomId,
  isSuspectId,
  isWeaponId,
  type BoardSpaceId,
  type ClueCardId,
  type RedBonusCard,
  type RoomId,
  type SuspectId,
  type WeaponId
} from './cards';
import {
  buildOccupiedCorridorSet,
  getDirectPassageRooms,
  getReachableTargets,
  sameCoord
} from './board';
import type {
  CaseFile,
  CluedoAction,
  CluedoEvent,
  CluedoPlayer,
  CluedoPrivateKnowledge,
  CluedoState,
  Coord,
  MoveDestination,
  SeenClueRecord,
  TokenLocation
} from './types';

function ok(
  nextState: CluedoState,
  events: CluedoEvent[]
): Result<IStateTransition<CluedoState, CluedoEvent>, string> {
  return { success: true, data: { nextState, events } };
}

function err(error: string): Result<IStateTransition<CluedoState, CluedoEvent>, string> {
  return { success: false, error };
}

function rollDie(rng: IRandomProvider): number {
  return Math.min(6, Math.max(1, Math.floor(rng.next() * 6) + 1));
}

function emptyKnowledge(): CluedoPrivateKnowledge {
  return { seenCards: [], unansweredSuggestions: [] };
}

function appendSeenCard(
  knowledge: Readonly<Record<string, CluedoPrivateKnowledge>>,
  viewerId: PlayerId,
  record: SeenClueRecord
): Record<string, CluedoPrivateKnowledge> {
  const prev = knowledge[viewerId] ?? emptyKnowledge();
  return {
    ...knowledge,
    [viewerId]: {
      ...prev,
      seenCards: [...prev.seenCards, record]
    }
  };
}

function appendUnansweredSuggestion(
  knowledge: Readonly<Record<string, CluedoPrivateKnowledge>>,
  viewerId: PlayerId,
  suggestion: CaseFile
): Record<string, CluedoPrivateKnowledge> {
  const prev = knowledge[viewerId] ?? emptyKnowledge();
  return {
    ...knowledge,
    [viewerId]: {
      ...prev,
      unansweredSuggestions: [...prev.unansweredSuggestions, suggestion]
    }
  };
}

function updatePlayer(
  players: readonly CluedoPlayer[],
  targetId: PlayerId,
  updater: (p: CluedoPlayer) => CluedoPlayer
): CluedoPlayer[] {
  return players.map(p => (p.id === targetId ? updater(p) : p));
}

function getMatchingHandCards(
  hand: readonly ClueCardId[],
  suspect: SuspectId,
  weapon: WeaponId,
  room: RoomId
): ClueCardId[] {
  return hand.filter(c => c === suspect || c === weapon || c === room);
}

function isDestinationEqual(a: MoveDestination, b: MoveDestination): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'CENTER':
      return true;
    case 'ROOM':
      return b.kind === 'ROOM' && a.roomId === b.roomId;
    case 'BONUS':
      return b.kind === 'BONUS' && sameCoord(a.coord, b.coord);
    case 'CORRIDOR':
      return b.kind === 'CORRIDOR' && sameCoord(a.coord, b.coord);
  }
}

function getCurrentReachableTargets(state: CluedoState, player: CluedoPlayer) {
  const loc = state.suspectLocations[player.suspect];
  const occupied = buildOccupiedCorridorSet(state.suspectLocations, player.suspect);
  return getReachableTargets(
    loc,
    state.remainingSteps,
    occupied,
    state.useRedBonusCards,
    state.lastBonusCoord
  );
}

function findNextActivePlayerIndex(
  players: readonly CluedoPlayer[],
  fromIndex: number
): number | null {
  const count = players.length;
  for (let offset = 1; offset <= count; offset++) {
    const idx = (fromIndex + offset) % count;
    const candidate = players[idx];
    if (candidate && !candidate.eliminated) {
      return idx;
    }
  }
  return null;
}

function advanceTurnState(state: CluedoState): { nextState: CluedoState; nextPlayerId: PlayerId | null } {
  const current = state.players[state.currentPlayerIndex];
  if (state.extraTurnPending && current && !current.eliminated) {
    return {
      nextState: {
        ...state,
        phase: 'TURN_START',
        turnNumber: state.turnNumber + 1,
        activePlayerId: current.id,
        activeResponderId: null,
        lastDiceRoll: null,
        remainingSteps: 0,
        lastBonusCoord: null,
        bonusQuestionActive: false,
        extraTurnPending: false,
        pendingSuggestion: null,
        lastDrawnBonusCard: null
      },
      nextPlayerId: current.id
    };
  }

  const nextIdx = findNextActivePlayerIndex(state.players, state.currentPlayerIndex);
  if (nextIdx === null) {
    return {
      nextState: {
        ...state,
        status: 'FINISHED',
        phase: 'FINISHED',
        activePlayerId: null,
        activeResponderId: null,
        winners: [],
        unsolved: true,
        lastDiceRoll: null,
        remainingSteps: 0,
        lastBonusCoord: null,
        bonusQuestionActive: false,
        extraTurnPending: false,
        pendingSuggestion: null,
        lastDrawnBonusCard: null
      },
      nextPlayerId: null
    };
  }

  const nextPlayer = state.players[nextIdx]!;
  return {
    nextState: {
      ...state,
      phase: 'TURN_START',
      turnNumber: state.turnNumber + 1,
      currentPlayerIndex: nextIdx,
      activePlayerId: nextPlayer.id,
      activeResponderId: null,
      lastDiceRoll: null,
      remainingSteps: 0,
      lastBonusCoord: null,
      bonusQuestionActive: false,
      extraTurnPending: false,
      pendingSuggestion: null,
      lastDrawnBonusCard: null
    },
    nextPlayerId: nextPlayer.id
  };
}

function drawNextRedBonusCard(
  state: CluedoState,
  rng: IRandomProvider
): { card: RedBonusCard | null; nextDeck: RedBonusCard[]; nextDiscard: RedBonusCard[] } {
  let deck = [...state.redBonusDeck];
  let discard = [...state.redBonusDiscard];
  if (deck.length === 0 && discard.length > 0) {
    deck = shuffleArray(discard, rng);
    discard = [];
  }
  const card = deck[0] ?? null;
  if (!card) {
    return { card: null, nextDeck: [], nextDiscard: discard };
  }
  return {
    card,
    nextDeck: deck.slice(1),
    nextDiscard: [...discard, card]
  };
}

function buildFreshState(
  playerIds: readonly PlayerId[],
  rng: IRandomProvider,
  options?: { useRedBonusCards?: boolean; existingSuspects?: Readonly<Record<string, SuspectId>> }
): CluedoState {
  if (playerIds.length < 2 || playerIds.length > 6) {
    throw new Error('Cluedo requires 2 to 6 players.');
  }

  const shuffledSuspects = shuffleArray(SUSPECT_IDS, rng);
  const shuffledWeapons = shuffleArray(WEAPON_IDS, rng);
  const shuffledRooms = shuffleArray(ROOM_IDS, rng);

  const murderSuspect = shuffledSuspects[0]!;
  const murderWeapon = shuffledWeapons[0]!;
  const murderRoom = shuffledRooms[0]!;
  const caseFile: CaseFile = {
    suspect: murderSuspect,
    weapon: murderWeapon,
    room: murderRoom
  };

  const remainingClueCards: ClueCardId[] = shuffleArray(
    [
      ...shuffledSuspects.slice(1),
      ...shuffledWeapons.slice(1),
      ...shuffledRooms.slice(1)
    ],
    rng
  );

  const isTwoPlayer = playerIds.length === 2;
  const useRedBonusCards = isTwoPlayer ? false : (options?.useRedBonusCards ?? true);

  let twoPlayerSideCards: ClueCardId[] = [];
  let dealableCards: ClueCardId[] = remainingClueCards;
  if (isTwoPlayer) {
    twoPlayerSideCards = remainingClueCards.slice(0, 4);
    dealableCards = remainingClueCards.slice(4);
  }

  const cardsPerPlayer = Math.floor(dealableCards.length / playerIds.length);
  const faceupLeftoverCards: ClueCardId[] = isTwoPlayer
    ? []
    : dealableCards.slice(cardsPerPlayer * playerIds.length);

  const assignedOrder = shuffleArray(SUSPECT_IDS, rng);
  const players: CluedoPlayer[] = playerIds.map((pid, idx) => {
    const hand = dealableCards.slice(idx * cardsPerPlayer, (idx + 1) * cardsPerPlayer);
    const suspect = options?.existingSuspects?.[pid] ?? assignedOrder[idx]!;
    return {
      id: pid,
      suspect,
      hand,
      handCount: hand.length,
      eliminated: false,
      movedBySuggestion: false
    };
  });

  // Highest dice roll-off determines who goes first; play continues clockwise.
  let highestRoll = -1;
  let firstPlayerIndex = 0;
  for (let i = 0; i < players.length; i++) {
    const sum = rollDie(rng) + rollDie(rng);
    if (sum > highestRoll) {
      highestRoll = sum;
      firstPlayerIndex = i;
    }
  }

  const suspectLocations = Object.fromEntries(
    SUSPECT_IDS.map(s => [s, { room: 'CENTER', coord: null } as TokenLocation])
  ) as Record<SuspectId, TokenLocation>;

  const weaponLocations = Object.fromEntries(
    WEAPON_IDS.map(w => [w, 'CENTER' as BoardSpaceId])
  ) as Record<WeaponId, BoardSpaceId>;

  const privateKnowledge = Object.fromEntries(
    playerIds.map(pid => [pid, emptyKnowledge()])
  ) as Record<string, CluedoPrivateKnowledge>;

  const redBonusDeck = useRedBonusCards ? buildRedBonusDeck(rng) : [];

  return {
    status: 'IN_PROGRESS',
    phase: 'TURN_START',
    turnNumber: 1,
    players,
    currentPlayerIndex: firstPlayerIndex,
    activePlayerId: players[firstPlayerIndex]!.id,
    activeResponderId: null,
    suspectLocations,
    weaponLocations,
    caseFile,
    faceupLeftoverCards,
    twoPlayerSideCards,
    useRedBonusCards,
    redBonusDeck,
    redBonusDeckCount: redBonusDeck.length,
    redBonusDiscard: [],
    lastDrawnBonusCard: null,
    lastDiceRoll: null,
    remainingSteps: 0,
    lastBonusCoord: null,
    bonusQuestionActive: false,
    extraTurnPending: false,
    pendingSuggestion: null,
    privateKnowledge,
    winners: [],
    unsolved: false
  };
}

function resolveSuggestionCheck(
  state: CluedoState,
  suggesterId: PlayerId,
  suspect: SuspectId,
  weapon: WeaponId,
  room: RoomId,
  events: CluedoEvent[]
): CluedoState {
  const suggesterIdx = state.players.findIndex(p => p.id === suggesterId);
  const checkOrder: PlayerId[] = [];
  for (let offset = 1; offset < state.players.length; offset++) {
    const p = state.players[(suggesterIdx + offset) % state.players.length];
    if (p) checkOrder.push(p.id);
  }

  for (let i = 0; i < checkOrder.length; i++) {
    const responderId = checkOrder[i]!;
    const responder = state.players.find(p => p.id === responderId);
    if (!responder) continue;
    const matches = getMatchingHandCards(responder.hand, suspect, weapon, room);
    if (matches.length > 0) {
      return {
        ...state,
        phase: 'DISPROVE',
        activeResponderId: responderId,
        pendingSuggestion: {
          suggesterId,
          suspect,
          weapon,
          room,
          checkOrder,
          currentResponderIndex: i,
          shownByPlayerId: null
        }
      };
    }
    events.push({ type: 'SUGGESTION_PASSED', playerId: responderId });
  }

  // Nobody could answer the suggestion.
  if (state.players.length === 2) {
    return {
      ...state,
      phase: 'TWO_PLAYER_PEEK',
      activeResponderId: null,
      pendingSuggestion: {
        suggesterId,
        suspect,
        weapon,
        room,
        checkOrder,
        currentResponderIndex: checkOrder.length,
        shownByPlayerId: null
      }
    };
  }

  events.push({ type: 'SUGGESTION_UNANSWERED', playerId: suggesterId });
  return {
    ...state,
    phase: 'TURN_END',
    activeResponderId: null,
    pendingSuggestion: null,
    privateKnowledge: appendUnansweredSuggestion(state.privateKnowledge, suggesterId, {
      suspect,
      weapon,
      room
    })
  };
}

function resolveLandedBonusCard(
  state: CluedoState,
  actor: CluedoPlayer,
  landedCoord: Coord,
  rng: IRandomProvider,
  events: CluedoEvent[]
): CluedoState {
  const { card, nextDeck, nextDiscard } = drawNextRedBonusCard(state, rng);
  if (!card) {
    return {
      ...state,
      phase: 'TURN_END',
      remainingSteps: 0,
      lastBonusCoord: null
    };
  }

  events.push({ type: 'BONUS_CARD_DRAWN', playerId: actor.id, card });

  const baseState: CluedoState = {
    ...state,
    redBonusDeck: nextDeck,
    redBonusDeckCount: nextDeck.length,
    redBonusDiscard: nextDiscard,
    lastDrawnBonusCard: card,
    remainingSteps: 0
  };

  switch (card.type) {
    case 'ADD_SIX': {
      const withSteps: CluedoState = {
        ...baseState,
        remainingSteps: 6,
        lastBonusCoord: landedCoord
      };
      const reachable = getCurrentReachableTargets(withSteps, actor);
      if (reachable.length === 0) {
        return { ...withSteps, phase: 'TURN_END', remainingSteps: 0, lastBonusCoord: null };
      }
      return { ...withSteps, phase: 'MOVE' };
    }
    case 'EXTRA_TURN':
      return {
        ...baseState,
        extraTurnPending: true,
        phase: 'TURN_END'
      };
    case 'MOVE_ANYWHERE':
      return {
        ...baseState,
        phase: 'BONUS_MOVE_ANYWHERE'
      };
    case 'BONUS_QUESTION':
      return {
        ...baseState,
        bonusQuestionActive: true,
        phase: 'SUGGEST'
      };
    case 'REVEAL_CARD': {
      const hasTarget = state.players.some(p => p.id !== actor.id && p.handCount > 0);
      return {
        ...baseState,
        phase: hasTarget ? 'BONUS_REVEAL_TARGET' : 'TURN_END'
      };
    }
    case 'SNEAKY_PEEK': {
      const hasTarget = state.players.some(p => p.id !== actor.id && p.handCount > 0);
      return {
        ...baseState,
        phase: hasTarget ? 'BONUS_PEEK' : 'TURN_END'
      };
    }
    default: {
      const _exhaustive: never = card.type;
      return _exhaustive;
    }
  }
}

function getExpectedTimeoutActorId(state: CluedoState): PlayerId | null {
  if (state.phase === 'DISPROVE' || state.phase === 'REVEAL_CARD_PICK') {
    return state.activeResponderId;
  }
  return state.activePlayerId;
}

function applyShowCard(
  state: CluedoState,
  responder: CluedoPlayer,
  cardId: ClueCardId,
  events: CluedoEvent[]
): CluedoState {
  if (state.phase === 'DISPROVE' && state.pendingSuggestion) {
    const suggesterId = state.pendingSuggestion.suggesterId;
    events.push({
      type: 'CARD_SHOWN',
      byPlayerId: responder.id,
      toPlayerId: suggesterId
    });
    const nextKnowledge = appendSeenCard(state.privateKnowledge, suggesterId, {
      cardId,
      source: 'DISPROVE',
      fromPlayerId: responder.id,
      turn: state.turnNumber
    });
    return {
      ...state,
      phase: 'TURN_END',
      activeResponderId: null,
      pendingSuggestion: {
        ...state.pendingSuggestion,
        shownByPlayerId: responder.id
      },
      privateKnowledge: nextKnowledge
    };
  }

  // REVEAL_CARD_PICK
  const activeId = state.activePlayerId!;
  events.push({
    type: 'CARD_SHOWN',
    byPlayerId: responder.id,
    toPlayerId: activeId
  });
  const nextKnowledge = appendSeenCard(state.privateKnowledge, activeId, {
    cardId,
    source: 'BONUS_REVEAL',
    fromPlayerId: responder.id,
    turn: state.turnNumber
  });
  return {
    ...state,
    phase: 'TURN_END',
    activeResponderId: null,
    privateKnowledge: nextKnowledge
  };
}

function validateAndReduce(
  currentState: Readonly<CluedoState>,
  action: Readonly<CluedoAction>,
  rng: IRandomProvider
): Result<IStateTransition<CluedoState, CluedoEvent>, string> {
  if (action.type === 'RESTART_GAME') {
    const isSeated = currentState.players.some(p => p.id === action.playerId);
    if (!isSeated) return err('Only seated players may restart the game.');
    const existingSuspects = Object.fromEntries(
      currentState.players.map(p => [p.id, p.suspect])
    );
    const freshOptions: { useRedBonusCards?: boolean; existingSuspects: Readonly<Record<string, SuspectId>> } = {
      existingSuspects
    };
    if (action.useRedBonusCards !== undefined) {
      freshOptions.useRedBonusCards = action.useRedBonusCards;
    } else if (currentState.players.length >= 3) {
      freshOptions.useRedBonusCards = currentState.useRedBonusCards;
    }
    const fresh = buildFreshState(
      currentState.players.map(p => p.id),
      rng,
      freshOptions
    );
    return ok(fresh, [{ type: 'GAME_RESTARTED' }]);
  }

  if (currentState.status !== 'IN_PROGRESS') {
    return err('Game is already finished.');
  }

  if (action.type === 'FORCE_TIMEOUT_STEP') {
    const expectedActor = getExpectedTimeoutActorId(currentState);
    if (!expectedActor || action.playerId !== expectedActor) {
      return err('Timeout does not match the current blocking player.');
    }
    const events: CluedoEvent[] = [{ type: 'TURN_TIMED_OUT', playerId: expectedActor }];

    if (currentState.phase === 'DISPROVE' && currentState.pendingSuggestion) {
      const responder = currentState.players.find(p => p.id === expectedActor);
      if (!responder) return err('Responder not found.');
      const matches = getMatchingHandCards(
        responder.hand,
        currentState.pendingSuggestion.suspect,
        currentState.pendingSuggestion.weapon,
        currentState.pendingSuggestion.room
      );
      const picked = matches[0];
      if (!picked) return err('Responder has no matching cards.');
      return ok(applyShowCard(currentState, responder, picked, events), events);
    }

    if (currentState.phase === 'REVEAL_CARD_PICK') {
      const responder = currentState.players.find(p => p.id === expectedActor);
      const picked = responder?.hand[0];
      if (!responder || !picked) return err('Responder has no card to reveal.');
      return ok(applyShowCard(currentState, responder, picked, events), events);
    }

    if (currentState.phase === 'TWO_PLAYER_PEEK') {
      const card = currentState.twoPlayerSideCards[0];
      if (!card) return err('Mystery side card missing.');
      events.push({ type: 'MYSTERY_CARD_PEEKED', playerId: expectedActor, slotIndex: 0 });
      const nextKnowledge = appendSeenCard(currentState.privateKnowledge, expectedActor, {
        cardId: card,
        source: 'MYSTERY_SIDE',
        slotIndex: 0,
        turn: currentState.turnNumber
      });
      const { nextState, nextPlayerId } = advanceTurnState({
        ...currentState,
        privateKnowledge: nextKnowledge
      });
      events.push({ type: 'TURN_ENDED', playerId: expectedActor, nextPlayerId });
      return ok(nextState, events);
    }

    const { nextState, nextPlayerId } = advanceTurnState({
      ...currentState,
      extraTurnPending: false
    });
    events.push({ type: 'TURN_ENDED', playerId: expectedActor, nextPlayerId });
    return ok(nextState, events);
  }

  // Responder actions in DISPROVE or REVEAL_CARD_PICK
  if (action.type === 'SHOW_CARD') {
    if (currentState.phase !== 'DISPROVE' && currentState.phase !== 'REVEAL_CARD_PICK') {
      return err('Cannot show a card outside of a disproof or reveal step.');
    }
    if (action.playerId !== currentState.activeResponderId) {
      return err('It is not your turn to show a card.');
    }
    const responder = currentState.players.find(p => p.id === action.playerId);
    if (!responder) return err('Responder not found.');
    if (!responder.hand.includes(action.cardId)) {
      return err('You do not hold that card.');
    }
    if (currentState.phase === 'DISPROVE') {
      const sug = currentState.pendingSuggestion;
      if (!sug) return err('No active suggestion.');
      if (action.cardId !== sug.suspect && action.cardId !== sug.weapon && action.cardId !== sug.room) {
        return err('Shown card must match the suspect, weapon, or room suggested.');
      }
    }
    const events: CluedoEvent[] = [];
    const nextState = applyShowCard(currentState, responder, action.cardId, events);
    return ok(nextState, events);
  }

  // All remaining actions belong exclusively to activePlayerId.
  if (action.playerId !== currentState.activePlayerId) {
    return err('It is not your turn.');
  }
  const activePlayer = currentState.players.find(p => p.id === action.playerId);
  if (!activePlayer || activePlayer.eliminated) {
    return err('Active player cannot act.');
  }

  switch (action.type) {
    case 'ROLL_DICE': {
      if (currentState.phase !== 'TURN_START') {
        return err('You can only roll the dice at the start of your turn.');
      }
      const d1 = rollDie(rng);
      const d2 = rollDie(rng);
      const total = d1 + d2;
      const events: CluedoEvent[] = [
        { type: 'DICE_ROLLED', playerId: activePlayer.id, dice: [d1, d2] }
      ];
      const nextState: CluedoState = {
        ...currentState,
        phase: 'MOVE',
        lastDiceRoll: [d1, d2],
        remainingSteps: total,
        lastBonusCoord: null
      };
      return ok(nextState, events);
    }

    case 'USE_PASSAGE': {
      if (currentState.phase !== 'TURN_START') {
        return err('Secret passages and joining doors can only be used at the start of your turn.');
      }
      if (!isRoomId(action.targetRoom)) {
        return err('Invalid target room.');
      }
      const currentRoom = currentState.suspectLocations[activePlayer.suspect].room;
      const validPassages = getDirectPassageRooms(currentRoom);
      if (!validPassages.includes(action.targetRoom)) {
        return err('No secret passage or joining door connects your current room to that room.');
      }
      const updatedPlayers = updatePlayer(currentState.players, activePlayer.id, p => ({
        ...p,
        movedBySuggestion: false
      }));
      const nextState: CluedoState = {
        ...currentState,
        phase: 'SUGGEST',
        players: updatedPlayers,
        suspectLocations: {
          ...currentState.suspectLocations,
          [activePlayer.suspect]: { room: action.targetRoom, coord: null }
        }
      };
      return ok(nextState, [
        {
          type: 'PLAYER_MOVED',
          playerId: activePlayer.id,
          suspect: activePlayer.suspect,
          destination: { kind: 'PASSAGE', roomId: action.targetRoom }
        }
      ]);
    }

    case 'STAY_AND_SUGGEST': {
      if (currentState.phase !== 'TURN_START') {
        return err('You can only stay and suggest at the start of your turn.');
      }
      if (!activePlayer.movedBySuggestion) {
        return err('You can only stay without moving if another player moved your token into a room.');
      }
      const currentRoom = currentState.suspectLocations[activePlayer.suspect].room;
      if (!currentRoom || currentRoom === 'CENTER') {
        return err('You must be inside a room to make a suggestion.');
      }
      const updatedPlayers = updatePlayer(currentState.players, activePlayer.id, p => ({
        ...p,
        movedBySuggestion: false
      }));
      return ok(
        {
          ...currentState,
          phase: 'SUGGEST',
          players: updatedPlayers
        },
        []
      );
    }

    case 'MOVE': {
      if (currentState.phase !== 'MOVE') {
        return err('You must roll the dice before moving.');
      }
      const reachable = getCurrentReachableTargets(currentState, activePlayer);
      const match = reachable.find(t => isDestinationEqual(t.destination, action.destination));
      if (!match) {
        return err('Invalid or unreachable move destination.');
      }

      const updatedPlayers = updatePlayer(currentState.players, activePlayer.id, p => ({
        ...p,
        movedBySuggestion: false
      }));

      const events: CluedoEvent[] = [
        {
          type: 'PLAYER_MOVED',
          playerId: activePlayer.id,
          suspect: activePlayer.suspect,
          destination: action.destination
        }
      ];

      if (action.destination.kind === 'ROOM') {
        const nextState: CluedoState = {
          ...currentState,
          phase: 'SUGGEST',
          players: updatedPlayers,
          remainingSteps: 0,
          lastBonusCoord: null,
          suspectLocations: {
            ...currentState.suspectLocations,
            [activePlayer.suspect]: { room: action.destination.roomId, coord: null }
          }
        };
        return ok(nextState, events);
      }

      if (action.destination.kind === 'CENTER') {
        const nextState: CluedoState = {
          ...currentState,
          phase: 'CENTER_DECISION',
          players: updatedPlayers,
          remainingSteps: 0,
          lastBonusCoord: null,
          suspectLocations: {
            ...currentState.suspectLocations,
            [activePlayer.suspect]: { room: 'CENTER', coord: null }
          }
        };
        return ok(nextState, events);
      }

      if (action.destination.kind === 'BONUS') {
        const movedState: CluedoState = {
          ...currentState,
          players: updatedPlayers,
          suspectLocations: {
            ...currentState.suspectLocations,
            [activePlayer.suspect]: { room: null, coord: action.destination.coord }
          }
        };
        const afterBonus = resolveLandedBonusCard(
          movedState,
          activePlayer,
          action.destination.coord,
          rng,
          events
        );
        return ok(afterBonus, events);
      }

      // CORRIDOR
      const nextState: CluedoState = {
        ...currentState,
        phase: 'TURN_END',
        players: updatedPlayers,
        remainingSteps: 0,
        lastBonusCoord: null,
        suspectLocations: {
          ...currentState.suspectLocations,
          [activePlayer.suspect]: { room: null, coord: action.destination.coord }
        }
      };
      return ok(nextState, events);
    }

    case 'MAKE_SUGGESTION': {
      if (currentState.phase !== 'SUGGEST') {
        return err('You cannot make a suggestion right now.');
      }
      if (!isSuspectId(action.suspect) || !isWeaponId(action.weapon) || !isRoomId(action.room)) {
        return err('Invalid suspect, weapon, or room.');
      }
      const currentRoom = currentState.suspectLocations[activePlayer.suspect].room;
      if (!currentState.bonusQuestionActive && currentRoom !== action.room) {
        return err('Your suggestion must name the room you just entered.');
      }

      // Pull the named suspect and weapon tokens into the suggested room.
      const updatedPlayers = currentState.players.map(p => {
        if (p.suspect === action.suspect && p.id !== activePlayer.id) {
          return { ...p, movedBySuggestion: true };
        }
        return p;
      });

      const events: CluedoEvent[] = [
        {
          type: 'SUGGESTION_MADE',
          playerId: activePlayer.id,
          suspect: action.suspect,
          weapon: action.weapon,
          room: action.room,
          isBonusQuestion: currentState.bonusQuestionActive
        }
      ];

      const movedState: CluedoState = {
        ...currentState,
        players: updatedPlayers,
        bonusQuestionActive: false,
        suspectLocations: {
          ...currentState.suspectLocations,
          [action.suspect]: { room: action.room, coord: null }
        },
        weaponLocations: {
          ...currentState.weaponLocations,
          [action.weapon]: action.room
        }
      };

      return ok(
        resolveSuggestionCheck(movedState, activePlayer.id, action.suspect, action.weapon, action.room, events),
        events
      );
    }

    case 'PEEK_MYSTERY_CARD': {
      if (currentState.phase !== 'TWO_PLAYER_PEEK') {
        return err('You can only peek at a side card after an unanswered 2-player suggestion.');
      }
      if (!Number.isInteger(action.slotIndex) || action.slotIndex < 0 || action.slotIndex >= currentState.twoPlayerSideCards.length) {
        return err('Invalid mystery card slot.');
      }
      const card = currentState.twoPlayerSideCards[action.slotIndex];
      if (!card) return err('Mystery side card not available.');

      const nextKnowledge = appendSeenCard(currentState.privateKnowledge, activePlayer.id, {
        cardId: card,
        source: 'MYSTERY_SIDE',
        slotIndex: action.slotIndex,
        turn: currentState.turnNumber
      });
      return ok(
        {
          ...currentState,
          phase: 'TURN_END',
          pendingSuggestion: null,
          privateKnowledge: nextKnowledge
        },
        [{ type: 'MYSTERY_CARD_PEEKED', playerId: activePlayer.id, slotIndex: action.slotIndex }]
      );
    }

    case 'RESOLVE_BONUS_MOVE_ANYWHERE': {
      if (currentState.phase !== 'BONUS_MOVE_ANYWHERE') {
        return err('No Move Anywhere bonus is active.');
      }
      if (!isBoardSpaceId(action.targetSpace)) {
        return err('Invalid destination room.');
      }
      const events: CluedoEvent[] = [
        {
          type: 'PLAYER_MOVED',
          playerId: activePlayer.id,
          suspect: activePlayer.suspect,
          destination:
            action.targetSpace === 'CENTER'
              ? { kind: 'CENTER' }
              : { kind: 'ROOM', roomId: action.targetSpace }
        }
      ];
      return ok(
        {
          ...currentState,
          phase: action.targetSpace === 'CENTER' ? 'CENTER_DECISION' : 'SUGGEST',
          suspectLocations: {
            ...currentState.suspectLocations,
            [activePlayer.suspect]: { room: action.targetSpace, coord: null }
          }
        },
        events
      );
    }

    case 'RESOLVE_BONUS_TARGET': {
      if (currentState.phase !== 'BONUS_REVEAL_TARGET') {
        return err('No Reveal Card bonus is active.');
      }
      if (action.targetPlayerId === activePlayer.id) {
        return err('You must choose another player.');
      }
      const target = currentState.players.find(p => p.id === action.targetPlayerId);
      if (!target || target.handCount === 0) {
        return err('Target player has no cards to reveal.');
      }
      return ok(
        {
          ...currentState,
          phase: 'REVEAL_CARD_PICK',
          activeResponderId: target.id
        },
        []
      );
    }

    case 'RESOLVE_BONUS_PEEK': {
      if (currentState.phase !== 'BONUS_PEEK') {
        return err('No Sneaky Peek bonus is active.');
      }
      if (action.targetPlayerId === activePlayer.id) {
        return err('You must choose another player.');
      }
      const target = currentState.players.find(p => p.id === action.targetPlayerId);
      if (!target || !Number.isInteger(action.cardIndex) || action.cardIndex < 0 || action.cardIndex >= target.hand.length) {
        return err('Invalid target card selection.');
      }
      const peekedCard = target.hand[action.cardIndex]!;
      const nextKnowledge = appendSeenCard(currentState.privateKnowledge, activePlayer.id, {
        cardId: peekedCard,
        source: 'BONUS_PEEK',
        fromPlayerId: target.id,
        turn: currentState.turnNumber
      });
      return ok(
        {
          ...currentState,
          phase: 'TURN_END',
          privateKnowledge: nextKnowledge
        },
        [{ type: 'BONUS_CARD_PEEKED', playerId: activePlayer.id, targetPlayerId: target.id }]
      );
    }

    case 'MAKE_ACCUSATION': {
      if (currentState.phase !== 'TURN_START' && currentState.phase !== 'CENTER_DECISION') {
        return err('You can only make an accusation on your turn when inside Clue Center.');
      }
      const currentRoom = currentState.suspectLocations[activePlayer.suspect].room;
      if (currentRoom !== 'CENTER') {
        return err('You must reach the Center space before making an accusation.');
      }
      if (!isSuspectId(action.suspect) || !isWeaponId(action.weapon) || !isRoomId(action.room)) {
        return err('Invalid accusation cards.');
      }
      const caseFile = currentState.caseFile;
      if (!caseFile) {
        return err('Case file is missing.');
      }

      const correct =
        caseFile.suspect === action.suspect &&
        caseFile.weapon === action.weapon &&
        caseFile.room === action.room;

      if (correct) {
        const events: CluedoEvent[] = [
          { type: 'ACCUSATION_RESULT', playerId: activePlayer.id, correct: true },
          { type: 'GAME_OVER', winners: [activePlayer.id], unsolved: false }
        ];
        return ok(
          {
            ...currentState,
            status: 'FINISHED',
            phase: 'FINISHED',
            activePlayerId: null,
            activeResponderId: null,
            winners: [activePlayer.id],
            unsolved: false,
            extraTurnPending: false
          },
          events
        );
      }

      const updatedPlayers = updatePlayer(currentState.players, activePlayer.id, p => ({
        ...p,
        eliminated: true,
        movedBySuggestion: false
      }));

      const events: CluedoEvent[] = [
        { type: 'ACCUSATION_RESULT', playerId: activePlayer.id, correct: false }
      ];

      const allEliminated = updatedPlayers.every(p => p.eliminated);
      if (allEliminated) {
        events.push({ type: 'GAME_OVER', winners: [], unsolved: true });
        return ok(
          {
            ...currentState,
            players: updatedPlayers,
            status: 'FINISHED',
            phase: 'FINISHED',
            activePlayerId: null,
            activeResponderId: null,
            winners: [],
            unsolved: true,
            extraTurnPending: false
          },
          events
        );
      }

      const { nextState, nextPlayerId } = advanceTurnState({
        ...currentState,
        players: updatedPlayers,
        extraTurnPending: false
      });
      events.push({ type: 'TURN_ENDED', playerId: activePlayer.id, nextPlayerId });
      return ok(nextState, events);
    }

    case 'END_TURN': {
      const canEndInMove =
        currentState.phase === 'MOVE' && getCurrentReachableTargets(currentState, activePlayer).length === 0;
      if (
        currentState.phase !== 'TURN_END' &&
        currentState.phase !== 'CENTER_DECISION' &&
        !canEndInMove
      ) {
        return err('You must complete your current step before ending your turn.');
      }
      const { nextState, nextPlayerId } = advanceTurnState(currentState);
      return ok(nextState, [
        { type: 'TURN_ENDED', playerId: activePlayer.id, nextPlayerId }
      ]);
    }

    default: {
      const _exhaustive: never = action;
      return err(`Unsupported action: ${(_exhaustive as { type: string }).type}`);
    }
  }
}

export const CluedoEngine: IGameEngine<CluedoState, CluedoAction, CluedoEvent> = {
  getInitialState(playerIds: PlayerId[], rng: IRandomProvider): CluedoState {
    return buildFreshState(playerIds, rng);
  },

  reduce(
    currentState: Readonly<CluedoState>,
    action: Readonly<CluedoAction>,
    rng: IRandomProvider
  ): Result<IStateTransition<CluedoState, CluedoEvent>, string> {
    return validateAndReduce(currentState, action, rng);
  },

  isValidAction(currentState: Readonly<CluedoState>, action: Readonly<CluedoAction>): boolean {
    // Use a deterministic no-op RNG for validation so isValidAction stays side-effect-free.
    // Also allow MAKE_ACCUSATION validation on projected client states where caseFile is masked to null.
    const stateForCheck: Readonly<CluedoState> =
      action.type === 'MAKE_ACCUSATION' && currentState.caseFile === null
        ? { ...currentState, caseFile: { suspect: action.suspect, weapon: action.weapon, room: action.room } }
        : currentState;
    const dummyRng: IRandomProvider = { next: () => 0 };
    return validateAndReduce(stateForCheck, action, dummyRng).success;
  },

  getStateForPlayer(currentState: Readonly<CluedoState>, viewerId: PlayerId): CluedoState {
    if (currentState.status === 'FINISHED') {
      return currentState;
    }

    const viewerKnowledge = currentState.privateKnowledge[viewerId];
    const filteredKnowledge: Record<string, CluedoPrivateKnowledge> = {};
    if (viewerKnowledge) {
      filteredKnowledge[viewerId] = viewerKnowledge;
    }

    return {
      ...currentState,
      caseFile: null,
      players: currentState.players.map(p =>
        p.id === viewerId ? p : { ...p, hand: [] }
      ),
      twoPlayerSideCards: currentState.twoPlayerSideCards.map(() => null),
      redBonusDeck: [],
      redBonusDiscard: [],
      privateKnowledge: filteredKnowledge
    };
  }
};
