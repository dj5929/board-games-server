import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ScotlandYardEngine, type ScotlandYardState } from '@packages/scotland-yard-engine';
import { ScotlandYardBoard } from '../ScotlandYardBoard';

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

function makeState(): ScotlandYardState {
  const base = ScotlandYardEngine.getInitialState(['p1', 'p2', 'p3'] as never, { next: () => 0.5 });
  return {
    ...base,
    players: base.players.map(p =>
      p.role === 'MR_X' ? { ...p, position: 1 } : p
    ),
  };
}

describe('ScotlandYardBoard interactive stations', () => {
  beforeEach(() => {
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

  it('renders read-only stations when no move handler or options are provided', () => {
    render(<ScotlandYardBoard state={makeState()} localPlayerIds={['p1']} />);
    expect(screen.queryByRole('button', { name: /Move to station/ })).not.toBeInTheDocument();
  });

  it('dispatches a single-transport destination directly from a station click', () => {
    const onMove = vi.fn();
    render(
      <ScotlandYardBoard
        state={makeState()}
        localPlayerIds={['p1']}
        availableMoves={[{ targetNode: 8, ticketTypes: ['taxi'] }]}
        onMove={onMove}
        originNode={1}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Move to station 8 by Taxi' }));
    expect(onMove).toHaveBeenCalledWith(8, 'taxi');
  });

  it('opens a transport picker for multi-transport destinations', () => {
    const onMove = vi.fn();
    render(
      <ScotlandYardBoard
        state={makeState()}
        localPlayerIds={['p1']}
        availableMoves={[{ targetNode: 46, ticketTypes: ['bus', 'underground'] }]}
        onMove={onMove}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Move to station 46 by Bus, Underground' }));
    expect(screen.getByRole('dialog', { name: 'Choose transport to station 46' })).toBeInTheDocument();
    expect(onMove).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Move to station 46 by bus' }));
    expect(onMove).toHaveBeenCalledWith(46, 'bus');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('supports cancelling the transport picker without moving', () => {
    const onMove = vi.fn();
    render(
      <ScotlandYardBoard
        state={makeState()}
        localPlayerIds={['p1']}
        availableMoves={[{ targetNode: 46, ticketTypes: ['bus', 'underground', 'secret'] }]}
        onMove={onMove}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Move to station 46 by Bus, Underground, Secret' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onMove).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
