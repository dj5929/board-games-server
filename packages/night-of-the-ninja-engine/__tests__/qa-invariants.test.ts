import { describe, expect, it } from 'vitest';
import { playerId, type IRandomProvider, type PlayerId } from '@packages/engine-core';
import { DeterministicRNG } from '@packages/engine-core/test/helpers';
import {
  ALL_HOUSE_CARDS,
  ALL_NINJA_CARDS,
  NIGHT_PHASE_ORDER,
  NightOfTheNinjaEngine,
  type HouseCard,
  type NightOfTheNinjaAction,
  type NightOfTheNinjaState,
  type NinjaCard,
  type ResolutionSubStep
} from '../src';

function mulberry32(seed: number): IRandomProvider {
  let state = seed >>> 0;
  return {
    next() {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    }
  };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

const NINJA_BY_ID = new Map<string, NinjaCard>(ALL_NINJA_CARDS.map(c => [c.id as string, c]));
const HOUSE_BY_ID = new Map(ALL_HOUSE_CARDS.map(c => [c.id, c]));
const VALID_PHASES = new Set([
  'DRAFT_PASS_1',
  'DRAFT_PASS_2',
  'NIGHT_DECLARE',
  'NIGHT_RESOLVE',
  'REACT_WINDOW',
  'ROUND_SUMMARY',
  'FINISHED'
]);
const HONOR_VALUES = new Set([2, 3, 4]);

function checkInvariants(state: NightOfTheNinjaState, ids: string[]) {
  expect(['IN_PROGRESS', 'FINISHED']).toContain(state.status);
  expect(VALID_PHASES.has(state.phase)).toBe(true);
  expect(NIGHT_PHASE_ORDER).toContain(state.nightStep);
  expect(state.roundNumber).toBeGreaterThanOrEqual(1);
  expect(Number.isInteger(state.roundNumber)).toBe(true);
  expect(state.players.map(p => p.id)).toEqual(ids);
  expect(new Set(state.pendingPlayers).size).toBe(state.pendingPlayers.length);
  for (const pid of state.pendingPlayers) expect(ids).toContain(pid);
  if (state.activePlayerId !== null) expect(ids).toContain(state.activePlayerId);

  const seenHouseIds = new Set<string>();
  const seenCardZones = new Set<string>();
  let totalHandCards = 0;
  for (const p of state.players) {
    expect(typeof p.isAlive).toBe('boolean');
    expect(typeof p.houseRevealed).toBe('boolean');
    expect(typeof p.knowsOwnHouse).toBe('boolean');
    expect(p.houseCard).not.toBeNull();
    const house = p.houseCard as HouseCard;
    expect(HOUSE_BY_ID.has(house.id)).toBe(true);
    expect(seenHouseIds.has(house.id)).toBe(false);
    seenHouseIds.add(house.id);
    expect(p.handCount).toBe(p.hand.length);
    expect(p.honorTokenCount).toBe(p.honorTokens.length);
    expect(p.revealedCards.every(c => NINJA_BY_ID.has(c.id))).toBe(true);
    const handIds = new Set<string>();
    for (const card of p.hand) {
      expect(NINJA_BY_ID.has(card.id)).toBe(true);
      expect(handIds.has(card.id)).toBe(false);
      handIds.add(card.id);
      expect(seenCardZones.has(card.id)).toBe(false);
      seenCardZones.add(card.id);
      totalHandCards++;
    }
    for (const token of p.honorTokens) {
      expect(token === null || HONOR_VALUES.has(token)).toBe(true);
    }
  }
  expect(totalHandCards).toBeGreaterThanOrEqual(0);

  expect(state.discardCount).toBe(state.discardPile.length);
  for (const card of state.discardPile) {
    expect(NINJA_BY_ID.has(card.id)).toBe(true);
    expect(seenCardZones.has(card.id)).toBe(false);
    seenCardZones.add(card.id);
  }
  expect(state.honorTokenPoolCount).toBe(state.honorTokenPool.length);
  expect(state.honorTokenPool.every(v => HONOR_VALUES.has(v))).toBe(true);

  expect(state.resolutionQueue.every(play => ids.includes(play.ownerId) && NINJA_BY_ID.has(play.card.id))).toBe(true);

  for (const key of Object.keys(state.pendingDraftPicks)) expect(ids).toContain(key);
  for (const [pid, picks] of Object.entries(state.pendingDraftPicks)) {
    const player = state.players.find(p => p.id === pid);
    expect(player?.hand.some(c => c.id === picks)).toBe(true);
  }
  for (const key of Object.keys(state.pendingNightDeclarations)) expect(ids).toContain(key);

  if (state.currentResolution) {
    expect(ids).toContain(state.currentResolution.actorId);
    expect(ALL_NINJA_CARDS.some(c => c.id === state.currentResolution!.card.id)).toBe(true);
  }
  if (state.pendingReact) {
    expect(ids).toContain(state.pendingReact.attackerId);
    expect(ids).toContain(state.pendingReact.targetId);
    expect(ALL_NINJA_CARDS.some(c => c.id === state.pendingReact!.attackCard.id)).toBe(true);
  }
  if (state.phase === 'FINISHED') {
    expect(state.status).toBe('FINISHED');
    expect(state.pendingPlayers).toEqual([]);
    expect(state.activePlayerId).toBeNull();
    expect(state.currentResolution).toBeNull();
    expect(state.pendingReact).toBeNull();
    expect(state.winners.length).toBeGreaterThan(0);
    expect(state.players.every(p => p.houseRevealed)).toBe(true);
  } else {
    expect(state.status).toBe('IN_PROGRESS');
    expect(state.winners).toEqual([]);
  }
}

function timeoutActor(state: NightOfTheNinjaState): PlayerId | null {
  if (state.phase === 'FINISHED') return null;
  if (state.phase === 'NIGHT_RESOLVE') return state.currentResolution?.actorId ?? null;
  if (state.phase === 'REACT_WINDOW') return state.pendingReact?.targetId ?? null;
  return state.pendingPlayers[0] ?? null;
}

function driveWithTimeoutActions(state: NightOfTheNinjaState, rng: IRandomProvider, maxSteps = 6000) {
  let steps = 0;
  let current = state;
  while (current.phase !== 'FINISHED' && steps < maxSteps) {
    const actor = timeoutActor(current);
    expect(actor).not.toBeNull();
    if (!actor) break;
    const res = NightOfTheNinjaEngine.reduce(current, { type: 'FORCE_TIMEOUT_STEP', playerId: actor }, rng);
    expect(res.success).toBe(true);
    if (!res.success) break;
    current = res.data.nextState;
    steps++;
  }
  return { state: current, steps };
}

function timeoutLikeAction(state: NightOfTheNinjaState, pid: PlayerId): NightOfTheNinjaAction | null {
  const player = state.players.find(p => p.id === pid);
  switch (state.phase) {
    case 'DRAFT_PASS_1': {
      const card = player?.hand[0];
      return card ? { type: 'DRAFT_PICK', playerId: pid, cardId: card.id } : null;
    }
    case 'DRAFT_PASS_2': {
      const card = player?.hand[1] ?? player?.hand[0];
      return card ? { type: 'DRAFT_PICK', playerId: pid, cardId: card.id } : null;
    }
    case 'NIGHT_DECLARE':
      return { type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: [] };
    case 'REACT_WINDOW':
      return { type: 'PASS_REACT', playerId: pid };
    case 'ROUND_SUMMARY':
      return { type: 'NEXT_ROUND', playerId: pid };
    case 'NIGHT_RESOLVE': {
      const sub = state.currentResolution;
      if (!sub || sub.actorId !== pid) return null;
      return fallbackResolve(state, sub, pid);
    }
    default:
      return null;
  }
}

function fallbackResolve(state: NightOfTheNinjaState, sub: ResolutionSubStep, pid: PlayerId): NightOfTheNinjaAction | null {
  const others = state.players.filter(p => p.id !== pid);
  const otherAlive = others.filter(p => p.isAlive);
  switch (sub.kind) {
    case 'SELECT_TARGET': {
      const target = (sub.card.category === 'BLIND_ASSASSIN' || sub.card.category === 'SHINOBI' || sub.card.tricksterKind === 'JUDGE')
        ? otherAlive[0]
        : others[0];
      return target ? { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'SELECT_TARGET', targetId: target.id } } : null;
    }
    case 'MYSTIC_PICK': {
      const target = others[0];
      if (!target) return null;
      return {
        type: 'RESOLVE_CARD_ACTION',
        playerId: pid,
        payload: target.handCount > 0
          ? { subType: 'MYSTIC_PICK', targetId: target.id, cardIndex: 0 }
          : { subType: 'MYSTIC_PICK', targetId: target.id }
      };
    }
    case 'SHAPESHIFTER_PICK': {
      const a = state.players[0];
      const b = state.players[1];
      return a && b ? { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'SHAPESHIFTER_PICK', targetAId: a.id, targetBId: b.id } } : null;
    }
    case 'SHAPESHIFTER_DECIDE':
      return { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'SHAPESHIFTER_DECIDE', swap: false } };
    case 'GRAVE_DIGGER_PICK': {
      const option = sub.options[0];
      return option ? { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'GRAVE_DIGGER_PICK', cardId: option.id, playImmediately: false } } : null;
    }
    case 'TROUBLEMAKER_DECIDE':
      return { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'TROUBLEMAKER_DECIDE', reveal: false } };
    case 'SPIRIT_MERCHANT_PICK': {
      const target = others[0];
      return target ? { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'SPIRIT_MERCHANT_PICK', targetId: target.id, mode: 'HOUSE' } } : null;
    }
    case 'SPIRIT_MERCHANT_DECIDE':
      return { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'SPIRIT_MERCHANT_DECIDE', swap: false } };
    case 'THIEF_STEAL': {
      const actor = state.players.find(p => p.id === pid);
      const victim = others.find(p => !!actor && p.honorTokenCount > actor.honorTokenCount);
      return victim ? { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'THIEF_STEAL', targetId: victim.id, tokenIndex: 0 } } : null;
    }
    case 'SHINOBI_DECIDE':
      return { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'SHINOBI_DECIDE', kill: false } };
  }
}

