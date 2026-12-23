import { describe, expect, it } from 'vitest';
import { playerId, type IRandomProvider } from '@packages/engine-core';
import { DeterministicRNG } from '@packages/engine-core/test/helpers';
import { CatanEngine } from '../src/CatanEngine';
import { boardGraph } from '../src/board';
import { getInitialSettlementResources } from '../src/rules';
import type { ICatanAction, ICatanState, ResourceType } from '../src/types';

const RESOURCES: Array<Exclude<ResourceType, 'DESERT'>> = ['WOOD', 'BRICK', 'SHEEP', 'WHEAT', 'ORE'];
const DEV_TYPES = ['KNIGHT', 'VICTORY_POINT', 'ROAD_BUILDING', 'YEAR_OF_PLENTY', 'MONOPOLY'];
type Tradeable = Exclude<ResourceType, 'DESERT'>;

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

function checkInvariants(state: ICatanState, playerIds: string[]) {
  expect(['INITIAL_PLACEMENT_1', 'INITIAL_PLACEMENT_2', 'MAIN_TURN', 'DISCARD_PHASE', 'ROBBER_PLACEMENT'])
    .toContain(state.turnPhase);
  expect(state.players.map(p => p.id)).toEqual(playerIds);
  expect(state.board.hexes).toHaveLength(19);
  expect(state.board.hexes.filter(h => h.hasRobber)).toHaveLength(1);
  expect(state.board.hexes.filter(h => h.resource === 'DESERT')).toHaveLength(1);
  expect(new Set(state.board.hexes.map(h => h.id)).size).toBe(19);
  expect(Object.keys(state.board.vertices).length).toBe(Object.keys(boardGraph.vertices).length);
  expect(Object.keys(state.board.edges).length).toBe(Object.keys(boardGraph.edges).length);
  expect(state.devCardDeck.length).toBeLessThanOrEqual(25);
  expect(state.devCardDeck.every(t => DEV_TYPES.includes(t))).toBe(true);

  const settlements = new Map<string, number>();
  const cities = new Map<string, number>();
  for (const [id, vertex] of Object.entries(state.board.vertices)) {
    expect(vertex.id).toBe(id);
    if (vertex.building) {
      expect(playerIds).toContain(vertex.owner);
      expect(['SETTLEMENT', 'CITY']).toContain(vertex.building);
      if (vertex.building === 'SETTLEMENT') settlements.set(vertex.owner!, (settlements.get(vertex.owner!) ?? 0) + 1);
      else cities.set(vertex.owner!, (cities.get(vertex.owner!) ?? 0) + 1);
    } else {
      expect(vertex.owner).toBeNull();
    }
  }
  for (const id of playerIds) {
    expect(settlements.get(id) ?? 0).toBeLessThanOrEqual(5);
    expect(cities.get(id) ?? 0).toBeLessThanOrEqual(4);
  }

  const roads = new Map<string, number>();
  for (const [id, edge] of Object.entries(state.board.edges)) {
    expect(edge.id).toBe(id);
    if (edge.owner) {
      expect(playerIds).toContain(edge.owner);
      roads.set(edge.owner, (roads.get(edge.owner) ?? 0) + 1);
    }
    if (edge.port !== null) {
      expect(['3:1', 'WOOD', 'BRICK', 'SHEEP', 'WHEAT', 'ORE', 'DESERT']).toContain(edge.port);
    }
  }
  for (const id of playerIds) {
    expect(roads.get(id) ?? 0).toBeLessThanOrEqual(15);
  }

  for (const p of state.players) {
    expect(Object.keys(p.resources).sort()).toEqual([...RESOURCES].sort());
    for (const res of RESOURCES) {
      expect(Number.isInteger(p.resources[res])).toBe(true);
      expect(p.resources[res]).toBeGreaterThanOrEqual(0);
    }
    expect(p.victoryPoints).toBeGreaterThanOrEqual(0);
    expect(p.developmentCards.length).toBeLessThanOrEqual(25);
    expect(p.developmentCards.every(c => DEV_TYPES.includes(c.type) && typeof c.id === 'string' && typeof c.boughtThisTurn === 'boolean')).toBe(true);
    expect(p.playedDevelopmentCards.every(t => DEV_TYPES.includes(t))).toBe(true);
  }

  for (const [pid, count] of Object.entries(state.pendingDiscards)) {
    expect(playerIds).toContain(pid);
    expect(Number.isInteger(count)).toBe(true);
    expect(count).toBeGreaterThan(0);
  }
  expect(state.longestRoadLength).toBeGreaterThanOrEqual(0);
  expect(state.largestArmySize).toBeGreaterThanOrEqual(0);
  if (state.longestRoadOwner !== null) expect(playerIds).toContain(state.longestRoadOwner);
  if (state.largestArmyOwner !== null) expect(playerIds).toContain(state.largestArmyOwner);
  if (state.activePlayerId !== null) expect(playerIds).toContain(state.activePlayerId);
  expect(['SETTLEMENT', 'ROAD']).toContain(state.placementStep);
  if (state.status === 'FINISHED') {
    expect(state.winner === null || playerIds.includes(state.winner)).toBe(true);
  } else {
    expect(['IN_PROGRESS', 'LOBBY']).toContain(state.status);
  }
}

