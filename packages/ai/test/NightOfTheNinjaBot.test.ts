import { describe, expect, it } from 'vitest';
import { playerId } from '@packages/engine-core';
import {
  ALL_HOUSE_CARDS,
  ALL_NINJA_CARDS,
  NightOfTheNinjaEngine,
  type NightOfTheNinjaAction,
  type NightOfTheNinjaState,
  type NightPhaseName
} from '@packages/night-of-the-ninja-engine';
import { NightOfTheNinjaBot } from '../src/NightOfTheNinjaBot';

const bot = new NightOfTheNinjaBot();
const P1 = playerId('p1');
const P2 = playerId('p2');
const P3 = playerId('p3');
const P4 = playerId('p4');

function card(id: string) {
  const found = ALL_NINJA_CARDS.find(c => c.id === id);
  if (!found) throw new Error(`Missing card ${id}`);
  return found;
}

function house(id: string) {
  const found = ALL_HOUSE_CARDS.find(c => c.id === id);
  if (!found) throw new Error(`Missing house ${id}`);
  return found;
}

function makeRng(seed = 0.23) {
  let s = seed;
  return {
    next: () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    }
  };
}

function makeCustomState(
  hands: Record<string, string[]>,
  options: {
    phase?: NightOfTheNinjaState['phase'];
    nightStep?: NightPhaseName;
    houses?: Record<string, string>;
    honorTokens?: Record<string, (2 | 3 | 4)[]>;
    discardIds?: string[];
  } = {}
): NightOfTheNinjaState {
  const ids = Object.keys(hands).map(playerId);
  const base = NightOfTheNinjaEngine.getInitialState(ids, makeRng());
  return {
    ...base,
    phase: options.phase ?? 'NIGHT_DECLARE',
    nightStep: options.nightStep ?? 'SPY',
    pendingPlayers: ids,
    activePlayerId: null,
    discardPile: (options.discardIds ?? []).map(card),
    discardCount: (options.discardIds ?? []).length,
    players: base.players.map((p, idx) => {
      const customHand = (hands[p.id] ?? []).map(card);
      const customHouse = options.houses?.[p.id] ? house(options.houses[p.id]!) : ALL_HOUSE_CARDS[idx]!;
      const tokens = options.honorTokens?.[p.id] ?? [];
      return {
        ...p,
        houseCard: customHouse,
        hand: customHand,
        handCount: customHand.length,
        honorTokens: tokens,
        honorTokenCount: tokens.length
      };
    })
  };
}

function decideFor(state: NightOfTheNinjaState, pid = 'p1'): NightOfTheNinjaAction {
  return bot.decide(state, pid, NightOfTheNinjaEngine);
}

