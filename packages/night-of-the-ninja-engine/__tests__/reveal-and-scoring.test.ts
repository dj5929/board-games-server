import { describe, it, expect } from 'vitest';
import { playerId } from '@packages/engine-core';
import { DeterministicRNG } from '../../engine-core/test/helpers';
import {
  ALL_HOUSE_CARDS,
  ALL_NINJA_CARDS,
  NightOfTheNinjaEngine,
  type NightOfTheNinjaAction,
  type NightOfTheNinjaState,
  type NightPhaseName
} from '../src';

function card(id: string) {
  return ALL_NINJA_CARDS.find(c => c.id === id)!;
}

function house(id: string) {
  return ALL_HOUSE_CARDS.find(c => c.id === id)!;
}

function mustReduce(
  state: NightOfTheNinjaState,
  action: NightOfTheNinjaAction,
  rng: DeterministicRNG
): NightOfTheNinjaState {
  const res = NightOfTheNinjaEngine.reduce(state, action, rng);
  if (!res.success) throw new Error(res.error);
  return res.data.nextState;
}

function setupShinobiState(
  houses: Record<string, string>,
  hands: Record<string, string[]>,
  options: { nightStep?: NightPhaseName; honorTokens?: Record<string, (2 | 3 | 4)[]> } = {}
): NightOfTheNinjaState {
  const ids = Object.keys(hands).map(playerId);
  const base = NightOfTheNinjaEngine.getInitialState(ids, new DeterministicRNG([0.4]));
  return {
    ...base,
    phase: 'NIGHT_DECLARE',
    nightStep: options.nightStep ?? 'SHINOBI',
    pendingPlayers: ids,
    activePlayerId: null,
    players: base.players.map(p => ({
      ...p,
      houseCard: house(houses[p.id]!),
      hand: (hands[p.id] ?? []).map(card),
      handCount: (hands[p.id] ?? []).length,
      honorTokens: options.honorTokens?.[p.id] ?? [],
      honorTokenCount: (options.honorTokens?.[p.id] ?? []).length
    }))
  };
}

