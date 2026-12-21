import { describe, expect, it } from 'vitest';
import { playerId, type IRandomProvider, type PlayerId } from '@packages/engine-core';
import { DeterministicRNG } from '@packages/engine-core/test/helpers';
import { ScotlandYardEngine } from '../src/ScotlandYardEngine';
import { scotlandYardGraph } from '../src/board';
import type { ScotlandYardAction, ScotlandYardPlayer, ScotlandYardState, TransportType } from '../src/types';

const TICKETS: TransportType[] = ['taxi', 'bus', 'underground', 'secret'];
const GRAPH_NODES = Object.keys(scotlandYardGraph).map(Number);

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

function destinationsFrom(nodeIndex: number, ticketType: TransportType): number[] {
  const node = scotlandYardGraph[nodeIndex];
  if (!node) return [];
  if (ticketType === 'secret') {
    return [...new Set([...node.taxi, ...node.bus, ...node.underground, ...node.secret])];
  }
  return [...node[ticketType]];
}

function candidateActions(state: ScotlandYardState): ScotlandYardAction[] {
  const active = state.activePlayerId;
  const player = state.players.find(p => p.id === active);
  if (!player) return [];
  const actions: ScotlandYardAction[] = [];

  for (const ticketType of TICKETS) {
    if ((player.tickets[ticketType] ?? 0) <= 0) continue;
    for (const targetNode of destinationsFrom(player.position, ticketType)) {
      actions.push({ type: 'MOVE', playerId: active, payload: { targetNode, ticketType } });
    }
  }

  if (player.role === 'MR_X' && (player.tickets.double ?? 0) > 0) {
    for (const firstTicket of TICKETS) {
      if ((player.tickets[firstTicket] ?? 0) <= 0) continue;
      for (const mid of destinationsFrom(player.position, firstTicket)) {
        for (const secondTicket of TICKETS) {
          const available = (player.tickets[secondTicket] ?? 0) - (firstTicket === secondTicket ? 1 : 0);
          if (available <= 0) continue;
          for (const targetNode of destinationsFrom(mid, secondTicket)) {
            actions.push({
              type: 'DOUBLE_MOVE',
              playerId: active,
              payload: {
                move1: { targetNode: mid, ticketType: firstTicket },
                move2: { targetNode, ticketType: secondTicket }
              }
            });
          }
        }
      }
    }
  }

  actions.push({ type: 'SKIP_TURN', playerId: active });
  return actions;
}

function checkInvariants(state: ScotlandYardState, ids: string[]) {
  expect(['IN_PROGRESS', 'FINISHED']).toContain(state.status);
  expect(state.players.map(p => p.id)).toEqual(ids);
  expect(state.playerOrder).toEqual(ids);
  expect(state.players[0]!.role).toBe('MR_X');
  expect(state.players.slice(1).every(p => p.role === 'DETECTIVE')).toBe(true);
  expect(ids).toContain(state.activePlayerId);
  expect(state.currentTurn).toBeGreaterThanOrEqual(1);
  expect(Number.isInteger(state.currentTurn)).toBe(true);
  expect(state.mrXLog.length).toBeLessThanOrEqual(25);
  expect(state.mrXLog.every(t => TICKETS.includes(t))).toBe(true);
  expect(state.mrXRevealedTurns).toEqual([3, 8, 13, 18, 24]);

  for (const p of state.players) {
    expect(GRAPH_NODES).toContain(p.position);
    for (const t of TICKETS) {
      expect(Number.isInteger(p.tickets[t])).toBe(true);
      expect(p.tickets[t]).toBeGreaterThanOrEqual(0);
    }
    expect(Number.isInteger(p.tickets.double)).toBe(true);
    expect(p.tickets.double!).toBeGreaterThanOrEqual(0);
    if (p.role === 'DETECTIVE') {
      expect(p.tickets.secret).toBe(0);
      expect(p.tickets.double).toBe(0);
    }
  }

  if (state.status === 'IN_PROGRESS') {
    const positions = state.players.map(p => p.position);
    expect(new Set(positions).size).toBe(positions.length);
  } else {
    expect(['MR_X', 'DETECTIVE']).toContain(state.winner);
  }
}

