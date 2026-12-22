import {
  type IGameEngine,
  type IRandomProvider,
  type IStateTransition,
  type PlayerId,
  type Result,
} from '@packages/engine-core';
import {
  CARD_TIERS,
  GEM_COLORS,
  INITIAL_GOLD_COUNT,
  MARKET_SLOTS_PER_TIER,
  MAX_RESERVED_CARDS,
  MAX_TOKENS_IN_HAND,
  NOBLE_TILES,
  TIER_1_CARDS,
  TIER_2_CARDS,
  TIER_3_CARDS,
  TOKEN_TYPES,
  VICTORY_POINTS_TARGET,
  getInitialColoredTokenCount,
} from './cards';
import type {
  CardTier,
  GemColor,
  GemCountMap,
  IDevelopmentCard,
  INobleTile,
  IReservedCard,
  ISplendorPlayer,
  SplendorAction,
  SplendorEvent,
  SplendorState,
  TokenMap,
  TokenType,
} from './types';

function emptyTokenMap(): Record<TokenType, number> {
  return {
    DIAMOND: 0,
    SAPPHIRE: 0,
    EMERALD: 0,
    RUBY: 0,
    ONYX: 0,
    GOLD: 0,
  };
}

function emptyGemCounts(): Record<GemColor, number> {
  return {
    DIAMOND: 0,
    SAPPHIRE: 0,
    EMERALD: 0,
    RUBY: 0,
    ONYX: 0,
  };
}

export function totalTokens(tokens: TokenMap): number {
  let sum = 0;
  for (const t of TOKEN_TYPES) {
    sum += tokens[t];
  }
  return sum;
}

export function computeCardPayment(
  player: ISplendorPlayer,
  card: IDevelopmentCard
): { readonly affordable: boolean; readonly paid: TokenMap; readonly goldNeeded: number } {
  const paid = emptyTokenMap();
  let goldNeeded = 0;

  for (const color of GEM_COLORS) {
    const rawCost = card.cost[color] ?? 0;
    const afterBonus = Math.max(0, rawCost - player.bonuses[color]);
    const available = player.tokens[color];
    const usedColor = Math.min(available, afterBonus);
    paid[color] = usedColor;
    goldNeeded += afterBonus - usedColor;
  }

  paid.GOLD = goldNeeded;
  return {
    affordable: goldNeeded <= player.tokens.GOLD,
    paid,
    goldNeeded,
  };
}

export function canAffordCard(player: ISplendorPlayer, card: IDevelopmentCard): boolean {
  return computeCardPayment(player, card).affordable;
}

export function getEligibleNobles(
  bonuses: GemCountMap,
  nobles: readonly INobleTile[]
): readonly INobleTile[] {
  return nobles.filter(noble =>
    GEM_COLORS.every(c => bonuses[c] >= (noble.cost[c] ?? 0))
  );
}

export function canTakeTokens(
  bank: TokenMap,
  tokens: Readonly<Partial<Record<GemColor, number>>>
): boolean {
  if (!tokens || typeof tokens !== 'object') return false;
  for (const key of Object.keys(tokens)) {
    if (!GEM_COLORS.includes(key as GemColor)) return false;
    const val = (tokens as Record<string, unknown>)[key];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 0) return false;
  }

  const picked = GEM_COLORS.filter(c => (tokens[c] ?? 0) > 0);
  if (picked.length === 0) return false;

  // Case 1: Take 2 of the same color (requires >= 4 in bank)
  if (picked.length === 1) {
    const c = picked[0]!;
    const count = tokens[c] ?? 0;
    if (count === 2) {
      return bank[c] >= 4;
    }
    if (count === 1) {
      const availableColors = GEM_COLORS.filter(g => bank[g] > 0);
      return availableColors.length === 1 && bank[c] >= 1;
    }
    return false;
  }

  // Case 2: Take 1 each of distinct colors (3 normally, or all available if < 3 piles left)
  if (!picked.every(c => tokens[c] === 1 && bank[c] >= 1)) {
    return false;
  }
  const availableColors = GEM_COLORS.filter(g => bank[g] > 0);
  const expected = Math.min(3, availableColors.length);
  return picked.length === expected;
}