describe('Night of the Ninja — Reactions, House Reveal, Projections & Lifecycle', () => {
  it('always enters REACT_WINDOW on Blind Assassin / Shinobi kill and handles Mirror Monk & Martyr', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    const p3 = playerId('p3');
    const p4 = playerId('p4');
    const rng = new DeterministicRNG([0.2]);

    // p1 uses Blind Assassin 1 on p2 (Mirror Monk), p3 uses Blind Assassin 2 on p4 (Martyr)
    let state = setupShinobiState(
      { p1: 'lotus-1', p2: 'crane-1', p3: 'lotus-2', p4: 'crane-2' },
      {
        p1: ['blind-assassin-1', 'spy-1'],
        p2: ['react-mirror-monk', 'spy-2'],
        p3: ['blind-assassin-2', 'spy-3'],
        p4: ['react-martyr', 'spy-4']
      },
      { nightStep: 'BLIND_ASSASSIN' }
    );

    for (const [pid, cids] of [[p1, ['blind-assassin-1']], [p2, []], [p3, ['blind-assassin-2']], [p4, []]] as const) {
      state = mustReduce(
        state,
        { type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: cids.map(id => card(id).id) },
        rng
      );
    }

    // p1 targets p2 -> REACT_WINDOW for p2
    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'SELECT_TARGET', targetId: p2 } },
      rng
    );
    expect(state.phase).toBe('REACT_WINDOW');
    expect(state.activePlayerId).toBe(p2);

    // p2 plays Mirror Monk -> p1 dies instead, p2 lives!
    state = mustReduce(
      state,
      { type: 'PLAY_REACT', playerId: p2, cardId: card('react-mirror-monk').id },
      rng
    );
    expect(state.players[0]!.isAlive).toBe(false);
    expect(state.players[1]!.isAlive).toBe(true);

    // p3 targets p4 -> REACT_WINDOW for p4
    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p3, payload: { subType: 'SELECT_TARGET', targetId: p4 } },
      rng
    );
    expect(state.phase).toBe('REACT_WINDOW');
    expect(state.activePlayerId).toBe(p4);

    // p4 plays Martyr -> p4 dies AND draws 1 Honor token
    state = mustReduce(
      state,
      { type: 'PLAY_REACT', playerId: p4, cardId: card('react-martyr').id },
      rng
    );
    expect(state.players[3]!.isAlive).toBe(false);
    expect(state.players[3]!.honorTokenCount).toBe(1);
  });

  it('prompts REACT_WINDOW even when target has no React card (anti-leak) and allows PASS_REACT', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    const p3 = playerId('p3');
    const p4 = playerId('p4');
    const rng = new DeterministicRNG([0.2]);

    let state = setupShinobiState(
      { p1: 'lotus-1', p2: 'crane-1', p3: 'lotus-2', p4: 'crane-2' },
      { p1: ['shinobi-1'], p2: ['spy-1'], p3: ['spy-2'], p4: ['spy-3'] },
      { nightStep: 'SHINOBI' }
    );

    for (const [pid, cids] of [[p1, ['shinobi-1']], [p2, []], [p3, []], [p4, []]] as const) {
      state = mustReduce(
        state,
        { type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: cids.map(id => card(id).id) },
        rng
      );
    }

    // Shinobi peeks target House then chooses kill: true -> enters REACT_WINDOW for p2
    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'SELECT_TARGET', targetId: p2 } },
      rng
    );
    expect(state.currentResolution?.kind).toBe('SHINOBI_DECIDE');
    expect(state.privateKnowledge[p1]!.knownHouses[p2]!.id).toBe('crane-1');

    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'SHINOBI_DECIDE', kill: true } },
      rng
    );

    expect(state.phase).toBe('REACT_WINDOW');
    expect(state.activePlayerId).toBe(p2);

    state = mustReduce(state, { type: 'PASS_REACT', playerId: p2 }, rng);
    expect(state.players[1]!.isAlive).toBe(false);
    expect(state.phase).toBe('ROUND_SUMMARY');
    // Lotus [1] vs Crane [2] -> Lotus wins; all Lotus members (p1, p3) gain 1 Honor token!
    expect(state.lastRoundSummary!.winningHouse).toBe('LOTUS');
    expect(state.players[0]!.honorTokenCount).toBe(1);
    expect(state.players[2]!.honorTokenCount).toBe(1);
    expect(state.players[1]!.honorTokenCount).toBe(0);
    expect(state.players[3]!.honorTokenCount).toBe(0);
  });

  it('handles Mastermind (House vs Ronin), House tie-breakers, total ties, and 10-point victory', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    const p3 = playerId('p3');
    const p4 = playerId('p4');
    const p5 = playerId('p5');
    const rng = new DeterministicRNG([0.2]);

    // 5-player game where Ronin holds Mastermind and survives -> no House wins, Ronin still draws 1 Honor token
    let state = setupShinobiState(
      { p1: 'lotus-1', p2: 'crane-1', p3: 'lotus-2', p4: 'crane-2', p5: 'ronin-x' },
      { p1: [], p2: [], p3: [], p4: [], p5: ['reveal-mastermind'] },
      { nightStep: 'SHINOBI', honorTokens: { p5: [4, 4] } }
    );

    for (const pid of [p1, p2, p3, p4, p5]) {
      state = mustReduce(
        state,
        { type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: [] },
        rng
      );
    }

    expect(state.lastRoundSummary!.winningHouse).toBe('NONE');
    expect(state.lastRoundSummary!.mastermindWinnerId).toBe(p5);
    expect(state.lastRoundSummary!.roninSurvived).toBe(true);
    expect(state.players[4]!.honorTokenCount).toBe(3); // 4+4 + drawn token (>=2) => >= 10 -> FINISHED!
    expect(state.status).toBe('FINISHED');
    expect(state.winners).toEqual([p5]);
  });

  it('awards Honor tokens to surviving players only on a total House tie', () => {
    const p3 = playerId('p3');
    const p4 = playerId('p4');
    const rng = new DeterministicRNG([0.2]);

    let state = setupShinobiState(
      { p1: 'lotus-1', p2: 'crane-1', p3: 'lotus-2', p4: 'crane-2' },
      { p1: [], p2: [], p3: [], p4: [] },
      { nightStep: 'SHINOBI' }
    );
    // Kill p1 and p2 so Lotus has [2] and Crane has [2] -> exact tie!
    state = {
      ...state,
      pendingPlayers: [p3, p4],
      players: state.players.map((p, i) => (i < 2 ? { ...p, isAlive: false } : p))
    };

    for (const pid of [p3, p4]) {
      state = mustReduce(
        state,
        { type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: [] },
        rng
      );
    }

    expect(state.phase).toBe('ROUND_SUMMARY');
    expect(state.lastRoundSummary!.winningHouse).toBe('TIE');
    expect(state.lastRoundSummary!.totalTie).toBe(true);
    expect(state.players[0]!.honorTokenCount).toBe(0);
    expect(state.players[1]!.honorTokenCount).toBe(0);
    expect(state.players[2]!.honorTokenCount).toBe(1);
    expect(state.players[3]!.honorTokenCount).toBe(1);
  });

  it('awards tokens to dead winning-House members, breaks ties by next rank, replenishes empty pool, and advances NEXT_ROUND', () => {
    const p2 = playerId('p2');
    const p3 = playerId('p3');
    const p4 = playerId('p4');
    const rng = new DeterministicRNG([0.2]);

    // p1 (lotus-1) is dead, p3 (lotus-2) & p4 (lotus-3) survive vs p2 (crane-2) -> Lotus [2,3] beats Crane [2].
    let state = setupShinobiState(
      { p1: 'lotus-1', p2: 'crane-2', p3: 'lotus-2', p4: 'lotus-3' },
      { p1: [], p2: [], p3: [], p4: [] },
      { nightStep: 'SHINOBI' }
    );
    state = {
      ...state,
      pendingPlayers: [p2, p3, p4],
      honorTokenPool: [2], // Only 1 token left -> forces replenishment on 2nd & 3rd draws
      honorTokenPoolCount: 1,
      players: state.players.map((p, i) => (i === 0 ? { ...p, isAlive: false } : p))
    };

    for (const pid of [p2, p3, p4]) {
      state = mustReduce(
        state,
        { type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: [] },
        rng
      );
    }

    expect(state.phase).toBe('ROUND_SUMMARY');
    expect(state.lastRoundSummary!.winningHouse).toBe('LOTUS');
    expect(state.players[0]!.honorTokenCount).toBe(1);
    expect(state.players[1]!.honorTokenCount).toBe(0);
    expect(state.players[2]!.honorTokenCount).toBe(1);
    expect(state.players[3]!.honorTokenCount).toBe(1);

    const round2Mid = mustReduce(state, { type: 'NEXT_ROUND', playerId: p2 }, rng);
    expect(round2Mid.phase).toBe('ROUND_SUMMARY');
    expect(round2Mid.pendingPlayers).toEqual([playerId('p1'), p3, p4]);
    expect(
      NightOfTheNinjaEngine.isValidAction(round2Mid, { type: 'NEXT_ROUND', playerId: p2 })
    ).toBe(false);

    // Remaining players confirm (including FORCE_TIMEOUT_STEP on the last one) -> Round 2 starts
    let round2 = mustReduce(round2Mid, { type: 'NEXT_ROUND', playerId: playerId('p1') }, rng);
    round2 = mustReduce(round2, { type: 'NEXT_ROUND', playerId: p3 }, rng);
    round2 = mustReduce(round2, { type: 'FORCE_TIMEOUT_STEP', playerId: p4 }, rng);
    expect(round2.roundNumber).toBe(2);
    expect(round2.phase).toBe('DRAFT_PASS_1');
    expect(round2.players.every(p => p.isAlive && p.hand.length === 3 && !p.houseRevealed)).toBe(true);
    expect(round2.players[0]!.honorTokenCount).toBe(1);
  });

  it('handles Mastermind held by surviving Ronin (non-final round), eliminated Ronin, and House override', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    const p3 = playerId('p3');
    const p4 = playerId('p4');
    const p5 = playerId('p5');
    const rng = new DeterministicRNG([0.2]);

    // 1. Ronin holds Mastermind and survives in round 1 (not >=10 pts yet) -> no House wins, only Ronin gets a token
    let roninState = setupShinobiState(
      { p1: 'lotus-1', p2: 'crane-1', p3: 'lotus-2', p4: 'crane-2', p5: 'ronin-x' },
      { p1: [], p2: [], p3: [], p4: [], p5: ['reveal-mastermind'] },
      { nightStep: 'SHINOBI' }
    );
    for (const pid of [p1, p2, p3, p4, p5]) {
      roninState = mustReduce(roninState, { type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: [] }, rng);
    }
    expect(roninState.phase).toBe('ROUND_SUMMARY');
    expect(roninState.pendingPlayers).toEqual([p1, p2, p3, p4, p5]);
    expect(roninState.lastRoundSummary!.winningHouse).toBe('NONE');
    expect(roninState.lastRoundSummary!.mastermindWinnerId).toBe(p5);
    expect(roninState.lastRoundSummary!.roninSurvived).toBe(true);
    expect(roninState.players[0]!.honorTokenCount).toBe(0);
    expect(roninState.players[1]!.honorTokenCount).toBe(0);
    expect(roninState.players[4]!.honorTokenCount).toBe(1);

    // RESTART_GAME still works immediately during partial ROUND_SUMMARY ready-check
    const partialReady = mustReduce(roninState, { type: 'NEXT_ROUND', playerId: p1 }, rng);
    expect(partialReady.pendingPlayers).toEqual([p2, p3, p4, p5]);
    const restarted = mustReduce(partialReady, { type: 'RESTART_GAME', playerId: p3 }, rng);
    expect(restarted.roundNumber).toBe(1);
    expect(restarted.phase).toBe('DRAFT_PASS_1');

    // 2. Eliminated Ronin holding Mastermind does NOT trigger Mastermind
    let deadRoninState = setupShinobiState(
      { p1: 'lotus-1', p2: 'crane-2', p3: 'lotus-2', p4: 'crane-1', p5: 'ronin-x' },
      { p1: [], p2: [], p3: [], p4: [], p5: ['reveal-mastermind'] },
      { nightStep: 'SHINOBI' }
    );
    deadRoninState = {
      ...deadRoninState,
      pendingPlayers: [p1, p2, p3, p4],
      players: deadRoninState.players.map(p => (p.id === p5 ? { ...p, isAlive: false } : p))
    };
    for (const pid of [p1, p2, p3, p4]) {
      deadRoninState = mustReduce(deadRoninState, { type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: [] }, rng);
    }
    expect(deadRoninState.lastRoundSummary!.mastermindWinnerId).toBeUndefined();
    expect(deadRoninState.lastRoundSummary!.roninSurvived).toBe(false);
    expect(deadRoninState.lastRoundSummary!.winningHouse).toBe('TIE');

    // 3. Surviving Lotus #5 holding Mastermind overrides Crane #1
    let lotusOverrideState = setupShinobiState(
      { p1: 'lotus-5', p2: 'crane-1', p3: 'lotus-4', p4: 'crane-2' },
      { p1: ['reveal-mastermind'], p2: [], p3: [], p4: [] },
      { nightStep: 'SHINOBI' }
    );
    lotusOverrideState = {
      ...lotusOverrideState,
      pendingPlayers: [p1, p2, p4],
      players: lotusOverrideState.players.map(p => (p.id === p3 ? { ...p, isAlive: false } : p))
    };
    for (const pid of [p1, p2, p4]) {
      lotusOverrideState = mustReduce(
        lotusOverrideState,
        { type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: [] },
        rng
      );
    }
    expect(lotusOverrideState.lastRoundSummary!.winningHouse).toBe('LOTUS');
    expect(lotusOverrideState.lastRoundSummary!.mastermindWinnerId).toBe(p1);
    expect(lotusOverrideState.players[0]!.honorTokenCount).toBe(1);
    expect(lotusOverrideState.players[2]!.honorTokenCount).toBe(1); // Dead Lotus ally still rewarded
    expect(lotusOverrideState.players[1]!.honorTokenCount).toBe(0);
  });

  it('scrubs hidden state cleanly in getStateForPlayer and supports FORCE_TIMEOUT_STEP + RESTART_GAME', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    const p3 = playerId('p3');
    const p4 = playerId('p4');
    const rng = new DeterministicRNG([0.2, 0.7]);
    let state = NightOfTheNinjaEngine.getInitialState([p1, p2, p3, p4], rng);

    const p1View = NightOfTheNinjaEngine.getStateForPlayer!(state, p1);
    const specView = NightOfTheNinjaEngine.getStateForPlayer!(state, playerId('__spectator__'));

    expect(p1View.players[0]!.houseCard).not.toBeNull();
    expect(p1View.players[1]!.houseCard).toBeNull();
    expect(p1View.players[0]!.hand).toHaveLength(3);
    expect(p1View.players[1]!.hand).toHaveLength(0);
    expect(p1View.players[1]!.handCount).toBe(3);
    expect(p1View.honorTokenPool).toHaveLength(0);

    expect(specView.players[0]!.houseCard).toBeNull();
    expect(specView.players[0]!.hand).toHaveLength(0);

    // Timeout auto-completes draft for pending player
    state = mustReduce(state, { type: 'FORCE_TIMEOUT_STEP', playerId: p1 }, rng);
    expect(state.pendingPlayers).not.toContain(p1);

    // Rematch resets round & tokens cleanly
    const restarted = NightOfTheNinjaEngine.reduce(state, { type: 'RESTART_GAME', playerId: p1 }, rng);
    expect(restarted.success).toBe(true);
    if (!restarted.success) return;
    expect(restarted.data.nextState.roundNumber).toBe(1);
    expect(restarted.data.nextState.phase).toBe('DRAFT_PASS_1');
    expect(restarted.data.events.some(e => e.type === 'GAME_RESTARTED')).toBe(true);
  });

  it('resolves FORCE_TIMEOUT_STEP across NIGHT_DECLARE, NIGHT_RESOLVE, REACT_WINDOW, and ROUND_SUMMARY', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    const p3 = playerId('p3');
    const p4 = playerId('p4');
    const rng = new DeterministicRNG([0.2]);

    let state = setupShinobiState(
      { p1: 'lotus-1', p2: 'crane-1', p3: 'lotus-2', p4: 'crane-2' },
      { p1: ['blind-assassin-1'], p2: ['spy-1'], p3: [], p4: [] },
      { nightStep: 'BLIND_ASSASSIN' }
    );

    // Timeout during NIGHT_DECLARE submits empty declaration
    state = mustReduce(state, { type: 'DECLARE_NIGHT_CARDS', playerId: p1, cardIds: [card('blind-assassin-1').id] }, rng);
    state = mustReduce(state, { type: 'FORCE_TIMEOUT_STEP', playerId: p2 }, rng);
    state = mustReduce(state, { type: 'FORCE_TIMEOUT_STEP', playerId: p3 }, rng);
    state = mustReduce(state, { type: 'FORCE_TIMEOUT_STEP', playerId: p4 }, rng);
    expect(state.phase).toBe('NIGHT_RESOLVE');
    expect(state.activePlayerId).toBe(p1);

    // Timeout during NIGHT_RESOLVE picks a safe target -> opens REACT_WINDOW for p2
    state = mustReduce(state, { type: 'FORCE_TIMEOUT_STEP', playerId: p1 }, rng);
    expect(state.phase).toBe('REACT_WINDOW');
    const victim = state.activePlayerId!;

    // Timeout during REACT_WINDOW passes react -> completes SHINOBI / ROUND_SUMMARY
    state = mustReduce(state, { type: 'FORCE_TIMEOUT_STEP', playerId: victim }, rng);
    expect(state.phase).toBe('NIGHT_DECLARE');
    expect(state.nightStep).toBe('SHINOBI');

    for (const pid of state.pendingPlayers) {
      state = mustReduce(state, { type: 'FORCE_TIMEOUT_STEP', playerId: pid }, rng);
    }
    expect(state.phase).toBe('ROUND_SUMMARY');

    // Timeout during ROUND_SUMMARY advances NEXT_ROUND
    for (const pid of [p1, p2, p3, p4]) {
      state = mustReduce(state, { type: 'FORCE_TIMEOUT_STEP', playerId: pid }, rng);
    }
    expect(state.roundNumber).toBe(2);
    expect(state.phase).toBe('DRAFT_PASS_1');
  });
});