describe('NightOfTheNinjaBot', () => {
  it('picks the highest-value card in DRAFT_PASS_1 and DRAFT_PASS_2', () => {
    const base = makeCustomState(
      {
        p1: ['spy-6', 'react-mirror-monk', 'mystic-5'],
        p2: ['spy-1', 'spy-2', 'spy-3'],
        p3: ['spy-4', 'spy-5', 'mystic-1'],
        p4: ['mystic-2', 'mystic-3', 'mystic-4']
      },
      { phase: 'DRAFT_PASS_1' }
    );

    const pick1 = decideFor(base, 'p1');
    expect(pick1).toEqual({
      type: 'DRAFT_PICK',
      playerId: P1,
      cardId: card('react-mirror-monk').id
    });
    expect(NightOfTheNinjaEngine.isValidAction(base, pick1)).toBe(true);

    // In DRAFT_PASS_2, index 0 is kept from Pass 1, so only indices 1..2 are selectable
    const pass2State: NightOfTheNinjaState = {
      ...base,
      phase: 'DRAFT_PASS_2',
      players: base.players.map(p =>
        p.id === P1 ? { ...p, hand: [card('spy-6'), card('shinobi-1'), card('spy-5')], handCount: 3 } : p
      )
    };
    const pick2 = decideFor(pass2State, 'p1');
    expect(pick2).toEqual({
      type: 'DRAFT_PICK',
      playerId: P1,
      cardId: card('shinobi-1').id
    });
    expect(NightOfTheNinjaEngine.isValidAction(pass2State, pick2)).toBe(true);
  });

  it('declares matching night cards and holds back forced kills if all living opponents are known allies', () => {
    const state = makeCustomState(
      {
        p1: ['spy-2', 'shinobi-1'],
        p2: ['spy-1', 'mystic-1'],
        p3: ['mystic-2', 'mystic-3'],
        p4: ['mystic-4', 'mystic-5']
      },
      { nightStep: 'SPY' }
    );
    expect(decideFor(state, 'p1')).toEqual({
      type: 'DECLARE_NIGHT_CARDS',
      playerId: P1,
      cardIds: [card('spy-2').id]
    });
    expect(decideFor(state, 'p3')).toEqual({
      type: 'DECLARE_NIGHT_CARDS',
      playerId: P3,
      cardIds: []
    });

    // If p1 knows all living opponents are LOTUS allies, hold back BLIND_ASSASSIN
    const allyState = makeCustomState(
      {
        p1: ['blind-assassin-1', 'spy-1'],
        p2: ['spy-2'],
        p3: ['spy-3'],
        p4: ['spy-4']
      },
      {
        nightStep: 'BLIND_ASSASSIN',
        houses: { p1: 'lotus-1', p2: 'lotus-2', p3: 'lotus-3', p4: 'crane-1' }
      }
    );
    const modifiedAllyState: NightOfTheNinjaState = {
      ...allyState,
      players: allyState.players.map(p =>
        p.id === P4 ? { ...p, isAlive: false } : p
      ),
      privateKnowledge: {
        ...allyState.privateKnowledge,
        [P1]: {
          knownHouses: { [P2]: house('lotus-2'), [P3]: house('lotus-3') },
          knownNinjaCards: {},
          knownHonorTokens: {},
          graveDiggerOptions: []
        }
      }
    };
    expect(decideFor(modifiedAllyState, 'p1')).toEqual({
      type: 'DECLARE_NIGHT_CARDS',
      playerId: P1,
      cardIds: []
    });
  });

  it('handles MYSTIC_PICK for both non-empty and empty opponent hands', () => {
    const base = makeCustomState(
      { p1: ['mystic-1'], p2: [], p3: [], p4: [] },
      { nightStep: 'MYSTIC' }
    );
    const resolveState: NightOfTheNinjaState = {
      ...base,
      phase: 'NIGHT_RESOLVE',
      pendingPlayers: [],
      activePlayerId: P1,
      currentResolution: { kind: 'MYSTIC_PICK', card: card('mystic-1'), actorId: P1 }
    };
    const action = decideFor(resolveState, 'p1');
    expect(action).toEqual({
      type: 'RESOLVE_CARD_ACTION',
      playerId: P1,
      payload: { subType: 'MYSTIC_PICK', targetId: P2 }
    });
    expect(NightOfTheNinjaEngine.isValidAction(resolveState, action)).toBe(true);
  });

  it('resolves GRAVE_DIGGER_PICK with playImmediately=false for REACT/REVEAL and true for Night cards', () => {
    const base = makeCustomState(
      { p1: ['trickster-2'], p2: ['spy-1'], p3: ['spy-2'], p4: ['spy-3'] },
      { nightStep: 'TRICKSTER' }
    );

    const reactOnlyState: NightOfTheNinjaState = {
      ...base,
      phase: 'NIGHT_RESOLVE',
      pendingPlayers: [],
      activePlayerId: P1,
      currentResolution: {
        kind: 'GRAVE_DIGGER_PICK',
        card: card('trickster-2'),
        actorId: P1,
        options: [card('react-mirror-monk'), card('reveal-mastermind')]
      }
    };
    const keepAction = decideFor(reactOnlyState, 'p1');
    expect(keepAction).toEqual({
      type: 'RESOLVE_CARD_ACTION',
      playerId: P1,
      payload: { subType: 'GRAVE_DIGGER_PICK', cardId: card('reveal-mastermind').id, playImmediately: false }
    });
    expect(NightOfTheNinjaEngine.isValidAction(reactOnlyState, keepAction)).toBe(true);

    const nightOptState: NightOfTheNinjaState = {
      ...reactOnlyState,
      currentResolution: {
        kind: 'GRAVE_DIGGER_PICK',
        card: card('trickster-2'),
        actorId: P1,
        options: [card('shinobi-1'), card('spy-6')]
      }
    };
    const playAction = decideFor(nightOptState, 'p1');
    expect(playAction).toEqual({
      type: 'RESOLVE_CARD_ACTION',
      playerId: P1,
      payload: { subType: 'GRAVE_DIGGER_PICK', cardId: card('shinobi-1').id, playImmediately: true }
    });
    expect(NightOfTheNinjaEngine.isValidAction(nightOptState, playAction)).toBe(true);
  });

  it('resolves SHAPESHIFTER_DECIDE, TROUBLEMAKER_DECIDE, SPIRIT_MERCHANT_DECIDE, THIEF_STEAL, and SHINOBI_DECIDE accurately', () => {
    const base = makeCustomState(
      { p1: ['shinobi-1'], p2: ['spy-1'], p3: ['spy-2'], p4: ['spy-3'] },
      {
        nightStep: 'SHINOBI',
        houses: { p1: 'lotus-4', p2: 'crane-1', p3: 'lotus-1', p4: 'crane-2' },
        honorTokens: { p1: [2], p2: [2, 4], p3: [3] }
      }
    );
    const withKnowledge: NightOfTheNinjaState = {
      ...base,
      phase: 'NIGHT_RESOLVE',
      pendingPlayers: [],
      activePlayerId: P1,
      privateKnowledge: {
        ...base.privateKnowledge,
        [P1]: {
          knownHouses: { [P2]: house('crane-1'), [P3]: house('lotus-1') },
          knownNinjaCards: {},
          knownHonorTokens: { [P2]: [{ tokenIndex: 1, value: 4 }] },
          graveDiggerOptions: []
        }
      }
    };

    // Shapeshifter: p1 has rank 4, p2 has rank 1 -> swap!
    const ssState: NightOfTheNinjaState = {
      ...withKnowledge,
      currentResolution: { kind: 'SHAPESHIFTER_DECIDE', card: card('trickster-1'), actorId: P1, targetAId: P1, targetBId: P2 }
    };
    expect(decideFor(ssState)).toEqual({
      type: 'RESOLVE_CARD_ACTION',
      playerId: P1,
      payload: { subType: 'SHAPESHIFTER_DECIDE', swap: true }
    });

    // Troublemaker: p2 is enemy Crane -> reveal=true; p3 is ally Lotus -> reveal=false
    const tmEnemy: NightOfTheNinjaState = {
      ...withKnowledge,
      currentResolution: { kind: 'TROUBLEMAKER_DECIDE', card: card('trickster-3'), actorId: P1, targetId: P2 }
    };
    expect(decideFor(tmEnemy)).toEqual({
      type: 'RESOLVE_CARD_ACTION',
      playerId: P1,
      payload: { subType: 'TROUBLEMAKER_DECIDE', reveal: true }
    });
    const tmAlly: NightOfTheNinjaState = {
      ...withKnowledge,
      currentResolution: { kind: 'TROUBLEMAKER_DECIDE', card: card('trickster-3'), actorId: P1, targetId: P3 }
    };
    expect(decideFor(tmAlly)).toEqual({
      type: 'RESOLVE_CARD_ACTION',
      playerId: P1,
      payload: { subType: 'TROUBLEMAKER_DECIDE', reveal: false }
    });

    // Spirit Merchant: peeked p2's 4pt token while p1 only has 2pt -> swap!
    const smState: NightOfTheNinjaState = {
      ...withKnowledge,
      currentResolution: { kind: 'SPIRIT_MERCHANT_DECIDE', card: card('trickster-4'), actorId: P1, targetId: P2, targetTokenIndex: 1 }
    };
    expect(decideFor(smState)).toEqual({
      type: 'RESOLVE_CARD_ACTION',
      playerId: P1,
      payload: { subType: 'SPIRIT_MERCHANT_DECIDE', swap: true, actorTokenIndex: 0 }
    });

    // Thief: steals known 4pt token (index 1) from p2
    const thiefState: NightOfTheNinjaState = {
      ...withKnowledge,
      currentResolution: { kind: 'THIEF_STEAL', card: card('trickster-5'), actorId: P1 }
    };
    expect(decideFor(thiefState)).toEqual({
      type: 'RESOLVE_CARD_ACTION',
      playerId: P1,
      payload: { subType: 'THIEF_STEAL', targetId: P2, tokenIndex: 1 }
    });

    // Shinobi: kills enemy p2, spares ally p3
    const shinobiEnemy: NightOfTheNinjaState = {
      ...withKnowledge,
      currentResolution: { kind: 'SHINOBI_DECIDE', card: card('shinobi-1'), actorId: P1, targetId: P2 }
    };
    expect(decideFor(shinobiEnemy)).toEqual({
      type: 'RESOLVE_CARD_ACTION',
      playerId: P1,
      payload: { subType: 'SHINOBI_DECIDE', kill: true }
    });
    const shinobiAlly: NightOfTheNinjaState = {
      ...withKnowledge,
      currentResolution: { kind: 'SHINOBI_DECIDE', card: card('shinobi-1'), actorId: P1, targetId: P3 }
    };
    expect(decideFor(shinobiAlly)).toEqual({
      type: 'RESOLVE_CARD_ACTION',
      playerId: P1,
      payload: { subType: 'SHINOBI_DECIDE', kill: false }
    });
  });

  it('plays Mirror Monk before Martyr in REACT_WINDOW, or passes if none held', () => {
    const base = makeCustomState(
      { p1: ['spy-1'], p2: ['react-martyr', 'react-mirror-monk'], p3: ['react-martyr'], p4: ['spy-2'] },
      { phase: 'REACT_WINDOW' }
    );
    const makeReact = (targetId: typeof P2): NightOfTheNinjaState => ({
      ...base,
      pendingPlayers: [],
      activePlayerId: targetId,
      pendingReact: { attackerId: P1, targetId, attackCard: card('blind-assassin-1') }
    });

    expect(decideFor(makeReact(P2), 'p2')).toEqual({
      type: 'PLAY_REACT',
      playerId: P2,
      cardId: card('react-mirror-monk').id
    });
    expect(decideFor(makeReact(P3), 'p3')).toEqual({
      type: 'PLAY_REACT',
      playerId: P3,
      cardId: card('react-martyr').id
    });
    expect(decideFor(makeReact(P4), 'p4')).toEqual({
      type: 'PASS_REACT',
      playerId: P4
    });
  });

  it('completes a full multi-round bot-only game to FINISHED without getting stuck', () => {
    const rng = makeRng(0.41);
    let state = NightOfTheNinjaEngine.getInitialState([P1, P2, P3, P4], rng);
    let steps = 0;

    while (state.status === 'IN_PROGRESS' && steps < 500) {
      const actorId = state.pendingPlayers.length > 0 ? state.pendingPlayers[0]! : state.activePlayerId!;
      expect(actorId).toBeTruthy();
      const action = bot.decide(state, actorId, NightOfTheNinjaEngine);
      expect(NightOfTheNinjaEngine.isValidAction(state, action)).toBe(true);
      const res = NightOfTheNinjaEngine.reduce(state, action, rng);
      expect(res.success).toBe(true);
      if (!res.success) break;
      state = res.data.nextState;
      steps++;
    }

    expect(state.status).toBe('FINISHED');
    expect(state.winners.length).toBeGreaterThanOrEqual(1);
    expect(steps).toBeLessThan(500);
  });
});