export function hasAnyLegalMainTurnMove(
  state: SplendorState,
  player: ISplendorPlayer
): boolean {
  // Check any available token draw
  const availableColors = GEM_COLORS.filter(c => state.bank[c] > 0);
  if (availableColors.length > 0) return true;

  // Check any reserve move
  if (player.reserved.length < MAX_RESERVED_CARDS) {
    for (const tier of CARD_TIERS) {
      if (state.market[tier].some(c => c !== null) || state.decks[tier].length > 0) {
        return true;
      }
    }
  }

  // Check any buy move
  for (const tier of CARD_TIERS) {
    for (const card of state.market[tier]) {
      if (card && canAffordCard(player, card)) return true;
    }
  }
  for (const res of player.reserved) {
    if (res.card && canAffordCard(player, res.card)) return true;
  }

  return false;
}

function shuffleWithRng<T>(items: readonly T[], rng: IRandomProvider): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

function createInitialPlayer(id: PlayerId): ISplendorPlayer {
  return {
    id,
    tokens: emptyTokenMap(),
    tokenCount: 0,
    cards: [],
    bonuses: emptyGemCounts(),
    reserved: [],
    reservedCount: 0,
    nobles: [],
    points: 0,
  };
}

function computeWinners(players: readonly ISplendorPlayer[]): readonly PlayerId[] {
  if (players.length === 0) return [];
  const maxPoints = Math.max(...players.map(p => p.points));
  const topScorers = players.filter(p => p.points === maxPoints);
  const fewestCards = Math.min(...topScorers.map(p => p.cards.length));
  return topScorers.filter(p => p.cards.length === fewestCards).map(p => p.id);
}

function buildFinalScores(players: readonly ISplendorPlayer[]): Readonly<Record<string, number>> {
  const scores: Record<string, number> = {};
  for (const p of players) {
    scores[p.id] = p.points;
  }
  return scores;
}

function addTokens(base: TokenMap, delta: Readonly<Partial<Record<TokenType, number>>>): TokenMap {
  const next = { ...base };
  for (const t of TOKEN_TYPES) {
    next[t] += delta[t] ?? 0;
  }
  return next;
}

function subtractTokens(base: TokenMap, delta: Readonly<Partial<Record<TokenType, number>>>): TokenMap {
  const next = { ...base };
  for (const t of TOKEN_TYPES) {
    next[t] -= delta[t] ?? 0;
  }
  return next;
}

function updatePlayerAt(
  players: readonly ISplendorPlayer[],
  idx: number,
  updated: ISplendorPlayer
): readonly ISplendorPlayer[] {
  return players.map((p, i) => (i === idx ? updated : p));
}

function drawReplacement(
  deck: readonly IDevelopmentCard[]
): { readonly card: IDevelopmentCard | null; readonly remaining: readonly IDevelopmentCard[] } {
  if (deck.length === 0) {
    return { card: null, remaining: deck };
  }
  return { card: deck[0]!, remaining: deck.slice(1) };
}

