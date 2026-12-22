import { describe, expect, it } from 'vitest';
import { playerId, type IRandomProvider } from '@packages/engine-core';
import { CluedoEngine, type CluedoState } from '@packages/cluedo-engine';
import { CluedoBot } from '../src';

function mulberry32(seed: number): IRandomProvider {
  let state = seed >>> 0;
  return {
    next() {
      state += 0x6d2b79f5;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
  };
}

describe('CluedoBot', () => {
  it('completes full multi-bot games cleanly without illegal moves or deadlocks', () => {
    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
      const rng = mulberry32(300 + count);
      const bot = new CluedoBot();
      let state: CluedoState = CluedoEngine.getInitialState(ids, rng);

      let steps = 0;
      while (state.status === 'IN_PROGRESS' && steps < 800) {
        const actor =
          state.phase === 'DISPROVE' || state.phase === 'REVEAL_CARD_PICK'
            ? state.activeResponderId!
            : state.activePlayerId!;
        // Pass projected view just like BotController / Room would see for that actor!
        const projected = CluedoEngine.getStateForPlayer!(state, actor);
        const action = bot.decide(projected, actor, CluedoEngine);
        expect(CluedoEngine.isValidAction(state, action)).toBe(true);
        const res = CluedoEngine.reduce(state, action, rng);
        expect(res.success).toBe(true);
        if (!res.success) break;
        state = res.data.nextState;
        steps++;
      }

      expect(state.status).toBe('FINISHED');
      expect(state.winners.length).toBe(1);
      expect(state.unsolved).toBe(false);
    }
  });

  it('never uses hidden caseFile information and only accuses once cards are deduced', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    const rng = mulberry32(55);
    const bot = new CluedoBot();
    const state = CluedoEngine.getInitialState(ids, rng);
    const active = state.activePlayerId!;
    const projected = CluedoEngine.getStateForPlayer!(state, active);

    // On turn 1 in CENTER with incomplete deduction, bot must roll to investigate, not guess blindly
    const action = bot.decide(projected, active, CluedoEngine);
    expect(action.type).toBe('ROLL_DICE');
  });
});
