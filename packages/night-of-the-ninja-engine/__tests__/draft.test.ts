import { describe, it, expect } from 'vitest';
import { playerId } from '@packages/engine-core';
import { DeterministicRNG } from '../../engine-core/test/helpers';
import { NightOfTheNinjaEngine } from '../src';

describe('Night of the Ninja — Ninja Draft', () => {
  it('completes Pass 1 (pass left) and Pass 2 (discard last to center) into NIGHT_DECLARE', () => {
    const rng = new DeterministicRNG([0.3, 0.6, 0.9]);
    const ids = ['p1', 'p2', 'p3', 'p4'].map(playerId);
    let state = NightOfTheNinjaEngine.getInitialState(ids, rng);

    const initialHands = state.players.map(p => p.hand.map(c => c.id));

    // Pass 1: each player picks their first card
    for (let i = 0; i < 4; i++) {
      const pid = ids[i]!;
      const chosen = initialHands[i]![0]!;
      const res = NightOfTheNinjaEngine.reduce(state, { type: 'DRAFT_PICK', playerId: pid, cardId: chosen }, rng);
      expect(res.success).toBe(true);
      if (!res.success) return;
      state = res.data.nextState;

      // Reject duplicate pick by same player in same pass
      expect(NightOfTheNinjaEngine.isValidAction(state, { type: 'DRAFT_PICK', playerId: pid, cardId: initialHands[i]![1]! })).toBe(false);
    }

    expect(state.phase).toBe('DRAFT_PASS_2');
    expect(state.pendingPlayers).toEqual(ids);

    // Player i should now have kept initialHands[i][0] + received 2 cards from player (i - 1 + 4) % 4
    for (let i = 0; i < 4; i++) {
      const prevIdx = (i + 3) % 4;
      const expectedOffered = [initialHands[prevIdx]![1]!, initialHands[prevIdx]![2]!];
      const playerHandIds = state.players[i]!.hand.map(c => c.id);
      expect(playerHandIds).toHaveLength(3);
      expect(playerHandIds).toContain(initialHands[i]![0]!);
      expect(playerHandIds).toContain(expectedOffered[0]);
      expect(playerHandIds).toContain(expectedOffered[1]);
    }

    // Pass 2: each player picks the first offered card (index 1 of current hand); index 2 goes to discardPile
    const expectedDiscards: string[] = [];
    for (let i = 0; i < 4; i++) {
      const pid = ids[i]!;
      const prevIdx = (i + 3) % 4;
      const chosen = initialHands[prevIdx]![1]!;
      expectedDiscards.push(initialHands[prevIdx]![2]!);

      const res = NightOfTheNinjaEngine.reduce(state, { type: 'DRAFT_PICK', playerId: pid, cardId: chosen }, rng);
      expect(res.success).toBe(true);
      if (!res.success) return;
      state = res.data.nextState;
    }

    expect(state.phase).toBe('NIGHT_DECLARE');
    expect(state.nightStep).toBe('SPY');
    expect(state.pendingPlayers).toEqual(ids);
    expect(state.discardCount).toBe(4);
    expect(state.discardPile.map(c => c.id).sort()).toEqual(expectedDiscards.sort());
    for (const p of state.players) {
      expect(p.hand).toHaveLength(2);
      expect(p.handCount).toBe(2);
    }
  });
});
