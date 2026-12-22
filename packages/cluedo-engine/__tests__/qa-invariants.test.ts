import { describe, expect, it } from 'vitest';
import { playerId, type IRandomProvider } from '@packages/engine-core';
import {
  CluedoEngine,
  buildOccupiedCorridorSet,
  getReachableTargets,
  type CluedoAction,
  type CluedoState
} from '../src';

function mulberry32(seed: number): IRandomProvider {
  let state = seed >>> 0;
  return {
    next() {
      state += 0x6d2b79f5;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
  };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

describe('QA CluedoEngine: hidden-information projection & immutability invariants', () => {
  it('masks caseFile, opponent hands, 2p side cards, bonus decks, and other privateKnowledge while IN_PROGRESS', () => {
    for (const count of [2, 4]) {
      const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
      const state = CluedoEngine.getInitialState(ids, mulberry32(500 + count));

      for (const viewer of [...ids, playerId('__spectator__')]) {
        const projected = CluedoEngine.getStateForPlayer!(state, viewer);
        expect(projected.caseFile).toBeNull();
        expect(projected.redBonusDeck).toEqual([]);
        expect(projected.redBonusDiscard).toEqual([]);
        expect(projected.twoPlayerSideCards.every(c => c === null)).toBe(true);

        for (const p of projected.players) {
          if (p.id === viewer) {
            expect(p.hand).toEqual(state.players.find(orig => orig.id === viewer)!.hand);
          } else {
            expect(p.hand).toEqual([]);
            expect(p.handCount).toBeGreaterThan(0);
          }
        }

        for (const key of Object.keys(projected.privateKnowledge)) {
          expect(key).toBe(viewer);
        }
      }
    }
  });

  it('never mutates deep-frozen input state and never leaks secret cards in broadcast events', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3'), playerId('p4')];
    const rng = mulberry32(2026);
    let state: CluedoState = CluedoEngine.getInitialState(ids, rng);

    for (let step = 0; step < 60 && state.status === 'IN_PROGRESS'; step++) {
      const frozen = deepFreeze(structuredClone(state));
      let action: CluedoAction;

      if (state.phase === 'DISPROVE' && state.activeResponderId) {
        const responder = state.players.find(p => p.id === state.activeResponderId)!;
        const sug = state.pendingSuggestion!;
        const card = responder.hand.find(c => c === sug.suspect || c === sug.weapon || c === sug.room)!;
        action = { type: 'SHOW_CARD', playerId: responder.id, cardId: card };
      } else if (state.phase === 'REVEAL_CARD_PICK' && state.activeResponderId) {
        const responder = state.players.find(p => p.id === state.activeResponderId)!;
        action = { type: 'SHOW_CARD', playerId: responder.id, cardId: responder.hand[0]! };
      } else {
        const actor = state.players.find(p => p.id === state.activePlayerId)!;
        if (state.phase === 'TURN_START') {
          action = { type: 'ROLL_DICE', playerId: actor.id };
        } else if (state.phase === 'MOVE') {
          const targets = getReachableTargets(
            state.suspectLocations[actor.suspect],
            state.remainingSteps,
            buildOccupiedCorridorSet(state.suspectLocations, actor.suspect),
            state.useRedBonusCards,
            state.lastBonusCoord
          );
          const roomOrBonus = targets.find(t => t.destination.kind === 'ROOM') ?? targets[0];
          action = roomOrBonus
            ? { type: 'MOVE', playerId: actor.id, destination: roomOrBonus.destination }
            : { type: 'END_TURN', playerId: actor.id };
        } else if (state.phase === 'SUGGEST') {
          const room = state.suspectLocations[actor.suspect].room;
          const sugRoom = room && room !== 'CENTER' ? room : 'KITCHEN';
          action = { type: 'MAKE_SUGGESTION', playerId: actor.id, suspect: 'PLUM', weapon: 'ROPE', room: sugRoom };
        } else if (state.phase === 'BONUS_MOVE_ANYWHERE') {
          action = { type: 'RESOLVE_BONUS_MOVE_ANYWHERE', playerId: actor.id, targetSpace: 'KITCHEN' };
        } else if (state.phase === 'BONUS_REVEAL_TARGET') {
          const target = state.players.find(p => p.id !== actor.id && p.handCount > 0)!;
          action = { type: 'RESOLVE_BONUS_TARGET', playerId: actor.id, targetPlayerId: target.id };
        } else if (state.phase === 'BONUS_PEEK') {
          const target = state.players.find(p => p.id !== actor.id && p.handCount > 0)!;
          action = { type: 'RESOLVE_BONUS_PEEK', playerId: actor.id, targetPlayerId: target.id, cardIndex: 0 };
        } else {
          action = { type: 'END_TURN', playerId: actor.id };
        }
      }

      const res = CluedoEngine.reduce(frozen, action, rng);
      expect(res.success).toBe(true);
      if (!res.success) break;

      for (const ev of res.data.events) {
        const serialized = JSON.stringify(ev);
        expect(serialized).not.toContain('cardId');
      }
      state = res.data.nextState;
    }
  });
});