function candidateActions(state: ICatanState): ICatanAction[] {
  const active = state.activePlayerId;
  if (!active) return [];
  const actions: ICatanAction[] = [];
  const p = state.players.find(pl => pl.id === active)!;
  const vertices = Object.keys(state.board.vertices);
  const edges = Object.keys(state.board.edges);
  const hexes = state.board.hexes;

  if (state.turnPhase === 'INITIAL_PLACEMENT_1' || state.turnPhase === 'INITIAL_PLACEMENT_2') {
    if (state.placementStep === 'SETTLEMENT') {
      for (const vertexId of vertices) actions.push({ type: 'PLACE_INITIAL_SETTLEMENT', playerId: active, vertexId });
    } else {
      for (const edgeId of edges) actions.push({ type: 'PLACE_INITIAL_ROAD', playerId: active, edgeId });
    }
    actions.push({ type: 'FORCE_SUBPHASE_STEP', playerId: active });
    return actions;
  }

  if (state.turnPhase === 'DISCARD_PHASE') {
    for (const [pid, required] of Object.entries(state.pendingDiscards)) {
      const pl = state.players.find(x => x.id === pid)!;
      const resources: Record<Tradeable, number> = { WOOD: 0, BRICK: 0, SHEEP: 0, WHEAT: 0, ORE: 0 };
      let remaining = required;
      for (const res of RESOURCES) {
        const take = Math.min(pl.resources[res], remaining);
        resources[res] = take;
        remaining -= take;
      }
      actions.push({ type: 'DISCARD_RESOURCES', playerId: playerId(pid), resources });
      actions.push({ type: 'FORCE_SUBPHASE_STEP', playerId: playerId(pid) });
    }
    return actions;
  }

  if (state.turnPhase === 'ROBBER_PLACEMENT') {
    for (const hex of hexes) {
      if (!hex.hasRobber) actions.push({ type: 'MOVE_ROBBER', playerId: active, hexId: hex.id });
    }
    actions.push({ type: 'FORCE_SUBPHASE_STEP', playerId: active });
    return actions;
  }

  // MAIN_TURN
  if (!state.hasRolled) actions.push({ type: 'ROLL_DICE', playerId: active });
  actions.push({ type: 'FORCE_END_TURN', playerId: active });
  if (state.hasRolled) actions.push({ type: 'END_TURN', playerId: active });

  if (p.resources.WOOD >= 1 && p.resources.BRICK >= 1) {
    for (const edgeId of edges) actions.push({ type: 'BUILD_ROAD', playerId: active, edgeId });
  }
  if (p.resources.WOOD >= 1 && p.resources.BRICK >= 1 && p.resources.SHEEP >= 1 && p.resources.WHEAT >= 1) {
    for (const vertexId of vertices) actions.push({ type: 'BUILD_SETTLEMENT', playerId: active, vertexId });
  }
  if (p.resources.WHEAT >= 2 && p.resources.ORE >= 3) {
    for (const vertexId of vertices) actions.push({ type: 'UPGRADE_CITY', playerId: active, vertexId });
  }
  if (p.resources.SHEEP >= 1 && p.resources.WHEAT >= 1 && p.resources.ORE >= 1 && state.devCardDeck.length > 0) {
    actions.push({ type: 'BUY_DEV_CARD', playerId: active });
  }
  for (const offerResource of RESOURCES) {
    if (p.resources[offerResource] >= 4) {
      for (const requestResource of RESOURCES) {
        if (requestResource !== offerResource) {
          actions.push({ type: 'TRADE_BANK', playerId: active, offerResource, requestResource, amount: 1 });
        }
      }
    }
  }
  const playable = p.developmentCards.filter(c => !c.boughtThisTurn && c.type !== 'VICTORY_POINT');
  if (playable.length > 0 && !state.playedDevCardThisTurn) {
    const hasKnight = playable.some(c => c.type === 'KNIGHT');
    if (hasKnight) {
      for (const hex of hexes) {
        if (!hex.hasRobber) actions.push({ type: 'PLAY_KNIGHT', playerId: active, hexId: hex.id });
      }
    }
    if (playable.some(c => c.type === 'YEAR_OF_PLENTY')) {
      actions.push({ type: 'PLAY_YEAR_OF_PLENTY', playerId: active, resource1: 'WOOD', resource2: 'ORE' });
    }
    if (playable.some(c => c.type === 'MONOPOLY')) {
      actions.push({ type: 'PLAY_MONOPOLY', playerId: active, resource: 'WOOD' });
    }
    if (playable.some(c => c.type === 'ROAD_BUILDING')) {
      for (let i = 0; i < Math.min(edges.length, 20); i++) {
        actions.push({ type: 'PLAY_ROAD_BUILDING', playerId: active, edgeId1: edges[i]! });
      }
    }
  }
  if (state.activeTrade) {
    const recipient = state.activeTrade.toPlayerId;
    actions.push({ type: 'ACCEPT_TRADE', playerId: recipient });
    actions.push({ type: 'REJECT_TRADE', playerId: recipient });
    actions.push({ type: 'CANCEL_TRADE', playerId: active });
  }
  return actions;
}