function pickValid(state: ScotlandYardState, rng: IRandomProvider): { action: ScotlandYardAction; state: ScotlandYardState } {
  const candidates = candidateActions(state).filter(a => ScotlandYardEngine.isValidAction(state, a));
  expect(candidates.length).toBeGreaterThan(0);
  const start = Math.floor(rng.next() * candidates.length);
  for (let i = 0; i < candidates.length; i++) {
    const action = candidates[(start + i) % candidates.length]!;
    const res = ScotlandYardEngine.reduce(state, action, rng);
    if (res.success) return { action, state: res.data.nextState };
  }
  throw new Error('No valid action reduced successfully');
}

describe('QA Scotland Yard: player-count boundaries and initial state', () => {
  for (const count of [3, 4, 5, 6]) {
    it(`initializes a valid ${count}-player game with correct roles and ticket supplies`, () => {
      const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
      const state = ScotlandYardEngine.getInitialState(ids, new DeterministicRNG([0.2, 0.4, 0.6, 0.8, 0.1, 0.3]));
      checkInvariants(state, ids.map(String));
      expect(state.status).toBe('IN_PROGRESS');
      expect(state.activePlayerId).toBe(ids[0]);
      expect(state.currentTurn).toBe(1);
      expect(state.mrXLog).toEqual([]);
      expect(new Set(state.players.map(p => p.position)).size).toBe(count);
      expect(state.players[0]!.tickets).toEqual({
        taxi: 4,
        bus: 3,
        underground: 3,
        secret: count - 1,
        double: 2
      });
      for (const det of state.players.slice(1)) {
        expect(det.tickets).toEqual({ taxi: 10, bus: 8, underground: 4, secret: 0, double: 0 });
        expect(det.tickets.secret).toBe(0);
        expect(det.tickets.double).toBe(0);
      }
    });
  }

  it.each([0, 1, 2, 7, 9, -1])('rejects %i players', (count) => {
    const ids = Array.from({ length: Math.max(0, count) }, (_, i) => playerId(`p${i}`));
    expect(() => ScotlandYardEngine.getInitialState(ids, new DeterministicRNG([0.5]))).toThrow(
      'Scotland Yard requires 3 to 6 players.'
    );
  });

  it('is deterministic for identical RNG sequences and varies with the RNG', () => {
    const ids = [playerId('a'), playerId('b'), playerId('c')];
    const first = ScotlandYardEngine.getInitialState(ids, mulberry32(17));
    const second = ScotlandYardEngine.getInitialState(ids, mulberry32(17));
    const third = ScotlandYardEngine.getInitialState(ids, mulberry32(18));
    expect(first).toEqual(second);
    expect(first.players.map(p => p.position)).not.toEqual(third.players.map(p => p.position));
  });
});

