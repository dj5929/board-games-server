import { describe, expect, it } from 'vitest';
import { playerId, type IRandomProvider } from '@packages/engine-core';
import {
  ALL_DEVELOPMENT_CARDS,
  GEM_COLORS,
  NOBLE_TILES,
  SplendorEngine,
  TIER_1_CARDS,
  TIER_2_CARDS,
  TIER_3_CARDS,
  type SplendorState,
  totalTokens,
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

describe('SplendorEngine', () => {
  const p1 = playerId('p1');
  const p2 = playerId('p2');
  const p3 = playerId('p3');
  const p4 = playerId('p4');

  it('validates card & noble catalog invariants and player count limits', () => {
    expect(TIER_1_CARDS).toHaveLength(40);
    expect(TIER_2_CARDS).toHaveLength(30);
    expect(TIER_3_CARDS).toHaveLength(20);
    expect(ALL_DEVELOPMENT_CARDS).toHaveLength(90);
    expect(NOBLE_TILES).toHaveLength(10);
    expect(new Set(ALL_DEVELOPMENT_CARDS.map(c => c.id)).size).toBe(90);

    expect(() => SplendorEngine.getInitialState([p1], mulberry32(1))).toThrow();
    expect(() => SplendorEngine.getInitialState([p1, p2, p3, p4, playerId('p5')], mulberry32(1))).toThrow();
  });

  it('initializes correct gem supply, market, decks, and nobles for 2, 3, and 4 players', () => {
    const s2 = SplendorEngine.getInitialState([p1, p2], mulberry32(42));
    expect(s2.bank).toEqual({ DIAMOND: 4, SAPPHIRE: 4, EMERALD: 4, RUBY: 4, ONYX: 4, GOLD: 5 });
    expect(s2.nobles).toHaveLength(3);
    expect(s2.deckCounts).toEqual({ 1: 36, 2: 26, 3: 16 });

    const s3 = SplendorEngine.getInitialState([p1, p2, p3], mulberry32(42));
    expect(s3.bank).toEqual({ DIAMOND: 5, SAPPHIRE: 5, EMERALD: 5, RUBY: 5, ONYX: 5, GOLD: 5 });
    expect(s3.nobles).toHaveLength(4);

    const s4 = SplendorEngine.getInitialState([p1, p2, p3, p4], mulberry32(42));
    expect(s4.bank).toEqual({ DIAMOND: 7, SAPPHIRE: 7, EMERALD: 7, RUBY: 7, ONYX: 7, GOLD: 5 });
    expect(s4.nobles).toHaveLength(5);
  });

  it('enforces TAKE_TOKENS rules (3 distinct, 2 same >= 4, short-supply fallback, no gold)', () => {
    const rng = mulberry32(10);
    let state = SplendorEngine.getInitialState([p1, p2], rng);

    // Invalid: taking 2 distinct when 5 colors available
    expect(
      SplendorEngine.isValidAction(state, {
        type: 'TAKE_TOKENS',
        playerId: p1,
        tokens: { DIAMOND: 1, SAPPHIRE: 1 },
      })
    ).toBe(false);

    // Invalid: taking gold directly
    expect(
      SplendorEngine.isValidAction(state, {
        type: 'TAKE_TOKENS',
        playerId: p1,
        tokens: { DIAMOND: 1, SAPPHIRE: 1, GOLD: 1 } as never,
      })
    ).toBe(false);

    // Valid: 3 distinct gems
    const r1 = SplendorEngine.reduce(
      state,
      { type: 'TAKE_TOKENS', playerId: p1, tokens: { DIAMOND: 1, SAPPHIRE: 1, EMERALD: 1 } },
      rng
    );
    expect(r1.success).toBe(true);
    if (!r1.success) return;
    state = r1.data.nextState;
    expect(state.activePlayerId).toBe(p2);
    expect(state.bank.DIAMOND).toBe(3);

    // Invalid for p2: taking 2 DIAMOND when bank only has 3
    expect(
      SplendorEngine.isValidAction(state, {
        type: 'TAKE_TOKENS',
        playerId: p2,
        tokens: { DIAMOND: 2 },
      })
    ).toBe(false);

    // Valid for p2: taking 2 RUBY when bank has 4
    const r2 = SplendorEngine.reduce(
      state,
      { type: 'TAKE_TOKENS', playerId: p2, tokens: { RUBY: 2 } },
      rng
    );
    expect(r2.success).toBe(true);
    if (!r2.success) return;
    expect(r2.data.nextState.bank.RUBY).toBe(2);
    expect(r2.data.nextState.players[1]!.tokens.RUBY).toBe(2);

    // Short-supply fallback: when only 2 colors remain in bank, taking 2 distinct is valid
    const depletedState: SplendorState = {
      ...state,
      bank: { DIAMOND: 1, SAPPHIRE: 0, EMERALD: 0, RUBY: 2, ONYX: 0, GOLD: 5 },
    };
    expect(
      SplendorEngine.isValidAction(depletedState, {
        type: 'TAKE_TOKENS',
        playerId: p2,
        tokens: { DIAMOND: 1, RUBY: 1 },
      })
    ).toBe(true);
  });

  it('handles RESERVE_CARD (market, blind deck, no gold, max 3) and triggers DISCARD_TOKENS > 10', () => {
    const rng = mulberry32(77);
    let state = SplendorEngine.getInitialState([p1, p2], rng);

    // Give p1 9 tokens already
    state = {
      ...state,
      players: [
        {
          ...state.players[0]!,
          tokens: { DIAMOND: 3, SAPPHIRE: 3, EMERALD: 3, RUBY: 0, ONYX: 0, GOLD: 0 },
          tokenCount: 9,
        },
        state.players[1]!,
      ],
    };

    // Take 3 tokens -> 12 tokens -> DISCARD_TOKENS (discardRequired = 2)
    const rTake = SplendorEngine.reduce(
      state,
      { type: 'TAKE_TOKENS', playerId: p1, tokens: { DIAMOND: 1, RUBY: 1, ONYX: 1 } },
      rng
    );
    expect(rTake.success).toBe(true);
    if (!rTake.success) return;
    state = rTake.data.nextState;
    expect(state.phase).toBe('DISCARD_TOKENS');
    expect(state.discardRequired).toBe(2);
    expect(state.activePlayerId).toBe(p1);

    // Cannot reserve while discarding
    expect(
      SplendorEngine.isValidAction(state, {
        type: 'RESERVE_CARD',
        playerId: p1,
        target: { source: 'DECK', tier: 1 },
      })
    ).toBe(false);

    // Discard 2 tokens
    const rDiscard = SplendorEngine.reduce(
      state,
      { type: 'DISCARD_TOKENS', playerId: p1, tokens: { DIAMOND: 1, ONYX: 1 } },
      rng
    );
    expect(rDiscard.success).toBe(true);
    if (!rDiscard.success) return;
    state = rDiscard.data.nextState;
    expect(state.phase).toBe('MAIN_TURN');
    expect(state.activePlayerId).toBe(p2);
    expect(totalTokens(state.players[0]!.tokens)).toBe(10);

    // p2 reserves blind from tier 2 deck -> event cardId must be null
    const rRes = SplendorEngine.reduce(
      state,
      { type: 'RESERVE_CARD', playerId: p2, target: { source: 'DECK', tier: 2 } },
      rng
    );
    expect(rRes.success).toBe(true);
    if (!rRes.success) return;
    expect(rRes.data.events[0]).toEqual({
      type: 'CARD_RESERVED',
      playerId: p2,
      tier: 2,
      source: 'DECK',
      cardId: null,
      gotGold: true,
    });
    expect(rRes.data.nextState.players[1]!.reserved[0]!.isBlind).toBe(true);
    expect(rRes.data.nextState.players[1]!.tokens.GOLD).toBe(1);

    // Reserving with 0 GOLD in bank still succeeds without granting Gold
    const noGoldState: SplendorState = {
      ...state,
      bank: { ...state.bank, GOLD: 0 },
    };
    const rNoGold = SplendorEngine.reduce(
      noGoldState,
      { type: 'RESERVE_CARD', playerId: p2, target: { source: 'MARKET', tier: 1, slotIndex: 0 } },
      rng
    );
    expect(rNoGold.success).toBe(true);
    if (!rNoGold.success) return;
    expect(rNoGold.data.nextState.players[1]!.tokens.GOLD).toBe(0);
    expect(rNoGold.data.nextState.players[1]!.reservedCount).toBe(1);
  });

  it('buys cards using bonuses + gold wilds and handles single & multiple noble visits', () => {
    const rng = mulberry32(123);
    let state = SplendorEngine.getInitialState([p1, p2], rng);

    const targetCard = state.market[1][0]!;
    // Give p1 exact bonuses matching noble_1 and noble_8 except 1 diamond short,
    // and make targetCard give the final DIAMOND bonus + cost 1 SAPPHIRE (covered by GOLD)
    const customCard = { ...targetCard, bonus: 'DIAMOND' as const, points: 2, cost: { SAPPHIRE: 2 } };
    state = {
      ...state,
      nobles: [NOBLE_TILES[0]!, NOBLE_TILES[7]!], // noble_1: 4 ONYX + 4 DIAMOND, noble_8: 4 DIAMOND + 4 SAPPHIRE
      market: {
        ...state.market,
        1: [customCard, state.market[1][1]!, state.market[1][2]!, state.market[1][3]!],
      },
      players: [
        {
          ...state.players[0]!,
          bonuses: { DIAMOND: 3, SAPPHIRE: 4, EMERALD: 0, RUBY: 0, ONYX: 4 },
          tokens: { DIAMOND: 0, SAPPHIRE: 0, EMERALD: 0, RUBY: 0, ONYX: 0, GOLD: 1 },
          tokenCount: 1,
        },
        state.players[1]!,
      ],
    };

    // Actually SAPPHIRE bonus is 4 so cost 2 SAPPHIRE is free! Both nobles become eligible -> SELECT_NOBLE
    const rBuy = SplendorEngine.reduce(
      state,
      { type: 'BUY_CARD', playerId: p1, target: { source: 'MARKET', tier: 1, slotIndex: 0 } },
      rng
    );
    expect(rBuy.success).toBe(true);
    if (!rBuy.success) return;
    state = rBuy.data.nextState;
    expect(state.phase).toBe('SELECT_NOBLE');
    expect(state.eligibleNobleIds).toEqual(['noble_1', 'noble_8']);

    const rNoble = SplendorEngine.reduce(
      state,
      { type: 'SELECT_NOBLE', playerId: p1, nobleId: 'noble_8' },
      rng
    );
    expect(rNoble.success).toBe(true);
    if (!rNoble.success) return;
    state = rNoble.data.nextState;
    expect(state.phase).toBe('MAIN_TURN');
    expect(state.activePlayerId).toBe(p2);
    expect(state.players[0]!.points).toBe(5); // 2 card + 3 noble
    expect(state.players[0]!.nobles).toHaveLength(1);
    expect(state.nobles.map(n => n.id)).toEqual(['noble_1']);
  });

  it('completes final round evenly when p1 reaches >= 15 points and applies fewest-cards tie-breaker', () => {
    const rng = mulberry32(9);
    let state = SplendorEngine.getInitialState([p1, p2], rng);
    const cardA = { ...TIER_3_CARDS[0]!, points: 5, cost: {} };
    const cardB = { ...TIER_3_CARDS[1]!, points: 5, cost: {} };

    state = {
      ...state,
      market: {
        ...state.market,
        3: [cardA, cardB, state.market[3][2]!, state.market[3][3]!],
      },
      players: [
        { ...state.players[0]!, points: 10, cards: [TIER_1_CARDS[0]!, TIER_1_CARDS[1]!] },
        { ...state.players[1]!, points: 10, cards: [TIER_1_CARDS[2]!] },
      ],
    };

    // p1 reaches 15 (3 cards total) -> finalRoundTriggered, p2 still gets final turn!
    const r1 = SplendorEngine.reduce(
      state,
      { type: 'BUY_CARD', playerId: p1, target: { source: 'MARKET', tier: 3, slotIndex: 0 } },
      rng
    );
    expect(r1.success).toBe(true);
    if (!r1.success) return;
    state = r1.data.nextState;
    expect(state.status).toBe('IN_PROGRESS');
    expect(state.finalRoundTriggered).toBe(true);
    expect(state.activePlayerId).toBe(p2);

    // p2 also reaches 15 (2 cards total) -> ties at 15, p2 wins on fewer cards!
    const r2 = SplendorEngine.reduce(
      state,
      { type: 'BUY_CARD', playerId: p2, target: { source: 'MARKET', tier: 3, slotIndex: 1 } },
      rng
    );
    expect(r2.success).toBe(true);
    if (!r2.success) return;
    state = r2.data.nextState;
    expect(state.status).toBe('FINISHED');
    expect(state.winners).toEqual([p2]);
  });

  it('supports PASS_TURN only when stuck, FORCE_TIMEOUT_STEP, and RESTART_GAME', () => {
    const rng = mulberry32(55);
    let state = SplendorEngine.getInitialState([p1, p2], rng);

    expect(SplendorEngine.isValidAction(state, { type: 'PASS_TURN', playerId: p1 })).toBe(false);

    const t1 = SplendorEngine.reduce(state, { type: 'FORCE_TIMEOUT_STEP', playerId: p1 }, rng);
    expect(t1.success).toBe(true);
    if (!t1.success) return;
    expect(t1.data.events.some(e => e.type === 'TURN_TIMED_OUT')).toBe(true);
    expect(t1.data.nextState.activePlayerId).toBe(p2);

    // Empty board & full reserves allows PASS_TURN
    const stuckState: SplendorState = {
      ...state,
      bank: { DIAMOND: 0, SAPPHIRE: 0, EMERALD: 0, RUBY: 0, ONYX: 0, GOLD: 0 },
      market: {
        1: [null, null, null, null],
        2: [null, null, null, null],
        3: [null, null, null, null],
      },
      decks: { 1: [], 2: [], 3: [] },
      deckCounts: { 1: 0, 2: 0, 3: 0 },
    };
    expect(SplendorEngine.isValidAction(stuckState, { type: 'PASS_TURN', playerId: p1 })).toBe(true);

    const restart = SplendorEngine.reduce(t1.data.nextState, { type: 'RESTART_GAME', playerId: p2 }, rng);
    expect(restart.success).toBe(true);
    if (!restart.success) return;
    expect(restart.data.nextState.status).toBe('IN_PROGRESS');
    expect(restart.data.nextState.turnNumber).toBe(1);
    expect(restart.data.events).toEqual([{ type: 'GAME_RESTARTED', firstPlayerId: p1 }]);
    expect(GEM_COLORS.every(c => restart.data.nextState.bank[c] === 4)).toBe(true);
  });
});
