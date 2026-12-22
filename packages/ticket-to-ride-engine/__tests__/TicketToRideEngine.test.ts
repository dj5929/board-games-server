import { describe, expect, it } from 'vitest';
import { playerId, type IRandomProvider, type PlayerId } from '@packages/engine-core';
import {
  buildTrainCarDeck,
  CITIES,
  computeLongestContinuousPath,
  createEmptyHand,
  DESTINATION_TICKETS,
  ROUTE_SCORE_TABLE,
  ROUTES,
  TicketToRideEngine,
  type TicketToRideState
} from '../src';

function createSeededRng(seed: number): IRandomProvider {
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

function makePlayers(count: number): PlayerId[] {
  return Array.from({ length: count }, (_, i) => playerId(`p${i + 1}`));
}

function finishInitialTickets(state: TicketToRideState, rng: IRandomProvider): TicketToRideState {
  let curr = state;
  for (const p of curr.players) {
    const keep = p.pendingTickets.slice(0, 2).map(t => t.id);
    const res = TicketToRideEngine.reduce(curr, { type: 'KEEP_TICKETS', playerId: p.id, ticketIds: keep }, rng);
    expect(res.success).toBe(true);
    if (res.success) curr = res.data.nextState;
  }
  return curr;
}

describe('Ticket to Ride Map & Components', () => {
  it('defines exact USA 2015 components: 36 cities, 100 routes, 110 train cards, 30 tickets', () => {
    expect(CITIES).toHaveLength(36);
    expect(ROUTES).toHaveLength(100);
    const doubleRoutes = ROUTES.filter(r => r.doublePartnerId !== null);
    expect(doubleRoutes).toHaveLength(44); // 22 double-route pairs
    expect(DESTINATION_TICKETS).toHaveLength(30);

    const deck = buildTrainCarDeck();
    expect(deck).toHaveLength(110);
    expect(deck.filter(c => c === 'LOCOMOTIVE')).toHaveLength(14);
    expect(deck.filter(c => c === 'BLUE')).toHaveLength(12);
    expect(ROUTE_SCORE_TABLE).toEqual({ 1: 1, 2: 2, 3: 4, 4: 7, 5: 10, 6: 15 });
  });
});

describe('TicketToRideEngine Setup & Initial Tickets', () => {
  it('rejects fewer than 2 or more than 5 players', () => {
    const rng = createSeededRng(1);
    expect(() => TicketToRideEngine.getInitialState(makePlayers(1), rng)).toThrow();
    expect(() => TicketToRideEngine.getInitialState(makePlayers(6), rng)).toThrow();
  });

  it('deals 4 train cards, 3 pending tickets, 45 trains, and 5 face-up cards', () => {
    const rng = createSeededRng(42);
    const state = TicketToRideEngine.getInitialState(makePlayers(3), rng);

    expect(state.status).toBe('IN_PROGRESS');
    expect(state.phase).toBe('INITIAL_TICKETS');
    expect(state.players).toHaveLength(3);
    expect(state.pendingPlayers).toEqual(makePlayers(3));
    expect(state.faceUpCards).toHaveLength(5);
    expect(state.faceUpCards.filter(c => c === 'LOCOMOTIVE').length).toBeLessThan(3);

    for (const p of state.players) {
      expect(p.remainingTrains).toBe(45);
      expect(p.handCount).toBe(4);
      expect(p.pendingTickets).toHaveLength(3);
      expect(p.tickets).toHaveLength(0);
    }
    expect(state.destinationDeckCount).toBe(30 - 3 * 3);
  });

  it('requires keeping at least 2 initial tickets and returns unkept tickets to bottom of deck', () => {
    const rng = createSeededRng(7);
    const init = TicketToRideEngine.getInitialState(makePlayers(2), rng);
    const p1 = init.players[0]!;
    const p2 = init.players[1]!;

    // Reject keeping only 1 ticket
    const bad = TicketToRideEngine.reduce(
      init,
      { type: 'KEEP_TICKETS', playerId: p1.id, ticketIds: [p1.pendingTickets[0]!.id] },
      rng
    );
    expect(bad.success).toBe(false);

    // Reject duplicate ticket IDs
    const dup = TicketToRideEngine.reduce(
      init,
      {
        type: 'KEEP_TICKETS',
        playerId: p1.id,
        ticketIds: [p1.pendingTickets[0]!.id, p1.pendingTickets[0]!.id]
      },
      rng
    );
    expect(dup.success).toBe(false);

    // Keep 2 for p1; returned ticket goes to bottom
    const returnedId = p1.pendingTickets[2]!.id;
    const res1 = TicketToRideEngine.reduce(
      init,
      {
        type: 'KEEP_TICKETS',
        playerId: p1.id,
        ticketIds: [p1.pendingTickets[0]!.id, p1.pendingTickets[1]!.id]
      },
      rng
    );
    expect(res1.success).toBe(true);
    if (!res1.success) return;
    expect(res1.data.nextState.destinationDeck.at(-1)?.id).toBe(returnedId);
    expect(res1.data.nextState.phase).toBe('INITIAL_TICKETS');
    expect(res1.data.nextState.pendingPlayers).toEqual([p2.id]);

    // p2 keeps all 3 -> transitions to MAIN_TURN
    const res2 = TicketToRideEngine.reduce(
      res1.data.nextState,
      {
        type: 'KEEP_TICKETS',
        playerId: p2.id,
        ticketIds: p2.pendingTickets.map(t => t.id)
      },
      rng
    );
    expect(res2.success).toBe(true);
    if (!res2.success) return;
    expect(res2.data.nextState.phase).toBe('MAIN_TURN');
    expect(res2.data.nextState.turnSubPhase).toBe('TURN_START');
    expect(res2.data.nextState.activePlayerId).toBe(p1.id);
    expect(res2.data.nextState.drawsRemaining).toBe(2);
  });
});

describe('TicketToRideEngine Train Car Drawing & Locomotive Rules', () => {
  it('allows drawing 2 blind cards from deck even if 1st blind draw is a Locomotive', () => {
    const rng = createSeededRng(99);
    const base = finishInitialTickets(TicketToRideEngine.getInitialState(makePlayers(2), rng), rng);
    const rigged: TicketToRideState = {
      ...base,
      trainDeck: ['LOCOMOTIVE', 'BLUE', 'RED'],
      trainDeckCount: 3
    };

    const r1 = TicketToRideEngine.reduce(
      rigged,
      { type: 'DRAW_TRAIN_CARD', playerId: playerId('p1'), source: 'DECK' },
      rng
    );
    expect(r1.success).toBe(true);
    if (!r1.success) return;
    expect(r1.data.nextState.turnSubPhase).toBe('DRAW_CARDS');
    expect(r1.data.nextState.drawsRemaining).toBe(1);
    expect(r1.data.nextState.activePlayerId).toBe('p1');
    expect(r1.data.events.some(e => e.type === 'TRAIN_CARD_DRAWN' && e.card === 'HIDDEN')).toBe(true);

    const r2 = TicketToRideEngine.reduce(
      r1.data.nextState,
      { type: 'DRAW_TRAIN_CARD', playerId: playerId('p1'), source: 'DECK' },
      rng
    );
    expect(r2.success).toBe(true);
    if (!r2.success) return;
    expect(r2.data.nextState.activePlayerId).toBe('p2');
    expect(r2.data.nextState.turnSubPhase).toBe('TURN_START');
    expect(r2.data.nextState.players[0]!.handCount).toBe(6);
  });

  it('ends turn immediately on face-up Locomotive 1st draw and blocks face-up Locomotive on 2nd draw', () => {
    const rng = createSeededRng(5);
    const base = finishInitialTickets(TicketToRideEngine.getInitialState(makePlayers(2), rng), rng);
    const rigged: TicketToRideState = {
      ...base,
      faceUpCards: ['LOCOMOTIVE', 'RED', 'BLUE', 'GREEN', 'YELLOW'],
      trainDeck: ['BLACK', 'WHITE', 'ORANGE'],
      trainDeckCount: 3
    };

    // Taking face-up Locomotive ends turn immediately
    const takeLoco = TicketToRideEngine.reduce(
      rigged,
      { type: 'DRAW_TRAIN_CARD', playerId: playerId('p1'), source: 0 },
      rng
    );
    expect(takeLoco.success).toBe(true);
    if (!takeLoco.success) return;
    expect(takeLoco.data.nextState.activePlayerId).toBe('p2');
    expect(takeLoco.data.nextState.players[0]!.handCount).toBe(5);

    // Taking non-Locomotive first allows 2nd non-Locomotive draw, rejects face-up Locomotive
    const takeRed = TicketToRideEngine.reduce(
      rigged,
      { type: 'DRAW_TRAIN_CARD', playerId: playerId('p1'), source: 1 },
      rng
    );
    expect(takeRed.success).toBe(true);
    if (!takeRed.success) return;
    expect(takeRed.data.nextState.turnSubPhase).toBe('DRAW_CARDS');
    expect(takeRed.data.nextState.drawsRemaining).toBe(1);

    const badLoco = TicketToRideEngine.reduce(
      takeRed.data.nextState,
      { type: 'DRAW_TRAIN_CARD', playerId: playerId('p1'), source: 0 },
      rng
    );
    expect(badLoco.success).toBe(false);
  });

  it('wipes all 5 face-up cards when 3 Locomotives appear and reshuffles discard when deck empties', () => {
    const rng = createSeededRng(12);
    const base = finishInitialTickets(TicketToRideEngine.getInitialState(makePlayers(2), rng), rng);
    const rigged: TicketToRideState = {
      ...base,
      faceUpCards: ['LOCOMOTIVE', 'LOCOMOTIVE', 'RED', 'BLUE', 'GREEN'],
      trainDeck: ['LOCOMOTIVE'],
      trainDeckCount: 1,
      trainDiscardPile: ['WHITE', 'BLACK', 'ORANGE', 'PURPLE', 'YELLOW', 'RED'],
      trainDiscardCount: 6
    };

    const res = TicketToRideEngine.reduce(
      rigged,
      { type: 'DRAW_TRAIN_CARD', playerId: playerId('p1'), source: 2 },
      rng
    );
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.events.some(e => e.type === 'FACE_UP_WIPED')).toBe(true);
    expect(res.data.events.some(e => e.type === 'TRAIN_DECK_RESHUFFLED')).toBe(true);
    expect(res.data.nextState.faceUpCards.filter(c => c === 'LOCOMOTIVE').length).toBeLessThan(3);
  });
});