describe('QA Scotland Yard: immutability, malformed actions and restart', () => {
  it('does not mutate deeply frozen state when reducing moves', () => {
    const ids = [playerId('a'), playerId('b'), playerId('c')];
    const state = ScotlandYardEngine.getInitialState(ids, mulberry32(31));
    const frozen = deepFreeze(structuredClone(state));
    const snapshot = JSON.stringify(frozen);
    const mrX = frozen.players[0]!;
    const ticket = TICKETS.find(t => (mrX.tickets[t] ?? 0) > 0 && destinationsFrom(mrX.position, t).length > 0)!;
    const targetNode = destinationsFrom(mrX.position, ticket)[0]!;
    const res = ScotlandYardEngine.reduce(
      frozen,
      { type: 'MOVE', playerId: mrX.id, payload: { targetNode, ticketType: ticket } },
      mulberry32(4)
    );
    expect(res.success).toBe(true);
    expect(JSON.stringify(frozen)).toBe(snapshot);
    if (res.success) {
      expect(res.data.nextState).not.toBe(frozen);
      expect(res.data.nextState.players[0]!.position).toBe(targetNode);
    }
  });

  it('rejects malformed action objects without throwing', () => {
    const ids = [playerId('a'), playerId('b'), playerId('c')];
    const state = ScotlandYardEngine.getInitialState(ids, mulberry32(32));
    const bad = [
      {},
      { type: 'TELEPORT', playerId: ids[0]! },
      { type: '__proto__', playerId: ids[0]! },
      { type: 'MOVE', playerId: ids[1]!, payload: { targetNode: 1, ticketType: 'taxi' } },
      { type: 'MOVE', playerId: ids[0]!, payload: { targetNode: 0, ticketType: 'taxi' } },
      { type: 'MOVE', playerId: ids[0]!, payload: { targetNode: 9999, ticketType: 'taxi' } },
      { type: 'MOVE', playerId: ids[0]!, payload: { targetNode: 1, ticketType: 'ferry' } },
      { type: 'MOVE', playerId: ids[0]!, payload: { targetNode: 1, ticketType: 'constructor' } },
      { type: 'DOUBLE_MOVE', playerId: ids[1]!, payload: { move1: { targetNode: 1, ticketType: 'taxi' }, move2: { targetNode: 2, ticketType: 'taxi' } } }
    ];
    for (const action of bad) {
      expect(() => ScotlandYardEngine.isValidAction(state, action as ScotlandYardAction)).not.toThrow();
      expect(ScotlandYardEngine.isValidAction(state, action as ScotlandYardAction)).toBe(false);
      const res = ScotlandYardEngine.reduce(state, action as ScotlandYardAction, mulberry32(2));
      expect(res.success).toBe(false);
    }
  });

  it('allows RESTART_GAME from any seat after FINISHED and rejects unknown seats', () => {
    const ids = [playerId('a'), playerId('b'), playerId('c')];
    const finished: ScotlandYardState = {
      ...ScotlandYardEngine.getInitialState(ids, mulberry32(33)),
      status: 'FINISHED',
      winner: 'DETECTIVE'
    };
    expect(ScotlandYardEngine.isValidAction(finished, { type: 'SKIP_TURN', playerId: ids[0]! })).toBe(false);
    expect(ScotlandYardEngine.isValidAction(finished, { type: 'RESTART_GAME', playerId: ids[2]! })).toBe(true);
    expect(ScotlandYardEngine.isValidAction(finished, { type: 'RESTART_GAME', playerId: playerId('ghost') })).toBe(false);
    const res = ScotlandYardEngine.reduce(finished, { type: 'RESTART_GAME', playerId: ids[2]! }, mulberry32(5));
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.nextState.status).toBe('IN_PROGRESS');
      expect(res.data.nextState.currentTurn).toBe(1);
      expect(res.data.nextState.mrXLog).toEqual([]);
      expect(res.data.events).toContainEqual({ type: 'GAME_RESTARTED' });
    }
  });
});

