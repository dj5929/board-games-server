import { describe, expect, it } from 'vitest';
import { playerId, type IRandomProvider, type PlayerId } from '@packages/engine-core';
import { DeterministicRNG } from '@packages/engine-core/test/helpers';
import { MonopolyEngine } from '../src/MonopolyEngine';
import { BOARD_SPACES } from '../src/board';
import type { IMonopolyState, MonopolyAction } from '../src/types';

function mulberry32(seed: number): IRandomProvider {
  let state = seed >>> 0;
  return {
    next() {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    }
  };
}

const PROPERTY_IDS = BOARD_SPACES.filter(s => s.type === 'PROPERTY').map(s => s.id);

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

function checkInvariants(state: IMonopolyState, playerIds: string[]) {
  expect(['LOBBY', 'IN_PROGRESS', 'FINISHED']).toContain(state.status);
  expect(state.players.map(p => p.id)).toEqual(playerIds);
  expect(state.currentPlayerIndex).toBeGreaterThanOrEqual(0);
  expect(state.currentPlayerIndex).toBeLessThan(state.players.length);
  expect(Number.isInteger(state.bankMoney) || state.bankMoney === Infinity).toBe(true);

  for (const p of state.players) {
    expect(['ACTIVE', 'BANKRUPT']).toContain(p.status);
    expect(Number.isFinite(p.money)).toBe(true);
    expect(Number.isInteger(p.money)).toBe(true);
    expect(p.money).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(p.position)).toBe(true);
    expect(p.position).toBeGreaterThanOrEqual(0);
    expect(p.position).toBeLessThan(40);
    expect(p.jailTurns).toBeGreaterThanOrEqual(0);
    expect(p.doublesCount).toBeGreaterThanOrEqual(0);
    expect(p.doublesCount).toBeLessThanOrEqual(3);
    expect(typeof p.hasRolled).toBe('boolean');
    expect(Array.isArray(p.getOutOfJailFreeCards)).toBe(true);
    if (p.debt) {
      expect(p.debt.amount).toBeGreaterThan(0);
      expect(Number.isInteger(p.debt.amount)).toBe(true);
      expect(p.debt.to === 'BANK' || playerIds.includes(p.debt.to)).toBe(true);
    }
  }

  for (const [propId, owner] of Object.entries(state.ownership)) {
    expect(PROPERTY_IDS).toContain(propId);
    expect(playerIds).toContain(owner);
  }
  for (const [propId, mortgaged] of Object.entries(state.mortgagedProperties)) {
    expect(PROPERTY_IDS).toContain(propId);
    expect(typeof mortgaged).toBe('boolean');
  }
  for (const [propId, level] of Object.entries(state.buildings)) {
    expect(PROPERTY_IDS).toContain(propId);
    expect(Number.isInteger(level)).toBe(true);
    expect(level).toBeGreaterThanOrEqual(0);
    expect(level).toBeLessThanOrEqual(5);
  }
  expect(new Set(state.chanceDeck).size).toBe(state.chanceDeck.length);
  expect(new Set(state.chestDeck).size).toBe(state.chestDeck.length);
  expect(state.chanceDeck.length).toBeLessThanOrEqual(16);
  expect(state.chestDeck.length).toBeLessThanOrEqual(16);
}

function candidatesFor(state: IMonopolyState): MonopolyAction[] {
  const p = state.players[state.currentPlayerIndex]!;
  const pid = p.id;
  const candidates: MonopolyAction[] = [];
  const owned = PROPERTY_IDS.filter(id => state.ownership[id] === pid);

  if (p.debt) {
    candidates.push({ type: 'PAY_DEBT', playerId: pid });
    for (const id of owned) {
      candidates.push({ type: 'SELL_HOUSE', playerId: pid, propertyId: id });
      candidates.push({ type: 'MORTGAGE_PROPERTY', playerId: pid, propertyId: id });
    }
    candidates.push({ type: 'DECLARE_BANKRUPTCY', playerId: pid });
    return candidates;
  }

  candidates.push({ type: 'ROLL_DICE', playerId: pid });
  candidates.push({ type: 'BUY_PROPERTY', playerId: pid });
  candidates.push({ type: 'PAY_JAIL_FINE', playerId: pid });
  candidates.push({ type: 'USE_JAIL_CARD', playerId: pid });
  for (const id of owned) {
    // Only house-bearing properties (with a housePrice) can host houses; the
    // railroad/utility groups use colorGroup names but have no housePrice.
    if (BOARD_SPACES.find(s => s.id === id)?.housePrice) {
      candidates.push({ type: 'BUY_HOUSE', playerId: pid, propertyId: id });
      candidates.push({ type: 'SELL_HOUSE', playerId: pid, propertyId: id });
    }
    candidates.push({ type: 'MORTGAGE_PROPERTY', playerId: pid, propertyId: id });
    candidates.push({ type: 'UNMORTGAGE_PROPERTY', playerId: pid, propertyId: id });
  }
  if (state.activeTrade) {
    candidates.push({ type: 'ACCEPT_TRADE', playerId: pid });
    candidates.push({ type: 'REJECT_TRADE', playerId: pid });
    candidates.push({ type: 'CANCEL_TRADE', playerId: pid });
  }
  candidates.push({ type: 'END_TURN', playerId: pid });
  candidates.push({ type: 'FORCE_END_TURN', playerId: pid });
  return candidates;
}