function finalizeTurnOrNoble(
  state: SplendorState,
  updatedPlayers: readonly ISplendorPlayer[],
  updatedBank: TokenMap,
  updatedMarket: SplendorState['market'],
  updatedDecks: SplendorState['decks'],
  events: SplendorEvent[],
  didProgress: boolean,
  checkNobles: boolean
): SplendorState {
  const playerIdx = state.currentPlayerIndex;
  const player = updatedPlayers[playerIdx]!;

  let nobles = state.nobles;
  let players = updatedPlayers;
  let finalRoundTriggered = state.finalRoundTriggered;

  if (checkNobles) {
    const eligible = getEligibleNobles(player.bonuses, nobles);
    if (eligible.length > 1) {
      return {
        ...state,
        phase: 'SELECT_NOBLE',
        players,
        bank: updatedBank,
        market: updatedMarket,
        decks: updatedDecks,
        deckCounts: {
          1: updatedDecks[1].length,
          2: updatedDecks[2].length,
          3: updatedDecks[3].length,
        },
        nobles,
        eligibleNobleIds: eligible.map(n => n.id),
        discardRequired: 0,
        consecutivePasses: didProgress ? 0 : state.consecutivePasses + 1,
      };
    }
    if (eligible.length === 1) {
      const noble = eligible[0]!;
      nobles = nobles.filter(n => n.id !== noble.id);
      const awardedPlayer: ISplendorPlayer = {
        ...player,
        nobles: [...player.nobles, noble],
        points: player.points + noble.points,
      };
      players = updatePlayerAt(players, playerIdx, awardedPlayer);
      events.push({
        type: 'NOBLE_VISITED',
        playerId: player.id,
        nobleId: noble.id,
        nobleName: noble.name,
      });
    }
  }

  const currentAfterNoble = players[playerIdx]!;
  if (!finalRoundTriggered && currentAfterNoble.points >= VICTORY_POINTS_TARGET) {
    finalRoundTriggered = true;
    events.push({
      type: 'FINAL_ROUND_TRIGGERED',
      triggerPlayerId: currentAfterNoble.id,
      points: currentAfterNoble.points,
    });
  }

  const consecutivePasses = didProgress ? 0 : state.consecutivePasses + 1;
  const isEndOfRound = playerIdx === players.length - 1;
  const gameShouldEnd =
    (finalRoundTriggered && isEndOfRound) || consecutivePasses >= players.length;

  const deckCounts = {
    1: updatedDecks[1].length,
    2: updatedDecks[2].length,
    3: updatedDecks[3].length,
  };

  if (gameShouldEnd) {
    const winners = computeWinners(players);
    events.push({
      type: 'TURN_ENDED',
      playerId: currentAfterNoble.id,
      nextPlayerId: null,
    });
    events.push({
      type: 'GAME_OVER',
      winners,
      finalScores: buildFinalScores(players),
    });
    return {
      ...state,
      status: 'FINISHED',
      phase: 'FINISHED',
      players,
      activePlayerId: null,
      bank: updatedBank,
      market: updatedMarket,
      decks: updatedDecks,
      deckCounts,
      nobles,
      eligibleNobleIds: [],
      discardRequired: 0,
      finalRoundTriggered,
      consecutivePasses,
      winners,
    };
  }

  const nextIndex = (playerIdx + 1) % players.length;
  const nextPlayerId = players[nextIndex]!.id;
  events.push({
    type: 'TURN_ENDED',
    playerId: currentAfterNoble.id,
    nextPlayerId,
  });

  return {
    ...state,
    phase: 'MAIN_TURN',
    players,
    currentPlayerIndex: nextIndex,
    activePlayerId: nextPlayerId,
    turnNumber: state.turnNumber + 1,
    bank: updatedBank,
    market: updatedMarket,
    decks: updatedDecks,
    deckCounts,
    nobles,
    eligibleNobleIds: [],
    discardRequired: 0,
    finalRoundTriggered,
    consecutivePasses,
  };
}