describe('QA Scotland Yard: special rules and terminal outcomes', () => {
  function baseState(count = 3) {
    const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
    return ScotlandYardEngine.getInitialState(ids, mulberry32(40 + count));
  }

  function moveTo(state: ScotlandYardState, id: PlayerId, position: number, extraTickets: Partial<Record<TransportType, number>> = {}): ScotlandYardState {
    return {
      ...state,
      players: state.players.map(p =>
        p.id === id
          ? ({ ...p, position, tickets: { ...p.tickets, ...extraTickets } } as ScotlandYardPlayer)
          : p
      )
    };
  }

  it('detectives pay used tickets to Mr X and Mr X must spend tickets for moves', () => {
    let state = baseState(3);
    const [mrX, det1, det2] = state.players;
    // Find a taxi destination for det1 that does not collide with det2 or Mr X
    const det1Target = destinationsFrom(det1!.position, 'taxi').find(
      n => n !== det2!.position && n !== mrX!.position
    )!;
    state = { ...state, activePlayerId: det1!.id };
    const beforeMrXTaxi = mrX!.tickets.taxi;
    const res = ScotlandYardEngine.reduce(
      state,
      { type: 'MOVE', playerId: det1!.id, payload: { targetNode: det1Target, ticketType: 'taxi' } },
      mulberry32(1)
    );
    expect(res.success).toBe(true);
    if (!res.success) return;
    const nextDet = res.data.nextState.players.find(p => p.id === det1!.id)!;
    const nextMrX = res.data.nextState.players.find(p => p.id === mrX!.id)!;
    expect(nextDet.tickets.taxi).toBe(det1!.tickets.taxi - 1);
    expect(nextMrX.tickets.taxi).toBe(beforeMrXTaxi + 1);
    expect(nextDet.position).toBe(det1Target);
  });

  it('double move consumes one double ticket plus both move tickets', () => {
    let state = baseState(3);
    const mrX = state.players[0]!;
    // Find a first leg to a node that has a second taxi leg
    let action: ScotlandYardAction | null = null;
    const detectivePositions = new Set(state.players.slice(1).map(p => p.position));
    for (const firstTicket of TICKETS) {
      if ((mrX.tickets[firstTicket] ?? 0) <= 0) continue;
      for (const mid of destinationsFrom(mrX.position, firstTicket)) {
        if (detectivePositions.has(mid)) continue;
        for (const secondTicket of TICKETS) {
          if (secondTicket === 'secret') continue;
          const countAfterFirst = mrX.tickets[secondTicket] - (firstTicket === secondTicket ? 1 : 0);
          if (countAfterFirst <= 0) continue;
          for (const dest of destinationsFrom(mid, secondTicket)) {
            if (detectivePositions.has(dest)) continue;
            const candidate: ScotlandYardAction = {
              type: 'DOUBLE_MOVE',
              playerId: mrX.id,
              payload: { move1: { targetNode: mid, ticketType: firstTicket }, move2: { targetNode: dest, ticketType: secondTicket } }
            };
            if (ScotlandYardEngine.isValidAction(state, candidate)) {
              action = candidate;
              break;
            }
          }
          if (action) break;
        }
        if (action) break;
      }
      if (action) break;
    }
    expect(action).not.toBeNull();
    if (!action) return;
    const req = action as Extract<ScotlandYardAction, { type: 'DOUBLE_MOVE' }>;
    const res = ScotlandYardEngine.reduce(state, req, mulberry32(2));
    expect(res.success).toBe(true);
    if (!res.success) return;
    const nextMrX = res.data.nextState.players[0]!;
    expect(nextMrX.position).toBe(req.payload.move2.targetNode);
    expect(nextMrX.tickets.double).toBe(mrX.tickets.double! - 1);
    expect(nextMrX.tickets[req.payload.move1.ticketType]).toBe(
      mrX.tickets[req.payload.move1.ticketType] - (req.payload.move1.ticketType === req.payload.move2.ticketType ? 2 : 1)
    );
    expect(nextMrX.tickets[req.payload.move2.ticketType]).toBe(
      mrX.tickets[req.payload.move2.ticketType] - (req.payload.move1.ticketType === req.payload.move2.ticketType ? 2 : 1)
    );
    expect(res.data.nextState.mrXLog).toEqual([req.payload.move1.ticketType, req.payload.move2.ticketType]);
  });

  it('ends immediately when Mr X moves onto a detective or a detective catches Mr X', () => {
    const state = baseState(3);
    const [mrX, det1] = state.players;
    // Pick any legal Mr X move target and place a detective there.
    let ticket: TransportType | null = null;
    let target = -1;
    for (const t of TICKETS) {
      if ((mrX!.tickets[t] ?? 0) <= 0) continue;
      const dest = destinationsFrom(mrX!.position, t)[0];
      if (dest !== undefined) { ticket = t; target = dest; break; }
    }
    expect(ticket).not.toBeNull();
    const arranged = moveTo(state, det1!.id, target);
    const res = ScotlandYardEngine.reduce(
      arranged,
      { type: 'MOVE', playerId: mrX!.id, payload: { targetNode: target, ticketType: ticket! } },
      mulberry32(3)
    );
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.nextState.status).toBe('FINISHED');
      expect(res.data.nextState.winner).toBe('DETECTIVE');
      expect(res.data.events.some(e => e.type === 'GAME_OVER' && e.payload.winner === 'DETECTIVE')).toBe(true);
    }
  });

  it('ends with MR_X victory when 24 moves have been logged', () => {
    const state = baseState(3);
    const mrX = state.players[0]!;
    const staged: ScotlandYardState = { ...state, mrXLog: Array(23).fill('taxi') };
    let ticket: TransportType | null = null;
    let target = -1;
    for (const t of TICKETS) {
      if ((mrX.tickets[t] ?? 0) <= 0) continue;
      const dest = destinationsFrom(mrX.position, t).find(n => n !== state.players[1]!.position && n !== state.players[2]!.position);
      if (dest !== undefined) { ticket = t; target = dest; break; }
    }
    expect(ticket).not.toBeNull();
    const res = ScotlandYardEngine.reduce(
      staged,
      { type: 'MOVE', playerId: mrX.id, payload: { targetNode: target, ticketType: ticket! } },
      mulberry32(6)
    );
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.nextState.status).toBe('FINISHED');
      expect(res.data.nextState.winner).toBe('MR_X');
      expect(res.data.nextState.mrXLog).toHaveLength(24);
      expect(res.data.events.some(e => e.type === 'GAME_OVER' && e.payload.winner === 'MR_X')).toBe(true);
    }
  });

  it('skips stuck detectives and ends with MR_X victory when all detectives have no tickets', () => {
    const state = baseState(3);
    const [mrX, det1] = state.players;
    const staged: ScotlandYardState = {
      ...state,
      activePlayerId: det1!.id,
      players: state.players.map(p =>
        p.role === 'DETECTIVE' ? { ...p, tickets: { ...p.tickets, taxi: 0, bus: 0, underground: 0 } } : p
      )
    };
    const res = ScotlandYardEngine.reduce(staged, { type: 'SKIP_TURN', playerId: det1!.id }, mulberry32(7));
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.nextState.status).toBe('FINISHED');
      expect(res.data.nextState.winner).toBe('MR_X');
    }
    expect(mrX!.id).toBe(state.playerOrder[0]);
  });

  it('ends with DETECTIVE victory when Mr X is trapped and the turn wraps to him via SKIP_TURN', () => {
    const state = baseState(3);
    const [mrX, , det2] = state.players;
    const staged: ScotlandYardState = {
      ...state,
      activePlayerId: det2!.id,
      players: state.players.map(p =>
        p.role === 'MR_X'
          ? { ...p, tickets: { ...p.tickets, taxi: 0, bus: 0, underground: 0, secret: 0, double: 0 } }
          : p
      )
    };
    const res = ScotlandYardEngine.reduce(staged, { type: 'SKIP_TURN', playerId: det2!.id }, mulberry32(9));
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.nextState.status).toBe('FINISHED');
      expect(res.data.nextState.winner).toBe('DETECTIVE');
      expect(res.data.events).toContainEqual({
        type: 'GAME_OVER',
        payload: { winner: 'DETECTIVE', reason: 'Mr. X is trapped!' }
      });
    }
    expect(mrX!.id).toBe(state.playerOrder[0]);
  });

  it('SKIP_TURN advances active player without consuming tickets or logging a Mr X move', () => {
    const state = baseState(4);
    const mrX = state.players[0]!;
    const res = ScotlandYardEngine.reduce(state, { type: 'SKIP_TURN', playerId: mrX.id }, mulberry32(8));
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.nextState.activePlayerId).toBe(state.players[1]!.id);
      expect(res.data.nextState.players[0]!.tickets).toEqual(mrX.tickets);
      expect(res.data.nextState.mrXLog).toEqual([]);
      expect(res.data.events.some(e => e.type === 'TURN_SKIPPED')).toBe(true);
    }
  });
});

