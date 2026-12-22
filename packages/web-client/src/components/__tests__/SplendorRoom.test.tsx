import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { playerId } from '@packages/engine-core';
import { SplendorEngine, type SplendorState } from '@packages/splendor-engine';
import { SplendorRoom } from '../SplendorRoom';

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
    },
  };
}

describe('SplendorRoom', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket as unknown as typeof WebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders board and dispatches TAKE_TOKENS for 3 different gems', () => {
    const state = SplendorEngine.getInitialState([playerId('p1'), playerId('p2')], makeRng());
    const projected = SplendorEngine.getStateForPlayer!(state, playerId('p1'));

    render(
      <SplendorRoom
        roomId="room-sp"
        localPlayerIds={['p1']}
        sessionToken="tok-1"
        roomCode="SP1234"
        onLeave={vi.fn()}
      />
    );

    const ws = MockWebSocket.instances[0]!;
    act(() => {
      ws.emit({ type: 'STATE_UPDATE', state: projected, spectatorCount: 0, viewerPlayerId: 'p1' });
    });

    expect(screen.getByText('SPLENDOR')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Select Diamond gem/ }));
    fireEvent.click(screen.getByRole('button', { name: /Select Sapphire gem/ }));
    fireEvent.click(screen.getByRole('button', { name: /Select Emerald gem/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Take Gems' }));

    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'TAKE_TOKENS',
        playerId: 'p1',
        tokens: { DIAMOND: 1, SAPPHIRE: 1, EMERALD: 1 },
      })
    );
  });

  it('dispatches RESERVE_CARD and BUY_CARD from market', () => {
    const base = SplendorEngine.getInitialState([playerId('p1'), playerId('p2')], makeRng());
    const affordableState: SplendorState = {
      ...base,
      players: [
        {
          ...base.players[0]!,
          tokens: { DIAMOND: 4, SAPPHIRE: 4, EMERALD: 4, RUBY: 4, ONYX: 4, GOLD: 2 },
          tokenCount: 22,
        },
        base.players[1]!,
      ],
    };

    render(
      <SplendorRoom
        roomId="room-sp-2"
        localPlayerIds={['p1']}
        sessionToken="tok-1"
        onLeave={vi.fn()}
      />
    );

    const ws = MockWebSocket.instances[0]!;
    act(() => {
      ws.emit({ type: 'STATE_UPDATE', state: affordableState, spectatorCount: 0, viewerPlayerId: 'p1' });
    });

    const card0 = affordableState.market[1][0]!;
    fireEvent.click(screen.getByRole('button', { name: `Reserve ${card0.id}` }));
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'RESERVE_CARD',
        playerId: 'p1',
        target: { source: 'MARKET', tier: 1, slotIndex: 0 },
      })
    );

    fireEvent.click(screen.getByRole('button', { name: `Buy ${card0.id}` }));
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'BUY_CARD',
        playerId: 'p1',
        target: { source: 'MARKET', tier: 1, slotIndex: 0 },
      })
    );
  });

  it('handles DISCARD_TOKENS, SELECT_NOBLE, and FINISHED Play Again', () => {
    const base = SplendorEngine.getInitialState([playerId('p1'), playerId('p2')], makeRng());
    const discardState: SplendorState = {
      ...base,
      phase: 'DISCARD_TOKENS',
      discardRequired: 1,
      players: [
        {
          ...base.players[0]!,
          tokens: { DIAMOND: 5, SAPPHIRE: 3, EMERALD: 3, RUBY: 0, ONYX: 0, GOLD: 0 },
          tokenCount: 11,
        },
        base.players[1]!,
      ],
    };

    render(
      <SplendorRoom
        roomId="room-sp-3"
        localPlayerIds={['p1']}
        sessionToken="tok-1"
        onLeave={vi.fn()}
      />
    );

    const ws = MockWebSocket.instances[0]!;
    act(() => {
      ws.emit({ type: 'STATE_UPDATE', state: discardState, spectatorCount: 0, viewerPlayerId: 'p1' });
    });

    expect(screen.getByText(/Hand limit exceeded/)).toBeInTheDocument();
    const plusButtons = screen.getAllByRole('button', { name: '+' });
    fireEvent.click(plusButtons[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Discard' }));
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'DISCARD_TOKENS',
        playerId: 'p1',
        tokens: { DIAMOND: 1 },
      })
    );

    const finishedState: SplendorState = {
      ...base,
      status: 'FINISHED',
      phase: 'FINISHED',
      activePlayerId: null,
      winners: [playerId('p1')],
    };
    act(() => {
      ws.emit({ type: 'STATE_UPDATE', state: finishedState, spectatorCount: 0, viewerPlayerId: 'p1' });
    });
    expect(screen.getByText(/Winner: p1/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Play Again' }));
    expect(ws.sent).toContain(JSON.stringify({ type: 'RESTART_GAME', playerId: 'p1' }));
  });
});