function explicitActionFor(state: NightOfTheNinjaState, pid: PlayerId, rng: IRandomProvider): NightOfTheNinjaAction | null {
  const player = state.players.find(p => p.id === pid);
  if (!player) return null;
  switch (state.phase) {
    case 'DRAFT_PASS_1':
    case 'DRAFT_PASS_2': {
      const selectable = state.phase === 'DRAFT_PASS_1' ? player.hand : player.hand.slice(1);
      if (selectable.length === 0) return null;
      const card = selectable[Math.floor(rng.next() * selectable.length)]!;
      return { type: 'DRAFT_PICK', playerId: pid, cardId: card.id };
    }
    case 'NIGHT_DECLARE': {
      const matching = player.hand.filter(c => c.category === state.nightStep && c.id !== '');
      return { type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: matching.map(c => c.id) };
    }
    case 'NIGHT_RESOLVE': {
      const sub = state.currentResolution;
      if (!sub || sub.actorId !== pid) return null;
      return fallbackResolve(state, sub, pid);
    }
    case 'REACT_WINDOW': {
      if (state.pendingReact?.targetId !== pid) return null;
      const react = player.hand.find(c => c.category === 'REACT');
      if (react && rng.next() < 0.5) return { type: 'PLAY_REACT', playerId: pid, cardId: react.id };
      return { type: 'PASS_REACT', playerId: pid };
    }
    case 'ROUND_SUMMARY':
      return { type: 'NEXT_ROUND', playerId: pid };
    default:
      return null;
  }
}