describe('QA Scotland Yard: randomized legal-action walk invariants', () => {
  it.each([3, 6])('maintains invariants across randomized legal turns with %i players', (count) => {
    const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
    const rng = mulberry32(700 + count);
    let state = ScotlandYardEngine.getInitialState(ids, mulberry32(800 + count));
    let steps = 0;
    for (; steps < 180; steps++) {
      checkInvariants(state, ids.map(String));
      if (state.status === 'FINISHED') break;
      const picked = pickValid(state, rng);
      expect(picked.state).not.toBe(state);
      state = picked.state;
    }
    expect(steps).toBeGreaterThan(20);
    checkInvariants(state, ids.map(String));
  });

  it('replays an identical trace deterministically for the same seeds', () => {
    const ids = [playerId('a'), playerId('b'), playerId('c')];
    const run = () => {
      const rng = mulberry32(901);
      let state = ScotlandYardEngine.getInitialState(ids, mulberry32(902));
      const snapshots: string[] = [];
      for (let i = 0; i < 80 && state.status !== 'FINISHED'; i++) {
        const picked = pickValid(state, rng);
        state = picked.state;
        snapshots.push(JSON.stringify(state));
      }
      return snapshots;
    };
    const first = run();
    const second = run();
    expect(first.length).toBeGreaterThan(10);
    expect(first).toEqual(second);
  });
});