describe('QA Monopoly: player-count boundaries and initial state', () => {
  for (let count = 2; count <= 8; count++) {
    it(`initializes a valid ${count}-player game`, () => {
      const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
      const state = MonopolyEngine.getInitialState(ids, new DeterministicRNG([0.2, 0.8, 0.4]));
      checkInvariants(state, ids.map(String));
      expect(state.status).toBe('LOBBY');
      expect(state.players).toHaveLength(count);
      expect(state.players.every(p => p.money === 1500 && p.position === 0 && p.status === 'ACTIVE')).toBe(true);
      expect(state.currentPlayerIndex).toBe(0);
      expect(state.bankMoney).toBe(Infinity);
      expect(state.chanceDeck).toHaveLength(16);
      expect(state.chestDeck).toHaveLength(16);
    });
  }

  it.each([0, 1, 9, 12, -1])('rejects %i players', (count) => {
    const ids = Array.from({ length: Math.max(0, count) }, (_, i) => playerId(`p${i}`));
    expect(() => MonopolyEngine.getInitialState(ids, new DeterministicRNG([0.5]))).toThrow(
      'Monopoly requires 2 to 8 players.'
    );
  });
});

describe('QA Monopoly: determinism, immutability and malformed actions', () => {
  it('is deterministic for identical RNG sequences and varies with RNG', () => {
    const ids: PlayerId[] = [playerId('a'), playerId('b'), playerId('c')];
    const a = MonopolyEngine.getInitialState(ids, mulberry32(7));
    const b = MonopolyEngine.getInitialState(ids, mulberry32(7));
    const c = MonopolyEngine.getInitialState(ids, mulberry32(8));
    expect(a).toEqual(b);
    expect(a.chanceDeck).not.toEqual(c.chanceDeck);
    expect(a.players).toEqual(b.players);
  });

  it('replays the same action sequence deterministically', () => {
    const ids = [playerId('p1'), playerId('p2')];
    const run = (seed: number) => {
      let state = MonopolyEngine.getInitialState(ids, mulberry32(seed));
      const rng = mulberry32(seed + 1000);
      const trace: IMonopolyState[] = [];
      for (let step = 0; step < 150 && state.status !== 'FINISHED'; step++) {
        const legal = candidatesFor(state).filter(a => MonopolyEngine.isValidAction(state, a));
        if (legal.length === 0) break;
        const action = legal[Math.floor(rng.next() * legal.length)]!;
        const res = MonopolyEngine.reduce(state, action, rng);
        if (!res.success) break;
        state = res.data.nextState;
        trace.push(state);
      }
      return trace;
    };
    expect(run(123)).toEqual(run(123));
  });

  it('never mutates deeply frozen input state and never leaks references', () => {
    const ids = [playerId('p1'), playerId('p2')];
    let state = MonopolyEngine.getInitialState(ids, mulberry32(42));
    const snapshot = JSON.stringify(state);
    const frozen = deepFreeze(structuredClone(state));
    let next = frozen;
    for (const action of [
      { type: 'ROLL_DICE', playerId: ids[0]! } as MonopolyAction,
      { type: 'END_TURN', playerId: ids[0]! } as MonopolyAction
    ]) {
      const res = MonopolyEngine.reduce(next, action, mulberry32(9));
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.nextState).not.toBe(next);
        next = res.data.nextState;
      }
    }
    expect(JSON.stringify(frozen)).toBe(snapshot);
    expect(JSON.stringify(state)).toBe(snapshot);
    // Input RNG determinism means the original state's clone path is untouched.
    const fresh = MonopolyEngine.getInitialState(ids, mulberry32(42));
    const res = MonopolyEngine.reduce(fresh, { type: 'ROLL_DICE', playerId: ids[0]! }, mulberry32(9));
    expect(res.success).toBe(true);
    if (res.success) expect(res.data.nextState).not.toBe(fresh);
  });

  it('rejects malformed and prototype-polluting action objects without throwing', () => {
    const state = MonopolyEngine.getInitialState([playerId('p1'), playerId('p2')], mulberry32(1));
    // The typed API only accepts MonopolyAction objects; null/undefined are
    // out-of-contract and rejected by callers (server Zod schema). Malformed
    // action objects must be handled gracefully without throwing.
    const malformed: unknown[] = [
      {},
      { type: 'ROLL_DICE' },
      { type: 'ROLL_DICE', playerId: 'ghost' },
      { type: '__proto__', playerId: 'p1' },
      { type: 'constructor', playerId: 'p1' },
      { type: 'PROPOSE_TRADE', playerId: 'p1', toPlayerId: 'p2', offeredProperties: [], requestedProperties: [], offeredMoney: -1, requestedMoney: 0 },
      { type: 'MORTGAGE_PROPERTY', playerId: 'p1', propertyId: '__proto__' },
      { type: 'BUY_HOUSE', playerId: 'p1', propertyId: 'toString' }
    ];
    for (const action of malformed) {
      expect(() => MonopolyEngine.isValidAction(state, action as MonopolyAction)).not.toThrow();
      expect(MonopolyEngine.isValidAction(state, action as MonopolyAction)).toBe(false);
      const res = MonopolyEngine.reduce(state, action as MonopolyAction, mulberry32(2));
      expect(res.success).toBe(false);
    }
  });

  it('gates ROLL_DICE and END_TURN legality on whether the active player has rolled', () => {
    const ids = [playerId('p1'), playerId('p2')];
    const state = MonopolyEngine.getInitialState(ids, mulberry32(5));
    expect(MonopolyEngine.isValidAction(state, { type: 'ROLL_DICE', playerId: ids[0]! })).toBe(true);
    expect(MonopolyEngine.isValidAction(state, { type: 'END_TURN', playerId: ids[0]! })).toBe(false);
    const roll = MonopolyEngine.reduce(
      state,
      { type: 'ROLL_DICE', playerId: ids[0]! },
      new DeterministicRNG([0.1, 0.4])
    );
    expect(roll.success).toBe(true);
    if (roll.success) {
      const next = roll.data.nextState;
      const active = next.players[next.currentPlayerIndex]!;
      expect(MonopolyEngine.isValidAction(next, { type: 'ROLL_DICE', playerId: active.id })).toBe(!active.hasRolled);
      expect(MonopolyEngine.isValidAction(next, { type: 'END_TURN', playerId: active.id })).toBe(active.hasRolled);
    }
  });

  it('stops accepting normal actions after FINISHED but allows RESTART_GAME', () => {
    const ids = [playerId('p1'), playerId('p2')];
    const finished: IMonopolyState = {
      ...MonopolyEngine.getInitialState(ids, mulberry32(3)),
      status: 'FINISHED'
    };
    expect(MonopolyEngine.isValidAction(finished, { type: 'ROLL_DICE', playerId: ids[0]! })).toBe(false);
    expect(MonopolyEngine.isValidAction(finished, { type: 'RESTART_GAME', playerId: ids[0]! })).toBe(true);
    const res = MonopolyEngine.reduce(finished, { type: 'RESTART_GAME', playerId: ids[0]! }, mulberry32(4));
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.nextState.status).toBe('LOBBY');
      expect(res.data.events).toContainEqual({ type: 'GAME_RESTARTED' });
    }
    expect(MonopolyEngine.isValidAction(finished, { type: 'RESTART_GAME', playerId: playerId('intruder') })).toBe(false);
  });
});

