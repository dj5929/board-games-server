import { playerId, type IGameEngine } from '@packages/engine-core';
import {
  ROOM_IDS,
  SUSPECT_IDS,
  WEAPON_IDS,
  buildOccupiedCorridorSet,
  getDirectPassageRooms,
  getDistancesToSpaces,
  getReachableTargets,
  type BoardSpaceId,
  type CluedoAction,
  type CluedoEvent,
  type CluedoPlayer,
  type CluedoState,
  type ClueCardId,
  type RoomId,
  type SuspectId,
  type WeaponId
} from '@packages/cluedo-engine';
import type { IBotStrategy } from './IBotStrategy';

type CluedoEngineType = IGameEngine<CluedoState, CluedoAction, CluedoEvent>;

interface UnknownSet {
  suspects: SuspectId[];
  weapons: WeaponId[];
  rooms: RoomId[];
  solved: boolean;
}

/**
 * Deduction-driven Cluedo AI bot. Tracks only cards known to `actingPlayerId`
 * (own hand, faceup leftover cards, and `privateKnowledge[pid].seenCards`) —
 * never reading `state.caseFile` or opponent hands.
 */
export class CluedoBot implements IBotStrategy<CluedoState, CluedoAction, CluedoEvent> {
  decide(
    state: CluedoState,
    actingPlayerId: string,
    engine: CluedoEngineType
  ): CluedoAction {
    const pid = playerId(actingPlayerId);
    const player = state.players.find(p => p.id === pid);
    if (!player) {
      return { type: 'END_TURN', playerId: pid };
    }

    const candidate = this.chooseAction(state, player);
    if (engine.isValidAction(state, candidate)) {
      return candidate;
    }

    for (const fallback of this.fallbacks(state, player)) {
      if (engine.isValidAction(state, fallback)) {
        return fallback;
      }
    }

    return candidate;
  }

  private getUnknowns(state: CluedoState, player: CluedoPlayer): UnknownSet {
    const knowledge = state.privateKnowledge[player.id];
    const known = new Set<ClueCardId>([
      ...player.hand,
      ...state.faceupLeftoverCards,
      ...(knowledge?.seenCards.map(r => r.cardId) ?? [])
    ]);

    // In 3–6 player Cluedo, an unanswered non-bluff suggestion directly proves the Case File.
    if (state.players.length >= 3 && knowledge?.unansweredSuggestions) {
      for (const unans of knowledge.unansweredSuggestions) {
        if (!known.has(unans.suspect) && !known.has(unans.weapon) && !known.has(unans.room)) {
          return {
            suspects: [unans.suspect],
            weapons: [unans.weapon],
            rooms: [unans.room],
            solved: true
          };
        }
      }
    }

    const suspects = SUSPECT_IDS.filter(s => !known.has(s));
    const weapons = WEAPON_IDS.filter(w => !known.has(w));
    const rooms = ROOM_IDS.filter(r => !known.has(r));
    return {
      suspects,
      weapons,
      rooms,
      solved: suspects.length === 1 && weapons.length === 1 && rooms.length === 1
    };
  }