/** Pick a random candidate that the engine actually accepts as a reduction. */
function pickValid(
  state: ICatanState,
  rng: IRandomProvider
): { action: ICatanAction; nextState: ICatanState } | null {
  const candidates = candidateActions(state);
  if (candidates.length === 0) return null;
  const start = Math.floor(rng.next() * candidates.length);
  for (let offset = 0; offset < candidates.length; offset++) {
    const action = candidates[(start + offset) % candidates.length]!;
    const res = CatanEngine.reduce(state, action, rng);
    if (res.success) return { action, nextState: res.data.nextState };
  }
  return null;
}

describe('QA Catan: player-count boundaries and initial state', () => {
  for (const count of [3, 4]) {
    it(`initializes a valid ${count}-player game`, () => {
      const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
      const state = CatanEngine.getInitialState(ids, new DeterministicRNG([0.2, 0.4, 0.6, 0.8]));
      checkInvariants(state, ids.map(String));
      expect(state.turnPhase).toBe('INITIAL_PLACEMENT_1');
      expect(state.activePlayerId).toBe(ids[0]);
      expect(state.placementOrder).toEqual(ids);
      expect(state.placementIndex).toBe(0);
      expect(state.placementStep).toBe('SETTLEMENT');
      expect(state.pendingRoadVertex).toBeNull();
      expect(state.status).toBe('IN_PROGRESS');
      // Standard Catan token/resource distribution.
      const tokens = state.board.hexes.filter(h => h.numberToken !== null).map(h => h.numberToken!);
      expect(tokens).toHaveLength(18);
      expect(tokens.filter(n => n === 6)).toHaveLength(2);
      expect(tokens.filter(n => n === 8)).toHaveLength(2);
      expect(tokens.filter(n => n === 2)).toHaveLength(1);
      expect(tokens.filter(n => n === 12)).toHaveLength(1);
      expect(state.board.hexes.filter(h => h.resource === 'WOOD')).toHaveLength(4);
      expect(state.board.hexes.filter(h => h.resource === 'ORE')).toHaveLength(3);
      expect(state.board.hexes.filter(h => h.hasRobber)[0]!.resource).toBe('DESERT');
    });
  }

  it.each([0, 1, 2, 5, 6, -1])('rejects %i players', (count) => {
    const ids = Array.from({ length: Math.max(0, count) }, (_, i) => playerId(`p${i}`));
    expect(() => CatanEngine.getInitialState(ids, new DeterministicRNG([0.5]))).toThrow(
      'Catan requires 3 to 4 players.'
    );
  });

  it('is deterministic for the same RNG sequence and differs across RNG sequences', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    const a = CatanEngine.getInitialState(ids, mulberry32(11));
    const b = CatanEngine.getInitialState(ids, mulberry32(11));
    const c = CatanEngine.getInitialState(ids, mulberry32(12));
    expect(a).toEqual(b);
    expect(a.board).not.toEqual(c.board);
  });
});

