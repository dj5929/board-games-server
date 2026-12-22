import { describe, expect, it } from 'vitest';
import { playerId } from '@packages/engine-core';
import {
  ScotlandYardEngine,
  type ScotlandYardPlayer,
  type ScotlandYardState,
  type TransportType,
} from '@packages/scotland-yard-engine';
import { getReachableMoveOptions } from '../scotlandYardMoves';

function makeState(options: {
  mrXPosition?: number;
  mrXTickets?: Partial<Record<TransportType | 'double', number>>;
  detectivePositions?: [number, number];
  detectivePlayerPosition?: number;
} = {}): ScotlandYardState {
  const base = ScotlandYardEngine.getInitialState(
    [playerId('p1'), playerId('p2'), playerId('p3')],
    { next: () => 0.5 }
  );
  const [p2Pos, p3Pos] = options.detectivePositions ?? [50, 91];
  return {
    ...base,
    status: 'IN_PROGRESS',
    activePlayerId: playerId('p1'),
    players: base.players.map(player => {
      if (player.role === 'MR_X') {
        return {
          ...player,
          position: options.mrXPosition ?? 1,
          tickets: {
            taxi: 1,
            bus: 1,
            underground: 1,
            secret: 0,
            double: 2,
            ...options.mrXTickets,
          },
        };
      }
      if (player.id === 'p2') {
        return { ...player, position: options.detectivePlayerPosition ?? p2Pos };
      }
      return { ...player, position: p3Pos };
    }),
  };
}

function player(state: ScotlandYardState, id: string): ScotlandYardPlayer {
  return state.players.find(p => p.id === id)!;
}

describe('getReachableMoveOptions', () => {
  it('groups destinations and orders taxis, buses, underground and secret tickets', () => {
    const state = makeState();
    const options = getReachableMoveOptions({
      state,
      player: player(state, 'p1'),
      fromNode: 1,
    });

    expect(options).toEqual([
      { targetNode: 8, ticketTypes: ['taxi'] },
      { targetNode: 9, ticketTypes: ['taxi'] },
      { targetNode: 46, ticketTypes: ['bus', 'underground'] },
      { targetNode: 58, ticketTypes: ['bus'] },
    ]);
  });

  it('filters options by an explicitly selected ticket', () => {
    const state = makeState();
    const mrX = player(state, 'p1');
    expect(
      getReachableMoveOptions({ state, player: mrX, fromNode: 1, selectedTicket: 'underground' })
    ).toEqual([{ targetNode: 46, ticketTypes: ['underground'] }]);
    expect(
      getReachableMoveOptions({ state, player: mrX, fromNode: 1, selectedTicket: 'taxi' })
    ).toEqual([
      { targetNode: 8, ticketTypes: ['taxi'] },
      { targetNode: 9, ticketTypes: ['taxi'] },
    ]);
  });

  it("lets Mr. X spend a secret ticket on any connection, including secret-only edges", () => {
    const state = makeState({
      mrXPosition: 108,
      mrXTickets: { taxi: 0, bus: 0, underground: 0, secret: 1 },
    });
    const options = getReachableMoveOptions({
      state,
      player: player(state, 'p1'),
      fromNode: 108,
    });

    expect(options.map(o => o.targetNode)).toEqual([105, 115, 116, 117, 119, 135]);
    expect(options.every(o => o.ticketTypes.join(',') === 'secret')).toBe(true);
  });

  it('blocks detectives from landing on another detective but allows Mr. X', () => {
    const state = makeState({
      mrXPosition: 1,
      detectivePositions: [1, 8],
      detectivePlayerPosition: 1,
    });
    const detective = player(state, 'p2');
    expect(
      getReachableMoveOptions({ state, player: detective, fromNode: 1, selectedTicket: 'auto' })
    ).toEqual([
      { targetNode: 9, ticketTypes: ['taxi'] },
      { targetNode: 46, ticketTypes: ['bus', 'underground'] },
      { targetNode: 58, ticketTypes: ['bus'] },
    ]);

    const mrX = player(state, 'p1');
    expect(
      getReachableMoveOptions({ state, player: mrX, fromNode: 1 }).some(o => o.targetNode === 8)
    ).toBe(true);
  });

  it('requires two of the same ticket for the second leg of a double move', () => {
    const state = makeState({
      mrXPosition: 46,
      mrXTickets: { taxi: 1, bus: 1, underground: 0, secret: 0 },
    });
    const mrX = player(state, 'p1');
    const secondLegWithOneTaxi = getReachableMoveOptions({
      state,
      player: mrX,
      fromNode: 46,
      doubleMoveFirstLeg: { targetNode: 1, ticketType: 'taxi' },
    });
    // Taxi neighbours are suppressed (only 1 taxi remains, but the first leg also uses taxi).
    expect(secondLegWithOneTaxi).toEqual([
      { targetNode: 1, ticketTypes: ['bus'] },
      { targetNode: 34, ticketTypes: ['bus'] },
      { targetNode: 58, ticketTypes: ['bus'] },
      { targetNode: 78, ticketTypes: ['bus'] },
    ]);

    const twoTaxiState = makeState({
      mrXPosition: 46,
      mrXTickets: { taxi: 2, bus: 1, underground: 0, secret: 0 },
    });
    const secondLegWithTwoTaxis = getReachableMoveOptions({
      state: twoTaxiState,
      player: player(twoTaxiState, 'p1'),
      fromNode: 46,
      doubleMoveFirstLeg: { targetNode: 1, ticketType: 'taxi' },
    });
    expect(secondLegWithTwoTaxis.find(o => o.targetNode === 33)?.ticketTypes).toEqual(['taxi']);
    expect(secondLegWithTwoTaxis.find(o => o.targetNode === 1)?.ticketTypes).toEqual(['bus']);
  });

  it('returns no options once the game is finished', () => {
    const state = { ...makeState(), status: 'FINISHED' as const, winner: 'DETECTIVE' as const };
    expect(
      getReachableMoveOptions({ state, player: player(state, 'p1'), fromNode: 1 })
    ).toEqual([]);
  });
});