describe('TicketToRideEngine Route Claiming & Double Routes', () => {
  it('claims colored and gray routes with wilds and enforces 2-3p vs 4-5p double-route rules', () => {
    const rng = createSeededRng(15);
    const base2p = finishInitialTickets(TicketToRideEngine.getInitialState(makePlayers(2), rng), rng);
    const p1 = playerId('p1');
    const p2 = playerId('p2');

    const rich2p: TicketToRideState = {
      ...base2p,
      players: base2p.players.map(p => ({
        ...p,
        hand: {
          ...p.hand,
          RED: 6,
          BLUE: 6,
          GREEN: 6,
          LOCOMOTIVE: 4
        },
        handCount: 22
      }))
    };

    // Double route: SEATTLE__VANCOUVER__1 (length 1, GRAY)
    const claim1 = TicketToRideEngine.reduce(
      rich2p,
      {
        type: 'CLAIM_ROUTE',
        playerId: p1,
        routeId: 'SEATTLE__VANCOUVER__1',
        cardColor: 'BLUE',
        locomotives: 0
      },
      rng
    );
    expect(claim1.success).toBe(true);
    if (!claim1.success) return;
    expect(claim1.data.nextState.players[0]!.score).toBe(1);
    expect(claim1.data.nextState.players[0]!.remainingTrains).toBe(44);

    // In 2-player game, partner SEATTLE__VANCOUVER__2 is now CLOSED to p2
    const closed2p = TicketToRideEngine.reduce(
      claim1.data.nextState,
      {
        type: 'CLAIM_ROUTE',
        playerId: p2,
        routeId: 'SEATTLE__VANCOUVER__2',
        cardColor: 'RED',
        locomotives: 0
      },
      rng
    );
    expect(closed2p.success).toBe(false);

    // In 4-player game, partner IS open to p2, but NOT to p1
    const base4p = finishInitialTickets(TicketToRideEngine.getInitialState(makePlayers(4), rng), rng);
    const rich4p: TicketToRideState = {
      ...base4p,
      players: base4p.players.map(p => ({
        ...p,
        hand: { ...p.hand, RED: 6, BLUE: 6, LOCOMOTIVE: 4 },
        handCount: 16
      }))
    };
    const r4_1 = TicketToRideEngine.reduce(
      rich4p,
      { type: 'CLAIM_ROUTE', playerId: p1, routeId: 'SEATTLE__VANCOUVER__1', cardColor: 'BLUE', locomotives: 0 },
      rng
    );
    expect(r4_1.success).toBe(true);
    if (!r4_1.success) return;

    const r4_2 = TicketToRideEngine.reduce(
      r4_1.data.nextState,
      { type: 'CLAIM_ROUTE', playerId: p2, routeId: 'SEATTLE__VANCOUVER__2', cardColor: 'RED', locomotives: 0 },
      rng
    );
    expect(r4_2.success).toBe(true);

    // Same player cannot claim both sides of a double route in 4p either
    let afterOthers = r4_1.data.nextState;
    for (const pid of ['p2', 'p3', 'p4']) {
      const step = TicketToRideEngine.reduce(
        afterOthers,
        { type: 'DRAW_TRAIN_CARD', playerId: playerId(pid), source: 'DECK' },
        rng
      );
      if (step.success) {
        const step2 = TicketToRideEngine.reduce(
          step.data.nextState,
          { type: 'DRAW_TRAIN_CARD', playerId: playerId(pid), source: 'DECK' },
          rng
        );
        if (step2.success) afterOthers = step2.data.nextState;
      }
    }
    const selfBoth = TicketToRideEngine.reduce(
      afterOthers,
      { type: 'CLAIM_ROUTE', playerId: p1, routeId: 'SEATTLE__VANCOUVER__2', cardColor: 'RED', locomotives: 0 },
      rng
    );
    expect(selfBoth.success).toBe(false);
  });

  it('allows claiming a colored route using wilds + matching color or pure Locomotives, and rejects mismatched color', () => {
    const rng = createSeededRng(21);
    const base = finishInitialTickets(TicketToRideEngine.getInitialState(makePlayers(2), rng), rng);
    const rigged: TicketToRideState = {
      ...base,
      players: base.players.map(p => ({
        ...p,
        hand: { ...p.hand, BLUE: 2, RED: 5, LOCOMOTIVE: 3 },
        handCount: 10
      }))
    };

    // MONTREAL__NEW_YORK is length 3, BLUE
    const badColor = TicketToRideEngine.reduce(
      rigged,
      { type: 'CLAIM_ROUTE', playerId: playerId('p1'), routeId: 'MONTREAL__NEW_YORK', cardColor: 'RED', locomotives: 0 },
      rng
    );
    expect(badColor.success).toBe(false);

    // 2 BLUE + 1 LOCOMOTIVE -> valid!
    const validMixed = TicketToRideEngine.reduce(
      rigged,
      { type: 'CLAIM_ROUTE', playerId: playerId('p1'), routeId: 'MONTREAL__NEW_YORK', cardColor: 'BLUE', locomotives: 1 },
      rng
    );
    expect(validMixed.success).toBe(true);
    if (!validMixed.success) return;
    expect(validMixed.data.nextState.players[0]!.score).toBe(4);
    expect(validMixed.data.nextState.players[0]!.hand.BLUE).toBe(0);
    expect(validMixed.data.nextState.players[0]!.hand.LOCOMOTIVE).toBe(2);

    // Pure Locomotives (3 Locomotives on a BLUE route for p2) -> valid!
    const validPureLoco = TicketToRideEngine.reduce(
      validMixed.data.nextState,
      { type: 'CLAIM_ROUTE', playerId: playerId('p2'), routeId: 'CHARLESTON__MIAMI', cardColor: 'PURPLE', locomotives: 4 },
      rng
    );
    expect(validPureLoco.success).toBe(false); // only has 3 locomotives

    const validPureLoco3 = TicketToRideEngine.reduce(
      validMixed.data.nextState,
      { type: 'CLAIM_ROUTE', playerId: playerId('p2'), routeId: 'LAS_VEGAS__SALT_LAKE_CITY', cardColor: 'ORANGE', locomotives: 3 },
      rng
    );
    expect(validPureLoco3.success).toBe(true);
  });
});

