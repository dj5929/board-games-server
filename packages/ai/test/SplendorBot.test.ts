import { describe, expect, it } from 'vitest';
import { playerId, type IRandomProvider } from '@packages/engine-core';
import { SplendorEngine } from '@packages/splendor-engine';
import { SplendorBot } from '../src';

function makeRng(seed = 42): IRandomProvider {
  let s = seed >>> 0;
  return {
    next() {
      s += 0x6d2b79f5;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

describe('SplendorBot', () => {
  it('completes a full 3-bot Splendor game cleanly to FINISHED', () => {
    const rng = makeRng(12345);
    const bot = new SplendorBot();
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    let state = SplendorEngine.getInitialState(ids, rng);

    let turns = 0;
    while (state.status === 'IN_PROGRESS' && turns < 300) {
      const active = state.activePlayerId!;
      const action = bot.decide(state, active, SplendorEngine);
      expect(SplendorEngine.isValidAction(state, action)).toBe(true);
      const res = SplendorEngine.reduce(state, action, rng);
      expect(res.success).toBe(true);
      if (!res.success) break;
      state = res.data.nextState;
      turns++;
    }

    expect(state.status).toBe('FINISHED');
    expect(state.winners.length).toBeGreaterThanOrEqual(1);
    expect(Math.max(...state.players.map(p => p.points))).toBeGreaterThanOrEqual(15);
  });
});