describe('QA Night of the Ninja: player-count boundaries and initial state', () => {
  for (const count of [4, 5, 6, 7, 8, 9, 10, 11]) {
    it(`initializes a valid ${count}-player game with correct decks, tokens, and hands`, () => {
      const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
      const state = NightOfTheNinjaEngine.getInitialState(ids, new DeterministicRNG([0.17, 0.31, 0.73, 0.11, 0.47]));
      checkInvariants(state, ids.map(String));
      expect(state.phase).toBe('DRAFT_PASS_1');
      expect(state.nightStep).toBe('SPY');
      expect(state.roundNumber).toBe(1);
      expect(state.pendingPlayers).toEqual(ids);
      expect(state.activePlayerId).toBeNull();
      expect(state.players.every(p => p.hand.length === 3 && p.handCount === 3 && p.isAlive)).toBe(true);
      expect(state.players.every(p => p.houseCard !== null && p.houseRevealed === false && p.knowsOwnHouse)).toBe(true);
      expect(state.players.every(p => p.honorTokens.length === 0 && p.honorTokenCount === 0)).toBe(true);
      expect(state.honorTokenPool).toHaveLength(35);
      expect(state.honorTokenPoolCount).toBe(35);
      expect(state.honorTokenPool.filter(v => v === 2)).toHaveLength(15);
      expect(state.honorTokenPool.filter(v => v === 3)).toHaveLength(12);
      expect(state.honorTokenPool.filter(v => v === 4)).toHaveLength(8);
      expect(state.discardPile).toEqual([]);
      expect(state.discardCount).toBe(0);
      const houseIds = state.players.map(p => p.houseCard!.id);
      expect(new Set(houseIds).size).toBe(count);
      if (count % 2 === 1) {
        expect(state.players.filter(p => p.houseCard!.house === 'RONIN')).toHaveLength(1);
      } else {
        expect(state.players.filter(p => p.houseCard!.house === 'RONIN')).toHaveLength(0);
      }
    });
  }

  it.each([0, 1, 2, 3, 12, 13, -1])('rejects %i players', (count) => {
    const ids = Array.from({ length: Math.max(0, count) }, (_, i) => playerId(`p${i}`));
    expect(() => NightOfTheNinjaEngine.getInitialState(ids, new DeterministicRNG([0.5]))).toThrow(
      'Night of the Ninja requires 4 to 11 players.'
    );
  });

  it('is deterministic for identical RNG sequences and varies with the RNG', () => {
    const ids = [playerId('a'), playerId('b'), playerId('c'), playerId('d')];
    const first = NightOfTheNinjaEngine.getInitialState(ids, mulberry32(13));
    const second = NightOfTheNinjaEngine.getInitialState(ids, mulberry32(13));
    const third = NightOfTheNinjaEngine.getInitialState(ids, mulberry32(14));
    expect(first).toEqual(second);
    expect(first.players.map(p => p.hand.map(c => c.id))).not.toEqual(third.players.map(p => p.hand.map(c => c.id)));
  });

  it('declares hasSharedProjection false', () => {
    expect(NightOfTheNinjaEngine.hasSharedProjection).toBe(false);
  });
});

