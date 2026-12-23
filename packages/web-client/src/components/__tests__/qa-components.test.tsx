import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import { CatanEngine, type ICatanState, type IDevCard } from '@packages/catan-engine';
import { CatanDevCardManager } from '../CatanDevCardManager';
import { CatanDiscardModal } from '../CatanDiscardModal';
import { CatanRobberVictimModal } from '../CatanRobberVictimModal';
import { CatanTradeManager } from '../CatanTradeManager';
import { RulebookModal } from '../RulebookModal';
import type { CatanPlayer, Edge, Hex, Vertex } from '@packages/catan-engine';
import { playerId as pid } from '@packages/engine-core';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function seededRng(seed: number) {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

function makeCatanState(): ICatanState {
  const base = CatanEngine.getInitialState(['p1', 'p2', 'p3'] as never, seededRng(42));
  return structuredClone(base) as ICatanState;
}

type MutableCatanState = {
  -readonly [K in keyof ICatanState]: K extends 'players'
    ? CatanPlayer[]
    : K extends 'board'
      ? { hexes: Hex[]; vertices: Record<string, Vertex>; edges: Record<string, Edge> }
      : ICatanState[K];
};

function mutableCatanState(): MutableCatanState {
  return makeCatanState() as unknown as MutableCatanState;
}

function card(id: string, type: IDevCard['type'], boughtThisTurn = false): IDevCard {
  return { id, type, boughtThisTurn };
}

function devCardProps(state: ICatanState, playerId = 'p1') {
  return {
    state,
    playerId: playerId as never,
    onBuyCard: vi.fn(),
    onPlayKnight: vi.fn(),
    onPlayYearOfPlenty: vi.fn(),
    onPlayMonopoly: vi.fn(),
    onPlayRoadBuilding: vi.fn(),
    onClose: vi.fn(),
  };
}

describe('QA RTL: CatanDevCardManager', () => {
  it('returns null when the player is not seated in the state', () => {
    const state = makeCatanState();
    const props = devCardProps(state, 'ghost');
    const { container } = render(<CatanDevCardManager {...props} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('gates Buy Card on turn ownership, resources and a non-empty deck', () => {
    const state = mutableCatanState();
    state.turnPhase = 'MAIN_TURN';
    state.activePlayerId = pid('p1');
    state.devCardDeck = ['KNIGHT'];
    state.players = state.players.map((p) =>
      p.id === 'p1'
        ? { ...p, resources: { WOOD: 0, BRICK: 0, SHEEP: 1, WHEAT: 1, ORE: 1 }, developmentCards: [] }
        : p
    );
    let props = devCardProps(state);
    const { rerender } = render(<CatanDevCardManager {...props} />);
    expect(screen.getByText('1 cards left in deck')).toBeInTheDocument();
    expect(screen.getByText('You have no development cards.')).toBeInTheDocument();
    const buy = screen.getByRole('button', { name: 'Buy Card' }) as HTMLButtonElement;
    expect(buy.disabled).toBe(false);
    fireEvent.click(buy);
    expect(props.onBuyCard).toHaveBeenCalledTimes(1);

    // Not my turn -> disabled even with exact resources.
    state.activePlayerId = pid('p2');
    props = devCardProps(state);
    rerender(<CatanDevCardManager {...props} />);
    expect((screen.getByRole('button', { name: 'Buy Card' }) as HTMLButtonElement).disabled).toBe(true);

    // My turn but missing 1 ORE -> disabled.
    state.activePlayerId = pid('p1');
    state.players = state.players.map((p) =>
      p.id === 'p1' ? { ...p, resources: { WOOD: 4, BRICK: 4, SHEEP: 4, WHEAT: 4, ORE: 0 } } : p
    );
    props = devCardProps(state);
    rerender(<CatanDevCardManager {...props} />);
    expect((screen.getByRole('button', { name: 'Buy Card' }) as HTMLButtonElement).disabled).toBe(true);

    // Empty deck -> disabled.
    state.players = state.players.map((p) =>
      p.id === 'p1' ? { ...p, resources: { WOOD: 0, BRICK: 0, SHEEP: 1, WHEAT: 1, ORE: 1 } } : p
    );
    state.devCardDeck = [];
    props = devCardProps(state);
    rerender(<CatanDevCardManager {...props} />);
    expect(screen.getByText('0 cards left in deck')).toBeInTheDocument();
    expect((screen.getByRole('button', { name: 'Buy Card' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('names cards, disables unplayable cards, hides Play on Victory Point cards, and closes via ×', () => {
    const state = mutableCatanState();
    state.activePlayerId = pid('p1');
    state.devCardDeck = ['KNIGHT', 'KNIGHT'];
    state.players = state.players.map((p) =>
      p.id === 'p1'
        ? {
            ...p,
            developmentCards: [
              card('c1', 'KNIGHT'),
              card('c2', 'ROAD_BUILDING', true),
              card('c3', 'VICTORY_POINT'),
              card('c4', 'YEAR_OF_PLENTY'),
              card('c5', 'MONOPOLY'),
            ],
          }
        : p
    );
    const props = devCardProps(state);
    const first = render(<CatanDevCardManager {...props} />);
    expect(screen.getByText('KNIGHT')).toBeInTheDocument();
    expect(screen.getByText('ROAD BUILDING')).toBeInTheDocument();
    expect(screen.getByText('VICTORY POINT')).toBeInTheDocument();
    expect(screen.getByText('YEAR OF PLENTY')).toBeInTheDocument();
    expect(screen.getByText('MONOPOLY')).toBeInTheDocument();
    expect(screen.getByText('Bought this turn')).toBeInTheDocument();

    const playButtons = screen.getAllByRole('button', { name: 'Play' }) as HTMLButtonElement[];
    expect(playButtons).toHaveLength(4); // Victory Point has no Play button
    // Order follows developmentCards: KNIGHT (enabled), ROAD_BUILDING boughtThisTurn (disabled)...
    expect(playButtons[0]!.disabled).toBe(false);
    expect(playButtons[1]!.disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '×' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);

    first.unmount();
    // Non-turn disables all play buttons.
    state.activePlayerId = pid('p3');
    render(<CatanDevCardManager {...devCardProps(state)} />);
    const secondPlay = screen.getAllByRole('button', { name: 'Play' }) as HTMLButtonElement[];
    expect(secondPlay.every((b) => b.disabled)).toBe(true);
  });

  it('plays Knight and Road Building cards through the confirmation overlay and Cancel returns', () => {
    const state = mutableCatanState();
    state.activePlayerId = pid('p1');
    state.devCardDeck = ['KNIGHT'];
    state.players = state.players.map((p) =>
      p.id === 'p1'
        ? { ...p, developmentCards: [card('k1', 'KNIGHT'), card('r1', 'ROAD_BUILDING')] }
        : p
    );
    const props = devCardProps(state);
    render(<CatanDevCardManager {...props} />);

    // Knight: open overlay, cancel, reopen and confirm.
    fireEvent.click(screen.getAllByRole('button', { name: 'Play' })[0]!);
    expect(screen.getByText('Play KNIGHT')).toBeInTheDocument();
    expect(screen.getByText(/Move the robber and steal a resource/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Play KNIGHT')).not.toBeInTheDocument();
    expect(props.onPlayKnight).not.toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole('button', { name: 'Play' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Play Card' }));
    expect(props.onPlayKnight).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Play KNIGHT')).not.toBeInTheDocument();

    // Road Building reopen and confirm.
    props.onClose.mockClear();
    fireEvent.click(screen.getAllByRole('button', { name: 'Play' })[1]!);
    expect(screen.getByText('Play ROAD BUILDING')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Play Card' }));
    expect(props.onPlayRoadBuilding).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('passes selected Year of Plenty resources in order and closes', () => {
    const state = mutableCatanState();
    state.activePlayerId = pid('p1');
    state.devCardDeck = ['KNIGHT'];
    state.players = state.players.map((p) =>
      p.id === 'p1' ? { ...p, developmentCards: [card('y1', 'YEAR_OF_PLENTY')] } : p
    );
    const props = devCardProps(state);
    render(<CatanDevCardManager {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(screen.getByText('Play YEAR OF PLENTY')).toBeInTheDocument();
    const selects = screen.getAllByRole('combobox');
    expect(selects).toHaveLength(2);
    expect((selects[0] as HTMLSelectElement).value).toBe('WOOD');
    expect((selects[1] as HTMLSelectElement).value).toBe('WOOD');
    fireEvent.change(selects[0]!, { target: { value: 'BRICK' } });
    fireEvent.change(selects[1]!, { target: { value: 'ORE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Play Card' }));
    expect(props.onPlayYearOfPlenty).toHaveBeenCalledWith('BRICK', 'ORE');
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('passes the selected Monopoly resource and closes', () => {
    const state = mutableCatanState();
    state.activePlayerId = pid('p1');
    state.devCardDeck = ['KNIGHT'];
    state.players = state.players.map((p) =>
      p.id === 'p1' ? { ...p, developmentCards: [card('m1', 'MONOPOLY')] } : p
    );
    const props = devCardProps(state);
    render(<CatanDevCardManager {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    const select = screen.getByRole('combobox');
    expect((select as HTMLSelectElement).value).toBe('WOOD');
    fireEvent.change(select, { target: { value: 'SHEEP' } });
    fireEvent.click(screen.getByRole('button', { name: 'Play Card' }));
    expect(props.onPlayMonopoly).toHaveBeenCalledWith('SHEEP');
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});

describe('QA RTL: CatanDiscardModal', () => {
  const resources = { WOOD: 2, BRICK: 1, SHEEP: 3, WHEAT: 0, ORE: 4 };

  function row(resource: string) {
    return screen.getByText(resource).closest('div.flex.items-center.justify-between') as HTMLElement;
  }

  it('shows required/have counts, enforces bounds and submits the exact discard map', () => {
    const onSubmit = vi.fn();
    render(<CatanDiscardModal requiredAmount={3} resources={resources} onSubmit={onSubmit} />);
    expect(screen.getByText('The Robber Strikes!')).toBeInTheDocument();
    expect(screen.getByText(/You must discard 3 cards/)).toBeInTheDocument();
    for (const [res, count] of Object.entries(resources)) {
      expect(within(row(res)).getByText(`(Have: ${count})`)).toBeInTheDocument();
    }
    const confirm = screen.getByRole('button', { name: 'Select 3 more' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    // WOOD: minus disabled at zero; + adds one; cannot exceed have (2).
    const woodBtns = within(row('WOOD')).getAllByRole('button') as HTMLButtonElement[];
    expect(woodBtns[0]!.disabled).toBe(true);
    fireEvent.click(woodBtns[1]!);
    expect(within(row('WOOD')).getByText('1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select 2 more' })).toBeInTheDocument();
    fireEvent.click(woodBtns[1]!);
    expect(woodBtns[1]!.disabled).toBe(true);
    expect(within(row('WOOD')).getByText('2')).toBeInTheDocument();

    // ORE: cannot exceed total required (currently 2 selected, need 1 more).
    const oreBtns = within(row('ORE')).getAllByRole('button') as HTMLButtonElement[];
    fireEvent.click(oreBtns[1]!);
    expect(within(row('ORE')).getByText('1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm Discard' })).toBeEnabled();
    // At exact amount all + buttons are disabled.
    for (const res of Object.keys(resources)) {
      const btns = within(row(res)).getAllByRole('button') as HTMLButtonElement[];
      expect(btns[1]!.disabled).toBe(true);
    }

    // Decrementing ORE re-enables selection; then set a different exact mix.
    fireEvent.click(oreBtns[0]!); // ORE -> 0
    expect(screen.getByRole('button', { name: 'Select 1 more' })).toBeInTheDocument();
    // Subtract one WOOD and add SHEEP twice + BRICK once -> WOOD 1, BRICK 1, SHEEP 1.
    fireEvent.click(woodBtns[0]!);
    fireEvent.click(within(row('SHEEP')).getAllByRole('button')[1]!);
    fireEvent.click(within(row('BRICK')).getAllByRole('button')[1]!);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Discard' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ WOOD: 1, BRICK: 1, SHEEP: 1, WHEAT: 0, ORE: 0 });
  });

  it('clamps minus at zero and prevents incrementing a resource with zero available', () => {
    const onSubmit = vi.fn();
    render(<CatanDiscardModal requiredAmount={2} resources={resources} onSubmit={onSubmit} />);
    const wheatBtns = within(row('WHEAT')).getAllByRole('button') as HTMLButtonElement[];
    expect(wheatBtns[0]!.disabled).toBe(true);
    expect(wheatBtns[1]!.disabled).toBe(true);
    fireEvent.click(wheatBtns[1]!);
    expect(within(row('WHEAT')).getByText('0')).toBeInTheDocument();
    const woodBtns = within(row('WOOD')).getAllByRole('button') as HTMLButtonElement[];
    fireEvent.click(woodBtns[0]!); // zero -> stays zero
    expect(within(row('WOOD')).getByText('0')).toBeInTheDocument();
  });
});

describe('QA RTL: CatanRobberVictimModal', () => {
  function victim(id: string, color: string, count: number): CatanPlayer {
    return {
      id: id as never,
      color,
      resources: { WOOD: count, BRICK: 0, SHEEP: 0, WHEAT: 0, ORE: 0 },
    } as unknown as CatanPlayer;
  }

  it('lists victims with card totals and reports the selected victim or cancel', () => {
    const onSelect = vi.fn();
    const onCancel = vi.fn();
    const victims = [victim('p2', '#ff0000', 3), victim('p3', '#00ff00', 5)];
    render(<CatanRobberVictimModal victims={victims} onSelect={onSelect} onCancel={onCancel} />);
    expect(screen.getByText('Steal Resource')).toBeInTheDocument();
    expect(screen.getByText('(3 cards)')).toBeInTheDocument();
    expect(screen.getByText('(5 cards)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /p3/ }));
    expect(onSelect).toHaveBeenCalledWith('p3');
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel (Pick different hex)' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('offers a confirmation path when no victims have resources', () => {
    const onSelect = vi.fn();
    const onCancel = vi.fn();
    render(<CatanRobberVictimModal victims={[]} onSelect={onSelect} onCancel={onCancel} />);
    expect(screen.getByText('No players have resources here.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Placement' }));
    expect(onSelect).toHaveBeenCalledWith(undefined);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });
});

describe('QA RTL: RulebookModal', () => {
  function renderRulebook(game: 'CATAN' | 'MONOPOLY' | 'NIGHT_OF_THE_NINJA') {
    const onClose = vi.fn();
    render(<RulebookModal game={game} onClose={onClose} />);
    return onClose;
  }

  it.each([
    ['CATAN', 'Catan Rules', '10 Victory Points (VP)', 'The Robber (Rolling a 7)'],
    ['MONOPOLY', 'Monopoly Rules', 'Jail', 'Bankruptcy'],
    ['NIGHT_OF_THE_NINJA', 'Night of the Ninja Rules', '10 Honor Points', 'Special Cards'],
  ] as const)('renders %s rulebook content', (game, title, sectionA, sectionB) => {
    const onClose = renderRulebook(game);
    expect(screen.getByRole('heading', { level: 2, name: title })).toBeInTheDocument();
    expect(screen.getAllByText(new RegExp(sectionA.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).length).toBeGreaterThan(0);
    expect(screen.getAllByText(new RegExp(sectionB.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '×' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('QA RTL: CatanTradeManager', () => {
  function mutableTradeState(overrides: Partial<ICatanState> = {}): MutableCatanState {
    const state = mutableCatanState();
    state.activePlayerId = pid('p1');
    state.activeTrade = null;
    return Object.assign(state, overrides);
  }

  function tradeState(overrides: Partial<ICatanState> = {}): ICatanState {
    return mutableTradeState(overrides);
  }

  function tradeProps(state: ICatanState, playerId = 'p1') {
    return {
      state,
      playerId,
      onTradeBank: vi.fn(),
      onProposeTrade: vi.fn(),
      onAcceptTrade: vi.fn(),
      onRejectTrade: vi.fn(),
      onCancelTrade: vi.fn(),
      onClose: vi.fn(),
    };
  }

  it('computes bank exchange rates from owned vertices and adjacent port edges', () => {
    const state = mutableTradeState();
    const vertexIds = Object.keys(state.board.vertices);
    const edgeIds = Object.keys(state.board.edges);
    // Give p1 a building on every vertex so every port edge is reachable,
    // add a 3:1 port and a WOOD 2:1 port.
    state.board.vertices = Object.fromEntries(
      vertexIds.map((id) => [id, { ...state.board.vertices[id]!, id, owner: pid('p1'), building: 'SETTLEMENT' }])
    );
    state.board.edges = Object.fromEntries(
      edgeIds.map((id) => [
        id,
        { ...state.board.edges[id]!, id, owner: id === edgeIds[0] ? pid('p1') : null, port: id === edgeIds[0] ? 'WOOD' : id === edgeIds[1] ? '3:1' : null },
      ])
    );
    // Ensure vertices actually expose the id field used by the component.
    for (const [id, vertex] of Object.entries(state.board.vertices)) vertex.id = id;

    render(<CatanTradeManager {...tradeProps(state)} />);
    const giveSection = screen.getByText('Give to Bank:').parentElement as HTMLElement;
    const offerButtons = within(giveSection).getAllByRole('button');
    expect(offerButtons).toHaveLength(5);
    expect(within(offerButtons[0]!).getByText('2:1')).toBeInTheDocument(); // WOOD
    for (const btn of offerButtons.slice(1)) {
      expect(within(btn).getByText('3:1')).toBeInTheDocument();
    }
  });

  it('defaults to bank tab, disables incomplete/identical trades and calls onTradeBank on confirm', () => {
    const state = tradeState();
    const props = tradeProps(state);
    render(<CatanTradeManager {...props} />);
    expect(screen.getByText('Trade Manager')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Maritime Trade (Bank)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Player Trade' })).toBeInTheDocument();

    const giveSection = screen.getByText('Give to Bank:').parentElement as HTMLElement;
    const receiveSection = screen.getByText('Receive from Bank:').parentElement as HTMLElement;
    const giveButtons = within(giveSection).getAllByRole('button');
    const receiveButtons = within(receiveSection).getAllByRole('button');
    const confirm = screen.getByRole('button', { name: 'Confirm Trade' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    fireEvent.click(giveButtons[0]!); // WOOD offer
    expect(confirm.disabled).toBe(true);
    fireEvent.click(receiveButtons[0]!); // WOOD request (same)
    expect(confirm.disabled).toBe(true);
    fireEvent.click(receiveButtons[4]!); // ORE request
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(props.onTradeBank).toHaveBeenCalledWith('WOOD', 'ORE', 1);
    expect(props.onTradeBank).toHaveBeenCalledTimes(1);
  });

  it('shows the not-your-turn notice on bank and player tabs and closes via the header button', () => {
    const state = tradeState();
    const props = tradeProps(state, 'p2');
    render(<CatanTradeManager {...props} />);
    expect(screen.getByText('It is not your turn. You can only accept trades proposed to you.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Player Trade' }));
    expect(screen.getByText('It is not your turn. You can only accept trades proposed to you.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '✕' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('builds player trade counts with clamping, disables empty proposals and calls onProposeTrade', () => {
    const state = tradeState();
    const props = tradeProps(state);
    render(<CatanTradeManager {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Player Trade' }));

    const propose = screen.getByRole('button', { name: 'Propose Trade' }) as HTMLButtonElement;
    expect(propose.disabled).toBe(true);

    // Target quick-select lists every other player, never p1.
    expect(screen.getByRole('button', { name: 'p2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'p3' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'p1' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'p2' }));
    expect(propose.disabled).toBe(true); // still zero offer and zero request

    const offerSection = screen.getByText('You Offer:').parentElement as HTMLElement;
    const requestSection = screen.getByText('You Request:').parentElement as HTMLElement;
    const offerWoodRow = within(offerSection).getByText('WOOD').parentElement as HTMLElement;
    const requestOreRow = within(requestSection).getByText('ORE').parentElement as HTMLElement;
    const offerWoodBtns = within(offerWoodRow).getAllByRole('button');
    const requestOreBtns = within(requestOreRow).getAllByRole('button');

    fireEvent.click(offerWoodBtns[0]!); // minus clamps at 0
    expect(within(offerWoodRow).getByText('0')).toBeInTheDocument();
    fireEvent.click(offerWoodBtns[1]!); // +1 WOOD
    fireEvent.click(offerWoodBtns[1]!); // +2 WOOD
    fireEvent.click(requestOreBtns[1]!); // +1 ORE
    expect(propose.disabled).toBe(false);
    fireEvent.click(propose);
    expect(props.onProposeTrade).toHaveBeenCalledTimes(1);
    expect(props.onProposeTrade).toHaveBeenCalledWith(
      'p2',
      { WOOD: 2, BRICK: 0, SHEEP: 0, WHEAT: 0, ORE: 0 },
      { WOOD: 0, BRICK: 0, SHEEP: 0, WHEAT: 0, ORE: 1 }
    );
  });

  it('renders active trade details and role-specific actions for proposer, recipient and bystander', () => {
    const activeTrade = {
      id: 'trade-1',
      fromPlayerId: pid('p1'),
      toPlayerId: pid('p2'),
      offer: { WOOD: 2, BRICK: 0, SHEEP: 0, WHEAT: 0, ORE: 0 },
      request: { WOOD: 0, BRICK: 0, SHEEP: 0, WHEAT: 1, ORE: 0 },
    };
    const state = tradeState({ activeTrade });

    // Proposer view.
    let props = tradeProps(state, 'p1');
    const { unmount } = render(<CatanTradeManager {...props} />);
    expect(screen.getByText('Active Trade Proposal')).toBeInTheDocument();
    expect(screen.getByText('Offered by p1:')).toBeInTheDocument();
    expect(screen.getByText('2 WOOD')).toBeInTheDocument();
    expect(screen.getByText('Requested from p2:')).toBeInTheDocument();
    expect(screen.getByText('1 WHEAT')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Proposal' }));
    expect(props.onCancelTrade).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Accept Trade' })).not.toBeInTheDocument();
    unmount();

    // Recipient view.
    props = tradeProps(state, 'p2');
    const r2 = render(<CatanTradeManager {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(props.onRejectTrade).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Accept Trade' }));
    expect(props.onAcceptTrade).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Cancel Proposal' })).not.toBeInTheDocument();
    r2.unmount();

    // Bystander view.
    props = tradeProps(state, 'p3');
    const r3 = render(<CatanTradeManager {...props} />);
    expect(screen.getByText('Waiting for p2 to respond...')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept Trade' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel Proposal' })).not.toBeInTheDocument();
    r3.unmount();
  });
});
