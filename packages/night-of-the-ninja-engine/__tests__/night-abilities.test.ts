import { describe, it, expect } from 'vitest';
import { playerId, type PlayerId } from '@packages/engine-core';
import { DeterministicRNG } from '../../engine-core/test/helpers';
import {
  ALL_HOUSE_CARDS,
  ALL_NINJA_CARDS,
  NightOfTheNinjaEngine,
  type NightOfTheNinjaState,
  type NightPhaseName
} from '../src';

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

function makeNightState(
  hands: Record<string, string[]>,
  options: {
    nightStep?: NightPhaseName;
    houses?: Record<string, string>;
    honorTokens?: Record<string, (2 | 3 | 4)[]>;
    discardIds?: string[];
  } = {}
): NightOfTheNinjaState {
  const rng = new DeterministicRNG([0.25]);
  const ids = Object.keys(hands).map(playerId);
  const base = NightOfTheNinjaEngine.getInitialState(ids, rng);
  return {
    ...base,
    phase: 'NIGHT_DECLARE',
    nightStep: options.nightStep ?? 'SPY',
    pendingPlayers: ids,
    activePlayerId: null,
    discardPile: (options.discardIds ?? []).map(card),
    discardCount: (options.discardIds ?? []).length,
    players: base.players.map((p, idx) => {
      const pid = p.id;
      const customHand = (hands[pid] ?? []).map(card);
      const customHouse = options.houses?.[pid] ? house(options.houses[pid]!) : ALL_HOUSE_CARDS[idx]!;
      const tokens = options.honorTokens?.[pid] ?? [];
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

function mustReduce(
  state: NightOfTheNinjaState,
  action: Parameters<typeof NightOfTheNinjaEngine.reduce>[1],
  rng = new DeterministicRNG([0.1])
): NightOfTheNinjaState {
  const res = NightOfTheNinjaEngine.reduce(state, action, rng);
  if (!res.success) throw new Error(res.error);
  return res.data.nextState;
}

function declareAll(state: NightOfTheNinjaState, declarations: Record<string, string[]>, rng = new DeterministicRNG([0.5])): NightOfTheNinjaState {
  let s = state;
  for (const pid of s.pendingPlayers) {
    s = mustReduce(
      s,
      { type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: (declarations[pid] ?? []).map(c => card(c).id) },
      rng
    );
  }
  return s;
}

describe('Night of the Ninja — Night Phases & Card Abilities', () => {
  it('resolves Spy cards in ascending numerical order (1 before 5) and records private House peek', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    const p3 = playerId('p3');
    const p4 = playerId('p4');
    let state = makeNightState({
      p1: ['spy-5', 'shinobi-1'],
      p2: ['spy-2', 'blind-assassin-3'],
      p3: ['mystic-1', 'react-martyr'],
      p4: ['spy-6', 'spy-1']
    });

    // p4 declares only spy-1 (skips spy-6 to bluff), p1 declares spy-5, p2 declares spy-2, p3 passes
    state = declareAll(state, {
      p1: ['spy-5'],
      p2: ['spy-2'],
      p3: [],
      p4: ['spy-1']
    });

    expect(state.phase).toBe('NIGHT_RESOLVE');
    // Order: p4 (spy-1), p2 (spy-2), p1 (spy-5)
    expect(state.activePlayerId).toBe(p4);
    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p4, payload: { subType: 'SELECT_TARGET', targetId: p1 } }
    );

    expect(state.privateKnowledge[p4]!.knownHouses[p1]).toEqual(state.players[0]!.houseCard);
    expect(state.privateKnowledge[p2]!.knownHouses[p1]).toBeUndefined();

    expect(state.activePlayerId).toBe(p2);
    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p2, payload: { subType: 'SELECT_TARGET', targetId: p3 } }
    );

    expect(state.activePlayerId).toBe(p1);
    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'SELECT_TARGET', targetId: p2 } }
    );

    // Spy-6 was skipped by p4, so it cannot be played later; moves to MYSTIC phase
    expect(state.phase).toBe('NIGHT_DECLARE');
    expect(state.nightStep).toBe('MYSTIC');
    expect(NightOfTheNinjaEngine.isValidAction(state, {
      type: 'DECLARE_NIGHT_CARDS',
      playerId: p4,
      cardIds: [card('spy-6').id]
    })).toBe(false);
  });

  it('resolves Mystic to privately inspect target House and one Ninja card', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    let state = makeNightState(
      { p1: ['mystic-3', 'spy-1'], p2: ['blind-assassin-2', 'react-mirror-monk'], p3: ['spy-2', 'spy-3'], p4: ['spy-4', 'spy-5'] },
      { nightStep: 'MYSTIC' }
    );
    state = declareAll(state, { p1: ['mystic-3'] });
    expect(state.activePlayerId).toBe(p1);

    const res = NightOfTheNinjaEngine.reduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'MYSTIC_PICK', targetId: p2, cardIndex: 1 } },
      new DeterministicRNG([0.1])
    );
    expect(res.success).toBe(true);
    if (!res.success) return;
    state = res.data.nextState;

    expect(state.privateKnowledge[p1]!.knownHouses[p2]).toEqual(state.players[1]!.houseCard);
    expect(state.privateKnowledge[p1]!.knownNinjaCards[p2]![0]!.card.id).toBe('react-mirror-monk');
  });

  it('resolves Shapeshifter (Trickster 1): peeks two Houses, swaps them, clears knowsOwnHouse & stale third-party peeks', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    const p3 = playerId('p3');
    const p4 = playerId('p4');
    let state = makeNightState(
      { p1: ['trickster-1', 'spy-1'], p2: ['spy-2', 'spy-3'], p3: ['spy-4', 'spy-5'], p4: ['mystic-1', 'spy-6'] },
      {
        nightStep: 'TRICKSTER',
        houses: { p1: 'lotus-1', p2: 'crane-1', p3: 'lotus-2', p4: 'crane-2' }
      }
    );

    // Seed stale knowledge for p4 about p2
    state = {
      ...state,
      privateKnowledge: {
        ...state.privateKnowledge,
        [p4]: {
          knownHouses: { [p2]: house('crane-1'), [p1]: house('lotus-1') },
          knownNinjaCards: {},
          knownHonorTokens: {},
          graveDiggerOptions: []
        }
      }
    };

    state = declareAll(state, { p1: ['trickster-1'] });
    expect(state.currentResolution?.kind).toBe('SHAPESHIFTER_PICK');

    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'SHAPESHIFTER_PICK', targetAId: p2, targetBId: p3 } }
    );

    expect(state.currentResolution?.kind).toBe('SHAPESHIFTER_DECIDE');
    expect(state.privateKnowledge[p1]!.knownHouses[p2]!.id).toBe('crane-1');
    expect(state.privateKnowledge[p1]!.knownHouses[p3]!.id).toBe('lotus-2');

    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'SHAPESHIFTER_DECIDE', swap: true } }
    );

    expect(state.players[1]!.houseCard!.id).toBe('lotus-2');
    expect(state.players[2]!.houseCard!.id).toBe('crane-1');
    expect(state.players[1]!.knowsOwnHouse).toBe(false);
    expect(state.players[2]!.knowsOwnHouse).toBe(false);
    // Shapeshifter knows post-swap Houses; p4's stale peek of p2 is cleared, while p4's peek of p1 remains
    expect(state.privateKnowledge[p1]!.knownHouses[p2]!.id).toBe('lotus-2');
    expect(state.privateKnowledge[p1]!.knownHouses[p3]!.id).toBe('crane-1');
    expect(state.privateKnowledge[p4]!.knownHouses[p2]).toBeUndefined();
    expect(state.privateKnowledge[p4]!.knownHouses[p1]!.id).toBe('lotus-1');
  });

  it('resolves Grave Digger (Trickster 2) for both immediate play and private keep', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    let state = makeNightState(
      { p1: ['trickster-2', 'spy-1'], p2: ['spy-2', 'spy-3'], p3: ['spy-4', 'spy-5'], p4: ['spy-6', 'mystic-1'] },
      { nightStep: 'TRICKSTER', discardIds: ['trickster-6', 'react-mirror-monk'] }
    );
    state = declareAll(state, { p1: ['trickster-2'] });
    expect(state.currentResolution?.kind).toBe('GRAVE_DIGGER_PICK');

    // Cannot play react-mirror-monk immediately
    expect(NightOfTheNinjaEngine.isValidAction(state, {
      type: 'RESOLVE_CARD_ACTION',
      playerId: p1,
      payload: { subType: 'GRAVE_DIGGER_PICK', cardId: card('react-mirror-monk').id, playImmediately: true }
    })).toBe(false);

    // Playing trickster-6 (Judge) immediately queues Judge right away
    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'GRAVE_DIGGER_PICK', cardId: card('trickster-6').id, playImmediately: true } }
    );

    expect(state.phase).toBe('NIGHT_RESOLVE');
    expect(state.currentResolution?.card.id).toBe('trickster-6');
    expect(state.players[0]!.houseRevealed).toBe(true); // Judge reveals own house immediately

    // Judge kills p2 immediately, bypassing reacts
    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'SELECT_TARGET', targetId: p2 } }
    );

    expect(state.players[1]!.isAlive).toBe(false);
    expect(state.phase).toBe('NIGHT_DECLARE');
    expect(state.nightStep).toBe('BLIND_ASSASSIN');
  });

  it('resolves Troublemaker, Spirit Merchant, and Thief abilities and edge cases', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    const p3 = playerId('p3');
    let state = makeNightState(
      { p1: ['trickster-3', 'trickster-4'], p2: ['trickster-5', 'spy-1'], p3: ['spy-2', 'spy-3'], p4: ['spy-4', 'spy-5'] },
      {
        nightStep: 'TRICKSTER',
        houses: { p1: 'lotus-1', p2: 'crane-1', p3: 'lotus-2', p4: 'crane-2' },
        honorTokens: { p1: [2], p2: [3], p3: [4, 4] }
      }
    );

    state = declareAll(state, { p1: ['trickster-3', 'trickster-4'], p2: ['trickster-5'] });

    // 1. Troublemaker (3): p1 peeks p3 and reveals p3's House publicly
    expect(state.currentResolution?.card.id).toBe('trickster-3');
    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'SELECT_TARGET', targetId: p3 } }
    );
    expect(state.currentResolution?.kind).toBe('TROUBLEMAKER_DECIDE');
    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'TROUBLEMAKER_DECIDE', reveal: true } }
    );
    expect(state.players[2]!.houseRevealed).toBe(true);

    // 2. Spirit Merchant (4): p1 peeks p3's Honor token 0 (4pt) and swaps with p1's token 0 (2pt)
    expect(state.currentResolution?.card.id).toBe('trickster-4');
    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'SPIRIT_MERCHANT_PICK', targetId: p3, mode: 'HONOR_TOKEN', tokenIndex: 0 } }
    );
    expect(state.currentResolution?.kind).toBe('SPIRIT_MERCHANT_DECIDE');
    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'SPIRIT_MERCHANT_DECIDE', swap: true, actorTokenIndex: 0 } }
    );
    expect(state.players[0]!.honorTokens).toEqual([4]);
    expect(state.players[2]!.honorTokens).toEqual([2, 4]);

    // 3. Thief (5): p2 reveals own House, cannot steal from p1 (same token count = 1), can steal from p3 (count = 2)
    expect(state.currentResolution?.card.id).toBe('trickster-5');
    expect(state.players[1]!.houseRevealed).toBe(true);
    expect(NightOfTheNinjaEngine.isValidAction(state, {
      type: 'RESOLVE_CARD_ACTION',
      playerId: p2,
      payload: { subType: 'THIEF_STEAL', targetId: p1, tokenIndex: 0 }
    })).toBe(false);

    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p2, payload: { subType: 'THIEF_STEAL', targetId: p3, tokenIndex: 0 } }
    );
    expect(state.players[1]!.honorTokens).toEqual([3, 2]);
    expect(state.players[2]!.honorTokens).toEqual([4]);
  });

  it('skips remaining queued cards when a player is killed earlier in the same Night', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    let state = makeNightState(
      { p1: ['trickster-6', 'spy-1'], p2: ['blind-assassin-1', 'spy-2'], p3: ['spy-3', 'spy-4'], p4: ['spy-5', 'spy-6'] },
      { nightStep: 'TRICKSTER' }
    );
    state = declareAll(state, { p1: ['trickster-6'] });
    state = mustReduce(
      state,
      { type: 'RESOLVE_CARD_ACTION', playerId: p1, payload: { subType: 'SELECT_TARGET', targetId: p2 } }
    );

    // In BLIND_ASSASSIN phase, dead p2 is NOT in pendingPlayers and cannot declare
    expect(state.nightStep).toBe('BLIND_ASSASSIN');
    expect(state.pendingPlayers).not.toContain(p2 as PlayerId);
  });

  it('auto-resolves FORCE_TIMEOUT_STEP safely across every NIGHT_RESOLVE sub-step and REACT_WINDOW', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    const rng = new DeterministicRNG([0.2]);
    const base = makeNightState(
      {
        p1: ['spy-1', 'mystic-1'],
        p2: ['spy-2'],
        p3: ['spy-3'],
        p4: ['spy-4']
      },
      {
        nightStep: 'TRICKSTER',
        honorTokens: { p1: [2], p2: [3, 4], p3: [2] },
        discardIds: ['react-mirror-monk', 'spy-5']
      }
    );

    const resolveTimeout = (currentResolution: NightOfTheNinjaState['currentResolution'], customPlayers = base.players) => {
      const s: NightOfTheNinjaState = {
        ...base,
        phase: 'NIGHT_RESOLVE',
        pendingPlayers: [],
        activePlayerId: p1,
        players: customPlayers,
        currentResolution
      };
      const res = NightOfTheNinjaEngine.reduce(s, { type: 'FORCE_TIMEOUT_STEP', playerId: p1 }, rng);
      expect(res.success).toBe(true);
      if (!res.success) throw new Error(res.error);
      expect(res.data.events.some(e => e.type === 'TURN_TIMED_OUT' && e.playerId === p1)).toBe(true);
      return res.data.nextState;
    };

    // 1. SELECT_TARGET (Spy peeks p2; Blind Assassin targets p2 into REACT_WINDOW; Judge kills p2)
    const afterSpy = resolveTimeout({ kind: 'SELECT_TARGET', card: card('spy-1'), actorId: p1 });
    expect(afterSpy.privateKnowledge[p1]!.knownHouses[p2]).toBeDefined();

    const afterAssassin = resolveTimeout({ kind: 'SELECT_TARGET', card: card('blind-assassin-1'), actorId: p1 });
    expect(afterAssassin.phase).toBe('REACT_WINDOW');
    expect(afterAssassin.activePlayerId).toBe(p2);
    const afterReactTimeout = mustReduce(afterAssassin, { type: 'FORCE_TIMEOUT_STEP', playerId: p2 }, rng);
    expect(afterReactTimeout.players[1]!.isAlive).toBe(false);

    // 2. MYSTIC_PICK (non-empty hand & empty hand)
    const afterMystic = resolveTimeout({ kind: 'MYSTIC_PICK', card: card('mystic-1'), actorId: p1 });
    expect(afterMystic.privateKnowledge[p1]!.knownNinjaCards[p2]).toHaveLength(1);
    const emptyHands = base.players.map(p => (p.id === p2 ? { ...p, hand: [], handCount: 0 } : p));
    const afterMysticEmpty = resolveTimeout({ kind: 'MYSTIC_PICK', card: card('mystic-1'), actorId: p1 }, emptyHands);
    expect(afterMysticEmpty.privateKnowledge[p1]!.knownHouses[p2]).toBeDefined();

    // 3. SHAPESHIFTER_PICK -> SHAPESHIFTER_DECIDE (no swap on timeout)
    const afterShapePick = resolveTimeout({ kind: 'SHAPESHIFTER_PICK', card: card('trickster-1'), actorId: p1 });
    expect(afterShapePick.currentResolution?.kind).toBe('SHAPESHIFTER_DECIDE');
    const afterShapeDecide = resolveTimeout({
      kind: 'SHAPESHIFTER_DECIDE',
      card: card('trickster-1'),
      actorId: p1,
      targetAId: p1,
      targetBId: p2
    });
    expect(afterShapeDecide.players[0]!.knowsOwnHouse).toBe(true);

    // 4. GRAVE_DIGGER_PICK (even with REACT card at index 0, keeps in hand instead of invalid playImmediately)
    const afterGrave = resolveTimeout({
      kind: 'GRAVE_DIGGER_PICK',
      card: card('trickster-2'),
      actorId: p1,
      options: [card('react-mirror-monk'), card('spy-5')]
    });
    expect(afterGrave.players[0]!.hand.some(c => c.id === 'react-mirror-monk')).toBe(true);

    // 5. TROUBLEMAKER_DECIDE (does not reveal on timeout)
    const afterTrouble = resolveTimeout({
      kind: 'TROUBLEMAKER_DECIDE',
      card: card('trickster-3'),
      actorId: p1,
      targetId: p2
    });
    expect(afterTrouble.players[1]!.houseRevealed).toBe(false);

    // 6. SPIRIT_MERCHANT_PICK (peeks House safely) & SPIRIT_MERCHANT_DECIDE (no swap)
    const afterSmPick = resolveTimeout({ kind: 'SPIRIT_MERCHANT_PICK', card: card('trickster-4'), actorId: p1 });
    expect(afterSmPick.privateKnowledge[p1]!.knownHouses[p2]).toBeDefined();
    const afterSmDecide = resolveTimeout({
      kind: 'SPIRIT_MERCHANT_DECIDE',
      card: card('trickster-4'),
      actorId: p1,
      targetId: p2,
      targetTokenIndex: 0
    });
    expect(afterSmDecide.players[0]!.honorTokens).toEqual([2]);

    // 7. THIEF_STEAL (steals tokenIndex 0 from p2 who has more tokens)
    const afterThief = resolveTimeout({ kind: 'THIEF_STEAL', card: card('trickster-5'), actorId: p1 });
    expect(afterThief.players[0]!.honorTokens).toEqual([2, 3]);
    expect(afterThief.players[1]!.honorTokens).toEqual([4]);

    // 8. SHINOBI_DECIDE (spares on timeout)
    const afterShinobi = resolveTimeout({
      kind: 'SHINOBI_DECIDE',
      card: card('shinobi-1'),
      actorId: p1,
      targetId: p2
    });
    expect(afterShinobi.players[1]!.isAlive).toBe(true);
  });

  it('scrubs GRAVE_DIGGER_PICK options for non-actors and validates FORCE_TIMEOUT_STEP only for actionable players', () => {
    const p1 = playerId('p1');
    const p2 = playerId('p2');
    const p3 = playerId('p3');
    const p4 = playerId('p4');
    const rng = new DeterministicRNG([0.2]);

    // 1. GRAVE_DIGGER_PICK options must only be visible to actorId
    const base = makeNightState(
      { p1: ['trickster-2'], p2: ['spy-1'], p3: ['spy-2'], p4: ['spy-3'] },
      { nightStep: 'TRICKSTER', discardIds: ['shinobi-1', 'react-mirror-monk'] }
    );
    const graveState = declareAll(base, { p1: ['trickster-2'] }, rng);
    expect(graveState.currentResolution?.kind).toBe('GRAVE_DIGGER_PICK');

    const actorView = NightOfTheNinjaEngine.getStateForPlayer!(graveState, p1);
    const opponentView = NightOfTheNinjaEngine.getStateForPlayer!(graveState, p2);
    const spectatorView = NightOfTheNinjaEngine.getStateForPlayer!(graveState, playerId('__spectator__'));

    expect(actorView.currentResolution?.kind).toBe('GRAVE_DIGGER_PICK');
    if (actorView.currentResolution?.kind === 'GRAVE_DIGGER_PICK') {
      expect(actorView.currentResolution.options).toHaveLength(2);
    }
    if (opponentView.currentResolution?.kind === 'GRAVE_DIGGER_PICK') {
      expect(opponentView.currentResolution.options).toHaveLength(0);
    }
    if (spectatorView.currentResolution?.kind === 'GRAVE_DIGGER_PICK') {
      expect(spectatorView.currentResolution.options).toHaveLength(0);
    }

    // 2. FORCE_TIMEOUT_STEP is invalid for players who are not pending or not the active target
    const draft = NightOfTheNinjaEngine.getInitialState([p1, p2, p3, p4], rng);
    const afterP1Pick = mustReduce(
      draft,
      { type: 'DRAFT_PICK', playerId: p1, cardId: draft.players[0]!.hand[0]!.id },
      rng
    );
    expect(NightOfTheNinjaEngine.isValidAction(afterP1Pick, { type: 'FORCE_TIMEOUT_STEP', playerId: p1 })).toBe(false);
    expect(NightOfTheNinjaEngine.isValidAction(afterP1Pick, { type: 'FORCE_TIMEOUT_STEP', playerId: p2 })).toBe(true);

    // Dead player in NIGHT_DECLARE cannot be timed out
    const nightDead: NightOfTheNinjaState = {
      ...base,
      pendingPlayers: [p1, p3, p4],
      players: base.players.map(p => (p.id === p2 ? { ...p, isAlive: false } : p))
    };
    expect(NightOfTheNinjaEngine.isValidAction(nightDead, { type: 'FORCE_TIMEOUT_STEP', playerId: p2 })).toBe(false);

    // Non-target player in REACT_WINDOW cannot be timed out
    const reactState: NightOfTheNinjaState = {
      ...base,
      phase: 'REACT_WINDOW',
      pendingPlayers: [],
      activePlayerId: p2,
      pendingReact: { attackerId: p1, targetId: p2, attackCard: card('blind-assassin-1') }
    };
    expect(NightOfTheNinjaEngine.isValidAction(reactState, { type: 'FORCE_TIMEOUT_STEP', playerId: p3 })).toBe(false);
    expect(NightOfTheNinjaEngine.isValidAction(reactState, { type: 'FORCE_TIMEOUT_STEP', playerId: p2 })).toBe(true);
  });
});
