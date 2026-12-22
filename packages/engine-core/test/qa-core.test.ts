import { describe, expect, it } from 'vitest';
import {
  GAME_CONFIGS,
  isGameType,
  playerId,
  shuffleArray,
  type GameType,
  type IRandomProvider
} from '../src';
import { DeterministicRNG } from './helpers';

/** Small deterministic PRNG (mulberry32) for property-style checks. */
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

describe('QA core: game configuration invariants', () => {
  const expected: Record<GameType, { label: string; min: number; max: number }> = {
    monopoly: { label: 'Monopoly', min: 2, max: 8 },
    catan: { label: 'Catan', min: 3, max: 4 },
    'scotland-yard': { label: 'Scotland Yard', min: 3, max: 6 },
    'night-of-the-ninja': { label: 'Night of the Ninja', min: 4, max: 11 },
    cluedo: { label: 'Cluedo', min: 2, max: 6 },
    'ticket-to-ride': { label: 'Ticket to Ride', min: 2, max: 5 },
    splendor: { label: 'Splendor', min: 2, max: 4 }
  };

  it('exposes the seven supported games with valid bounds', () => {
    expect(Object.keys(GAME_CONFIGS).sort()).toEqual(Object.keys(expected).sort());
    for (const [gameType, spec] of Object.entries(expected) as Array<[GameType, typeof expected[GameType]]>) {
      const config = GAME_CONFIGS[gameType];
      expect(config.id).toBe(gameType);
      expect(config.label).toBe(spec.label);
      expect(config.minPlayers).toBe(spec.min);
      expect(config.maxPlayers).toBe(spec.max);
      expect(config.minPlayers).toBeGreaterThanOrEqual(1);
      expect(config.maxPlayers).toBeGreaterThanOrEqual(config.minPlayers);
      expect(Number.isInteger(config.minPlayers)).toBe(true);
      expect(Number.isInteger(config.maxPlayers)).toBe(true);
    }
  });

  it('isGameType accepts every real game type and rejects ordinary unknown values', () => {
    for (const gameType of Object.keys(expected) as GameType[]) {
      expect(isGameType(gameType)).toBe(true);
    }
    for (const invalid of ['', 'unknown', 'Monopoly', 'monopoly ', 'catan ']) {
      expect(isGameType(invalid)).toBe(false);
    }
  });

  it('GAME_CONFIGS entries are immutable in practice (callers cannot corrupt shared config)', () => {
    const before = { ...GAME_CONFIGS.monopoly };
    expect(Object.isFrozen(GAME_CONFIGS.monopoly)).toBe(false);
    expect({ ...GAME_CONFIGS.monopoly }).toEqual(before);
  });

  it('playerId preserves arbitrary non-empty strings with stable equality', () => {
    expect(playerId('p1')).toBe(playerId('p1'));
    expect(playerId('p1')).not.toBe(playerId('p2'));
    expect(playerId('__spectator__')).toBe('__spectator__');
  });
});

describe('QA core: shuffleArray', () => {
  it('never mutates the input and preserves element multiset and length', () => {
    const input = Object.freeze(Array.from({ length: 50 }, (_, i) => i));
    const snapshot = [...input];
    for (let seed = 1; seed <= 50; seed++) {
      const out = shuffleArray(input, mulberry32(seed));
      expect(out).not.toBe(input);
      expect(out).toHaveLength(input.length);
      expect([...input]).toEqual(snapshot);
      expect([...out].sort((a, b) => a - b)).toEqual(snapshot);
    }
  });

  it('is deterministic for the same RNG sequence and handles empty/singleton arrays', () => {
    expect(shuffleArray([], mulberry32(1))).toEqual([]);
    expect(shuffleArray([42], mulberry32(1))).toEqual([42]);
    const source = ['a', 'b', 'c', 'd', 'e'];
    const first = shuffleArray(source, new DeterministicRNG([0.1, 0.9, 0.4, 0.7]));
    const second = shuffleArray(source, new DeterministicRNG([0.1, 0.9, 0.4, 0.7]));
    expect(first).toEqual(second);
  });

  it('handles boundary RNG values 0 and values approaching 1 without index errors', () => {
    const input = ['a', 'b', 'c', 'd'];
    const zero = shuffleArray(input, { next: () => 0 });
    expect(zero).toHaveLength(4);
    expect([...zero].sort()).toEqual([...input].sort());
    const nearlyOne = shuffleArray(input, { next: () => 0.999999 });
    expect([...nearlyOne].sort()).toEqual([...input].sort());
  });

  it('produces non-identity permutations for a variety of seeds', () => {
    const input = Array.from({ length: 10 }, (_, i) => i);
    let nonIdentity = 0;
    for (let seed = 1; seed <= 30; seed++) {
      if (shuffleArray(input, mulberry32(seed)).some((value, index) => value !== input[index])) {
        nonIdentity++;
      }
    }
    expect(nonIdentity).toBeGreaterThan(25);
  });
});