  private chooseAction(state: CluedoState, player: CluedoPlayer): CluedoAction {
    const pid = player.id;
    const unknown = this.getUnknowns(state, player);
    const myLoc = state.suspectLocations[player.suspect];

    switch (state.phase) {
      case 'DISPROVE': {
        const sug = state.pendingSuggestion;
        if (sug) {
          const match = player.hand.find(c => c === sug.suspect || c === sug.weapon || c === sug.room);
          if (match) return { type: 'SHOW_CARD', playerId: pid, cardId: match };
        }
        break;
      }

      case 'REVEAL_CARD_PICK': {
        const firstCard = player.hand[0];
        if (firstCard) return { type: 'SHOW_CARD', playerId: pid, cardId: firstCard };
        break;
      }

      case 'TWO_PLAYER_PEEK': {
        const seenSlots = new Set(
          (state.privateKnowledge[pid]?.seenCards ?? [])
            .filter(r => r.source === 'MYSTERY_SIDE' && r.slotIndex !== undefined)
            .map(r => r.slotIndex!)
        );
        for (let slot = 0; slot < state.twoPlayerSideCards.length; slot++) {
          if (!seenSlots.has(slot)) {
            return { type: 'PEEK_MYSTERY_CARD', playerId: pid, slotIndex: slot };
          }
        }
        return { type: 'PEEK_MYSTERY_CARD', playerId: pid, slotIndex: 0 };
      }

      case 'TURN_START': {
        if (unknown.solved && myLoc.room === 'CENTER') {
          return {
            type: 'MAKE_ACCUSATION',
            playerId: pid,
            suspect: unknown.suspects[0]!,
            weapon: unknown.weapons[0]!,
            room: unknown.rooms[0]!
          };
        }

        if (
          !unknown.solved &&
          player.movedBySuggestion &&
          myLoc.room &&
          myLoc.room !== 'CENTER' &&
          unknown.rooms.includes(myLoc.room)
        ) {
          return { type: 'STAY_AND_SUGGEST', playerId: pid };
        }

        if (!unknown.solved && myLoc.room && myLoc.room !== 'CENTER') {
          const passages = getDirectPassageRooms(myLoc.room);
          const usefulPassage = passages.find(r => unknown.rooms.includes(r));
          if (usefulPassage) {
            return { type: 'USE_PASSAGE', playerId: pid, targetRoom: usefulPassage };
          }
        }

        return { type: 'ROLL_DICE', playerId: pid };
      }

      case 'MOVE': {
        const occupied = buildOccupiedCorridorSet(state.suspectLocations, player.suspect);
        const reachable = getReachableTargets(
          myLoc,
          state.remainingSteps,
          occupied,
          state.useRedBonusCards,
          state.lastBonusCoord
        );
        if (reachable.length === 0) {
          return { type: 'END_TURN', playerId: pid };
        }

        if (unknown.solved) {
          const centerTarget = reachable.find(t => t.destination.kind === 'CENTER');
          if (centerTarget) {
            return { type: 'MOVE', playerId: pid, destination: centerTarget.destination };
          }
          const bonusTarget = reachable.find(t => t.destination.kind === 'BONUS');
          if (bonusTarget) {
            return { type: 'MOVE', playerId: pid, destination: bonusTarget.destination };
          }
          const bestCorridor = this.pickClosestTarget(reachable, ['CENTER'], occupied);
          if (bestCorridor) {
            return { type: 'MOVE', playerId: pid, destination: bestCorridor };
          }
        }

        const unknownRoomTarget = reachable.find(
          t => t.destination.kind === 'ROOM' && unknown.rooms.includes(t.destination.roomId)
        );
        if (unknownRoomTarget) {
          return { type: 'MOVE', playerId: pid, destination: unknownRoomTarget.destination };
        }

        // If we already isolated the murder room (1 unknown room left), entering a room
        // in our own hand or faceup leftovers is also great because opponents cannot
        // waste a disproof by showing that room card.
        if (unknown.rooms.length === 1) {
          const safeRooms = new Set<RoomId>([
            ...player.hand.filter((c): c is RoomId => (ROOM_IDS as readonly string[]).includes(c)),
            ...state.faceupLeftoverCards.filter((c): c is RoomId => (ROOM_IDS as readonly string[]).includes(c))
          ]);
          const safeRoomTarget = reachable.find(
            t => t.destination.kind === 'ROOM' && safeRooms.has(t.destination.roomId)
          );
          if (safeRoomTarget) {
            return { type: 'MOVE', playerId: pid, destination: safeRoomTarget.destination };
          }
        }

        const bonusTarget = reachable.find(t => t.destination.kind === 'BONUS');
        if (bonusTarget) {
          return { type: 'MOVE', playerId: pid, destination: bonusTarget.destination };
        }

        const desiredRooms: BoardSpaceId[] = unknown.rooms.length > 0 ? unknown.rooms : [...ROOM_IDS];
        const closest = this.pickClosestTarget(reachable, desiredRooms, occupied);
        return { type: 'MOVE', playerId: pid, destination: closest ?? reachable[0]!.destination };
      }

      case 'SUGGEST': {
        const room: RoomId = state.bonusQuestionActive
          ? (unknown.rooms[state.turnNumber % Math.max(1, unknown.rooms.length)] ?? ROOM_IDS[0])
          : (myLoc.room && myLoc.room !== 'CENTER' ? myLoc.room : ROOM_IDS[0]);
        const suspect =
          unknown.suspects.length > 0
            ? unknown.suspects[state.turnNumber % unknown.suspects.length]!
            : SUSPECT_IDS[0];
        const weapon =
          unknown.weapons.length > 0
            ? unknown.weapons[(state.turnNumber + (state.privateKnowledge[pid]?.seenCards.length ?? 0)) % unknown.weapons.length]!
            : WEAPON_IDS[0];
        return {
          type: 'MAKE_SUGGESTION',
          playerId: pid,
          suspect,
          weapon,
          room
        };
      }

      case 'BONUS_MOVE_ANYWHERE': {
        const targetSpace: BoardSpaceId = unknown.solved
          ? 'CENTER'
          : (unknown.rooms[0] ?? ROOM_IDS[0]);
        return { type: 'RESOLVE_BONUS_MOVE_ANYWHERE', playerId: pid, targetSpace };
      }

      case 'BONUS_REVEAL_TARGET': {
        const target = [...state.players]
          .filter(p => p.id !== pid && p.handCount > 0)
          .sort((a, b) => b.handCount - a.handCount)[0];
        if (target) {
          return { type: 'RESOLVE_BONUS_TARGET', playerId: pid, targetPlayerId: target.id };
        }
        break;
      }

      case 'BONUS_PEEK': {
        const target = [...state.players]
          .filter(p => p.id !== pid && p.handCount > 0)
          .sort((a, b) => b.handCount - a.handCount)[0];
        if (target) {
          return { type: 'RESOLVE_BONUS_PEEK', playerId: pid, targetPlayerId: target.id, cardIndex: 0 };
        }
        break;
      }

      case 'CENTER_DECISION': {
        if (unknown.solved) {
          return {
            type: 'MAKE_ACCUSATION',
            playerId: pid,
            suspect: unknown.suspects[0]!,
            weapon: unknown.weapons[0]!,
            room: unknown.rooms[0]!
          };
        }
        return { type: 'END_TURN', playerId: pid };
      }

      case 'TURN_END':
      case 'FINISHED':
        return { type: 'END_TURN', playerId: pid };
    }

    return { type: 'END_TURN', playerId: pid };
  }