describe('TicketToRideEngine Final Round, Longest Path & Scoring', () => {
  it('computes Longest Continuous Path across loops without reusing edges', () => {
    // Triangle (A-B len 2, B-C len 3, C-A len 4) + tail C-D len 5 => best path D->C->A->B->C = 5+4+2+3 = 14!
    const routes = [
      ROUTES.find(r => r.id === 'SEATTLE__VANCOUVER__1')!, // len 1
      ROUTES.find(r => r.id === 'CALGARY__SEATTLE')!, // len 4
      ROUTES.find(r => r.id === 'CALGARY__VANCOUVER')!, // len 3
      ROUTES.find(r => r.id === 'CALGARY__WINNIPEG')! // len 6
    ];
    expect(computeLongestContinuousPath(routes)).toBe(14);
  });

  it('triggers final round when a player ends turn with <= 2 trains, gives every player (including trigger) 1 final turn, and scores tickets + longest path', () => {
    const rng = createSeededRng(77);
    const base = finishInitialTickets(TicketToRideEngine.getInitialState(makePlayers(2), rng), rng);
    const p1 = playerId('p1');
    const p2 = playerId('p2');

    const nearEnd: TicketToRideState = {
      ...base,
      players: [
        {
          ...base.players[0]!,
          remainingTrains: 3,
          hand: { ...base.players[0]!.hand, BLUE: 5, RED: 5, LOCOMOTIVE: 5 },
          handCount: 15,
          tickets: [{ id: 'DEN_ELP', cityA: 'DENVER', cityB: 'EL_PASO', points: 4 }],
          ticketCount: 1
        },
        {
          ...base.players[1]!,
          remainingTrains: 10,
          hand: { ...base.players[1]!.hand, BLUE: 5, RED: 5, LOCOMOTIVE: 5 },
          handCount: 15,
          tickets: [{ id: 'SEA_NYC', cityA: 'SEATTLE', cityB: 'NEW_YORK', points: 22 }],
          ticketCount: 1
        }
      ]
    };

    // p1 claims DENVER__SANTA_FE (len 2) -> remainingTrains = 1 <= 2 -> triggers final round!
    const triggerRes = TicketToRideEngine.reduce(
      nearEnd,
      { type: 'CLAIM_ROUTE', playerId: p1, routeId: 'DENVER__SANTA_FE', cardColor: 'BLUE', locomotives: 0 },
      rng
    );
    expect(triggerRes.success).toBe(true);
    if (!triggerRes.success) return;
    expect(triggerRes.data.nextState.status).toBe('IN_PROGRESS');
    expect(triggerRes.data.nextState.finalRoundTriggerPlayerId).toBe(p1);
    expect(triggerRes.data.nextState.finalTurnsRemaining).toBe(2);
    expect(triggerRes.data.events.some(e => e.type === 'FINAL_ROUND_TRIGGERED')).toBe(true);

    // p2 takes their final turn (draws cards)
    const p2Draw1 = TicketToRideEngine.reduce(
      triggerRes.data.nextState,
      { type: 'DRAW_TRAIN_CARD', playerId: p2, source: 'DECK' },
      rng
    );
    expect(p2Draw1.success).toBe(true);
    if (!p2Draw1.success) return;
    const p2Draw2 = TicketToRideEngine.reduce(
      p2Draw1.data.nextState,
      { type: 'DRAW_TRAIN_CARD', playerId: p2, source: 'DECK' },
      rng
    );
    expect(p2Draw2.success).toBe(true);
    if (!p2Draw2.success) return;
    expect(p2Draw2.data.nextState.status).toBe('IN_PROGRESS');
    expect(p2Draw2.data.nextState.activePlayerId).toBe(p1);
    expect(p2Draw2.data.nextState.finalTurnsRemaining).toBe(1);

    // p1 takes their final turn: claims EL_PASO__SANTA_FE? (len 2 -> wait p1 only has 1 train left! Claims VANCOUVER__SEATTLE__1 len 1, or draws cards)
    // Wait: let's have p1 draw cards or claim ATLANTA__NASHVILLE (len 1).
    // Actually if p1 claims EL_PASO__SANTA_FE it's len 2 which > 1 train, so let's verify p1 cannot claim len 2 with 1 train, then draw 2 cards.
    const tooLong = TicketToRideEngine.reduce(
      p2Draw2.data.nextState,
      { type: 'CLAIM_ROUTE', playerId: p1, routeId: 'EL_PASO__SANTA_FE', cardColor: 'BLUE', locomotives: 0 },
      rng
    );
    expect(tooLong.success).toBe(false);

    const p1Draw1 = TicketToRideEngine.reduce(
      p2Draw2.data.nextState,
      { type: 'DRAW_TRAIN_CARD', playerId: p1, source: 'DECK' },
      rng
    );
    expect(p1Draw1.success).toBe(true);
    if (!p1Draw1.success) return;
    const p1Draw2 = TicketToRideEngine.reduce(
      p1Draw1.data.nextState,
      { type: 'DRAW_TRAIN_CARD', playerId: p1, source: 'DECK' },
      rng
    );
    expect(p1Draw2.success).toBe(true);
    if (!p1Draw2.success) return;

    const endState = p1Draw2.data.nextState;
    expect(endState.status).toBe('FINISHED');
    expect(endState.phase).toBe('FINISHED');
    expect(endState.activePlayerId).toBeNull();
    expect(endState.longestPathPlayerIds).toEqual([p1]);
    // p1: routeScore=2, ticketScore=-4 (only DENVER-SANTA_FE, not EL_PASO), longestPathBonus=10 => total 8
    expect(endState.players[0]!.routeScore).toBe(2);
    expect(endState.players[0]!.ticketScore).toBe(-4);
    expect(endState.players[0]!.longestPathBonus).toBe(10);
    expect(endState.players[0]!.score).toBe(8);
    // p2: routeScore=0, ticketScore=-22, longestPathBonus=0 => total -22
    expect(endState.players[1]!.score).toBe(-22);
    expect(endState.winners).toEqual([p1]);
  });
});

