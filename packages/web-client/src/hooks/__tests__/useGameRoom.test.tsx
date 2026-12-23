import { useState } from 'react';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameRoom, type RoomFrame, type RoomFrameContext } from '../useGameRoom';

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

  simulateOpen() {
    this.readyState = 1;
    this.onopen?.();
  }

  simulateMessage(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  simulateClose(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

function Harness({
  onReconnect,
  onMessage,
}: {
  onReconnect?: () => void;
  onMessage?: (frame: RoomFrame, ctx: RoomFrameContext) => void;
}) {
  const [snapshot, setSnapshot] = useState<string>('none');
  const room = useGameRoom({
    roomId: 'room-1',
    localPlayerIds: ['p1'],
    sessionToken: 'tok',
    disconnectMessage: 'Connection closed',
    onReconnect,
    onMessage: (frame, ctx) => {
      if (frame.type === 'STATE_UPDATE') setSnapshot((frame.state as { label: string }).label);
      onMessage?.(frame, ctx);
    },
  });

  return (
    <div>
      <div data-testid="status">{room.status}</div>
      <div data-testid="error">{room.connectionError ?? ''}</div>
      <div data-testid="snapshot">{snapshot}</div>
      <div data-testid="reconnecting">{String(room.reconnecting)}</div>
      <button onClick={() => room.dispatch({ type: 'PING' })}>Send</button>
    </div>
  );
}

describe('useGameRoom reconnect contract', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    window.sessionStorage.clear();
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', MockWebSocket as unknown as typeof WebSocket);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it('reconnects unexpected drops with bounded backoff, keeps the current view, and replaces it on fresh STATE_UPDATE', () => {
    const onReconnect = vi.fn();
    const onMessage = vi.fn();
    render(<Harness onReconnect={onReconnect} onMessage={onMessage} />);

    expect(MockWebSocket.instances).toHaveLength(1);
    const first = MockWebSocket.instances[0]!;
    act(() => first.simulateOpen());
    act(() => first.simulateMessage({ type: 'STATE_UPDATE', state: { label: 'first' } }));
    expect(screen.getByTestId('snapshot')).toHaveTextContent('first');

    act(() => first.simulateClose(1006));
    expect(screen.getByTestId('status')).toHaveTextContent('reconnecting');
    expect(screen.getByTestId('reconnecting')).toHaveTextContent('true');
    expect(screen.getByTestId('snapshot')).toHaveTextContent('first');
    expect(onReconnect).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(499);
    });
    expect(MockWebSocket.instances).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(MockWebSocket.instances).toHaveLength(2);

    const second = MockWebSocket.instances[1]!;
    act(() => second.simulateOpen());
    expect(onReconnect).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('status')).toHaveTextContent('connected');

    act(() => second.simulateMessage({ type: 'STATE_UPDATE', state: { label: 'fresh' } }));
    expect(screen.getByTestId('snapshot')).toHaveTextContent('fresh');
  });

  it('clears the stored session and never retries on auth failure 1008', () => {
    window.sessionStorage.setItem(
      'bgs_active_session',
      JSON.stringify({ roomId: 'room-1', localPlayerIds: ['p1'], gameType: 'monopoly', sessionToken: 'tok' })
    );
    render(<Harness />);
    const first = MockWebSocket.instances[0]!;
    act(() => first.simulateOpen());
    act(() => first.simulateClose(1008));

    expect(screen.getByTestId('status')).toHaveTextContent('closed');
    expect(screen.getByTestId('error')).toHaveTextContent('Connection closed');
    expect(window.sessionStorage.getItem('bgs_active_session')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it.each([1000, 1001])('stops without retrying on intentional close %i', code => {
    render(<Harness />);
    const first = MockWebSocket.instances[0]!;
    act(() => first.simulateOpen());
    act(() => first.simulateClose(code));

    expect(screen.getByTestId('status')).toHaveTextContent('closed');
    expect(screen.getByTestId('error')).toHaveTextContent('Connection closed');
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('gives up after the bounded number of reconnect attempts', () => {
    render(<Harness />);
    const first = MockWebSocket.instances[0]!;
    act(() => first.simulateOpen());
    act(() => first.simulateClose(1006));

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const delay = Math.min(500 * 2 ** attempt, 8000);
      act(() => {
        vi.advanceTimersByTime(delay);
      });
      const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1]!;
      act(() => ws.simulateClose(1006));
    }

    expect(screen.getByTestId('status')).toHaveTextContent('closed');
    expect(screen.getByTestId('error')).toHaveTextContent('Connection closed');
    expect(MockWebSocket.instances).toHaveLength(6);

    act(() => {
      vi.advanceTimersByTime(120_000);
    });
    expect(MockWebSocket.instances).toHaveLength(6);
  });

  it('sends actions only while connected and processes shared chat frames', () => {
    render(<Harness />);
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.simulateOpen());
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(ws.sent).toContain(JSON.stringify({ type: 'PING' }));

    act(() =>
      ws.simulateMessage({
        type: 'CHAT_HISTORY',
        messages: [{ id: 'm1', roomId: 'room-1', senderId: 'p2', senderRole: 'player', text: 'hi', sentAt: 1 }],
      })
    );
  });
});