describe('QA Night of the Ninja: immutability, malformed actions and restart', () => {
  const ids = [playerId('p1'), playerId('p2'), playerId('p3'), playerId('p4')];

  it('does not mutate a deeply frozen state when reducing a draft pick', () => {
    const state = NightOfTheNinjaEngine.getInitialState(ids, mulberry32(21));
    const frozen = deepFreeze(structuredClone(state));
    const snapshot = JSON.stringify(frozen);
    const p1 = frozen.players[0]!;
    const res = NightOfTheNinjaEngine.reduce(
      frozen,
      { type: 'DRAFT_PICK', playerId: p1.id, cardId: p1.hand[0]!.id },
      mulberry32(2)
    );
    expect(res.success).toBe(true);
    expect(JSON.stringify(frozen)).toBe(snapshot);
    if (res.success) {
      expect(res.data.nextState).not.toBe(frozen);
      expect(res.data.nextState.pendingPlayers).not.toContain(p1.id);
      expect(res.data.nextState.pendingPlayers).toHaveLength(3);
    }
  });

  it('rejects malformed action objects without throwing', () => {
    const state = NightOfTheNinjaEngine.getInitialState(ids, mulberry32(22));
    const p1 = ids[0]!;
    const notInHand = ALL_NINJA_CARDS.find(c => !state.players.some(p => p.hand.some(h => h.id === c.id)))!;
    const bad: unknown[] = [
      {},
      { type: 'TELEPORT', playerId: p1 },
      { type: '__proto__', playerId: p1 },
      { type: 'DRAFT_PICK', playerId: p1, cardId: 'missing-card' },
      { type: 'DRAFT_PICK', playerId: p1, cardId: notInHand.id },
      { type: 'DRAFT_PICK', playerId: 'ghost', cardId: state.players[0]!.hand[0]!.id },
      { type: 'DECLARE_NIGHT_CARDS', playerId: p1, cardIds: [state.players[0]!.hand[0]!.id] },
      { type: 'DECLARE_NIGHT_CARDS', playerId: p1, cardIds: [state.players[0]!.hand[0]!.id, state.players[0]!.hand[0]!.id] },
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'SHINOBI_DECIDE', kill: false } },
      { type: 'PLAY_REACT', playerId: p1, cardId: state.players[0]!.hand[0]!.id },
      { type: 'PASS_REACT', playerId: p1 },
      { type: 'NEXT_ROUND', playerId: p1 },
      { type: 'FORCE_TIMEOUT_STEP', playerId: 'ghost' },
      { type: 'RESTART_GAME', playerId: 'ghost' }
    ];
    for (const action of bad) {
      expect(() => NightOfTheNinjaEngine.isValidAction(state, action as NightOfTheNinjaAction)).not.toThrow();
      expect(NightOfTheNinjaEngine.isValidAction(state, action as NightOfTheNinjaAction)).toBeFalsy();
      const res = NightOfTheNinjaEngine.reduce(state, action as NightOfTheNinjaAction, mulberry32(3));
      expect(res.success).toBe(false);
    }
  });

  it('allows RESTART_GAME from any seat after FINISHED and rejects unknown seats', () => {
    const finished: NightOfTheNinjaState = {
      ...NightOfTheNinjaEngine.getInitialState(ids, mulberry32(23)),
      status: 'FINISHED',
      phase: 'FINISHED'
    };
    expect(NightOfTheNinjaEngine.isValidAction(finished, { type: 'DRAFT_PICK', playerId: ids[0]!, cardId: finished.players[0]!.hand[0]!.id })).toBe(false);
    expect(NightOfTheNinjaEngine.isValidAction(finished, { type: 'RESTART_GAME', playerId: ids[3]! })).toBe(true);
    expect(NightOfTheNinjaEngine.isValidAction(finished, { type: 'RESTART_GAME', playerId: playerId('ghost') })).toBe(false);
    const res = NightOfTheNinjaEngine.reduce(finished, { type: 'RESTART_GAME', playerId: ids[3]! }, mulberry32(5));
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.nextState.status).toBe('IN_PROGRESS');
      expect(res.data.nextState.phase).toBe('DRAFT_PASS_1');
      expect(res.data.nextState.roundNumber).toBe(1);
      expect(res.data.nextState.honorTokenPool).toHaveLength(35);
      expect(res.data.events.some(e => e.type === 'GAME_RESTARTED')).toBe(true);
    }
  });
});

