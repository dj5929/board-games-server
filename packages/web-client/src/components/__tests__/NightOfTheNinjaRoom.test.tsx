import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import {
  ALL_NINJA_CARDS,
  NightOfTheNinjaEngine,
  cardId,
  houseCardId,
  type NightOfTheNinjaState,
} from '@packages/night-of-the-ninja-engine';
import { playerId } from '@packages/engine-core';
import { NightOfTheNinjaRoom } from '../NightOfTheNinjaRoom';

vi.mock('../../utils/SoundEngine', () => ({
  SoundEngine: {
    playTurnChime: vi.fn(),
    playCashRegister: vi.fn(),
    playVictorySound: vi.fn(),
    playNinjaStrike: vi.fn(),
  },
}));

class MockWebSocket {
  static OPEN = 1;
  readyState = 1;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: Record<string, never>) => void) | null = null;
  sent: string[] = [];
  url: string;

  constructor(url: string) {
    this.url = url;
    instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.readyState = 3;
    this.onclose?.({});
  }

  simulateMessage(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

const instances: MockWebSocket[] = [];
const P1 = playerId('p1');
const P2 = playerId('p2');
const P3 = playerId('p3');
const P4 = playerId('p4');

function findCard(id: string) {
  return ALL_NINJA_CARDS.find(c => c.id === id)!;
}

function makeProjectedState(overrides: Partial<NightOfTheNinjaState> = {}): NightOfTheNinjaState {
  const base = NightOfTheNinjaEngine.getInitialState([P1, P2, P3, P4], { next: () => 0.25 });
  return NightOfTheNinjaEngine.getStateForPlayer!(
    {
      ...base,
      ...overrides,
    },
    P1
  );
}

describe('NightOfTheNinjaRoom', () => {
  let onLeave: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    instances.length = 0;
    vi.stubGlobal('WebSocket', class extends MockWebSocket {});
    onLeave = vi.fn<() => void>();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function renderRoom(extra: Partial<Parameters<typeof NightOfTheNinjaRoom>[0]> = {}) {
    render(
      <NightOfTheNinjaRoom
        roomId="ninja-1"
        localPlayerIds={['p1']}
        sessionToken="tok"
        onLeave={onLeave}
        {...extra}
      />
    );
    return instances[instances.length - 1]!;
  }

  it('supports Draft Pass 1 and Draft Pass 2 (keeping index 0 locked in Pass 2)', async () => {
    const ws = renderRoom();
    const s1 = makeProjectedState();
    const p1Cards = s1.players[0]!.hand;

    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: s1 }));
    await screen.findByText(/Draft Pass 1/);

    const pickButton = screen.getAllByRole('button', { name: new RegExp(p1Cards[0]!.name) })[0]!;
    fireEvent.click(pickButton);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Draft Pick' }));

    expect(ws.sent).toContain(JSON.stringify({ type: 'DRAFT_PICK', playerId: 'p1', cardId: p1Cards[0]!.id }));

    const s2 = makeProjectedState({ phase: 'DRAFT_PASS_2' });
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: s2 }));
    await screen.findByText(/Draft Pass 2/);
    expect(screen.getByText('Kept (Pass 1)')).toBeInTheDocument();

    const pass2Card = s2.players[0]!.hand[1]!;
    const pass2Btn = screen.getAllByRole('button', { name: new RegExp(pass2Card.name) })[0]!;
    fireEvent.click(pass2Btn);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Draft Pick' }));

    expect(ws.sent).toContain(JSON.stringify({ type: 'DRAFT_PICK', playerId: 'p1', cardId: pass2Card.id }));
  });

  it('supports declaring matching Night cards or passing', async () => {
    const ws = renderRoom();
    const spyCard = findCard('spy-1');
    const mysticCard = findCard('mystic-1');
    const base = NightOfTheNinjaEngine.getInitialState([P1, P2, P3, P4], { next: () => 0.25 });
    const customPlayers = base.players.map((p, idx) =>
      idx === 0 ? { ...p, hand: [spyCard, mysticCard], handCount: 2 } : p
    );
    const declareState = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...base,
        phase: 'NIGHT_DECLARE',
        nightStep: 'SPY',
        players: customPlayers,
        pendingPlayers: [P1, P2],
      },
      P1
    );

    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: declareState }));
    await screen.findByText(/Declare cards to play/);

    const spyBtn = screen.getAllByRole('button', { name: new RegExp(spyCard.name) })[0]!;
    fireEvent.click(spyBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Declare Selected (1)' }));

    expect(ws.sent).toContain(
      JSON.stringify({ type: 'DECLARE_NIGHT_CARDS', playerId: 'p1', cardIds: [spyCard.id] })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Pass (Play None)' }));
    expect(ws.sent).toContain(
      JSON.stringify({ type: 'DECLARE_NIGHT_CARDS', playerId: 'p1', cardIds: [] })
    );
  });

  it('resolves MYSTIC_PICK using opponent handCount and SHAPESHIFTER_DECIDE', async () => {
    const ws = renderRoom();
    const mysticCard = findCard('mystic-2');
    const base = NightOfTheNinjaEngine.getInitialState([P1, P2, P3, P4], { next: () => 0.25 });
    const mysticState = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...base,
        phase: 'NIGHT_RESOLVE',
        nightStep: 'MYSTIC',
        pendingPlayers: [],
        activePlayerId: P1,
        currentResolution: { kind: 'MYSTIC_PICK', card: mysticCard, actorId: P1 },
      },
      P1
    );

    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: mysticState }));
    await screen.findByText(/peek at their House and one Ninja card/i);

    fireEvent.click(screen.getByRole('button', { name: /p2 \(3 cards\)/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Card #2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Mystic Peek' }));

    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'RESOLVE_CARD_ACTION',
        playerId: 'p1',
        payload: { subType: 'MYSTIC_PICK', targetId: 'p2', cardIndex: 1 },
      })
    );

    const shapeshifterCard = findCard('trickster-1');
    const shapeDecide = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...base,
        phase: 'NIGHT_RESOLVE',
        nightStep: 'TRICKSTER',
        pendingPlayers: [],
        activePlayerId: P1,
        currentResolution: {
          kind: 'SHAPESHIFTER_DECIDE',
          card: shapeshifterCard,
          actorId: P1,
          targetAId: P2,
          targetBId: P3,
        },
        privateKnowledge: {
          ...base.privateKnowledge,
          p1: {
            knownHouses: {
              p2: { id: houseCardId('lotus-1'), house: 'LOTUS', rank: 1 },
              p3: { id: houseCardId('crane-2'), house: 'CRANE', rank: 2 },
            },
            knownNinjaCards: {},
            knownHonorTokens: {},
            graveDiggerOptions: [],
          },
        },
      },
      P1
    );

    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: shapeDecide }));
    await screen.findByText(/Swap them secretly/i);
    expect(screen.getAllByText('LOTUS #1').length).toBeGreaterThan(0);
    expect(screen.getAllByText('CRANE #2').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Swap Their Houses' }));
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'RESOLVE_CARD_ACTION',
        playerId: 'p1',
        payload: { subType: 'SHAPESHIFTER_DECIDE', swap: true },
      })
    );
  });

  it('handles REACT_WINDOW, ROUND_SUMMARY, and Game Over rematch flow', async () => {
    const ws = renderRoom();
    const mirrorMonk = findCard('react-mirror-monk');
    const assassin = findCard('blind-assassin-1');
    const base = NightOfTheNinjaEngine.getInitialState([P1, P2, P3, P4], { next: () => 0.25 });
    const reactState = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...base,
        phase: 'REACT_WINDOW',
        nightStep: 'BLIND_ASSASSIN',
        pendingPlayers: [],
        activePlayerId: P1,
        players: base.players.map((p, idx) =>
          idx === 0 ? { ...p, hand: [mirrorMonk], handCount: 1 } : p
        ),
        pendingReact: { attackerId: P2, targetId: P1, attackCard: assassin },
      },
      P1
    );

    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: reactState }));
    await screen.findByText(/is attacking you with/i);

    fireEvent.click(screen.getByRole('button', { name: 'Play Mirror Monk' }));
    expect(ws.sent).toContain(
      JSON.stringify({ type: 'PLAY_REACT', playerId: 'p1', cardId: cardId('react-mirror-monk') })
    );

    const summaryState = makeProjectedState({
      phase: 'ROUND_SUMMARY',
      lastRoundSummary: {
        roundNumber: 1,
        winningHouse: 'LOTUS',
        roninSurvived: false,
        rewardedPlayerIds: [P1, P3],
        totalTie: false,
      },
    });
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: summaryState }));
    await screen.findByText('Round 1 Results');
    fireEvent.click(screen.getByRole('button', { name: 'Start Next Round' }));
    expect(ws.sent).toContain(JSON.stringify({ type: 'NEXT_ROUND', playerId: 'p1' }));

    const finishedState: NightOfTheNinjaState = {
      ...base,
      status: 'FINISHED',
      phase: 'FINISHED',
      winners: [P1],
      players: base.players.map((p, idx) =>
        idx === 0 ? { ...p, honorTokens: [4, 3, 4], honorTokenCount: 3 } : p
      ),
    };
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: finishedState }));
    expect(await screen.findByText('p1 Wins!')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Play Again' }));
    expect(ws.sent).toContain(JSON.stringify({ type: 'RESTART_GAME', playerId: 'p1' }));
  });

  it('hides Play Again for spectators and shows ACTION_REJECTED toast', async () => {
    const ws = renderRoom({ spectatorId: 'spectator-xyz' });
    const base = NightOfTheNinjaEngine.getInitialState([P1, P2, P3, P4], { next: () => 0.25 });

    act(() => ws.simulateMessage({ type: 'ACTION_REJECTED', error: 'INVALID_ACTION' }));
    expect(await screen.findByText('Action rejected: INVALID_ACTION')).toBeInTheDocument();

    act(() =>
      ws.simulateMessage({
        type: 'STATE_UPDATE',
        state: { ...base, status: 'FINISHED', phase: 'FINISHED', winners: [P2] },
      })
    );
    expect(await screen.findByText('p2 Wins!')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play Again' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Return to Lobby' })).toBeInTheDocument();
  });

  it('opens the Night of the Ninja rulebook modal', async () => {
    const ws = renderRoom();
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: makeProjectedState() }));
    await screen.findByText(/Draft Pass 1/);

    fireEvent.click(screen.getByRole('button', { name: 'Rules' }));
    expect(await screen.findByText('Night of the Ninja Rules')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Night of the Ninja Rules')).not.toBeInTheDocument();
  });

  it('resolves SELECT_TARGET (Spy & Judge) and SHAPESHIFTER_PICK sub-steps', async () => {
    const ws = renderRoom();
    const base = NightOfTheNinjaEngine.getInitialState([P1, P2, P3, P4], { next: () => 0.25 });
    const withDeadP2 = {
      ...base,
      players: base.players.map((p, idx) => (idx === 1 ? { ...p, isAlive: false } : p)),
    };

    // Spy allows targeting eliminated players
    const spyState = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...withDeadP2,
        phase: 'NIGHT_RESOLVE',
        nightStep: 'SPY',
        pendingPlayers: [],
        activePlayerId: P1,
        currentResolution: { kind: 'SELECT_TARGET', card: findCard('spy-1'), actorId: P1 },
      },
      P1
    );
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: spyState }));
    await screen.findByText(/Choose a target for/i);
    const deadBtn = screen.getByRole('button', { name: 'p2 (Eliminated)' });
    fireEvent.click(deadBtn);
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'RESOLVE_CARD_ACTION',
        playerId: 'p1',
        payload: { subType: 'SELECT_TARGET', targetId: 'p2' },
      })
    );

    // Judge filters out eliminated players
    const judgeState = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...withDeadP2,
        phase: 'NIGHT_RESOLVE',
        nightStep: 'TRICKSTER',
        pendingPlayers: [],
        activePlayerId: P1,
        currentResolution: { kind: 'SELECT_TARGET', card: findCard('trickster-6'), actorId: P1 },
      },
      P1
    );
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: judgeState }));
    await screen.findByText(/Choose a living target for/i);
    expect(screen.queryByRole('button', { name: 'p2 (Eliminated)' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'p3' }));
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'RESOLVE_CARD_ACTION',
        playerId: 'p1',
        payload: { subType: 'SELECT_TARGET', targetId: 'p3' },
      })
    );

    // SHAPESHIFTER_PICK
    const shapePickState = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...base,
        phase: 'NIGHT_RESOLVE',
        nightStep: 'TRICKSTER',
        pendingPlayers: [],
        activePlayerId: P1,
        currentResolution: { kind: 'SHAPESHIFTER_PICK', card: findCard('trickster-1'), actorId: P1 },
      },
      P1
    );
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: shapePickState }));
    await screen.findByText(/Pick two different players/i);
    fireEvent.change(screen.getByLabelText('Shapeshifter Player A'), { target: { value: 'p1' } });
    fireEvent.change(screen.getByLabelText('Shapeshifter Player B'), { target: { value: 'p4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Peek Both Houses' }));
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'RESOLVE_CARD_ACTION',
        playerId: 'p1',
        payload: { subType: 'SHAPESHIFTER_PICK', targetAId: 'p1', targetBId: 'p4' },
      })
    );
  });

  it('resolves GRAVE_DIGGER_PICK and TROUBLEMAKER_DECIDE sub-steps', async () => {
    const ws = renderRoom();
    const base = NightOfTheNinjaEngine.getInitialState([P1, P2, P3, P4], { next: () => 0.25 });
    const spyOption = findCard('spy-3');
    const reactOption = findCard('react-martyr');

    const graveState = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...base,
        phase: 'NIGHT_RESOLVE',
        nightStep: 'TRICKSTER',
        pendingPlayers: [],
        activePlayerId: P1,
        currentResolution: {
          kind: 'GRAVE_DIGGER_PICK',
          card: findCard('trickster-2'),
          actorId: P1,
          options: [spyOption, reactOption],
        },
      },
      P1
    );
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: graveState }));
    await screen.findByText(/Choose 1 discarded Ninja card/i);

    const playNowBtns = screen.getAllByRole('button', { name: 'Play Now' });
    expect(playNowBtns[0]).toBeEnabled();
    expect(playNowBtns[1]).toBeDisabled(); // Martyr (REACT) cannot be played immediately
    fireEvent.click(playNowBtns[0]!);
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'RESOLVE_CARD_ACTION',
        playerId: 'p1',
        payload: { subType: 'GRAVE_DIGGER_PICK', cardId: spyOption.id, playImmediately: true },
      })
    );

    const keepBtns = screen.getAllByRole('button', { name: 'Keep in Hand' });
    fireEvent.click(keepBtns[1]!);
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'RESOLVE_CARD_ACTION',
        playerId: 'p1',
        payload: { subType: 'GRAVE_DIGGER_PICK', cardId: reactOption.id, playImmediately: false },
      })
    );

    // TROUBLEMAKER_DECIDE
    const troubleState = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...base,
        phase: 'NIGHT_RESOLVE',
        nightStep: 'TRICKSTER',
        pendingPlayers: [],
        activePlayerId: P1,
        currentResolution: {
          kind: 'TROUBLEMAKER_DECIDE',
          card: findCard('trickster-3'),
          actorId: P1,
          targetId: P2,
        },
        privateKnowledge: {
          ...base.privateKnowledge,
          p1: {
            knownHouses: { p2: { id: houseCardId('lotus-2'), house: 'LOTUS', rank: 2 } },
            knownNinjaCards: {},
            knownHonorTokens: {},
            graveDiggerOptions: [],
          },
        },
      },
      P1
    );
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: troubleState }));
    await screen.findByRole('button', { name: 'Force Public Reveal' });
    fireEvent.click(screen.getByRole('button', { name: 'Force Public Reveal' }));
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'RESOLVE_CARD_ACTION',
        playerId: 'p1',
        payload: { subType: 'TROUBLEMAKER_DECIDE', reveal: true },
      })
    );
  });

  it('resolves SPIRIT_MERCHANT_PICK, SPIRIT_MERCHANT_DECIDE, THIEF_STEAL, SHINOBI_DECIDE, and PASS_REACT', async () => {
    const ws = renderRoom();
    const base = NightOfTheNinjaEngine.getInitialState([P1, P2, P3, P4], { next: () => 0.25 });
    const tokenPlayers = base.players.map((p, idx) =>
      idx === 0
        ? { ...p, honorTokens: [2] as const, honorTokenCount: 1 }
        : idx === 1
          ? { ...p, honorTokens: [3, 4] as const, honorTokenCount: 2 }
          : p
    );

    // SPIRIT_MERCHANT_PICK (Honor token mode)
    const smPickState = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...base,
        players: tokenPlayers,
        phase: 'NIGHT_RESOLVE',
        nightStep: 'TRICKSTER',
        pendingPlayers: [],
        activePlayerId: P1,
        currentResolution: { kind: 'SPIRIT_MERCHANT_PICK', card: findCard('trickster-4'), actorId: P1 },
      },
      P1
    );
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: smPickState }));
    await screen.findByText(/peek at either their House card/i);
    fireEvent.click(screen.getByRole('button', { name: /p2 \(2 tokens\)/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Peek Honor Token' }));
    fireEvent.click(screen.getByRole('button', { name: 'Token #2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Peek' }));
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'RESOLVE_CARD_ACTION',
        playerId: 'p1',
        payload: { subType: 'SPIRIT_MERCHANT_PICK', targetId: 'p2', mode: 'HONOR_TOKEN', tokenIndex: 1 },
      })
    );

    // SPIRIT_MERCHANT_DECIDE
    const smDecideState = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...base,
        players: tokenPlayers,
        phase: 'NIGHT_RESOLVE',
        nightStep: 'TRICKSTER',
        pendingPlayers: [],
        activePlayerId: P1,
        currentResolution: {
          kind: 'SPIRIT_MERCHANT_DECIDE',
          card: findCard('trickster-4'),
          actorId: P1,
          targetId: P2,
          targetTokenIndex: 1,
        },
        privateKnowledge: {
          ...base.privateKnowledge,
          p1: {
            knownHouses: {},
            knownNinjaCards: {},
            knownHonorTokens: { p2: [{ tokenIndex: 1, value: 4 }] },
            graveDiggerOptions: [],
          },
        },
      },
      P1
    );
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: smDecideState }));
    expect((await screen.findAllByText(/4 pts/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Swap Tokens' }));
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'RESOLVE_CARD_ACTION',
        playerId: 'p1',
        payload: { subType: 'SPIRIT_MERCHANT_DECIDE', swap: true, actorTokenIndex: 0 },
      })
    );

    // THIEF_STEAL
    const thiefState = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...base,
        players: tokenPlayers,
        phase: 'NIGHT_RESOLVE',
        nightStep: 'TRICKSTER',
        pendingPlayers: [],
        activePlayerId: P1,
        currentResolution: { kind: 'THIEF_STEAL', card: findCard('trickster-5'), actorId: P1 },
      },
      P1
    );
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: thiefState }));
    await screen.findByText(/Steal 1 Honor token/i);
    expect(screen.queryByRole('button', { name: /p3 \(0 tokens\)/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /p2 \(2 tokens\)/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Token #1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Steal Honor Token' }));
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'RESOLVE_CARD_ACTION',
        playerId: 'p1',
        payload: { subType: 'THIEF_STEAL', targetId: 'p2', tokenIndex: 0 },
      })
    );

    // SHINOBI_DECIDE
    const shinobiState = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...base,
        phase: 'NIGHT_RESOLVE',
        nightStep: 'SHINOBI',
        pendingPlayers: [],
        activePlayerId: P1,
        currentResolution: {
          kind: 'SHINOBI_DECIDE',
          card: findCard('shinobi-1'),
          actorId: P1,
          targetId: P2,
        },
        privateKnowledge: {
          ...base.privateKnowledge,
          p1: {
            knownHouses: { p2: { id: houseCardId('crane-1'), house: 'CRANE', rank: 1 } },
            knownNinjaCards: {},
            knownHonorTokens: {},
            graveDiggerOptions: [],
          },
        },
      },
      P1
    );
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: shinobiState }));
    await screen.findByRole('button', { name: 'Assassinate p2' });
    fireEvent.click(screen.getByRole('button', { name: 'Spare p2' }));
    expect(ws.sent).toContain(
      JSON.stringify({
        type: 'RESOLVE_CARD_ACTION',
        playerId: 'p1',
        payload: { subType: 'SHINOBI_DECIDE', kill: false },
      })
    );

    // PASS_REACT
    const reactState = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...base,
        phase: 'REACT_WINDOW',
        nightStep: 'BLIND_ASSASSIN',
        pendingPlayers: [],
        activePlayerId: P1,
        pendingReact: { attackerId: P2, targetId: P1, attackCard: findCard('blind-assassin-1') },
      },
      P1
    );
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: reactState }));
    await screen.findByRole('button', { name: 'Accept Fate (Pass)' });
    fireEvent.click(screen.getByRole('button', { name: 'Accept Fate (Pass)' }));
    expect(ws.sent).toContain(JSON.stringify({ type: 'PASS_REACT', playerId: 'p1' }));
  });

  it('enforces pass-the-device privacy handoff in multi-human hot-seat mode', async () => {
    const ws = renderRoom({ localPlayerIds: ['p1', 'p2', 'p3', 'p4'] });
    const base = NightOfTheNinjaEngine.getInitialState([P1, P2, P3, P4], { next: () => 0.25 });
    const p1View = NightOfTheNinjaEngine.getStateForPlayer!(base, P1);

    act(() =>
      ws.simulateMessage({
        type: 'STATE_UPDATE',
        state: p1View,
        botSeats: [],
        viewerPlayerId: 'p1',
      })
    );

    // Initially masked behind the p1 handoff curtain
    expect(await screen.findByText(/Pass the device to/)).toBeInTheDocument();
    expect(screen.queryByText(/Your Secret Identity/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'I am p1 — Reveal Hand' }));
    expect(ws.sent).toContain(JSON.stringify({ type: 'HOTSEAT_VIEWER', playerId: 'p1' }));
    expect(await screen.findByText('Your Secret Identity (p1)')).toBeInTheDocument();

    // Once p1 submits and pendingPlayers advances to p2, curtain immediately hides p1 and prompts p2
    const p1DoneRaw = { ...base, pendingPlayers: [P2, P3, P4] };
    act(() =>
      ws.simulateMessage({
        type: 'STATE_UPDATE',
        state: NightOfTheNinjaEngine.getStateForPlayer!(p1DoneRaw, P1),
        botSeats: [],
        viewerPlayerId: 'p1',
      })
    );

    expect(await screen.findByRole('button', { name: 'I am p2 — Reveal Hand' })).toBeInTheDocument();
    expect(screen.queryByText('Your Secret Identity (p1)')).not.toBeInTheDocument();
    expect(ws.sent).toContain(JSON.stringify({ type: 'HOTSEAT_VIEWER', playerId: '__spectator__' }));

    fireEvent.click(screen.getByRole('button', { name: 'I am p2 — Reveal Hand' }));
    expect(ws.sent).toContain(JSON.stringify({ type: 'HOTSEAT_VIEWER', playerId: 'p2' }));

    const p2View = NightOfTheNinjaEngine.getStateForPlayer!(p1DoneRaw, P2);
    act(() =>
      ws.simulateMessage({
        type: 'STATE_UPDATE',
        state: p2View,
        botSeats: [],
        viewerPlayerId: 'p2',
      })
    );

    expect(await screen.findByText('Your Secret Identity (p2)')).toBeInTheDocument();
    const p2Card = p2View.players[1]!.hand[0]!;
    fireEvent.click(screen.getAllByRole('button', { name: new RegExp(p2Card.name) })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Draft Pick' }));
    expect(ws.sent).toContain(JSON.stringify({ type: 'DRAFT_PICK', playerId: 'p2', cardId: p2Card.id }));
  });

  it('skips hot-seat handoff curtain when only one human seat exists alongside bots', async () => {
    const ws = renderRoom({ localPlayerIds: ['p1', 'p2', 'p3', 'p4'] });
    const p1View = makeProjectedState();

    act(() =>
      ws.simulateMessage({
        type: 'STATE_UPDATE',
        state: p1View,
        botSeats: ['p2', 'p3', 'p4'],
        viewerPlayerId: 'p1',
      })
    );

    expect(await screen.findByText('Your Secret Identity (p1)')).toBeInTheDocument();
    expect(screen.queryByText(/Pass the device to/)).not.toBeInTheDocument();
  });

  it('renders knownNinjaCards in both NightOfTheNinjaBoard and Private Intel sidebar', async () => {
    const ws = renderRoom();
    const base = NightOfTheNinjaEngine.getInitialState([P1, P2, P3, P4], { next: () => 0.25 });
    const mirrorMonk = findCard('react-mirror-monk');
    const blindAssassin = findCard('blind-assassin-2');

    const intelState = NightOfTheNinjaEngine.getStateForPlayer!(
      {
        ...base,
        privateKnowledge: {
          ...base.privateKnowledge,
          p1: {
            knownHouses: { p2: { id: houseCardId('crane-1'), house: 'CRANE', rank: 1 } },
            knownNinjaCards: {
              p2: [{ cardIndex: 0, card: mirrorMonk }],
              p3: [{ cardIndex: 2, card: blindAssassin }],
            },
            knownHonorTokens: { p2: [{ tokenIndex: 0, value: 3 }] },
            graveDiggerOptions: [],
          },
        },
      },
      P1
    );

    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: intelState }));

    // Board badges
    expect(await screen.findByText('Peek #1: Mirror Monk')).toBeInTheDocument();
    expect(screen.getByText('Peek #3: Blind Assassin 2')).toBeInTheDocument();

    // Private Intel sidebar entries
    expect(screen.getByText('Private Intel')).toBeInTheDocument();
    expect(screen.getByText('p2 Card #1:')).toBeInTheDocument();
    expect(screen.getByText('Mirror Monk (REACT)')).toBeInTheDocument();
    expect(screen.getByText('p3 Card #3:')).toBeInTheDocument();
    expect(screen.getByText('Blind Assassin 2 (BLIND ASSASSIN)')).toBeInTheDocument();
  });

  it('shows waiting indicator during ROUND_SUMMARY once local player confirmed, and readies all local humans in Hot Seat', async () => {
    const ws = renderRoom();
    const base = NightOfTheNinjaEngine.getInitialState([P1, P2, P3, P4], { next: () => 0.25 });
    const summaryBase: NightOfTheNinjaState = {
      ...base,
      phase: 'ROUND_SUMMARY',
      pendingPlayers: [P1, P2, P3, P4],
      activePlayerId: null,
      lastRoundSummary: {
        roundNumber: 1,
        winningHouse: 'LOTUS',
        roninSurvived: false,
        rewardedPlayerIds: [P1, P3],
        totalTie: false,
      },
    };

    // Pending: button shown
    act(() =>
      ws.simulateMessage({
        type: 'STATE_UPDATE',
        state: NightOfTheNinjaEngine.getStateForPlayer!(summaryBase, P1),
      })
    );
    expect(await screen.findByRole('button', { name: 'Start Next Round' })).toBeInTheDocument();

    // Already confirmed (p1 removed from pendingPlayers): waiting indicator shown, button hidden
    act(() =>
      ws.simulateMessage({
        type: 'STATE_UPDATE',
        state: NightOfTheNinjaEngine.getStateForPlayer!({ ...summaryBase, pendingPlayers: [P2, P3] }, P1),
      })
    );
    expect(screen.queryByRole('button', { name: 'Start Next Round' })).not.toBeInTheDocument();
    expect(await screen.findByText(/Ready! Waiting for p2, p3/)).toBeInTheDocument();

    // Multi-human Hot-Seat: clicking Start Next Round dispatches NEXT_ROUND for all pending local humans
    const hotWs = renderRoom({ localPlayerIds: ['p1', 'p2', 'p3', 'p4'] });
    act(() =>
      hotWs.simulateMessage({
        type: 'STATE_UPDATE',
        state: NightOfTheNinjaEngine.getStateForPlayer!({ ...summaryBase, pendingPlayers: [P1, P2, P3, P4] }, P1),
        botSeats: ['p4'],
        viewerPlayerId: 'p1',
      })
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Start Next Round' }));
    expect(hotWs.sent).toContain(JSON.stringify({ type: 'NEXT_ROUND', playerId: 'p1' }));
    expect(hotWs.sent).toContain(JSON.stringify({ type: 'NEXT_ROUND', playerId: 'p2' }));
    expect(hotWs.sent).toContain(JSON.stringify({ type: 'NEXT_ROUND', playerId: 'p3' }));
    expect(hotWs.sent).not.toContain(JSON.stringify({ type: 'NEXT_ROUND', playerId: 'p4' }));
  });

  it('preserves in-progress card selections across same-phase STATE_UPDATE broadcasts', async () => {
    const ws = renderRoom();
    const s1 = makeProjectedState();
    const card0 = s1.players[0]!.hand[0]!;

    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: s1, spectatorCount: 0 }));
    await screen.findByText(/Draft Pass 1/);

    const cardBtn = screen.getAllByRole('button', { name: new RegExp(card0.name) })[0]!;
    fireEvent.click(cardBtn);
    expect(screen.getByRole('button', { name: 'Confirm Draft Pick' })).toBeEnabled();

    // Another player (p2) finishes picking or a spectator joins -> same round/phase/nightStep
    const samePhaseUpdate = makeProjectedState({ pendingPlayers: [P1, P3, P4] });
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: samePhaseUpdate, spectatorCount: 1 }));
    expect(screen.getByRole('button', { name: 'Confirm Draft Pick' })).toBeEnabled();

    // Advancing to DRAFT_PASS_2 clears the prior selection
    const nextPhaseUpdate = makeProjectedState({ phase: 'DRAFT_PASS_2' });
    act(() => ws.simulateMessage({ type: 'STATE_UPDATE', state: nextPhaseUpdate, spectatorCount: 1 }));
    await screen.findByText(/Draft Pass 2/);
    expect(screen.getByRole('button', { name: 'Confirm Draft Pick' })).toBeDisabled();
  });
});
