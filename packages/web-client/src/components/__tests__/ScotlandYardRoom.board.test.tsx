import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { playerId } from '@packages/engine-core';
import { ScotlandYardEngine, type ScotlandYardState } from '@packages/scotland-yard-engine';
import { ScotlandYardRoom } from '../ScotlandYardRoom';

vi.mock('../../utils/SoundEngine', () => ({
  SoundEngine: {
    playTransitSound: vi.fn(),
    playSiren: vi.fn(),
    playVictorySound: vi.fn(),
  },
}));

vi.mock('react-zoom-pan-pinch', () => ({
  TransformWrapper: ({
    children,
  }: {
    children:
      | React.ReactNode
      | ((api: { zoomIn: () => void; zoomOut: () => void; resetTransform: () => void }) => React.ReactNode);
  }) =>
    typeof children === 'function'
      ? children({ zoomIn: vi.fn(), zoomOut: vi.fn(), resetTransform: vi.fn() })
      : children,
  TransformComponent: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

class MockWebSocket {
  static OPEN = 1;
  static instances: MockWebSocket[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code?: number }) => void) | null = null;
  sent: string[] = [];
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

  simulateMessage(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

function makeState(): ScotlandYardState {
  const P1 = playerId('p1');
  const P2 = playerId('p2');
  const P3 = playerId('p3');
  const base = ScotlandYardEngine.getInitialState([P1, P2, P3], { next: () => 0.5 });
  return {
    ...base,
    status: 'IN_PROGRESS',
    activePlayerId: P1,
    currentTurn: 1,
    players: base.players.map(player => {
      if (player.role === 'MR_X') {
        return {
          ...player,
          position: 1,
          tickets: { taxi: 4, bus: 3, underground: 3, secret: 0, double: 2 },
        };
      }
      if (player.id === P2) return { ...player, position: 50 };
      return { ...player, position: 91 };
    }),
  };
}

describe('ScotlandYardRoom clickable board', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket as unknown as typeof WebSocket);
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 800,
      height: 600,
      top: 0,
      left: 0,
      right: 800,
      bottom: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function renderRoom(extra: Partial<Parameters<typeof ScotlandYardRoom>[0]> = {}) {
    render(
      <ScotlandYardRoom
        roomId="room-1"
        localPlayerIds={['p1']}
        sessionToken="tok"
        onLeave={vi.fn()}
        {...extra}
      />
    );
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1]!;
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: makeState() }));
    return ws;
  }

  it('submits a MOVE after disambiguating a multi-transport station click', async () => {
    const ws = renderRoom();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Move to station 46 by Bus, Underground' })
    );
    expect(screen.getByRole('dialog', { name: 'Choose transport to station 46' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Move to station 46 by underground' }));
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'MOVE',
        playerId: 'p1',
        payload: { targetNode: 46, ticketType: 'underground' },
      })
    );
  });

  it('executes a two-step DOUBLE_MOVE by clicking both destinations on the board', async () => {
    const ws = renderRoom();

    fireEvent.click(await screen.findByRole('button', { name: 'Use Double Move' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move to station 8 by Taxi' }));

    expect(await screen.findByText('Move 1 submitted. Enter destination for Move 2.')).toBeInTheDocument();
    expect(ws.sent.some(m => m.includes('DOUBLE_MOVE'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Move to station 1 by Taxi' }));
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'DOUBLE_MOVE',
        playerId: 'p1',
        payload: {
          move1: { targetNode: 8, ticketType: 'taxi' },
          move2: { targetNode: 1, ticketType: 'taxi' },
        },
      })
    );
  });

  it('does not expose clickable destinations to spectators or inactive local players', async () => {
    renderRoom({ spectatorId: 'spectator-abc123' });
    expect(await screen.findByText(/You are watching as a spectator/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Move to station/ })).not.toBeInTheDocument();
  });
});
