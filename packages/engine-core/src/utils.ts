import type { IRandomProvider } from './types';

/**
 * Mulberry32 deterministic PRNG. Used to derive a per-room replay seed so a
 * room's transitions can be reproduced from `{ initialSeed, actions }`
 * (Architecture Rule 26).
 */
export function createSeededRandom(seed: number): IRandomProvider {
  let state = seed >>> 0;
  return {
    next() {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
  };
}

/**
 * Fisher-Yates shuffle: returns a new shuffled copy of the array.
 * Uses the injected RNG for deterministic testing (Architecture Rule 4).
 */
export function shuffleArray<T>(array: readonly T[], rng: IRandomProvider): T[] {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}