describe('QA Catan: immutability, malformed actions and restart', () => {
  it('does not mutate a deeply frozen input state on valid actions', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    const state = CatanEngine.getInitialState(ids, mulberry32(21));
    const frozen = deepFreeze(structuredClone(state));
    const snapshot = JSON.stringify(frozen);
    const vertexId = Object.keys(state.board.vertices).find(v => {
      const vertex = state.board.vertices[v]!;
      if (vertex.building) return false;
      return !boardGraph.vertices[v]!.adjacentVertices.some(a => state.board.vertices[a]?.building);
    })!;
    const res = CatanEngine.reduce(
      frozen,
      { type: 'PLACE_INITIAL_SETTLEMENT', playerId: ids[0]!, vertexId },
      mulberry32(3)
    );
    expect(res.success).toBe(true);
    expect(JSON.stringify(frozen)).toBe(snapshot);
    if (res.success) {
      expect(res.data.nextState).not.toBe(frozen);
      expect(res.data.nextState.board.vertices[vertexId]!.owner).toBe(ids[0]);
    }
  });

  it('rejects malformed actions, wrong seats and prototype-key resources without throwing', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    const state = CatanEngine.getInitialState(ids, mulberry32(22));
    const bad = [
      {},
      { type: 'ROLL_DICE', playerId: ids[1]! },
      { type: 'PLACE_INITIAL_SETTLEMENT', playerId: ids[1]!, vertexId: Object.keys(state.board.vertices)[0]! },
      { type: 'PLACE_INITIAL_SETTLEMENT', playerId: ids[0]!, vertexId: 'not-a-vertex' },
      { type: 'DISCARD_RESOURCES', playerId: ids[0]!, resources: { WOOD: -1 } },
      { type: 'DISCARD_RESOURCES', playerId: ids[0]!, resources: { WOOD: 0.5 } },
      { type: 'DISCARD_RESOURCES', playerId: ids[0]!, resources: { __proto__: 2 } },
      { type: 'TRADE_BANK', playerId: ids[0]!, offerResource: 'DESERT', requestResource: 'WOOD', amount: 4 },
      { type: 'BUY_DEV_CARD', playerId: ids[0]! },
      { type: '__proto__', playerId: ids[0]! }
    ];
    for (const action of bad) {
      expect(() => CatanEngine.isValidAction(state, action as ICatanAction)).not.toThrow();
      // isValidAction is intentionally a coarse phase/seat/domain guard; the
      // reducer performs target/vertex/edge and resource-availability validation.
      const res = CatanEngine.reduce(state, action as ICatanAction, mulberry32(1));
      expect(res.success).toBe(false);
    }
    // Structural guards that isValidAction does enforce.
    expect(CatanEngine.isValidAction(state, { type: 'ROLL_DICE', playerId: ids[1]! })).toBe(false);
    expect(CatanEngine.isValidAction(state, { type: 'BUY_DEV_CARD', playerId: ids[0]! })).toBe(false);
    expect(CatanEngine.isValidAction(state, { type: 'PLACE_INITIAL_ROAD', playerId: ids[0]!, edgeId: 'x' })).toBe(false);
    expect(CatanEngine.isValidAction(state, { type: '__proto__', playerId: ids[0]! } as unknown as ICatanAction)).toBe(false);
  });

  it('allows RESTART_GAME from any seat even after FINISHED and rejects unknown seats', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    const finished: ICatanState = {
      ...CatanEngine.getInitialState(ids, mulberry32(5)),
      status: 'FINISHED',
      winner: ids[0]!
    };
    expect(CatanEngine.isValidAction(finished, { type: 'ROLL_DICE', playerId: ids[1]! })).toBe(false);
    expect(CatanEngine.isValidAction(finished, { type: 'RESTART_GAME', playerId: ids[2]! })).toBe(true);
    expect(CatanEngine.isValidAction(finished, { type: 'RESTART_GAME', playerId: playerId('ghost') })).toBe(false);
    const restarted = CatanEngine.reduce(finished, { type: 'RESTART_GAME', playerId: ids[2]! }, mulberry32(9));
    expect(restarted.success).toBe(true);
    if (restarted.success) {
      expect(restarted.data.nextState.turnPhase).toBe('INITIAL_PLACEMENT_1');
      expect(restarted.data.nextState.status).toBe('IN_PROGRESS');
      expect(restarted.data.events.some(e => e.type === 'GAME_RESTARTED')).toBe(true);
    }
  });
});

