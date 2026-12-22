import { describe, expect, it } from 'vitest';
import { playerId, type IRandomProvider } from '@packages/engine-core';
import {
  countHandCards,
  ROUTES,
  TicketToRideEngine,
  TRAIN_CARD_TYPES,
  type TicketToRideAction,
  type TicketToRideState
} from '../src';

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

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function totalTrainCardsInGame(state: TicketToRideState): number {
  const playerCards = state.players.reduce((sum, p) => sum + countHandCards(p.hand), 0);
  const faceUp = state.faceUpCards.filter(c => c !== null).length;
  return playerCards + faceUp + state.trainDeck.length + state.trainDiscardPile.length;
}

function totalDestinationTicketsInGame(state: TicketToRideState): number {
  const kept = state.players.reduce((sum, p) => sum + p.tickets.length, 0);
  const pending = state.players.reduce((sum, p) => sum + p.pendingTickets.length, 0);
  return kept + pending + state.destinationDeck.length;
}

describe('QA TicketToRideEngine: hidden-info projection & conservation invariants', () => {
  it('masks decks and opponent hands/tickets while IN_PROGRESS across all seats & spectator', () => {
    for (const count of [2, 3, 4, 5]) {
      const ids = Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
      const state = TicketToRideEngine.getInitialState(ids, mulberry32(900 + count));

      for (const viewer of [...ids, playerId('__spectator__')]) {
        const projected = TicketToRideEngine.getStateForPlayer!(state, viewer);
        expect(projected.trainDeck).toEqual([]);
        expect(projected.trainDeckCount).toBe(state.trainDeckCount);
        expect(projected.trainDiscardPile).toEqual([]);
        expect(projected.destinationDeck).toEqual([]);
        expect(projected.destinationDeckCount).toBe(state.destinationDeckCount);
        expect(projected.faceUpCards).toEqual(state.faceUpCards);

        for (const p of projected.players) {
          if (p.id === viewer) {
            expect(p.hand).toEqual(state.players.find(orig => orig.id === viewer)!.hand);
            expect(p.pendingTickets).toHaveLength(3);
          } else {
            for (const t of TRAIN_CARD_TYPES) {
              expect(p.hand[t]).toBe(0);
            }
            expect(p.handCount).toBe(4);
            expect(p.tickets).toEqual([]);
            expect(p.pendingTickets).toEqual([]);
            expect(p.pendingTicketCount).toBe(3);
          }
        }
      }
    }
  });

  it('conserves 110 train cards, 30 destination tickets, 45 trains/player, and never mutates frozen input state', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
    const rng = mulberry32(1337);
    let state: TicketToRideState = TicketToRideEngine.getInitialState(ids, rng);

    expect(totalTrainCardsInGame(state)).toBe(110);
    expect(totalDestinationTicketsInGame(state)).toBe(30);

    for (let step = 0; step < 120 && state.status === 'IN_PROGRESS'; step++) {
      const frozen = deepFreeze(structuredClone(state));
      let action: TicketToRideAction;

      if (state.phase === 'INITIAL_TICKETS') {
        const pid = state.pendingPlayers[0]!;
        const p = state.players.find(pl => pl.id === pid)!;
        action = {
          type: 'KEEP_TICKETS',
          playerId: pid,
          ticketIds: p.pendingTickets.slice(0, 2).map(t => t.id)
        };
      } else {
        const actor = state.players.find(pl => pl.id === state.activePlayerId)!;
        if (state.turnSubPhase === 'DRAW_TICKETS') {
          action = {
            type: 'KEEP_TICKETS',
            playerId: actor.id,
            ticketIds: [actor.pendingTickets[0]!.id]
          };
        } else if (state.turnSubPhase === 'DRAW_CARDS') {
          const safeIdx = state.faceUpCards.findIndex(c => c !== null && c !== 'LOCOMOTIVE');
          action = {
            type: 'DRAW_TRAIN_CARD',
            playerId: actor.id,
            source: state.trainDeck.length > 0 || state.trainDiscardPile.length > 0 ? 'DECK' : safeIdx
          };
        } else {
          // Try claiming the first affordable route
          let claimAction: TicketToRideAction | null = null;
          for (const route of ROUTES) {
            for (const color of ['BLUE', 'RED', 'GREEN', 'YELLOW', 'BLACK', 'WHITE', 'ORANGE', 'PURPLE'] as const) {
              const candidate: TicketToRideAction = {
                type: 'CLAIM_ROUTE',
                playerId: actor.id,
                routeId: route.id,
                cardColor: color,
                locomotives: Math.max(0, route.length - actor.hand[color])
              };
              if (TicketToRideEngine.isValidAction(frozen, candidate)) {
                claimAction = candidate;
                break;
              }
            }
            if (claimAction) break;
          }
          action = claimAction ?? {
            type: 'DRAW_TRAIN_CARD',
            playerId: actor.id,
            source: state.trainDeck.length > 0 || state.trainDiscardPile.length > 0 ? 'DECK' : 0
          };
        }
      }

      expect(TicketToRideEngine.isValidAction(frozen, action)).toBe(true);
      const res = TicketToRideEngine.reduce(frozen, action, rng);
      expect(res.success).toBe(true);
      if (!res.success) break;

      state = res.data.nextState;
      expect(totalTrainCardsInGame(state)).toBe(110);
      expect(totalDestinationTicketsInGame(state)).toBe(30);
      expect(state.faceUpCards.filter(c => c === 'LOCOMOTIVE').length).toBeLessThan(3);

      for (const p of state.players) {
        const spentTrains = Object.entries(state.claimedRoutes).reduce((sum, [rid, owner]) => {
          if (owner !== p.id) return sum;
          return sum + ROUTES.find(r => r.id === rid)!.length;
        }, 0);
        expect(p.remainingTrains + spentTrains).toBe(45);
      }

      // Public events never leak blind deck draw card identities
      for (const ev of res.data.events) {
        if (ev.type === 'TRAIN_CARD_DRAWN' && ev.source === 'DECK') {
          expect(ev.card).toBe('HIDDEN');
        }
      }
    }
  });
});
