import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { playerId } from '@packages/engine-core';
import { CluedoEngine, type CluedoState } from '@packages/cluedo-engine';
import { CluedoRoom } from '../CluedoRoom';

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

describe('CluedoRoom', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket as unknown as typeof WebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders board, Clue cards, Detective Notepad, and dispatches ROLL_DICE', () => {
    const baseState = CluedoEngine.getInitialState([playerId('p1'), playerId('p2'), playerId('p3')], makeRng());
    const activeId = baseState.activePlayerId!;
    const projected = CluedoEngine.getStateForPlayer!(baseState, activeId);

    render(
      <CluedoRoom
        roomId="room-cluedo"
        localPlayerIds={[activeId]}
        sessionToken="tok-1"
        roomCode="CLUE22"
        onLeave={vi.fn()}
      />
    );

    const ws = MockWebSocket.instances[0]!;
    act(() => {
      ws.emit({ type: 'STATE_UPDATE', state: projected, spectatorCount: 0, viewerPlayerId: activeId });
    });

    expect(screen.getByText('CLUEDO')).toBeInTheDocument();
    expect(screen.getByText('Detective Notepad')).toBeInTheDocument();
    expect(screen.getByText(`Your Clue Cards (${activeId})`)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Roll Dice' }));
    expect(ws.sent).toContain(JSON.stringify({ type: 'ROLL_DICE', playerId: activeId }));
  });

  it('highlights reachable rooms during MOVE and dispatches MOVE when clicked', () => {
    const baseState = CluedoEngine.getInitialState([playerId('p1'), playerId('p2'), playerId('p3')], makeRng());
    const activeId = baseState.activePlayerId!;
    const rolledState: CluedoState = {
      ...baseState,
      phase: 'MOVE',
      lastDiceRoll: [5, 6],
      remainingSteps: 11
    };
    const projected = CluedoEngine.getStateForPlayer!(rolledState, activeId);

    render(
      <CluedoRoom
        roomId="room-cluedo"
        localPlayerIds={[activeId]}
        sessionToken="tok-1"
        onLeave={vi.fn()}
      />
    );

    const ws = MockWebSocket.instances[0]!;
    act(() => {
      ws.emit({ type: 'STATE_UPDATE', state: projected, spectatorCount: 0, viewerPlayerId: activeId });
    });

    // Dining Room or Game Room should be reachable within 11 steps from CENTER
    const enterDining = screen.getByRole('button', { name: 'Enter Dining Room' });
    fireEvent.click(enterDining);
    expect(ws.sent).toContain(
      JSON.stringify({ type: 'MOVE', playerId: activeId, destination: { kind: 'ROOM', roomId: 'DINING_ROOM' } })
    );
  });

  it('enforces hot-seat privacy handoff and sends HOTSEAT_VIEWER before revealing secret cards', () => {
    const baseState = CluedoEngine.getInitialState([playerId('p1'), playerId('p2'), playerId('p3')], makeRng());
    const activeId = baseState.activePlayerId!;
    const otherId = baseState.players.find(p => p.id !== activeId)!.id;
    const p1Projected = CluedoEngine.getStateForPlayer!(baseState, playerId('p1'));

    render(
      <CluedoRoom
        roomId="room-hot"
        localPlayerIds={['p1', 'p2', 'p3']}
        sessionToken="tok-hot"
        onLeave={vi.fn()}
      />
    );

    const ws = MockWebSocket.instances[0]!;
    act(() => {
      ws.emit({
        type: 'STATE_UPDATE',
        state: p1Projected,
        spectatorCount: 0,
        botSeats: [],
        viewerPlayerId: 'p1'
      });
    });

    // Privacy curtain hides cards until the active human clicks reveal
    expect(screen.getByText(/Pass the Device/)).toBeInTheDocument();
    expect(screen.queryByText(`Your Clue Cards (${activeId})`)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: new RegExp(`Reveal ${activeId}`) }));
    if (activeId !== 'p1') {
      expect(ws.sent).toContain(JSON.stringify({ type: 'HOTSEAT_VIEWER', playerId: activeId }));
      const activeProjected = CluedoEngine.getStateForPlayer!(baseState, activeId);
      act(() => {
        ws.emit({
          type: 'STATE_UPDATE',
          state: activeProjected,
          spectatorCount: 0,
          botSeats: [],
          viewerPlayerId: activeId
        });
      });
    }

    expect(screen.getByText(`Your Clue Cards (${activeId})`)).toBeInTheDocument();
    expect(screen.queryByText(`Your Clue Cards (${otherId})`)).not.toBeInTheDocument();
  });

  it('displays Case File reveal and Play Again controls when FINISHED', () => {
    const baseState = CluedoEngine.getInitialState([playerId('p1'), playerId('p2'), playerId('p3')], makeRng());
    const finishedState: CluedoState = {
      ...baseState,
      status: 'FINISHED',
      phase: 'FINISHED',
      activePlayerId: null,
      winners: [playerId('p1')],
      unsolved: false
    };

    render(
      <CluedoRoom
        roomId="room-fin"
        localPlayerIds={['p1']}
        sessionToken="tok-1"
        onLeave={vi.fn()}
      />
    );

    const ws = MockWebSocket.instances[0]!;
    act(() => {
      ws.emit({ type: 'STATE_UPDATE', state: finishedState, spectatorCount: 0, viewerPlayerId: 'p1' });
    });

    expect(screen.getByText('Case Solved!')).toBeInTheDocument();
    expect(screen.getByText('The Murder Envelope')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Play Again' }));
    expect(ws.sent).toContain(JSON.stringify({ type: 'RESTART_GAME', playerId: 'p1' }));
  });

  it('shows connection error and clears stored session on 1008 close before initial state', () => {
    window.sessionStorage.setItem(
      'bgs_active_session',
      JSON.stringify({ roomId: 'room-dead', localPlayerIds: ['p1'], gameType: 'cluedo', sessionToken: 'tok' })
    );
    render(
      <CluedoRoom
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