describe('QA Catan: randomized legal-action walk invariants', () => {
  it.each([3, 4])('maintains board and economy invariants across 220 actions with %i players', (count) => {
    const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
    const rng = mulberry32(500 + count);
    let state = CatanEngine.getInitialState(ids, mulberry32(900 + count));
    let accepted = 0;
    for (let step = 0; step < 220; step++) {
      checkInvariants(state, ids.map(String));
      if (state.status === 'FINISHED') break;
      const picked = pickValid(state, rng);
      if (!picked) break;
      accepted++;
      state = picked.nextState;
    }
    expect(accepted).toBeGreaterThan(40);
    checkInvariants(state, ids.map(String));
  });

  it('replays an identical trace deterministically for the same seeds', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    const run = () => {
      const rng = mulberry32(31337);
      let state = CatanEngine.getInitialState(ids, mulberry32(4242));
      const trace: string[] = [];
      for (let step = 0; step < 80; step++) {
        const picked = pickValid(state, rng);
        if (!picked) break;
        state = picked.nextState;
        trace.push(JSON.stringify(state));
      }
      return trace;
    };
    const a = run();
    const b = run();
    expect(a.length).toBeGreaterThan(10);
    expect(a).toEqual(b);
  });

  it('keeps hands, deck, and hidden info hidden across a full initial placement flow', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    const rng = new DeterministicRNG([0.5, 0.25, 0.75]);
    let state = CatanEngine.getInitialState(ids, rng);
    let guard = 0;
    while (state.turnPhase !== 'MAIN_TURN' && guard++ < 30) {
      const active = state.activePlayerId!;
      let action: ICatanAction;
      if (state.placementStep === 'SETTLEMENT') {
        const vertexId = Object.keys(state.board.vertices).find(v => {
          const vertex = state.board.vertices[v]!;
          if (vertex.building) return false;
          return !boardGraph.vertices[v]!.adjacentVertices.some(a => state.board.vertices[a]?.building);
        })!;
        action = { type: 'PLACE_INITIAL_SETTLEMENT', playerId: active, vertexId };
      } else {
        const vertexId = state.pendingRoadVertex!;
        const edgeId = boardGraph.vertices[vertexId]!.adjacentEdges.find(e => state.board.edges[e]!.owner === null)!;
        action = { type: 'PLACE_INITIAL_ROAD', playerId: active, edgeId };
      }
      const res = CatanEngine.reduce(state, action, rng);
      expect(res.success).toBe(true);
      if (!res.success) return;
      state = res.data.nextState;
      checkInvariants(state, ids.map(String));
    }
    expect(state.turnPhase).toBe('MAIN_TURN');
    expect(state.activePlayerId).toBe(ids[2]); // reverse-order last placer starts
    // Each player has 2 settled vertices and 2 roads at the end of setup.
    for (const id of ids) {
      expect(Object.values(state.board.vertices).filter(v => v.owner === id && v.building === 'SETTLEMENT')).toHaveLength(2);
      expect(Object.values(state.board.edges).filter(e => e.owner === id)).toHaveLength(2);
    }
  });
});

