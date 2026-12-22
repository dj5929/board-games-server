import { describe, expect, it } from 'vitest';
import { playerId, type IRandomProvider } from '@packages/engine-core';
import {
  CARD_TIERS,
  getInitialColoredTokenCount,
  INITIAL_GOLD_COUNT,
  SplendorEngine,
  TOKEN_TYPES,
  type SplendorAction,
  type SplendorState,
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
    },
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

function totalCardsInGame(state: SplendorState): number {
  const inMarket = CARD_TIERS.reduce(
    (sum, t) => sum + state.market[t].filter(c => c !== null).length,
    0
  );
  const inDecks = CARD_TIERS.reduce((sum, t) => sum + state.decks[t].length, 0);
  const owned = state.players.reduce((sum, p) => sum + p.cards.length, 0);
  const reserved = state.players.reduce((sum, p) => sum + p.reserved.length, 0);
  return inMarket + inDecks + owned + reserved;
}

describe('QA SplendorEngine: hidden-info projection, immutability, conservation & malformed input', () => {
  it('masks tier decks and opponent blind reserves while IN_PROGRESS, revealing on FINISHED', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    const p3 = playerId('p3');
    const rng = mulberry32(808);
    let state = SplendorEngine.getInitialState([p1, p2, p3], rng);

    // p1 blind-reserves from tier 2; p2 market-reserves from tier 1
    const r1 = SplendorEngine.reduce(
      state,
      { type: 'RESERVE_CARD', playerId: p1, target: { source: 'DECK', tier: 2 } },
      rng
    );
    expect(r1.success).toBe(true);
    if (!r1.success) return;
    state = r1.data.nextState;

    const r2 = SplendorEngine.reduce(
      state,
      { type: 'RESERVE_CARD', playerId: p2, target: { source: 'MARKET', tier: 1, slotIndex: 0 } },
      rng
    );
    expect(r2.success).toBe(true);
    if (!r2.success) return;
    state = r2.data.nextState;

    for (const viewer of [p1, p2, p3, playerId('__spectator__')]) {
      const projected = SplendorEngine.getStateForPlayer!(state, viewer);
      expect(projected.decks).toEqual({ 1: [], 2: [], 3: [] });
      expect(projected.deckCounts).toEqual(state.deckCounts);

      const projP1 = projected.players[0]!;
      const projP2 = projected.players[1]!;

      if (viewer === p1) {
        expect(projP1.reserved[0]!.card).not.toBeNull();
      } else {
        expect(projP1.reserved[0]!.card).toBeNull();
        expect(projP1.reserved[0]!.tier).toBe(2);
        expect(projP1.reserved[0]!.isBlind).toBe(true);
      }

      // Market-reserved card stays public
      expect(projP2.reserved[0]!.card).not.toBeNull();
      expect(projP2.reserved[0]!.isBlind).toBe(false);
    }

    const finished: SplendorState = { ...state, status: 'FINISHED', phase: 'FINISHED' };
    const revealed = SplendorEngine.getStateForPlayer!(finished, p3);
    expect(revealed.players[0]!.reserved[0]!.card).not.toBeNull();
  });

  it('conserves 90 cards, all tokens, and nobles while never mutating deep-frozen state', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3'), playerId('p4')];
    const rng = mulberry32(2026);
    let state = SplendorEngine.getInitialState(ids, rng);

    const perColor = getInitialColoredTokenCount(ids.length);

    for (let step = 0; step < 180 && state.status === 'IN_PROGRESS'; step++) {
      const frozen = deepFreeze(structuredClone(state));
      const action: SplendorAction = {
        type: 'FORCE_TIMEOUT_STEP',
        playerId: frozen.activePlayerId!,
      };
      const res = SplendorEngine.reduce(frozen, action, rng);
      expect(res.success).toBe(true);
      if (!res.success) break;
      state = res.data.nextState;

      expect(totalCardsInGame(state)).toBe(90);
      for (const t of TOKEN_TYPES) {
        const expected = t === 'GOLD' ? INITIAL_GOLD_COUNT : perColor;
        const sum = state.bank[t] + state.players.reduce((acc, p) => acc + p.tokens[t], 0);
        expect(sum).toBe(expected);
      }
      const totalNobles =
        state.nobles.length + state.players.reduce((acc, p) => acc + p.nobles.length, 0);
      expect(totalNobles).toBe(ids.length + 1);
    }
  });

  it('rejects prototype keys and malformed inputs safely', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    const rng = mulberry32(1);
    const state = SplendorEngine.getInitialState([p1, p2], rng);

    const protoTokens = JSON.parse('{"__proto__": 1, "DIAMOND": 1, "SAPPHIRE": 1}');
    expect(
      SplendorEngine.isValidAction(state, {
        type: 'TAKE_TOKENS',
        playerId: p1,
        tokens: protoTokens,
      })
    ).toBe(false);

    expect(
      SplendorEngine.isValidAction(state, {
        type: 'RESERVE_CARD',
        playerId: p1,
        target: { source: 'MARKET', tier: 1, slotIndex: 99 },
      })
    ).toBe(false);

    expect(
      SplendorEngine.isValidAction(state, {
        type: 'BUY_CARD',
        playerId: p2, // wrong turn
        target: { source: 'MARKET', tier: 1, slotIndex: 0 },
      })
    ).toBe(false);
  });
});