describe('QA Scotland Yard: hidden-information projection matrix', () => {
  function moveMrXstate() {
    const ids = [playerId('mrX'), playerId('det1'), playerId('det2'), playerId('det3')];
    const base = ScotlandYardEngine.getInitialState(ids, mulberry32(55));
    // Put Mr X at a known node and log enough moves to test reveal / non-reveal.
    const moved: ScotlandYardState = {
      ...base,
      players: base.players.map((p, idx) =>
        idx === 0 ? { ...p, position: 46 } : { ...p, position: 10 + idx }
      ),
      mrXLog: ['taxi']
    };
    return { ids, state: moved };
  }

  it('shows Mr X true position only to Mr X on non-reveal turns', () => {
    const { ids, state } = moveMrXstate();
    const snapshot = structuredClone(state);
    const frozen = deepFreeze(structuredClone(state));
    const asMrX = ScotlandYardEngine.getStateForPlayer!(frozen, ids[0]!);
    expect(asMrX.players[0]!.position).toBe(46);
    expect(JSON.stringify(frozen)).toBe(JSON.stringify(snapshot));

    for (const viewer of [ids[1]!, ids[2]!, playerId('__spectator__')]) {
      const projected = ScotlandYardEngine.getStateForPlayer!(state, viewer);
      expect(projected).not.toBe(state);
      expect(projected.players[0]!.position).toBe(0);
      expect(projected.players.slice(1).map(p => p.position)).toEqual([11, 12, 13]);
      expect(projected.players[0]!.tickets).toEqual(state.players[0]!.tickets);
      expect(state.players[0]!.position).toBe(46);
    }
  });

  it.each([3, 8, 13, 18, 24])('reveals Mr X position to everyone on reveal log length %i', (logLength) => {
    const { ids, state } = moveMrXstate();
    const revealState: ScotlandYardState = { ...state, mrXLog: Array(logLength).fill('taxi') };
    for (const viewer of [ids[1]!, playerId('__spectator__')]) {
      const projected = ScotlandYardEngine.getStateForPlayer!(revealState, viewer);
      expect(projected.players[0]!.position).toBe(46);
    }
  });

  it('reveals Mr X position to everyone once FINISHED', () => {
    const { ids, state } = moveMrXstate();
    const finished: ScotlandYardState = { ...state, status: 'FINISHED', winner: 'MR_X', mrXLog: ['taxi'] };
    expect(ScotlandYardEngine.getStateForPlayer!(finished, ids[2]!).players[0]!.position).toBe(46);
    expect(ScotlandYardEngine.getStateForPlayer!(finished, playerId('__spectator__')).players[0]!.position).toBe(46);
  });

  it('never leaks Mr X position through the PLAYER_MOVED event payload on non-reveal turns', () => {
    const state = ScotlandYardEngine.getInitialState([playerId('a'), playerId('b'), playerId('c')], mulberry32(56));
    const mrX = state.players[0]!;
    let ticket: TransportType | null = null;
    let target = -1;
    for (const t of TICKETS) {
      if ((mrX.tickets[t] ?? 0) <= 0) continue;
      const dest = destinationsFrom(mrX.position, t).find(n => n !== state.players[1]!.position && n !== state.players[2]!.position);
      if (dest !== undefined) { ticket = t; target = dest; break; }
    }
    const res = ScotlandYardEngine.reduce(
      state,
      { type: 'MOVE', playerId: mrX.id, payload: { targetNode: target, ticketType: ticket! } },
      mulberry32(2)
    );
    expect(res.success).toBe(true);
    if (res.success) {
      const moved = res.data.events.find(e => e.type === 'PLAYER_MOVED');
      expect(moved).toBeDefined();
      if (moved && moved.type === 'PLAYER_MOVED') {
        expect(moved.payload.targetNode).toBeUndefined();
        expect(moved.payload.ticketType).toBe(ticket);
      }
    }
  });
});