describe('TicketToRideEngine Hidden Info, Timeout & Restart', () => {
  it('masks decks and opponent secrets in getStateForPlayer while IN_PROGRESS and reveals on FINISHED', () => {
    const rng = createSeededRng(33);
    const state = TicketToRideEngine.getInitialState(makePlayers(2), rng);
    const view1 = TicketToRideEngine.getStateForPlayer!(state, playerId('p1'));

    expect(view1.trainDeck).toEqual([]);
    expect(view1.trainDeckCount).toBe(state.trainDeckCount);
    expect(view1.destinationDeck).toEqual([]);
    expect(view1.destinationDeckCount).toBe(state.destinationDeckCount);

    expect(view1.players[0]!.handCount).toBe(4);
    expect(view1.players[0]!.pendingTickets).toHaveLength(3);

    expect(view1.players[1]!.handCount).toBe(4);
    expect(Object.values(view1.players[1]!.hand).every(n => n === 0)).toBe(true);
    expect(view1.players[1]!.pendingTickets).toEqual([]);
    expect(view1.players[1]!.pendingTicketCount).toBe(3);

    const finishedState: TicketToRideState = { ...state, status: 'FINISHED', phase: 'FINISHED' };
    const viewFinished = TicketToRideEngine.getStateForPlayer!(finishedState, playerId('p1'));
    expect(viewFinished.players[1]!.hand).toEqual(finishedState.players[1]!.hand);
  });

  it('supports FORCE_TIMEOUT_STEP across subphases and RESTART_GAME', () => {
    const rng = createSeededRng(55);
    let state = TicketToRideEngine.getInitialState(makePlayers(2), rng);

    // Timeout during INITIAL_TICKETS
    const t1 = TicketToRideEngine.reduce(state, { type: 'FORCE_TIMEOUT_STEP', playerId: playerId('p1') }, rng);
    expect(t1.success).toBe(true);
    if (!t1.success) return;
    const t2 = TicketToRideEngine.reduce(t1.data.nextState, { type: 'FORCE_TIMEOUT_STEP', playerId: playerId('p2') }, rng);
    expect(t2.success).toBe(true);
    if (!t2.success) return;
    expect(t2.data.nextState.phase).toBe('MAIN_TURN');

    // Timeout during TURN_START
    const t3 = TicketToRideEngine.reduce(t2.data.nextState, { type: 'FORCE_TIMEOUT_STEP', playerId: playerId('p1') }, rng);
    expect(t3.success).toBe(true);
    if (!t3.success) return;
    expect(t3.data.nextState.activePlayerId).toBe('p2');

    // Restart game
    const restart = TicketToRideEngine.reduce(t3.data.nextState, { type: 'RESTART_GAME', playerId: playerId('p1') }, rng);
    expect(restart.success).toBe(true);
    if (!restart.success) return;
    expect(restart.data.nextState.phase).toBe('INITIAL_TICKETS');
    expect(restart.data.nextState.turnNumber).toBe(1);
    expect(restart.data.events.some(e => e.type === 'GAME_RESTARTED')).toBe(true);
  });

  it('awards +10 Longest Path bonus to all tied players and resolves tie-breakers cleanly', () => {
    const rng = createSeededRng(88);
    const base = finishInitialTickets(TicketToRideEngine.getInitialState(makePlayers(2), rng), rng);
    const p1 = playerId('p1');
    const p2 = playerId('p2');

    const rigged: TicketToRideState = {
      ...base,
      finalRoundTriggerPlayerId: p1,
      finalTurnsRemaining: 1,
      claimedRoutes: {
        CALGARY__SEATTLE: p1,
        DENVER__OMAHA: p2
      },
      players: [
        {
          ...base.players[0]!,
          hand: createEmptyHand(),
          handCount: 0,
          routeScore: 7,
          score: 7,
          tickets: [{ id: 't1', cityA: 'CALGARY', cityB: 'SEATTLE', points: 4 }],
          ticketCount: 1
        },
        {
          ...base.players[1]!,
          hand: createEmptyHand(),
          handCount: 0,
          routeScore: 7,
          score: 7,
          tickets: [{ id: 't2', cityA: 'MIAMI', cityB: 'NEW_ORLEANS', points: 6 }],
          ticketCount: 1
        }
      ],
      faceUpCards: [null, null, null, null, null],
      trainDeck: [],
      trainDeckCount: 0,
      trainDiscardPile: [],
      trainDiscardCount: 0,
      destinationDeck: [],
      destinationDeckCount: 0
    };

    // p1 passes turn -> finalizes game
    const fin = TicketToRideEngine.reduce(rigged, { type: 'PASS_TURN', playerId: p1 }, rng);
    expect(fin.success).toBe(true);
    if (!fin.success) return;
    const end = fin.data.nextState;
    expect(end.status).toBe('FINISHED');
    expect(end.longestPathPlayerIds).toEqual([p1, p2]);
    expect(end.players[0]!.longestPathBonus).toBe(10);
    expect(end.players[1]!.longestPathBonus).toBe(10);
    expect(end.winners).toEqual([p1]);
  });

  it('guards 3-Locomotive wipe when insufficient non-locomotives remain in the card pool', () => {
    const rng = createSeededRng(101);
    const base = finishInitialTickets(TicketToRideEngine.getInitialState(makePlayers(2), rng), rng);
    const rigged: TicketToRideState = {
      ...base,
      faceUpCards: ['LOCOMOTIVE', 'LOCOMOTIVE', 'RED', 'LOCOMOTIVE', 'BLUE'],
      trainDeck: ['LOCOMOTIVE', 'LOCOMOTIVE'],
      trainDeckCount: 2,
      trainDiscardPile: [],
      trainDiscardCount: 0
    };

    // Drawing RED triggers refill from deck (LOCOMOTIVE), leaving 3 Locomotives + 1 BLUE + 1 LOCOMOTIVE
    // Only 1 non-locomotive remains in pool (< 3), so wipe guard stops cleanly without looping.
    const res = TicketToRideEngine.reduce(
      rigged,
      { type: 'DRAW_TRAIN_CARD', playerId: playerId('p1'), source: 2 },
      rng
    );
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.nextState.faceUpCards.filter(c => c === 'LOCOMOTIVE').length).toBeGreaterThanOrEqual(3);
  });
});