function validateAction(state: SplendorState, action: SplendorAction): string | null {
  if (!action || typeof action !== 'object') {
    return 'Invalid action payload';
  }

  if (action.type === 'RESTART_GAME') {
    const isMember = state.players.some(p => p.id === action.playerId);
    return isMember ? null : 'Only a room player can restart the game';
  }

  if (state.status !== 'IN_PROGRESS') {
    return 'Game is not in progress';
  }

  if (action.playerId !== state.activePlayerId) {
    return 'It is not your turn';
  }

  const player = state.players[state.currentPlayerIndex];
  if (!player || player.id !== action.playerId) {
    return 'Active player mismatch';
  }

  if (action.type === 'FORCE_TIMEOUT_STEP') {
    return null;
  }

  switch (action.type) {
    case 'TAKE_TOKENS': {
      if (state.phase !== 'MAIN_TURN') return 'Cannot take tokens during current sub-phase';
      return canTakeTokens(state.bank, action.tokens) ? null : 'Invalid gem token selection';
    }

    case 'RESERVE_CARD': {
      if (state.phase !== 'MAIN_TURN') return 'Cannot reserve card during current sub-phase';
      if (player.reserved.length >= MAX_RESERVED_CARDS) {
        return 'Cannot reserve more than 3 cards';
      }
      const { target } = action;
      if (target.source === 'MARKET') {
        if (!CARD_TIERS.includes(target.tier)) return 'Invalid card tier';
        if (!Number.isInteger(target.slotIndex) || target.slotIndex < 0 || target.slotIndex >= MARKET_SLOTS_PER_TIER) {
          return 'Invalid market slot';
        }
        return state.market[target.tier][target.slotIndex] ? null : 'No card in selected market slot';
      }
      if (!CARD_TIERS.includes(target.tier)) return 'Invalid deck tier';
      return state.decks[target.tier].length > 0 ? null : 'Selected tier deck is empty';
    }

    case 'BUY_CARD': {
      if (state.phase !== 'MAIN_TURN') return 'Cannot buy card during current sub-phase';
      const { target } = action;
      let card: IDevelopmentCard | null = null;
      if (target.source === 'MARKET') {
        if (!CARD_TIERS.includes(target.tier)) return 'Invalid card tier';
        if (!Number.isInteger(target.slotIndex) || target.slotIndex < 0 || target.slotIndex >= MARKET_SLOTS_PER_TIER) {
          return 'Invalid market slot';
        }
        card = state.market[target.tier][target.slotIndex] ?? null;
        if (!card) return 'No card in selected market slot';
      } else {
        const reserved = player.reserved.find(r => r.card?.id === target.cardId);
        card = reserved?.card ?? null;
        if (!card) return 'Card is not in your reserved hand';
      }
      return canAffordCard(player, card) ? null : 'Insufficient gems and gold to buy this card';
    }

    case 'DISCARD_TOKENS': {
      if (state.phase !== 'DISCARD_TOKENS') return 'Not currently discarding tokens';
      if (!action.tokens || typeof action.tokens !== 'object') return 'Invalid discard tokens';
      for (const key of Object.keys(action.tokens)) {
        if (!TOKEN_TYPES.includes(key as TokenType)) return 'Invalid token type';
        const val = (action.tokens as Record<string, unknown>)[key];
        if (typeof val !== 'number' || !Number.isInteger(val) || val < 0) {
          return 'Invalid token count';
        }
      }
      let sum = 0;
      for (const t of TOKEN_TYPES) {
        const cnt = action.tokens[t] ?? 0;
        if (cnt > player.tokens[t]) return 'Cannot discard more tokens than held';
        sum += cnt;
      }
      return sum === state.discardRequired ? null : `Must discard exactly ${state.discardRequired} tokens`;
    }

    case 'SELECT_NOBLE': {
      if (state.phase !== 'SELECT_NOBLE') return 'Not currently selecting a noble';
      return state.eligibleNobleIds.includes(action.nobleId) ? null : 'Noble is not eligible';
    }

    case 'PASS_TURN': {
      if (state.phase !== 'MAIN_TURN') return 'Can only pass during main turn';
      return hasAnyLegalMainTurnMove(state, player)
        ? 'Cannot pass while a legal move is available'
        : null;
    }

    default: {
      const _exhaustive: never = action;
      return `Unsupported action: ${String((_exhaustive as { type?: string }).type)}`;
    }
  }
}

