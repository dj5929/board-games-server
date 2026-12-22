import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { playerId } from '@packages/engine-core';
import { TicketToRideEngine, type TicketToRideState } from '@packages/ticket-to-ride-engine';
import { TicketToRideRoom } from '../TicketToRideRoom';

class MockWebSocket {
  static OPEN = 1;
  static instances: MockWebSocket[] = [];
  readyState = MockWebSocket.OPEN;
  sent: string[] = [];
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev?: { code?: number }) => void) | null = null;
  url: string;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.readyState = 3;
  }

  emit(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

function makeRng() {
  let s = 42;
  return {
    next() {
      s = (s + 0x6d2b79f5) >>> 0;
      return (s % 1000) / 1000;
    }
  };
}

function finishInitialTickets(state: TicketToRideState): TicketToRideState {
  const rng = makeRng();
  let curr = state;
  for (const p of curr.players) {
    const res = TicketToRideEngine.reduce(
      curr,
      { type: 'KEEP_TICKETS', playerId: p.id, ticketIds: p.pendingTickets.slice(0, 2).map(t => t.id) },
      rng
    );
    if (res.success) curr = res.data.nextState;
  }
  return curr;
}

describe('TicketToRideRoom', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket as unknown as typeof WebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders initial ticket selection and dispatches KEEP_TICKETS', () => {
    const baseState = TicketToRideEngine.getInitialState([playerId('p1'), playerId('p2')], makeRng());
    const projected = TicketToRideEngine.getStateForPlayer!(baseState, playerId('p1'));

    render(
      <TicketToRideRoom
        roomId="room-ttr"
        localPlayerIds={['p1']}
        sessionToken="tok-1"
        roomCode="TR1234"
        onLeave={vi.fn()}
      />
    );

    const ws = MockWebSocket.instances[0]!;
    act(() => {
      ws.emit({ type: 'STATE_UPDATE', state: projected, spectatorCount: 0, viewerPlayerId: 'p1' });
    });

    expect(screen.getByText('TICKET TO RIDE')).toBeInTheDocument();
    expect(screen.getByText(/Choose Destination Tickets \(Keep at least 2\)/)).toBeInTheDocument();

    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(3);
    fireEvent.click(checkboxes[0]!);
    fireEvent.click(checkboxes[1]!);

    fireEvent.click(screen.getByRole('button', { name: 'Keep Selected (2)' }));
    const expectedIds = projected.players[0]!.pendingTickets.slice(0, 2).map(t => t.id);
    expect(ws.sent).toContain(
      JSON.stringify({ type: 'KEEP_TICKETS', playerId: 'p1', ticketIds: expectedIds })
    );
  });

  it('allows drawing train cards and claiming a route on the SVG map', () => {
    const mainState = finishInitialTickets(
      TicketToRideEngine.getInitialState([playerId('p1'), playerId('p2')], makeRng())
    );
    const richState: TicketToRideState = {
      ...mainState,
      players: [
        {
          ...mainState.players[0]!,
          hand: { ...mainState.players[0]!.hand, BLUE: 3, LOCOMOTIVE: 1 },
          handCount: 4
        },
        mainState.players[1]!
      ]
    };
    const projected = TicketToRideEngine.getStateForPlayer!(richState, playerId('p1'));

    render(
      <TicketToRideRoom
        roomId="room-ttr-play"
        localPlayerIds={['p1']}
        sessionToken="tok-1"
        onLeave={vi.fn()}
      />
    );

    const ws = MockWebSocket.instances[0]!;
    act(() => {
      ws.emit({ type: 'STATE_UPDATE', state: projected, spectatorCount: 0, viewerPlayerId: 'p1' });
    });

    fireEvent.click(screen.getByRole('button', { name: /Draw Deck/ }));
    expect(ws.sent).toContain(
      JSON.stringify({ type: 'DRAW_TRAIN_CARD', playerId: 'p1', source: 'DECK' })
    );

    const seattleVancouverBtn = screen.getAllByRole('button', { name: /Vancouver to Seattle/i })[0]!;
    fireEvent.click(seattleVancouverBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Claim Route' }));

    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'CLAIM_ROUTE',
        playerId: 'p1',
        routeId: 'SEATTLE__VANCOUVER__1',
        cardColor: 'BLUE',
        locomotives: 0
      })
    );
  });

  it('enforces hot-seat privacy curtain and sends HOTSEAT_VIEWER before revealing', () => {
    const mainState = finishInitialTickets(
      TicketToRideEngine.getInitialState([playerId('p1'), playerId('p2')], makeRng())
    );
    const p1Proj = TicketToRideEngine.getStateForPlayer!(mainState, playerId('p1'));

    render(
      <TicketToRideRoom
        roomId="room-ttr-hot"
        localPlayerIds={['p1', 'p2']}
        sessionToken="tok-hot"
        onLeave={vi.fn()}
      />
    );

    const ws = MockWebSocket.instances[0]!;
    act(() => {
      ws.emit({
        type: 'STATE_UPDATE',
        state: p1Proj,
        spectatorCount: 0,
        botSeats: [],
        viewerPlayerId: 'p1'
      });
    });

    expect(screen.getByText(/Pass the Device to p1/)).toBeInTheDocument();
    expect(screen.queryByText(/Your Train Cards/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Reveal p1/ }));
    expect(screen.getByText(/Your Train Cards \(p1\)/)).toBeInTheDocument();
  });

  it('displays Final Standings and Play Again when FINISHED', () => {
    const mainState = finishInitialTickets(
      TicketToRideEngine.getInitialState([playerId('p1'), playerId('p2')], makeRng())
    );
    const finishedState: TicketToRideState = {
      ...mainState,
      status: 'FINISHED',
      phase: 'FINISHED',
      activePlayerId: null,
      winners: [playerId('p1')],
      longestPathPlayerIds: [playerId('p1')]
    };

    render(
      <TicketToRideRoom
        roomId="room-ttr-fin"
        localPlayerIds={['p1']}
        sessionToken="tok-1"
        onLeave={vi.fn()}
      />
    );

    const ws = MockWebSocket.instances[0]!;
    act(() => {
      ws.emit({ type: 'STATE_UPDATE', state: finishedState, spectatorCount: 0, viewerPlayerId: 'p1' });
    });

    expect(screen.getByText('Final Standings')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Play Again' }));
    expect(ws.sent).toContain(JSON.stringify({ type: 'RESTART_GAME', playerId: 'p1' }));
  });

  it('shows connection error and clears stored session on 1008 close before initial state', () => {
    window.sessionStorage.setItem(
      'bgs_active_session',
      JSON.stringify({ roomId: 'room-dead', localPlayerIds: ['p1'], gameType: 'ticket-to-ride', sessionToken: 'tok' })
    );
    render(
      <TicketToRideRoom
        roomId="room-dead"
        localPlayerIds={['p1']}
        sessionToken="tok"
        onLeave={vi.fn()}
      />
    );
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.onclose?.({ code: 1008 }));
    expect(screen.getByText('Connection lost to game room.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to Lobby' })).toBeInTheDocument();
    expect(window.sessionStorage.getItem('bgs_active_session')).toBeNull();
  });
});
