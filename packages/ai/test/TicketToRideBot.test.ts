import { describe, expect, it } from 'vitest';
import { playerId, type IRandomProvider } from '@packages/engine-core';
import { TicketToRideEngine, type TicketToRideState } from '@packages/ticket-to-ride-engine';
import { TicketToRideBot } from '../src';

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

describe('TicketToRideBot', () => {
  it('completes full multi-bot games (2 to 5 players) cleanly without illegal moves or deadlocks', () => {
    for (const count of [2, 3, 4, 5]) {
      const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
      const rng = mulberry32(400 + count);
      const bot = new TicketToRideBot();
      let state: TicketToRideState = TicketToRideEngine.getInitialState(ids, rng);

      let steps = 0;
      while (state.status === 'IN_PROGRESS' && steps < 900) {
        const actor =
          state.phase === 'INITIAL_TICKETS'
            ? state.pendingPlayers[0]!
            : state.activePlayerId!;
        const projected = TicketToRideEngine.getStateForPlayer!(state, actor);
        const action = bot.decide(projected, actor, TicketToRideEngine);
        expect(TicketToRideEngine.isValidAction(state, action)).toBe(true);
        const res = TicketToRideEngine.reduce(state, action, rng);
        expect(res.success).toBe(true);
        if (!res.success) break;
        state = res.data.nextState;
        steps++;
      }

      expect(state.status).toBe('FINISHED');
      expect(state.winners.length).toBeGreaterThanOrEqual(1);
    }
  });
});