  private pickClosestTarget(
    reachable: ReturnType<typeof getReachableTargets>,
    desiredSpaces: readonly BoardSpaceId[],
    occupied: ReadonlySet<string>
  ) {
    let bestDest = reachable[0]?.destination;
    let bestScore = Infinity;

    for (const item of reachable) {
      if (item.destination.kind !== 'CORRIDOR') continue;
      const distMap = getDistancesToSpaces({ room: null, coord: item.destination.coord }, occupied);
      let minDist = Infinity;
      for (const space of desiredSpaces) {
        const d = distMap[space];
        if (d !== undefined && d < minDist) {
          minDist = d;
        }
      }
      if (minDist < bestScore) {
        bestScore = minDist;
        bestDest = item.destination;
      }
    }

    return bestDest;
  }

  private fallbacks(state: CluedoState, player: CluedoPlayer): CluedoAction[] {
    const pid = player.id;
    const list: CluedoAction[] = [
      { type: 'END_TURN', playerId: pid },
      { type: 'ROLL_DICE', playerId: pid },
      { type: 'STAY_AND_SUGGEST', playerId: pid },
      { type: 'PEEK_MYSTERY_CARD', playerId: pid, slotIndex: 0 }
    ];
    for (const card of player.hand) {
      list.push({ type: 'SHOW_CARD', playerId: pid, cardId: card });
    }
    return list;
  }
}