function buildTimeoutAction(state: SplendorState, player: ISplendorPlayer): SplendorAction {
  if (state.phase === 'DISCARD_TOKENS') {
    let remaining = state.discardRequired;
    const discard: Partial<Record<TokenType, number>> = {};
    // Prefer discarding colored gems (highest count first), then gold if needed
    const orderedTypes: TokenType[] = [
      ...([...GEM_COLORS].sort((a, b) => player.tokens[b] - player.tokens[a])),
      'GOLD',
    ];
    for (const t of orderedTypes) {
      if (remaining <= 0) break;
      const avail = player.tokens[t];
      if (avail > 0) {
        const drop = Math.min(avail, remaining);
        discard[t] = drop;
        remaining -= drop;
      }
    }
    return { type: 'DISCARD_TOKENS', playerId: player.id, tokens: discard };
  }

  if (state.phase === 'SELECT_NOBLE') {
    return {
      type: 'SELECT_NOBLE',
      playerId: player.id,
      nobleId: state.eligibleNobleIds[0]!,
    };
  }

  // MAIN_TURN: buy first affordable card, else take tokens, else reserve, else pass
  for (const res of player.reserved) {
    if (res.card && canAffordCard(player, res.card)) {
      return {
        type: 'BUY_CARD',
        playerId: player.id,
        target: { source: 'RESERVED', cardId: res.card.id },
      };
    }
  }
  for (const tier of CARD_TIERS) {
    for (let i = 0; i < MARKET_SLOTS_PER_TIER; i++) {
      const card = state.market[tier][i];
      if (card && canAffordCard(player, card)) {
        return {
          type: 'BUY_CARD',
          playerId: player.id,
          target: { source: 'MARKET', tier, slotIndex: i },
        };
      }
    }
  }

  const availColors = GEM_COLORS.filter(c => state.bank[c] > 0)
    .sort((a, b) => state.bank[b] - state.bank[a]);
  if (availColors.length > 0) {
    const take: Partial<Record<GemColor, number>> = {};
    for (const c of availColors.slice(0, Math.min(3, availColors.length))) {
      take[c] = 1;
    }
    return { type: 'TAKE_TOKENS', playerId: player.id, tokens: take };
  }

  if (player.reserved.length < MAX_RESERVED_CARDS) {
    for (const tier of CARD_TIERS) {
      const slotIdx = state.market[tier].findIndex(c => c !== null);
      if (slotIdx !== -1) {
        return {
          type: 'RESERVE_CARD',
          playerId: player.id,
          target: { source: 'MARKET', tier, slotIndex: slotIdx },
        };
      }
      if (state.decks[tier].length > 0) {
        return {
          type: 'RESERVE_CARD',
          playerId: player.id,
          target: { source: 'DECK', tier },
        };
      }
    }
  }

  return { type: 'PASS_TURN', playerId: player.id };
}

function createFreshState(playerIds: readonly PlayerId[], rng: IRandomProvider): SplendorState {
  const deck1 = shuffleWithRng(TIER_1_CARDS, rng);
  const deck2 = shuffleWithRng(TIER_2_CARDS, rng);
  const deck3 = shuffleWithRng(TIER_3_CARDS, rng);

  const market1 = deck1.slice(0, MARKET_SLOTS_PER_TIER);
  const market2 = deck2.slice(0, MARKET_SLOTS_PER_TIER);
  const market3 = deck3.slice(0, MARKET_SLOTS_PER_TIER);

  const rem1 = deck1.slice(MARKET_SLOTS_PER_TIER);
  const rem2 = deck2.slice(MARKET_SLOTS_PER_TIER);
  const rem3 = deck3.slice(MARKET_SLOTS_PER_TIER);

  const shuffledNobles = shuffleWithRng(NOBLE_TILES, rng);
  const nobles = shuffledNobles.slice(0, playerIds.length + 1);

  const gemCount = getInitialColoredTokenCount(playerIds.length);
  const bank: TokenMap = {
    DIAMOND: gemCount,
    SAPPHIRE: gemCount,
    EMERALD: gemCount,
    RUBY: gemCount,
    ONYX: gemCount,
    GOLD: INITIAL_GOLD_COUNT,
  };

  const players = playerIds.map(id => createInitialPlayer(id));

  return {
    status: 'IN_PROGRESS',
    phase: 'MAIN_TURN',
    players,
    currentPlayerIndex: 0,
    activePlayerId: players[0]?.id ?? null,
    turnNumber: 1,
    bank,
    market: {
      1: market1,
      2: market2,
      3: market3,
    },
    decks: {
      1: rem1,
      2: rem2,
      3: rem3,
    },
    deckCounts: {
      1: rem1.length,
      2: rem2.length,
      3: rem3.length,
    },
    nobles,
    eligibleNobleIds: [],
    discardRequired: 0,
    finalRoundTriggered: false,
    consecutivePasses: 0,
    winners: [],
  };
}