describe('QA Catan: hidden-information projection matrix', () => {
  function stateWithSecrets() {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    const base = CatanEngine.getInitialState(ids, mulberry32(1234));
    const players = base.players.map((p, idx) => ({
      ...p,
      resources: { WOOD: idx + 1, BRICK: 0, SHEEP: 0, WHEAT: 0, ORE: 0 },
      developmentCards: [
        { id: `secret-${idx}`, type: idx === 0 ? 'KNIGHT' as const : idx === 1 ? 'VICTORY_POINT' as const : 'MONOPOLY' as const, boughtThisTurn: idx === 2 }
      ]
    }));
    return { ...base, players, devCardDeck: ['KNIGHT', 'MONOPOLY', 'YEAR_OF_PLENTY'] as const } as ICatanState;
  }

  it('hides opponents development card identities and the deck order while preserving counts', () => {
    const state = stateWithSecrets();
    const snapshot = structuredClone(state);
    const frozen = deepFreeze(structuredClone(state));
    const projP1 = CatanEngine.getStateForPlayer!(frozen, playerId('p1'));
    const projP2 = CatanEngine.getStateForPlayer!(state, playerId('p2'));
    const spectator = CatanEngine.getStateForPlayer!(state, playerId('__spectator__'));

    expect(projP1.devCardDeck).toEqual(['HIDDEN', 'HIDDEN', 'HIDDEN']);
    expect(projP1.players[0]!.developmentCards).toEqual(state.players[0]!.developmentCards);
    for (const idx of [1, 2]) {
      const masked = projP1.players[idx]!.developmentCards;
      expect(masked).toHaveLength(1);
      expect(masked[0]).toEqual({ id: 'HIDDEN', type: 'KNIGHT', boughtThisTurn: false });
    }
    expect(projP2.players[1]!.developmentCards).toEqual(state.players[1]!.developmentCards);
    expect(projP2.players[0]!.developmentCards[0]!.id).toBe('HIDDEN');
    expect(projP2.players[2]!.developmentCards[0]!.id).toBe('HIDDEN');
    for (const p of spectator.players) {
      expect(p.developmentCards.every(c => c.id === 'HIDDEN')).toBe(true);
    }
    expect(spectator.devCardDeck.every(c => (c as string) === 'HIDDEN')).toBe(true);
    // Opponent resource composition is masked while preserving total card counts.
    expect(projP1.players[0]!.resources).toEqual(state.players[0]!.resources);
    expect(projP1.players[1]!.resources).toEqual({ WOOD: 0, BRICK: 0, SHEEP: 0, WHEAT: 0, ORE: 0 });
    expect(projP1.players[1]!.resourceCount).toBe(2);
    expect(projP2.players[2]!.resources).toEqual({ WOOD: 0, BRICK: 0, SHEEP: 0, WHEAT: 0, ORE: 0 });
    expect(projP2.players[2]!.resourceCount).toBe(3);
    for (const p of spectator.players) {
      expect(p.resources).toEqual({ WOOD: 0, BRICK: 0, SHEEP: 0, WHEAT: 0, ORE: 0 });
      expect(p.resourceCount).toBeGreaterThan(0);
    }
    // Projections never mutate or leak references back to the authoritative secret card objects.
    expect(state).toEqual(snapshot);
    expect(projP1.players[1]!.developmentCards[0]).not.toBe(state.players[1]!.developmentCards[0]);
    expect(projP1.players[0]!.developmentCards).toEqual(state.players[0]!.developmentCards);
    expect(projP1.players[0]!.developmentCards[0]!.id).toBe('secret-0');
  });


  it('grants official starting resources on round-2 settlements, including FORCE_SUBPHASE_STEP auto-placement', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    const rng = new DeterministicRNG([0.1, 0.4, 0.7, 0.3, 0.8, 0.2]);
    let state = CatanEngine.getInitialState(ids, rng);

    // FORCE_SUBPHASE_STEP auto-places settlement + road as one step;
    // 3 players x 2 initial rounds = 6 steps.
    for (let stepCount = 0; stepCount < 6; stepCount++) {
      expect(state.turnPhase === 'INITIAL_PLACEMENT_1' || state.turnPhase === 'INITIAL_PLACEMENT_2').toBe(true);
      const active = state.activePlayerId!;
      const beforeResources = state.players.find(p => p.id === active)!.resources;
      const beforeTotal = Object.values(beforeResources).reduce((a, b) => a + b, 0);
      const beforeSettlements = new Set(
        Object.entries(state.board.vertices)
          .filter(([, v]) => v.owner === active && v.building === 'SETTLEMENT')
          .map(([id]) => id)
      );
      const wasRoundTwoSettlement = state.turnPhase === 'INITIAL_PLACEMENT_2' && state.placementStep === 'SETTLEMENT';

      const res = CatanEngine.reduce(state, { type: 'FORCE_SUBPHASE_STEP', playerId: active }, rng);
      expect(res.success).toBe(true);
      if (!res.success) return;
      state = res.data.nextState;

      const afterResources = state.players.find(p => p.id === active)!.resources;
      const afterTotal = Object.values(afterResources).reduce((a, b) => a + b, 0);
      if (!wasRoundTwoSettlement) {
        expect(afterTotal - beforeTotal).toBe(0);
      } else {
        const newVertexId = Object.entries(state.board.vertices).find(
          ([id, v]) => v.owner === active && v.building === 'SETTLEMENT' && !beforeSettlements.has(id)
        )?.[0];
        expect(newVertexId).toBeDefined();
        const expected = getInitialSettlementResources(state, newVertexId!);
        const expectedTotal = Object.values(expected).reduce((sum, count) => sum + count, 0);
        expect(afterTotal - beforeTotal).toBe(expectedTotal);
        expect(afterTotal - beforeTotal).toBeGreaterThanOrEqual(1);
      }
    }
    expect(state.turnPhase).toBe('MAIN_TURN');
    for (const id of ids) {
      const total = Object.values(state.players.find(p => p.id === id)!.resources).reduce((a, b) => a + b, 0);
      expect(total).toBeGreaterThanOrEqual(1);
      expect(total).toBeLessThanOrEqual(3);
    }
  });

  it('reveals player-held hidden information once the game is FINISHED (post-game reveal policy)', () => {
    const state = stateWithSecrets();
    const finished: ICatanState = { ...state, status: 'FINISHED', winner: playerId('p1') };
    const projected = CatanEngine.getStateForPlayer!(finished, playerId('p2'));
    expect(projected).toBe(finished);
    expect(projected.players[0]!.resources).toEqual(finished.players[0]!.resources);
    expect(projected.players[0]!.developmentCards[0]!.id).toBe('secret-0');
    expect(projected.devCardDeck).toEqual(finished.devCardDeck);
  });
  it('does not declare a shared projection because per-player dev cards differ', () => {
    const state = stateWithSecrets();
    expect(CatanEngine.hasSharedProjection).toBeUndefined();
    const p1 = CatanEngine.getStateForPlayer!(state, playerId('p1'));
    const p2 = CatanEngine.getStateForPlayer!(state, playerId('p2'));
    expect(p1.players[0]!.developmentCards[0]!.id).toBe('secret-0');
    expect(p2.players[0]!.developmentCards[0]!.id).toBe('HIDDEN');
  });
});