describe('QA Night of the Ninja: full-game walks and invariants', () => {
  it.each([4, 11])('completes a full game driven by FORCE_TIMEOUT_STEP for %i players', (count) => {
    const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
    const rng = mulberry32(300 + count);
    let state = NightOfTheNinjaEngine.getInitialState(ids, mulberry32(400 + count));
    const result = driveWithTimeoutActions(state, rng, 8000);
    expect(result.steps).toBeLessThan(8000);
    state = result.state;
    expect(state.status).toBe('FINISHED');
    expect(state.phase).toBe('FINISHED');
    expect(state.winners.length).toBeGreaterThan(0);
    checkInvariants(state, ids.map(String));
    // End-game reveal: at least one player has >= 10 honor points.
    const maxScore = Math.max(...state.players.map(p => p.honorTokens.reduce((sum: number, v) => sum + (v ?? 0), 0)));
    expect(maxScore).toBeGreaterThanOrEqual(10);
  });

  it('completes an explicit-action game with invariants on every step', () => {
    const count = 4;
    const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
    const rng = mulberry32(515);
    let state = NightOfTheNinjaEngine.getInitialState(ids, mulberry32(616));
    let steps = 0;
    while (state.phase !== 'FINISHED' && steps < 4000) {
      checkInvariants(state, ids.map(String));
      const actor = timeoutActor(state);
      expect(actor).not.toBeNull();
      if (!actor) break;
      const action =
        (state.phase === 'NIGHT_RESOLVE' || state.phase === 'REACT_WINDOW' || state.phase === 'ROUND_SUMMARY')
          ? explicitActionFor(state, actor, rng)
          : explicitActionFor(state, actor, rng) ?? timeoutLikeAction(state, actor);
      expect(action).not.toBeNull();
      if (!action) break;
      // The explicit action builder must always produce an engine-valid action.
      expect(NightOfTheNinjaEngine.isValidAction(state, action)).toBe(true);
      const res = NightOfTheNinjaEngine.reduce(state, action, rng);
      expect(res.success).toBe(true);
      if (!res.success) break;
      state = res.data.nextState;
      steps++;
    }
    expect(steps).toBeLessThan(4000);
    expect(state.status).toBe('FINISHED');
    checkInvariants(state, ids.map(String));
  });

  it('replays an identical full-game trace deterministically for the same seeds', () => {
    const ids = [playerId('a'), playerId('b'), playerId('c'), playerId('d')];
    const run = () => {
      const rng = mulberry32(717);
      let state = NightOfTheNinjaEngine.getInitialState(ids, mulberry32(818));
      const trace: string[] = [];
      let steps = 0;
      while (state.phase !== 'FINISHED' && steps < 4000) {
        const actor = timeoutActor(state);
        if (!actor) break;
        const res = NightOfTheNinjaEngine.reduce(state, { type: 'FORCE_TIMEOUT_STEP', playerId: actor }, rng);
        if (!res.success) break;
        state = res.data.nextState;
        steps++;
        if (steps % 5 === 0 || state.phase === 'FINISHED') trace.push(JSON.stringify(state));
      }
      return { trace, finalStatus: state.status, finalPhase: state.phase };
    };
    const first = run();
    const second = run();
    expect(first.finalPhase).toBe('FINISHED');
    expect(first.trace.length).toBeGreaterThan(5);
    expect(first).toEqual(second);
  });

  it('rejects invalid resolution payloads and wrong actors in NIGHT_RESOLVE', () => {
    // Build a deterministic NIGHT_DECLARE state with a guaranteed Spy card.
    const ids = [playerId('p1'), playerId('p2'), playerId('p3'), playerId('p4')];
    const spy = ALL_NINJA_CARDS.find(c => c.id === 'spy-1')!;
    const filler = ALL_NINJA_CARDS.filter(c => c.category !== 'SPY');
    const base = NightOfTheNinjaEngine.getInitialState(ids, mulberry32(920));
    let state: NightOfTheNinjaState = {
      ...base,
      phase: 'NIGHT_DECLARE',
      nightStep: 'SPY',
      pendingPlayers: [...ids],
      activePlayerId: null,
      pendingNightDeclarations: {},
      resolutionQueue: [],
      players: base.players.map((p, idx) => {
        const hand = idx === 0 ? [spy] : [filler[idx % filler.length]!];
        return { ...p, hand, handCount: hand.length };
      })
    };
    const rng = mulberry32(919);
    for (const pid of [...ids]) {
      const p = state.players.find(pl => pl.id === pid)!;
      const spyCards = p.hand.filter(c => c.category === 'SPY').map(c => c.id);
      const res = NightOfTheNinjaEngine.reduce(
        state,
        { type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: spyCards },
        rng
      );
      expect(res.success).toBe(true);
      if (res.success) state = res.data.nextState;
    }
    expect(state.phase).toBe('NIGHT_RESOLVE');
    expect(state.currentResolution?.kind).toBe('SELECT_TARGET');
    const actor = state.currentResolution!.actorId;
    expect(actor).toBe(ids[0]);
    const other = ids[1]!;
    const wrongActor = ids[2]!;

    const invalidActions: unknown[] = [
      { type: 'RESOLVE_CARD_ACTION', playerId: wrongActor, payload: { subType: 'SELECT_TARGET', targetId: other } },
      { type: 'RESOLVE_CARD_ACTION', playerId: actor, payload: { subType: 'SELECT_TARGET', targetId: actor } },
      { type: 'RESOLVE_CARD_ACTION', playerId: actor, payload: { subType: 'SELECT_TARGET', targetId: 'ghost' } },
      { type: 'RESOLVE_CARD_ACTION', playerId: actor, payload: { subType: 'SHINOBI_DECIDE', kill: false } },
      { type: 'RESOLVE_CARD_ACTION', playerId: actor, payload: {} },
      { type: 'PLAY_REACT', playerId: actor, cardId: filler[0]!.id },
      { type: 'PASS_REACT', playerId: actor },
      { type: 'NEXT_ROUND', playerId: actor }
    ];
    for (const action of invalidActions) {
      expect(NightOfTheNinjaEngine.isValidAction(state, action as NightOfTheNinjaAction)).toBe(false);
      const res = NightOfTheNinjaEngine.reduce(state, action as NightOfTheNinjaAction, mulberry32(1));
      expect(res.success).toBe(false);
    }

    const valid = NightOfTheNinjaEngine.reduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: actor, payload: { subType: 'SELECT_TARGET', targetId: other } },
      rng
    );
    expect(valid.success).toBe(true);
    if (valid.success) {
      // Next step in the night order (MYSTIC) opens for declarations.
      expect(valid.data.nextState.phase).toBe('NIGHT_DECLARE');
      expect(valid.data.nextState.nightStep).toBe('MYSTIC');
    }
  });
});