export const SplendorEngine: IGameEngine<SplendorState, SplendorAction, SplendorEvent> = {
  getInitialState(playerIds: readonly PlayerId[], rng: IRandomProvider): SplendorState {
    if (playerIds.length < 2 || playerIds.length > 4) {
      throw new Error(`Splendor requires 2 to 4 players, got ${playerIds.length}`);
    }
    return createFreshState(playerIds, rng);
  },

  isValidAction(state: SplendorState, action: SplendorAction): boolean {
    return validateAction(state, action) === null;
  },

  getStateForPlayer(state: SplendorState, playerIdViewer: PlayerId): SplendorState {
    if (state.status === 'FINISHED') {
      return state;
    }

    const sanitizedPlayers: readonly ISplendorPlayer[] = state.players.map(p => {
      if (p.id === playerIdViewer) return p;
      const sanitizedReserved: readonly IReservedCard[] = p.reserved.map(r =>
        r.isBlind ? { card: null, tier: r.tier, isBlind: true } : r
      );
      return {
        ...p,
        reserved: sanitizedReserved,
      };
    });

    return {
      ...state,
      players: sanitizedPlayers,
      decks: {
        1: [],
        2: [],
        3: [],
      },
    };
  },

  reduce(
    state: SplendorState,
    action: SplendorAction,
    rng: IRandomProvider
  ): Result<IStateTransition<SplendorState, SplendorEvent>, string> {
    const error = validateAction(state, action);
    if (error !== null) {
      return { success: false, error };
    }

    if (action.type === 'RESTART_GAME') {
      const nextState = createFreshState(
        state.players.map(p => p.id),
        rng
      );
      return {
        success: true,
        data: {
          nextState,
          events: [{ type: 'GAME_RESTARTED', firstPlayerId: nextState.players[0]!.id }],
        },
      };
    }

    if (action.type === 'FORCE_TIMEOUT_STEP') {
      const player = state.players[state.currentPlayerIndex]!;
      const fallbackAction = buildTimeoutAction(state, player);
      const res = SplendorEngine.reduce(state, fallbackAction, rng);
      if (!res.success) return res;
      return {
        success: true,
        data: {
          nextState: res.data.nextState,
          events: [{ type: 'TURN_TIMED_OUT', playerId: player.id }, ...res.data.events],
        },
      };
    }

    const playerIdx = state.currentPlayerIndex;
    const player = state.players[playerIdx]!;
    const events: SplendorEvent[] = [];

    switch (action.type) {
      case 'TAKE_TOKENS': {
        const cleanDelta: Partial<Record<GemColor, number>> = {};
        for (const c of GEM_COLORS) {
          const val = action.tokens[c] ?? 0;
          if (val > 0) cleanDelta[c] = val;
        }
        const nextTokens = addTokens(player.tokens, cleanDelta);
        const nextBank = subtractTokens(state.bank, cleanDelta);
        const count = totalTokens(nextTokens);
        const updatedPlayer: ISplendorPlayer = {
          ...player,
          tokens: nextTokens,
          tokenCount: count,
        };
        const updatedPlayers = updatePlayerAt(state.players, playerIdx, updatedPlayer);
        events.push({ type: 'TOKENS_TAKEN', playerId: player.id, tokens: cleanDelta });

        if (count > MAX_TOKENS_IN_HAND) {
          return {
            success: true,
            data: {
              nextState: {
                ...state,
                phase: 'DISCARD_TOKENS',
                players: updatedPlayers,
                bank: nextBank,
                discardRequired: count - MAX_TOKENS_IN_HAND,
                consecutivePasses: 0,
              },
              events,
            },
          };
        }

        const nextState = finalizeTurnOrNoble(
          state,
          updatedPlayers,
          nextBank,
          state.market,
          state.decks,
          events,
          true,
          false
        );
        return { success: true, data: { nextState, events } };
      }

      case 'RESERVE_CARD': {
        const { target } = action;
        const tier: CardTier = target.tier;
        let reservedCard: IDevelopmentCard;
        let nextMarket = state.market;
        let nextDecks = state.decks;

        if (target.source === 'MARKET') {
          reservedCard = state.market[tier][target.slotIndex]!;
          const replacement = drawReplacement(state.decks[tier]);
          const nextRow = state.market[tier].map((c, idx) =>
            idx === target.slotIndex ? replacement.card : c
          );
          nextMarket = { ...state.market, [tier]: nextRow };
          nextDecks = { ...state.decks, [tier]: replacement.remaining };
        } else {
          const drawn = drawReplacement(state.decks[tier]);
          reservedCard = drawn.card!;
          nextDecks = { ...state.decks, [tier]: drawn.remaining };
        }

        const gotGold = state.bank.GOLD > 0;
        const goldDelta: Partial<Record<TokenType, number>> = gotGold ? { GOLD: 1 } : {};
        const nextTokens = addTokens(player.tokens, goldDelta);
        const nextBank = subtractTokens(state.bank, goldDelta);
        const count = totalTokens(nextTokens);
        const nextReserved: readonly IReservedCard[] = [
          ...player.reserved,
          { card: reservedCard, tier, isBlind: target.source === 'DECK' },
        ];

        const updatedPlayer: ISplendorPlayer = {
          ...player,
          tokens: nextTokens,
          tokenCount: count,
          reserved: nextReserved,
          reservedCount: nextReserved.length,
        };
        const updatedPlayers = updatePlayerAt(state.players, playerIdx, updatedPlayer);
        events.push({
          type: 'CARD_RESERVED',
          playerId: player.id,
          tier,
          source: target.source,
          cardId: target.source === 'MARKET' ? reservedCard.id : null,
          gotGold,
        });

        if (count > MAX_TOKENS_IN_HAND) {
          return {
            success: true,
            data: {
              nextState: {
                ...state,
                phase: 'DISCARD_TOKENS',
                players: updatedPlayers,
                bank: nextBank,
                market: nextMarket,
                decks: nextDecks,
                deckCounts: {
                  1: nextDecks[1].length,
                  2: nextDecks[2].length,
                  3: nextDecks[3].length,
                },
                discardRequired: count - MAX_TOKENS_IN_HAND,
                consecutivePasses: 0,
              },
              events,
            },
          };
        }

        const nextState = finalizeTurnOrNoble(
          state,
          updatedPlayers,
          nextBank,
          nextMarket,
          nextDecks,
          events,
          true,
          false
        );
        return { success: true, data: { nextState, events } };
      }

      case 'BUY_CARD': {
        const { target } = action;
        let boughtCard: IDevelopmentCard;
        let nextMarket = state.market;
        let nextDecks = state.decks;
        let nextReserved = player.reserved;

        if (target.source === 'MARKET') {
          boughtCard = state.market[target.tier][target.slotIndex]!;
          const replacement = drawReplacement(state.decks[target.tier]);
          const nextRow = state.market[target.tier].map((c, idx) =>
            idx === target.slotIndex ? replacement.card : c
          );
          nextMarket = { ...state.market, [target.tier]: nextRow };
          nextDecks = { ...state.decks, [target.tier]: replacement.remaining };
        } else {
          boughtCard = player.reserved.find(r => r.card?.id === target.cardId)!.card!;
          nextReserved = player.reserved.filter(r => r.card?.id !== target.cardId);
        }

        const { paid } = computeCardPayment(player, boughtCard);
        const nextTokens = subtractTokens(player.tokens, paid);
        const nextBank = addTokens(state.bank, paid);
        const nextBonuses: GemCountMap = {
          ...player.bonuses,
          [boughtCard.bonus]: player.bonuses[boughtCard.bonus] + 1,
        };

        const updatedPlayer: ISplendorPlayer = {
          ...player,
          tokens: nextTokens,
          tokenCount: totalTokens(nextTokens),
          cards: [...player.cards, boughtCard],
          bonuses: nextBonuses,
          reserved: nextReserved,
          reservedCount: nextReserved.length,
          points: player.points + boughtCard.points,
        };
        const updatedPlayers = updatePlayerAt(state.players, playerIdx, updatedPlayer);

        events.push({
          type: 'CARD_BOUGHT',
          playerId: player.id,
          cardId: boughtCard.id,
          tier: boughtCard.tier,
          points: boughtCard.points,
          bonus: boughtCard.bonus,
          fromReserved: target.source === 'RESERVED',
        });

        const nextState = finalizeTurnOrNoble(
          state,
          updatedPlayers,
          nextBank,
          nextMarket,
          nextDecks,
          events,
          true,
          true
        );
        return { success: true, data: { nextState, events } };
      }

      case 'DISCARD_TOKENS': {
        const cleanDiscard: Partial<Record<TokenType, number>> = {};
        for (const t of TOKEN_TYPES) {
          const val = action.tokens[t] ?? 0;
          if (val > 0) cleanDiscard[t] = val;
        }
        const nextTokens = subtractTokens(player.tokens, cleanDiscard);
        const nextBank = addTokens(state.bank, cleanDiscard);
        const updatedPlayer: ISplendorPlayer = {
          ...player,
          tokens: nextTokens,
          tokenCount: totalTokens(nextTokens),
        };
        const updatedPlayers = updatePlayerAt(state.players, playerIdx, updatedPlayer);
        events.push({
          type: 'TOKENS_DISCARDED',
          playerId: player.id,
          tokens: cleanDiscard,
        });

        const nextState = finalizeTurnOrNoble(
          state,
          updatedPlayers,
          nextBank,
          state.market,
          state.decks,
          events,
          true,
          false
        );
        return { success: true, data: { nextState, events } };
      }

      case 'SELECT_NOBLE': {
        const noble = state.nobles.find(n => n.id === action.nobleId)!;
        const nextNobles = state.nobles.filter(n => n.id !== noble.id);
        const updatedPlayer: ISplendorPlayer = {
          ...player,
          nobles: [...player.nobles, noble],
          points: player.points + noble.points,
        };
        const updatedPlayers = updatePlayerAt(state.players, playerIdx, updatedPlayer);
        events.push({
          type: 'NOBLE_VISITED',
          playerId: player.id,
          nobleId: noble.id,
          nobleName: noble.name,
        });

        const nextState = finalizeTurnOrNoble(
          { ...state, nobles: nextNobles },
          updatedPlayers,
          state.bank,
          state.market,
          state.decks,
          events,
          true,
          false
        );
        return { success: true, data: { nextState, events } };
      }

      case 'PASS_TURN': {
        events.push({ type: 'TURN_PASSED', playerId: player.id });
        const nextState = finalizeTurnOrNoble(
          state,
          state.players,
          state.bank,
          state.market,
          state.decks,
          events,
          false,
          false
        );
        return { success: true, data: { nextState, events } };
      }

      default: {
        const _exhaustive: never = action;
        return {
          success: false,
          error: `Unsupported action: ${String((_exhaustive as { type?: string }).type)}`,
        };
      }
    }
  },
};