describe('QA Monopoly: randomized legal-action walk invariants', () => {
  it.each([2, 4, 8])('maintains invariants across 400 randomized turns with %i players', (count) => {
    const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
    const rng = mulberry32(1000 + count);
    let state = MonopolyEngine.getInitialState(ids, mulberry32(2000 + count));
    let accepted = 0;
    let finished = false;
    for (let step = 0; step < 400; step++) {
      checkInvariants(state, ids);
      if (state.status === 'FINISHED') {
        finished = true;
        break;
      }
      const legal = candidatesFor(state).filter(a => MonopolyEngine.isValidAction(state, a));
      expect(legal.length).toBeGreaterThan(0);
      const action = legal[Math.floor(rng.next() * legal.length)]!;
      const res = MonopolyEngine.reduce(state, action, rng);
      if (!res.success) {
        // A valid action must always reduce successfully.
        throw new Error(`Valid action rejected: ${action.type} -> ${res.error}`);
      }
      accepted++;
      state = res.data.nextState;
    }
    expect(accepted).toBeGreaterThan(20);
    expect(finished || state.status === 'IN_PROGRESS' || state.status === 'LOBBY').toBe(true);
  });

  it('reaches a completed bot-like game when always buying and ending turns', () => {
    // Deterministic no-doubles RNG (1,3) keeps turns simple; never double-rolls.
    const rng = new DeterministicRNG([0.1, 0.4]);
    const ids = [playerId('p1'), playerId('p2')];
    let state = MonopolyEngine.getInitialState(ids, rng);
    let steps = 0;
    while (state.status !== 'FINISHED' && steps < 5000) {
      const p = state.players[state.currentPlayerIndex]!;
      const space = BOARD_SPACES[p.position]!;
      let action: MonopolyAction;
      if (p.debt) {
        action = { type: 'DECLARE_BANKRUPTCY', playerId: p.id };
      } else if (!p.hasRolled) {
        action = { type: 'ROLL_DICE', playerId: p.id };
      } else {
        const buy = { type: 'BUY_PROPERTY', playerId: p.id } as MonopolyAction;
        if (!MonopolyEngine.isValidAction(state, buy) || space.type !== 'PROPERTY' || !space.price) {
          action = { type: 'END_TURN', playerId: p.id };
        } else {
          action = buy;
        }
      }
      if (!MonopolyEngine.isValidAction(state, action)) {
        action = { type: 'FORCE_END_TURN', playerId: p.id };
      }
      const res = MonopolyEngine.reduce(state, action, rng);
      expect(res.success).toBe(true);
      if (!res.success) break;
      state = res.data.nextState;
      steps++;
      checkInvariants(state, ['p1', 'p2']);
    }
    expect(steps).toBeLessThan(5000);
    expect(state.status).toBe('FINISHED');
    expect(state.players.filter(p => p.status === 'ACTIVE')).toHaveLength(1);
  });
});