describe('QA Night of the Ninja: hidden-information projection matrix', () => {
  const ids = [playerId('p1'), playerId('p2'), playerId('p3'), playerId('p4')];
  const spy1 = NINJA_BY_ID.get('spy-1')!;
  const spy2 = NINJA_BY_ID.get('spy-2')!;

  function secretsState(): NightOfTheNinjaState {
    const base = NightOfTheNinjaEngine.getInitialState(ids, mulberry32(77));
    const houseP1 = base.players[0]!.houseCard!;
    const houseP2 = base.players[1]!.houseCard!;
    const houseP3 = base.players[2]!.houseCard!;
    const state: NightOfTheNinjaState = {
      ...base,
      phase: 'NIGHT_RESOLVE',
      nightStep: 'SPY',
      pendingPlayers: [],
      activePlayerId: ids[0]!,
      discardPile: [spy1],
      discardCount: 1,
      honorTokenPool: [2, 3, 4],
      honorTokenPoolCount: 3,
      pendingDraftPicks: { [ids[0]! as string]: spy2.id, [ids[1]! as string]: spy1.id },
      pendingNightDeclarations: { [ids[0]! as string]: [spy1.id], [ids[1]! as string]: [spy2.id] },
      currentResolution: { kind: 'GRAVE_DIGGER_PICK', card: NINJA_BY_ID.get('trickster-2')!, actorId: ids[0]!, options: [spy1, spy2] },
      players: base.players.map((p, idx) => {
        const hand = idx === 0 ? [spy1, spy2] : [NINJA_BY_ID.get('shinobi-1')!];
        const honorTokens: readonly (2 | 3 | 4 | null)[] = idx === 1 ? [2, 3] : idx === 2 ? [4] : [];
        return {
          ...p,
          houseCard: idx === 0 ? houseP1 : idx === 1 ? houseP2 : idx === 2 ? houseP3 : p.houseCard,
          houseRevealed: idx === 2,
          hand,
          handCount: hand.length,
          honorTokens,
          honorTokenCount: honorTokens.length,
          revealedCards: idx === 3 ? [NINJA_BY_ID.get('spy-2')!] : []
        };
      }),
      privateKnowledge: {
        [ids[0]! as string]: {
          knownHouses: { [ids[3]! as string]: base.players[3]!.houseCard! },
          knownNinjaCards: {},
          knownHonorTokens: { [ids[1]! as string]: [{ tokenIndex: 1, value: 3 }] },
          graveDiggerOptions: [spy1, spy2]
        },
        [ids[1]! as string]: {
          knownHouses: {},
          knownNinjaCards: {},
          knownHonorTokens: {},
          graveDiggerOptions: []
        }
      }
    };
    return state;
  }

  it('masks opponent hands, unrevealed houses, honor token values, deck/pool, pending inputs for each viewer', () => {
    const state = secretsState();
    const snapshot = structuredClone(state);
    const frozen = deepFreeze(structuredClone(state));

    const p1View = NightOfTheNinjaEngine.getStateForPlayer!(frozen, ids[0]!);
    expect(JSON.stringify(frozen)).toBe(JSON.stringify(snapshot));
    expect(p1View).not.toBe(frozen);

    // Own secrets preserved
    expect(p1View.players[0]!.hand.map(c => c.id)).toEqual([spy1.id, spy2.id]);
    expect(p1View.players[0]!.houseCard).toEqual(state.players[0]!.houseCard);
    expect(p1View.players[0]!.handCount).toBe(2);

    // Opponent hands cleared but handCount preserved
    for (const idx of [1, 2, 3]) {
      expect(p1View.players[idx]!.hand).toEqual([]);
      expect(p1View.players[idx]!.handCount).toBe(state.players[idx]!.handCount);
    }

    // Houses: p2 unknown -> null; p3 publicly revealed -> visible; p4 known via p1 knowledge -> visible
    expect(p1View.players[1]!.houseCard).toBeNull();
    expect(p1View.players[2]!.houseCard).toEqual(state.players[2]!.houseCard);
    expect(p1View.players[3]!.houseCard).toEqual(state.players[3]!.houseCard);

    // Honor tokens: p2's known index 1 revealed, index 0 null; p3 unpeeked -> null; counts preserved
    expect(p1View.players[1]!.honorTokens).toEqual([null, 3]);
    expect(p1View.players[1]!.honorTokenCount).toBe(2);
    expect(p1View.players[2]!.honorTokens).toEqual([null]);
    expect(p1View.players[2]!.honorTokenCount).toBe(1);

    // Pending hidden inputs and pools scrubbed
    expect(p1View.pendingDraftPicks).toEqual({ [ids[0]! as string]: spy2.id });
    expect(p1View.pendingNightDeclarations).toEqual({ [ids[0]! as string]: [spy1.id] });
    expect(p1View.discardPile).toEqual([]);
    expect(p1View.discardCount).toBe(1);
    expect(p1View.honorTokenPool).toEqual([]);
    expect(p1View.honorTokenPoolCount).toBe(3);
    expect(Object.keys(p1View.privateKnowledge)).toEqual([ids[0]! as string]);
    expect(p1View.privateKnowledge[ids[0]! as string]).toEqual(state.privateKnowledge[ids[0]! as string]);
    expect(p1View.privateKnowledge[ids[1]! as string]).toBeUndefined();

    // Grave Digger options are visible only to the actor
    expect(p1View.currentResolution).toEqual(state.currentResolution);
    // Original untouched
    expect(state).toEqual(snapshot);
  });

  it('masks everything for spectators and hides Grave Digger options from non-actors', () => {
    const state = secretsState();
    const spectator = NightOfTheNinjaEngine.getStateForPlayer!(state, playerId('__spectator__'));
    expect(spectator.players.every(p => p.hand.length === 0)).toBe(true);
    expect(spectator.players.every(p => p.handCount >= 1)).toBe(true);
    // Only publicly revealed house (p3) remains visible; known house p4 is viewer-specific.
    expect(spectator.players[0]!.houseCard).toBeNull();
    expect(spectator.players[1]!.houseCard).toBeNull();
    expect(spectator.players[2]!.houseCard).toEqual(state.players[2]!.houseCard);
    expect(spectator.players[3]!.houseCard).toBeNull();
    expect(spectator.players.every(p => p.honorTokens.every(v => v === null))).toBe(true);
    expect(spectator.pendingDraftPicks).toEqual({});
    expect(spectator.pendingNightDeclarations).toEqual({});
    expect(spectator.discardPile).toEqual([]);
    expect(spectator.honorTokenPool).toEqual([]);
    expect(spectator.privateKnowledge).toEqual({});
    expect(spectator.currentResolution).toBeTruthy();
    if (spectator.currentResolution?.kind === 'GRAVE_DIGGER_PICK') {
      expect(spectator.currentResolution.options).toEqual([]);
    }

    for (const viewer of [ids[1]!, ids[2]!, ids[3]!]) {
      const view = NightOfTheNinjaEngine.getStateForPlayer!(state, viewer);
      expect(view.privateKnowledge[viewer] ? Object.keys(view.privateKnowledge) : []).toEqual(
        state.privateKnowledge[viewer] ? [viewer] : []
      );
      expect(view.currentResolution).toBeTruthy();
      if (view.currentResolution?.kind === 'GRAVE_DIGGER_PICK') {
        expect(view.currentResolution.options).toEqual([]);
      }
      expect(view.players.find(p => p.id === viewer)!.hand.map(c => c.id)).toEqual(
        state.players.find(p => p.id === viewer)!.hand.map(c => c.id)
      );
      expect(view.discardPile).toEqual([]);
      expect(view.honorTokenPool).toEqual([]);
    }
    // p2 sees own tokens and own house; p4 unknown house for p2
    const p2View = NightOfTheNinjaEngine.getStateForPlayer!(state, ids[1]!);
    expect(p2View.players[1]!.houseCard).toEqual(state.players[1]!.houseCard);
    expect(p2View.players[1]!.honorTokens).toEqual([2, 3]);
    expect(p2View.players[0]!.houseCard).toBeNull();
  });

  it('returns the full state once FINISHED (end-game reveal)', () => {
    const state = secretStateFinished();
    const view = NightOfTheNinjaEngine.getStateForPlayer!(state, playerId('__spectator__'));
    expect(view).toBe(state);
  });

  function secretStateFinished(): NightOfTheNinjaState {
    const base = secretsState();
    return {
      ...base,
      status: 'FINISHED',
      phase: 'FINISHED',
      pendingPlayers: [],
      activePlayerId: null,
      currentResolution: null,
      winners: [ids[0]!],
      players: base.players.map(p => ({ ...p, houseRevealed: true }))
    };
  }

  it('never leaks secret fields in a JSON-serializable spectator payload', () => {
    const state = secretsState();
    const spectator = NightOfTheNinjaEngine.getStateForPlayer!(state, playerId('__spectator__'));
    const serialized = JSON.stringify(spectator);
    expect(serialized).not.toContain('"hand":[{');
    expect(serialized).not.toContain(`"value":3`);
    // House ids are only allowed when houseRevealed is true.
    for (const p of spectator.players) {
      if (!p.houseRevealed && p.id !== ids[2]!) {
        expect(p.houseCard).toBeNull();
      }
    }
  });
});