describe('QA Monopoly: hidden-information projection', () => {
  it('masks both deck orders for every player without altering the authoritative state', () => {
    const ids = [playerId('p1'), playerId('p2')];
    const state = MonopolyEngine.getInitialState(ids, mulberry32(77));
    const before = structuredClone(state);
    const proj1 = MonopolyEngine.getStateForPlayer!(
      deepFreeze(structuredClone(state)),
      ids[0]!
    );
    const proj2 = MonopolyEngine.getStateForPlayer!(state, ids[1]!);
    expect(proj1).toEqual(proj2);
    expect(proj1.chanceDeck).toHaveLength(state.chanceDeck.length);
    expect(proj1.chestDeck).toHaveLength(state.chestDeck.length);
    expect(proj1.chanceDeck.every(c => c === 'HIDDEN')).toBe(true);
    expect(proj1.chestDeck.every(c => c === 'HIDDEN')).toBe(true);
    expect(state.chanceDeck.some(c => c !== 'HIDDEN')).toBe(true);
    expect(state.chestDeck.some(c => c !== 'HIDDEN')).toBe(true);
    expect(state).toEqual(before);
    expect(MonopolyEngine.hasSharedProjection).toBe(true);
  });

  it('scrubs deck contents in the spectator projection as well', () => {
    const state = MonopolyEngine.getInitialState([playerId('p1'), playerId('p2')], mulberry32(5));
    const spectator = MonopolyEngine.getStateForPlayer!(state, playerId('__spectator__'));
    expect(spectator.chanceDeck.every(c => c === 'HIDDEN')).toBe(true);
    expect(spectator.chestDeck.every(c => c === 'HIDDEN')).toBe(true);
    // Everything else remains visible.
    expect(spectator.players).toEqual(state.players);
    expect(spectator.status).toBe(state.status);
  });
});
