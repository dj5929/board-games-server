import type {
  IGameEngine,
  IRandomProvider,
  IStateTransition,
  PlayerId,
  Result
} from '@packages/engine-core';
import { shuffleArray } from '@packages/engine-core';
import {
  ALL_NINJA_CARDS,
  NIGHT_OF_THE_NINJA_CONFIG,
  NIGHT_PHASE_ORDER,
  buildExtraHonorTokenBatch,
  buildHouseDeckForPlayerCount,
  buildInitialHonorTokens,
  type CardId,
  type HonorTokenValue,
  type HouseCard,
  type HouseName,
  type NinjaCard
} from './cards';
import type {
  HonorTokenGainSource,
  NightOfTheNinjaAction,
  NightOfTheNinjaEvent,
  NightOfTheNinjaPlayer,
  NightOfTheNinjaState,
  PeekedHonorRecord,
  PeekedNinjaRecord,
  PlayerPrivateKnowledge,
  QueuedNinjaPlay,
  RoundSummary
} from './types';

function ok(
  nextState: NightOfTheNinjaState,
  events: NightOfTheNinjaEvent[]
): Result<IStateTransition<NightOfTheNinjaState, NightOfTheNinjaEvent>, string> {
  return { success: true, data: { nextState, events } };
}

function err(error: string): Result<IStateTransition<NightOfTheNinjaState, NightOfTheNinjaEvent>, string> {
  return { success: false, error };
}

function emptyKnowledge(): PlayerPrivateKnowledge {
  return {
    knownHouses: {},
    knownNinjaCards: {},
    knownHonorTokens: {},
    graveDiggerOptions: []
  };
}

function buildEmptyKnowledgeMap(playerIds: readonly PlayerId[]): Record<string, PlayerPrivateKnowledge> {
  const map: Record<string, PlayerPrivateKnowledge> = {};
  for (const pid of playerIds) {
    map[pid] = emptyKnowledge();
  }
  return map;
}

function drawHonorToken(
  pool: readonly HonorTokenValue[],
  rng: IRandomProvider
): { value: HonorTokenValue; nextPool: readonly HonorTokenValue[] } {
  const activePool = pool.length > 0 ? pool : buildExtraHonorTokenBatch(rng);
  const [value, ...rest] = activePool;
  return { value: value!, nextPool: rest };
}

function sumTokens(tokens: readonly (HonorTokenValue | null)[]): number {
  let total = 0;
  for (const t of tokens) {
    if (typeof t === 'number') total += t;
  }
  return total;
}

function updatePlayer(
  players: readonly NightOfTheNinjaPlayer[],
  targetId: PlayerId,
  updater: (p: NightOfTheNinjaPlayer) => NightOfTheNinjaPlayer
): NightOfTheNinjaPlayer[] {
  return players.map(p => (p.id === targetId ? updater(p) : p));
}

function recordKnownHouse(
  knowledge: Readonly<Record<string, PlayerPrivateKnowledge>>,
  viewerId: PlayerId,
  targetId: PlayerId,
  houseCard: HouseCard
): Record<string, PlayerPrivateKnowledge> {
  const prev = knowledge[viewerId] ?? emptyKnowledge();
  return {
    ...knowledge,
    [viewerId]: {
      ...prev,
      knownHouses: {
        ...prev.knownHouses,
        [targetId]: houseCard
      }
    }
  };
}

function recordKnownNinja(
  knowledge: Readonly<Record<string, PlayerPrivateKnowledge>>,
  viewerId: PlayerId,
  targetId: PlayerId,
  record: PeekedNinjaRecord
): Record<string, PlayerPrivateKnowledge> {
  const prev = knowledge[viewerId] ?? emptyKnowledge();
  const existing = prev.knownNinjaCards[targetId] ?? [];
  const filtered = existing.filter(r => r.cardIndex !== record.cardIndex);
  return {
    ...knowledge,
    [viewerId]: {
      ...prev,
      knownNinjaCards: {
        ...prev.knownNinjaCards,
        [targetId]: [...filtered, record]
      }
    }
  };
}

function recordKnownHonor(
  knowledge: Readonly<Record<string, PlayerPrivateKnowledge>>,
  viewerId: PlayerId,
  targetId: PlayerId,
  record: PeekedHonorRecord
): Record<string, PlayerPrivateKnowledge> {
  const prev = knowledge[viewerId] ?? emptyKnowledge();
  const existing = prev.knownHonorTokens[targetId] ?? [];
  const filtered = existing.filter(r => r.tokenIndex !== record.tokenIndex);
  return {
    ...knowledge,
    [viewerId]: {
      ...prev,
      knownHonorTokens: {
        ...prev.knownHonorTokens,
        [targetId]: [...filtered, record]
      }
    }
  };
}

function invalidateHouseKnowledge(
  knowledge: Readonly<Record<string, PlayerPrivateKnowledge>>,
  targetIds: readonly PlayerId[]
): Record<string, PlayerPrivateKnowledge> {
  const updated: Record<string, PlayerPrivateKnowledge> = {};
  for (const [viewerId, entry] of Object.entries(knowledge)) {
    const nextHouses: Record<string, HouseCard> = {};
    for (const [tid, card] of Object.entries(entry.knownHouses)) {
      if (!targetIds.includes(tid as PlayerId)) {
        nextHouses[tid] = card;
      }
    }
    updated[viewerId] = { ...entry, knownHouses: nextHouses };
  }
  return updated;
}

function invalidateHonorKnowledge(
  knowledge: Readonly<Record<string, PlayerPrivateKnowledge>>,
  targetIds: readonly PlayerId[]
): Record<string, PlayerPrivateKnowledge> {
  const updated: Record<string, PlayerPrivateKnowledge> = {};
  for (const [viewerId, entry] of Object.entries(knowledge)) {
    const nextTokens: Record<string, readonly PeekedHonorRecord[]> = {};
    for (const [tid, records] of Object.entries(entry.knownHonorTokens)) {
      if (!targetIds.includes(tid as PlayerId)) {
        nextTokens[tid] = records;
      }
    }
    updated[viewerId] = { ...entry, knownHonorTokens: nextTokens };
  }
  return updated;
}

function setupNewRound(
  playerIds: readonly PlayerId[],
  existingTokens: Readonly<Record<string, readonly (HonorTokenValue | null)[]>>,
  roundNumber: number,
  honorTokenPool: readonly HonorTokenValue[],
  rng: IRandomProvider
): NightOfTheNinjaState {
  const houseDeck = shuffleArray(buildHouseDeckForPlayerCount(playerIds.length), rng);
  const ninjaDeck = shuffleArray(ALL_NINJA_CARDS, rng);

  const players: NightOfTheNinjaPlayer[] = playerIds.map((id, idx) => {
    const hand = ninjaDeck.slice(idx * 3, idx * 3 + 3);
    const tokens = existingTokens[id] ?? [];
    return {
      id,
      isAlive: true,
      houseCard: houseDeck[idx]!,
      houseRevealed: false,
      knowsOwnHouse: true,
      hand,
      handCount: hand.length,
      revealedCards: [],
      honorTokens: tokens,
      honorTokenCount: tokens.length
    };
  });

  return {
    status: 'IN_PROGRESS',
    players,
    roundNumber,
    phase: 'DRAFT_PASS_1',
    nightStep: 'SPY',
    pendingPlayers: [...playerIds],
    activePlayerId: null,
    pendingDraftPicks: {},
    pendingNightDeclarations: {},
    discardPile: [],
    discardCount: 0,
    honorTokenPool,
    honorTokenPoolCount: honorTokenPool.length,
    resolutionQueue: [],
    currentResolution: null,
    pendingReact: null,
    privateKnowledge: buildEmptyKnowledgeMap(playerIds),
    lastRoundSummary: null,
    winners: []
  };
}

function compareHouseRanks(lotusRanks: readonly number[], craneRanks: readonly number[]): HouseName | 'TIE' {
  const maxLen = Math.max(lotusRanks.length, craneRanks.length);
  for (let i = 0; i < maxLen; i++) {
    const l = lotusRanks[i];
    const c = craneRanks[i];
    if (l === undefined && c === undefined) return 'TIE';
    if (l === undefined) return 'CRANE';
    if (c === undefined) return 'LOTUS';
    if (l < c) return 'LOTUS';
    if (c < l) return 'CRANE';
  }
  return 'TIE';
}

function resolveHouseReveal(
  state: NightOfTheNinjaState,
  events: NightOfTheNinjaEvent[],
  rng: IRandomProvider
): NightOfTheNinjaState {
  let players = state.players.map(p => (p.isAlive ? { ...p, houseRevealed: true } : p));
  let pool = state.honorTokenPool;

  // Check if any surviving player holds Mastermind in hand
  let mastermindHolder: NightOfTheNinjaPlayer | undefined;
  let mastermindCard: NinjaCard | undefined;
  for (const p of players) {
    if (!p.isAlive) continue;
    const mm = p.hand.find(c => c.specialKind === 'MASTERMIND');
    if (mm) {
      mastermindHolder = p;
      mastermindCard = mm;
      break;
    }
  }

  let winningHouse: HouseName | 'TIE' | 'NONE';
  let totalTie = false;

  if (mastermindHolder && mastermindCard) {
    const mmCardId = mastermindCard.id;
    players = updatePlayer(players, mastermindHolder.id, p => {
      const nextHand = p.hand.filter(c => c.id !== mmCardId);
      return {
        ...p,
        hand: nextHand,
        handCount: nextHand.length,
        revealedCards: [...p.revealedCards, mastermindCard]
      };
    });
    const mmHouse = mastermindHolder.houseCard?.house;
    winningHouse = mmHouse === 'RONIN' ? 'NONE' : (mmHouse ?? 'NONE');
  } else {
    const lotusRanks = players
      .filter(p => p.isAlive && p.houseCard?.house === 'LOTUS' && p.houseCard.rank !== null)
      .map(p => p.houseCard!.rank!)
      .sort((a, b) => a - b);
    const craneRanks = players
      .filter(p => p.isAlive && p.houseCard?.house === 'CRANE' && p.houseCard.rank !== null)
      .map(p => p.houseCard!.rank!)
      .sort((a, b) => a - b);

    const compared = compareHouseRanks(lotusRanks, craneRanks);
    winningHouse = compared;
    totalTie = compared === 'TIE';
  }

  const rewardedSet = new Set<PlayerId>();
  const awardToken = (pid: PlayerId, details: { source: HonorTokenGainSource; house?: HouseName; roundNumber?: number }) => {
    const drawn = drawHonorToken(pool, rng);
    pool = drawn.nextPool;
    players = updatePlayer(players, pid, p => ({
      ...p,
      honorTokens: [...p.honorTokens, drawn.value],
      honorTokenCount: p.honorTokenCount + 1
    }));
    rewardedSet.add(pid);
    events.push({ type: 'HONOR_TOKEN_GAINED', playerId: pid, ...details });
  };

  if (winningHouse === 'LOTUS' || winningHouse === 'CRANE') {
    for (const p of players) {
      if (p.houseCard?.house === winningHouse) {
        awardToken(p.id, { source: 'WINNING_HOUSE', house: winningHouse, roundNumber: state.roundNumber });
      }
    }
  } else if (winningHouse === 'TIE') {
    for (const p of players) {
      if (p.isAlive && p.houseCard?.house !== 'RONIN') {
        awardToken(p.id, { source: 'TIE', roundNumber: state.roundNumber });
      }
    }
  }

  const ronin = players.find(p => p.houseCard?.house === 'RONIN');
  const roninSurvived = !!ronin?.isAlive;
  if (ronin && roninSurvived) {
    awardToken(ronin.id, { source: 'RONIN_SURVIVED', roundNumber: state.roundNumber });
  }

  const summary: RoundSummary = {
    roundNumber: state.roundNumber,
    winningHouse,
    ...(mastermindHolder ? { mastermindWinnerId: mastermindHolder.id } : {}),
    roninSurvived,
    rewardedPlayerIds: players.filter(p => rewardedSet.has(p.id)).map(p => p.id),
    totalTie
  };

  events.push({ type: 'ROUND_ENDED', summary });

  // Check end-of-game >= 10 points
  const scores: Record<string, number> = {};
  let maxWinningScore = -1;
  for (const p of players) {
    const score = sumTokens(p.honorTokens);
    scores[p.id] = score;
    if (score >= NIGHT_OF_THE_NINJA_CONFIG.targetHonorPoints && score > maxWinningScore) {
      maxWinningScore = score;
    }
  }

  if (maxWinningScore >= NIGHT_OF_THE_NINJA_CONFIG.targetHonorPoints) {
    const winners = players.filter(p => (scores[p.id] ?? 0) === maxWinningScore).map(p => p.id);
    const revealedPlayers = players.map(p => ({ ...p, houseRevealed: true }));
    events.push({ type: 'GAME_OVER', winners, scores });
    return {
      ...state,
      status: 'FINISHED',
      phase: 'FINISHED',
      players: revealedPlayers,
      pendingPlayers: [],
      activePlayerId: null,
      honorTokenPool: pool,
      honorTokenPoolCount: pool.length,
      resolutionQueue: [],
      currentResolution: null,
      pendingReact: null,
      lastRoundSummary: summary,
      winners
    };
  }

  return {
    ...state,
    phase: 'ROUND_SUMMARY',
    players,
    pendingPlayers: players.map(p => p.id),
    activePlayerId: null,
    honorTokenPool: pool,
    honorTokenPoolCount: pool.length,
    resolutionQueue: [],
    currentResolution: null,
    pendingReact: null,
    lastRoundSummary: summary
  };
}

function advanceNightStep(
  state: NightOfTheNinjaState,
  events: NightOfTheNinjaEvent[],
  rng: IRandomProvider
): NightOfTheNinjaState {
  const currentIdx = NIGHT_PHASE_ORDER.indexOf(state.nightStep);
  const nextStep = NIGHT_PHASE_ORDER[currentIdx + 1];
  if (!nextStep) {
    return resolveHouseReveal(state, events, rng);
  }

  const aliveIds = state.players.filter(p => p.isAlive).map(p => p.id);
  if (aliveIds.length === 0) {
    return resolveHouseReveal(state, events, rng);
  }

  events.push({ type: 'NIGHT_PHASE_STARTED', nightStep: nextStep });
  return {
    ...state,
    phase: 'NIGHT_DECLARE',
    nightStep: nextStep,
    pendingPlayers: aliveIds,
    activePlayerId: null,
    pendingNightDeclarations: {},
    resolutionQueue: [],
    currentResolution: null,
    pendingReact: null
  };
}

function advanceResolutionQueue(
  state: NightOfTheNinjaState,
  events: NightOfTheNinjaEvent[],
  rng: IRandomProvider
): NightOfTheNinjaState {
  let working = state;
  let queue = [...state.resolutionQueue];

  while (queue.length > 0) {
    const play = queue.shift()!;
    const owner = working.players.find(p => p.id === play.ownerId);
    if (!owner || !owner.isAlive) {
      events.push({
        type: 'CARD_SKIPPED',
        ownerId: play.ownerId,
        cardId: play.card.id,
        skipReason: 'OWNER_DEAD'
      });
      continue;
    }

    const otherAlive = working.players.filter(p => p.id !== owner.id && p.isAlive);
    const otherAny = working.players.filter(p => p.id !== owner.id);

    switch (play.card.category) {
      case 'SPY':
      case 'BLIND_ASSASSIN':
      case 'SHINOBI': {
        if (play.card.category !== 'SPY' && otherAlive.length === 0) {
          events.push({
            type: 'CARD_SKIPPED',
            ownerId: owner.id,
            cardId: play.card.id,
            skipReason: 'NO_LIVING_TARGETS'
          });
          continue;
        }
        if (otherAny.length === 0) continue;
        return {
          ...working,
          phase: 'NIGHT_RESOLVE',
          activePlayerId: owner.id,
          resolutionQueue: queue,
          currentResolution: { kind: 'SELECT_TARGET', card: play.card, actorId: owner.id },
          pendingReact: null
        };
      }
      case 'MYSTIC': {
        return {
          ...working,
          phase: 'NIGHT_RESOLVE',
          activePlayerId: owner.id,
          resolutionQueue: queue,
          currentResolution: { kind: 'MYSTIC_PICK', card: play.card, actorId: owner.id },
          pendingReact: null
        };
      }
      case 'TRICKSTER': {
        switch (play.card.tricksterKind) {
          case 'SHAPESHIFTER':
            return {
              ...working,
              phase: 'NIGHT_RESOLVE',
              activePlayerId: owner.id,
              resolutionQueue: queue,
              currentResolution: { kind: 'SHAPESHIFTER_PICK', card: play.card, actorId: owner.id },
              pendingReact: null
            };
          case 'GRAVE_DIGGER': {
            if (working.discardPile.length === 0) {
              events.push({
                type: 'CARD_SKIPPED',
                ownerId: owner.id,
                cardId: play.card.id,
                skipReason: 'EMPTY_DISCARD_PILE'
              });
              continue;
            }
            const options = shuffleArray(working.discardPile, rng).slice(0, 2);
            const prevKnowledge = working.privateKnowledge[owner.id] ?? emptyKnowledge();
            return {
              ...working,
              phase: 'NIGHT_RESOLVE',
              activePlayerId: owner.id,
              resolutionQueue: queue,
              privateKnowledge: {
                ...working.privateKnowledge,
                [owner.id]: { ...prevKnowledge, graveDiggerOptions: options }
              },
              currentResolution: { kind: 'GRAVE_DIGGER_PICK', card: play.card, actorId: owner.id, options },
              pendingReact: null
            };
          }
          case 'TROUBLEMAKER':
            return {
              ...working,
              phase: 'NIGHT_RESOLVE',
              activePlayerId: owner.id,
              resolutionQueue: queue,
              currentResolution: { kind: 'SELECT_TARGET', card: play.card, actorId: owner.id },
              pendingReact: null
            };
          case 'SPIRIT_MERCHANT':
            return {
              ...working,
              phase: 'NIGHT_RESOLVE',
              activePlayerId: owner.id,
              resolutionQueue: queue,
              currentResolution: { kind: 'SPIRIT_MERCHANT_PICK', card: play.card, actorId: owner.id },
              pendingReact: null
            };
          case 'THIEF': {
            if (!owner.houseRevealed && owner.houseCard) {
              events.push({ type: 'HOUSE_REVEALED', playerId: owner.id, houseCard: owner.houseCard });
            }
            const updatedPlayers = updatePlayer(working.players, owner.id, p => ({ ...p, houseRevealed: true }));
            const canStealFromAny = updatedPlayers.some(
              p => p.id !== owner.id && p.honorTokenCount > owner.honorTokenCount
            );
            working = { ...working, players: updatedPlayers };
            if (!canStealFromAny) {
              events.push({
                type: 'CARD_SKIPPED',
                ownerId: owner.id,
                cardId: play.card.id,
                skipReason: 'NO_HONOR_TOKEN_LEADER'
              });
              continue;
            }
            return {
              ...working,
              phase: 'NIGHT_RESOLVE',
              activePlayerId: owner.id,
              resolutionQueue: queue,
              currentResolution: { kind: 'THIEF_STEAL', card: play.card, actorId: owner.id },
              pendingReact: null
            };
          }
          case 'JUDGE': {
            if (!owner.houseRevealed && owner.houseCard) {
              events.push({ type: 'HOUSE_REVEALED', playerId: owner.id, houseCard: owner.houseCard });
            }
            const updatedPlayers = updatePlayer(working.players, owner.id, p => ({ ...p, houseRevealed: true }));
            working = { ...working, players: updatedPlayers };
            if (otherAlive.length === 0) {
              events.push({
                type: 'CARD_SKIPPED',
                ownerId: owner.id,
                cardId: play.card.id,
                skipReason: 'NO_LIVING_TARGETS'
              });
              continue;
            }
            return {
              ...working,
              phase: 'NIGHT_RESOLVE',
              activePlayerId: owner.id,
              resolutionQueue: queue,
              currentResolution: { kind: 'SELECT_TARGET', card: play.card, actorId: owner.id },
              pendingReact: null
            };
          }
          default:
            continue;
        }
      }
      case 'REACT':
      case 'REVEAL':
        continue;
    }
  }

  return advanceNightStep({ ...working, resolutionQueue: [], currentResolution: null }, events, rng);
}

function resolveCardActionValid(state: Readonly<NightOfTheNinjaState>, action: Extract<NightOfTheNinjaAction, { type: 'RESOLVE_CARD_ACTION' }>): boolean {
  if (state.phase !== 'NIGHT_RESOLVE' || !state.currentResolution) return false;
  if (state.activePlayerId !== action.playerId || state.currentResolution.actorId !== action.playerId) return false;

  const sub = state.currentResolution;
  const payload = action.payload;
  if (!payload || typeof payload !== 'object') return false;
  if (sub.kind !== payload.subType) return false;

  switch (sub.kind) {
    case 'SELECT_TARGET': {
      if (payload.subType !== 'SELECT_TARGET') return false;
      if (payload.targetId === sub.actorId) return false;
      const target = state.players.find(p => p.id === payload.targetId);
      if (!target) return false;
      const requiresAlive =
        sub.card.category === 'BLIND_ASSASSIN' ||
        sub.card.category === 'SHINOBI' ||
        sub.card.tricksterKind === 'JUDGE';
      return requiresAlive ? target.isAlive : true;
    }
    case 'MYSTIC_PICK': {
      if (payload.subType !== 'MYSTIC_PICK') return false;
      if (payload.targetId === sub.actorId) return false;
      const target = state.players.find(p => p.id === payload.targetId);
      if (!target) return false;
      if (target.hand.length === 0) return payload.cardIndex === undefined;
      const idx = payload.cardIndex ?? 0;
      return Number.isInteger(idx) && idx >= 0 && idx < target.hand.length;
    }
    case 'SHAPESHIFTER_PICK': {
      if (payload.subType !== 'SHAPESHIFTER_PICK') return false;
      if (payload.targetAId === payload.targetBId) return false;
      return (
        state.players.some(p => p.id === payload.targetAId) &&
        state.players.some(p => p.id === payload.targetBId)
      );
    }
    case 'SHAPESHIFTER_DECIDE':
    case 'TROUBLEMAKER_DECIDE':
    case 'SHINOBI_DECIDE':
      return true;
    case 'GRAVE_DIGGER_PICK': {
      if (payload.subType !== 'GRAVE_DIGGER_PICK') return false;
      const picked = sub.options.find(c => c.id === payload.cardId);
      if (!picked) return false;
      if (payload.playImmediately && (picked.category === 'REACT' || picked.category === 'REVEAL')) {
        return false;
      }
      return true;
    }
    case 'SPIRIT_MERCHANT_PICK': {
      if (payload.subType !== 'SPIRIT_MERCHANT_PICK') return false;
      if (payload.targetId === sub.actorId) return false;
      const target = state.players.find(p => p.id === payload.targetId);
      if (!target) return false;
      if (payload.mode === 'HOUSE') return true;
      const idx = payload.tokenIndex ?? 0;
      return target.honorTokenCount > 0 && Number.isInteger(idx) && idx >= 0 && idx < target.honorTokenCount;
    }
    case 'SPIRIT_MERCHANT_DECIDE': {
      if (payload.subType !== 'SPIRIT_MERCHANT_DECIDE') return false;
      if (!payload.swap) return true;
      const actor = state.players.find(p => p.id === sub.actorId);
      const idx = payload.actorTokenIndex ?? 0;
      return !!actor && actor.honorTokenCount > 0 && Number.isInteger(idx) && idx >= 0 && idx < actor.honorTokenCount;
    }
    case 'THIEF_STEAL': {
      if (payload.subType !== 'THIEF_STEAL') return false;
      if (payload.targetId === sub.actorId) return false;
      const actor = state.players.find(p => p.id === sub.actorId);
      const target = state.players.find(p => p.id === payload.targetId);
      if (!actor || !target) return false;
      if (target.honorTokenCount <= actor.honorTokenCount) return false;
      return Number.isInteger(payload.tokenIndex) && payload.tokenIndex >= 0 && payload.tokenIndex < target.honorTokenCount;
    }
  }
}

function buildTimeoutAction(state: Readonly<NightOfTheNinjaState>, pid: PlayerId): NightOfTheNinjaAction | null {
  switch (state.phase) {
    case 'DRAFT_PASS_1': {
      const p = state.players.find(pl => pl.id === pid);
      const card = p?.hand[0];
      return card ? { type: 'DRAFT_PICK', playerId: pid, cardId: card.id } : null;
    }
    case 'DRAFT_PASS_2': {
      const p = state.players.find(pl => pl.id === pid);
      const card = p?.hand[1] ?? p?.hand[0];
      return card ? { type: 'DRAFT_PICK', playerId: pid, cardId: card.id } : null;
    }
    case 'NIGHT_DECLARE':
      return { type: 'DECLARE_NIGHT_CARDS', playerId: pid, cardIds: [] };
    case 'REACT_WINDOW':
      return { type: 'PASS_REACT', playerId: pid };
    case 'ROUND_SUMMARY':
      return { type: 'NEXT_ROUND', playerId: pid };
    case 'NIGHT_RESOLVE': {
      const sub = state.currentResolution;
      if (!sub || sub.actorId !== pid) return null;
      const otherAlive = state.players.find(p => p.id !== pid && p.isAlive);
      const otherAny = state.players.find(p => p.id !== pid);
      switch (sub.kind) {
        case 'SELECT_TARGET': {
          const target = (
            sub.card.category === 'BLIND_ASSASSIN' ||
            sub.card.category === 'SHINOBI' ||
            sub.card.tricksterKind === 'JUDGE'
          ) ? otherAlive : otherAny;
          return target ? { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'SELECT_TARGET', targetId: target.id } } : null;
        }
        case 'MYSTIC_PICK':
          return otherAny
            ? {
                type: 'RESOLVE_CARD_ACTION',
                playerId: pid,
                payload: otherAny.hand.length > 0
                  ? { subType: 'MYSTIC_PICK', targetId: otherAny.id, cardIndex: 0 }
                  : { subType: 'MYSTIC_PICK', targetId: otherAny.id }
              }
            : null;
        case 'SHAPESHIFTER_PICK': {
          const a = state.players[0];
          const b = state.players[1];
          return a && b
            ? { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'SHAPESHIFTER_PICK', targetAId: a.id, targetBId: b.id } }
            : null;
        }
        case 'SHAPESHIFTER_DECIDE':
          return { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'SHAPESHIFTER_DECIDE', swap: false } };
        case 'GRAVE_DIGGER_PICK': {
          const opt = sub.options[0];
          return opt
            ? { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'GRAVE_DIGGER_PICK', cardId: opt.id, playImmediately: false } }
            : null;
        }
        case 'TROUBLEMAKER_DECIDE':
          return { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'TROUBLEMAKER_DECIDE', reveal: false } };
        case 'SPIRIT_MERCHANT_PICK':
          return otherAny
            ? { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'SPIRIT_MERCHANT_PICK', targetId: otherAny.id, mode: 'HOUSE' } }
            : null;
        case 'SPIRIT_MERCHANT_DECIDE':
          return { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'SPIRIT_MERCHANT_DECIDE', swap: false } };
        case 'THIEF_STEAL': {
          const actor = state.players.find(p => p.id === pid);
          const victim = state.players.find(p => p.id !== pid && !!actor && p.honorTokenCount > actor.honorTokenCount);
          return victim
            ? { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'THIEF_STEAL', targetId: victim.id, tokenIndex: 0 } }
            : null;
        }
        case 'SHINOBI_DECIDE':
          return { type: 'RESOLVE_CARD_ACTION', playerId: pid, payload: { subType: 'SHINOBI_DECIDE', kill: false } };
      }
    }
    case 'FINISHED':
      return null;
  }
}

export const NightOfTheNinjaEngine: IGameEngine<
  NightOfTheNinjaState,
  NightOfTheNinjaAction,
  NightOfTheNinjaEvent
> = {
  hasSharedProjection: false,

  getInitialState(playerIds: PlayerId[], rng: IRandomProvider): NightOfTheNinjaState {
    if (
      playerIds.length < NIGHT_OF_THE_NINJA_CONFIG.minPlayers ||
      playerIds.length > NIGHT_OF_THE_NINJA_CONFIG.maxPlayers
    ) {
      throw new Error(
        `Night of the Ninja requires ${NIGHT_OF_THE_NINJA_CONFIG.minPlayers} to ${NIGHT_OF_THE_NINJA_CONFIG.maxPlayers} players.`
      );
    }
    const honorPool = buildInitialHonorTokens(rng);
    return setupNewRound(playerIds, {}, 1, honorPool, rng);
  },

  isValidAction(currentState: Readonly<NightOfTheNinjaState>, action: Readonly<NightOfTheNinjaAction>): boolean {
    if (action.type === 'RESTART_GAME') {
      return currentState.players.some(p => p.id === action.playerId);
    }
    if (currentState.status !== 'IN_PROGRESS') return false;

    switch (action.type) {
      case 'DRAFT_PICK': {
        if (currentState.phase !== 'DRAFT_PASS_1' && currentState.phase !== 'DRAFT_PASS_2') return false;
        if (!currentState.pendingPlayers.includes(action.playerId)) return false;
        const player = currentState.players.find(p => p.id === action.playerId);
        if (!player) return false;
        const selectable = currentState.phase === 'DRAFT_PASS_1' ? player.hand : player.hand.slice(1);
        return selectable.some(c => c.id === action.cardId);
      }
      case 'DECLARE_NIGHT_CARDS': {
        if (currentState.phase !== 'NIGHT_DECLARE') return false;
        if (!currentState.pendingPlayers.includes(action.playerId)) return false;
        const player = currentState.players.find(p => p.id === action.playerId);
        if (!player || !player.isAlive) return false;
        const uniqueIds = new Set(action.cardIds);
        if (uniqueIds.size !== action.cardIds.length) return false;
        return action.cardIds.every(cid => {
          const card = player.hand.find(c => c.id === cid);
          return !!card && card.category === currentState.nightStep;
        });
      }
      case 'RESOLVE_CARD_ACTION':
        return resolveCardActionValid(currentState, action);
      case 'PLAY_REACT': {
        if (currentState.phase !== 'REACT_WINDOW' || !currentState.pendingReact) return false;
        if (action.playerId !== currentState.pendingReact.targetId) return false;
        const target = currentState.players.find(p => p.id === action.playerId);
        if (!target || !target.isAlive) return false;
        return target.hand.some(c => c.id === action.cardId && c.category === 'REACT');
      }
      case 'PASS_REACT': {
        if (currentState.phase !== 'REACT_WINDOW' || !currentState.pendingReact) return false;
        return action.playerId === currentState.pendingReact.targetId;
      }
      case 'NEXT_ROUND':
        return currentState.phase === 'ROUND_SUMMARY' && currentState.pendingPlayers.includes(action.playerId);
      case 'FORCE_TIMEOUT_STEP': {
        const fallback = buildTimeoutAction(currentState, action.playerId);
        return fallback !== null && this.isValidAction(currentState, fallback);
      }
      default:
        return false;
    }
  },

  reduce(
    currentState: Readonly<NightOfTheNinjaState>,
    action: Readonly<NightOfTheNinjaAction>,
    rng: IRandomProvider
  ): Result<IStateTransition<NightOfTheNinjaState, NightOfTheNinjaEvent>, string> {
    if (!this.isValidAction(currentState, action)) {
      return err(`Invalid action ${action.type} for player ${action.playerId}`);
    }

    const events: NightOfTheNinjaEvent[] = [];

    switch (action.type) {
      case 'RESTART_GAME': {
        const playerIds = currentState.players.map(p => p.id);
        const honorPool = buildInitialHonorTokens(rng);
        const nextState = setupNewRound(playerIds, {}, 1, honorPool, rng);
        events.push({ type: 'GAME_RESTARTED' });
        events.push({ type: 'ROUND_STARTED', roundNumber: 1 });
        return ok(nextState, events);
      }

      case 'FORCE_TIMEOUT_STEP': {
        const fallback = buildTimeoutAction(currentState, action.playerId);
        if (!fallback) return err('No timeout fallback available');
        const res = this.reduce(currentState, fallback, rng);
        if (!res.success) return res;
        return ok(res.data.nextState, [
          { type: 'TURN_TIMED_OUT', playerId: action.playerId },
          ...res.data.events
        ]);
      }

      case 'DRAFT_PICK': {
        const nextPending = currentState.pendingPlayers.filter(id => id !== action.playerId);
        const nextPicks: Record<string, CardId> = {
          ...currentState.pendingDraftPicks,
          [action.playerId]: action.cardId
        };

        if (nextPending.length > 0) {
          return ok(
            { ...currentState, pendingPlayers: nextPending, pendingDraftPicks: nextPicks },
            events
          );
        }

        const n = currentState.players.length;
        if (currentState.phase === 'DRAFT_PASS_1') {
          const keptPerPlayer: NinjaCard[] = [];
          const passedPerPlayer: NinjaCard[][] = Array.from({ length: n }, () => []);

          for (let i = 0; i < n; i++) {
            const p = currentState.players[i]!;
            const chosenId = nextPicks[p.id]!;
            const chosen = p.hand.find(c => c.id === chosenId)!;
            const passed = p.hand.filter(c => c.id !== chosenId);
            keptPerPlayer[i] = chosen;
            passedPerPlayer[(i + 1) % n] = passed;
          }

          const nextPlayers = currentState.players.map((p, i) => {
            const nextHand = [keptPerPlayer[i]!, ...passedPerPlayer[i]!];
            return { ...p, hand: nextHand, handCount: nextHand.length };
          });

          events.push({ type: 'DRAFT_PASS_COMPLETED', passNumber: 1 });
          return ok(
            {
              ...currentState,
              phase: 'DRAFT_PASS_2',
              players: nextPlayers,
              pendingPlayers: nextPlayers.map(p => p.id),
              pendingDraftPicks: {}
            },
            events
          );
        }

        // DRAFT_PASS_2 complete: keep chosen card + discard remaining 1 to center
        const newDiscards: NinjaCard[] = [];
        const nextPlayers = currentState.players.map(p => {
          const chosenId = nextPicks[p.id]!;
          const pass1Card = p.hand[0]!;
          const offered = p.hand.slice(1);
          const chosen = offered.find(c => c.id === chosenId)!;
          const discarded = offered.find(c => c.id !== chosenId)!;
          newDiscards.push(discarded);
          const nextHand = [pass1Card, chosen];
          return { ...p, hand: nextHand, handCount: nextHand.length };
        });

        const nextDiscardPile = [...currentState.discardPile, ...newDiscards];
        events.push({ type: 'DRAFT_PASS_COMPLETED', passNumber: 2 });
        events.push({ type: 'NIGHT_PHASE_STARTED', nightStep: 'SPY' });
        return ok(
          {
            ...currentState,
            phase: 'NIGHT_DECLARE',
            nightStep: 'SPY',
            players: nextPlayers,
            pendingPlayers: nextPlayers.map(p => p.id),
            pendingDraftPicks: {},
            discardPile: nextDiscardPile,
            discardCount: nextDiscardPile.length
          },
          events
        );
      }

      case 'DECLARE_NIGHT_CARDS': {
        const nextPending = currentState.pendingPlayers.filter(id => id !== action.playerId);
        const nextDecls: Record<string, readonly CardId[]> = {
          ...currentState.pendingNightDeclarations,
          [action.playerId]: action.cardIds
        };

        if (nextPending.length > 0) {
          return ok(
            { ...currentState, pendingPlayers: nextPending, pendingNightDeclarations: nextDecls },
            events
          );
        }

        const plays: QueuedNinjaPlay[] = [];
        const nextPlayers = currentState.players.map(p => {
          const declIds = nextDecls[p.id] ?? [];
          if (declIds.length === 0) return p;
          const playedCards = p.hand.filter(c => declIds.includes(c.id));
          for (const card of playedCards) {
            plays.push({ ownerId: p.id, card });
          }
          const nextHand = p.hand.filter(c => !declIds.includes(c.id));
          return {
            ...p,
            hand: nextHand,
            handCount: nextHand.length,
            revealedCards: [...p.revealedCards, ...playedCards]
          };
        });

        const seatIndex = new Map<PlayerId, number>(
          currentState.players.map((p, idx) => [p.id, idx])
        );
        plays.sort((a, b) => {
          const diff = (a.card.initiative ?? 99) - (b.card.initiative ?? 99);
          if (diff !== 0) return diff;
          return (seatIndex.get(a.ownerId) ?? 0) - (seatIndex.get(b.ownerId) ?? 0);
        });

        const baseNext: NightOfTheNinjaState = {
          ...currentState,
          players: nextPlayers,
          pendingPlayers: [],
          pendingNightDeclarations: {},
          resolutionQueue: plays
        };

        if (plays.length === 0) {
          return ok(advanceNightStep(baseNext, events, rng), events);
        }

        events.push({ type: 'CARDS_REVEALED', nightStep: currentState.nightStep, plays });
        return ok(advanceResolutionQueue(baseNext, events, rng), events);
      }

      case 'RESOLVE_CARD_ACTION': {
        const sub = currentState.currentResolution!;
        const pld = action.payload;

        switch (sub.kind) {
          case 'SELECT_TARGET': {
            if (pld.subType !== 'SELECT_TARGET') return err('Mismatched payload');
            const target = currentState.players.find(p => p.id === pld.targetId)!;

            if (sub.card.category === 'SPY') {
              const nextKnowledge = target.houseCard
                ? recordKnownHouse(currentState.privateKnowledge, sub.actorId, target.id, target.houseCard)
                : currentState.privateKnowledge;
              return ok(
                advanceResolutionQueue({ ...currentState, privateKnowledge: nextKnowledge }, events, rng),
                events
              );
            }

            if (sub.card.tricksterKind === 'TROUBLEMAKER') {
              const nextKnowledge = target.houseCard
                ? recordKnownHouse(currentState.privateKnowledge, sub.actorId, target.id, target.houseCard)
                : currentState.privateKnowledge;
              return ok(
                {
                  ...currentState,
                  privateKnowledge: nextKnowledge,
                  currentResolution: {
                    kind: 'TROUBLEMAKER_DECIDE',
                    card: sub.card,
                    actorId: sub.actorId,
                    targetId: target.id
                  }
                },
                events
              );
            }

            if (sub.card.tricksterKind === 'JUDGE') {
              const nextPlayers = updatePlayer(currentState.players, target.id, p => ({ ...p, isAlive: false }));
              events.push({
                type: 'PLAYER_KILLED',
                playerId: target.id,
                byPlayerId: sub.actorId,
                cardId: sub.card.id
              });
              return ok(
                advanceResolutionQueue({ ...currentState, players: nextPlayers }, events, rng),
                events
              );
            }

            if (sub.card.category === 'BLIND_ASSASSIN') {
              events.push({
                type: 'PLAYER_TARGETED',
                attackerId: sub.actorId,
                targetId: target.id,
                cardId: sub.card.id
              });
              return ok(
                {
                  ...currentState,
                  phase: 'REACT_WINDOW',
                  activePlayerId: target.id,
                  currentResolution: null,
                  pendingReact: {
                    attackerId: sub.actorId,
                    targetId: target.id,
                    attackCard: sub.card
                  }
                },
                events
              );
            }

            // SHINOBI
            const nextKnowledge = target.houseCard
              ? recordKnownHouse(currentState.privateKnowledge, sub.actorId, target.id, target.houseCard)
              : currentState.privateKnowledge;
            return ok(
              {
                ...currentState,
                privateKnowledge: nextKnowledge,
                currentResolution: {
                  kind: 'SHINOBI_DECIDE',
                  card: sub.card,
                  actorId: sub.actorId,
                  targetId: target.id
                }
              },
              events
            );
          }

          case 'MYSTIC_PICK': {
            if (pld.subType !== 'MYSTIC_PICK') return err('Mismatched payload');
            const target = currentState.players.find(p => p.id === pld.targetId)!;
            let nextKnowledge = target.houseCard
              ? recordKnownHouse(currentState.privateKnowledge, sub.actorId, target.id, target.houseCard)
              : currentState.privateKnowledge;
            if (target.hand.length > 0) {
              const idx = pld.cardIndex ?? 0;
              const peekedCard = target.hand[idx]!;
              nextKnowledge = recordKnownNinja(nextKnowledge, sub.actorId, target.id, {
                cardIndex: idx,
                card: peekedCard
              });
            }
            return ok(
              advanceResolutionQueue({ ...currentState, privateKnowledge: nextKnowledge }, events, rng),
              events
            );
          }

          case 'SHAPESHIFTER_PICK': {
            if (pld.subType !== 'SHAPESHIFTER_PICK') return err('Mismatched payload');
            const targetA = currentState.players.find(p => p.id === pld.targetAId)!;
            const targetB = currentState.players.find(p => p.id === pld.targetBId)!;
            let nextKnowledge = currentState.privateKnowledge;
            if (targetA.houseCard) {
              nextKnowledge = recordKnownHouse(nextKnowledge, sub.actorId, targetA.id, targetA.houseCard);
            }
            if (targetB.houseCard) {
              nextKnowledge = recordKnownHouse(nextKnowledge, sub.actorId, targetB.id, targetB.houseCard);
            }
            return ok(
              {
                ...currentState,
                privateKnowledge: nextKnowledge,
                currentResolution: {
                  kind: 'SHAPESHIFTER_DECIDE',
                  card: sub.card,
                  actorId: sub.actorId,
                  targetAId: targetA.id,
                  targetBId: targetB.id
                }
              },
              events
            );
          }

          case 'SHAPESHIFTER_DECIDE': {
            if (pld.subType !== 'SHAPESHIFTER_DECIDE') return err('Mismatched payload');
            if (!pld.swap) {
              return ok(advanceResolutionQueue(currentState, events, rng), events);
            }
            const playerA = currentState.players.find(p => p.id === sub.targetAId)!;
            const playerB = currentState.players.find(p => p.id === sub.targetBId)!;
            const houseA = playerA.houseCard;
            const houseB = playerB.houseCard;

            const nextPlayers = currentState.players.map(p => {
              if (p.id === playerA.id) {
                return { ...p, houseCard: houseB, knowsOwnHouse: p.id === sub.actorId };
              }
              if (p.id === playerB.id) {
                return { ...p, houseCard: houseA, knowsOwnHouse: p.id === sub.actorId };
              }
              return p;
            });

            // Clear stale third-party peeks for both swapped players, then store post-swap Houses for Shapeshifter
            let nextKnowledge = invalidateHouseKnowledge(currentState.privateKnowledge, [playerA.id, playerB.id]);
            if (houseB) nextKnowledge = recordKnownHouse(nextKnowledge, sub.actorId, playerA.id, houseB);
            if (houseA) nextKnowledge = recordKnownHouse(nextKnowledge, sub.actorId, playerB.id, houseA);

            events.push({ type: 'HOUSES_SWAPPED' });
            return ok(
              advanceResolutionQueue(
                { ...currentState, players: nextPlayers, privateKnowledge: nextKnowledge },
                events,
                rng
              ),
              events
            );
          }

          case 'GRAVE_DIGGER_PICK': {
            if (pld.subType !== 'GRAVE_DIGGER_PICK') return err('Mismatched payload');
            const picked = sub.options.find(c => c.id === pld.cardId)!;
            const nextDiscard = currentState.discardPile.filter(c => c.id !== picked.id);
            const prevKnowledge = currentState.privateKnowledge[sub.actorId] ?? emptyKnowledge();
            const nextKnowledge = {
              ...currentState.privateKnowledge,
              [sub.actorId]: { ...prevKnowledge, graveDiggerOptions: [] }
            };

            if (pld.playImmediately) {
              const nextPlayers = updatePlayer(currentState.players, sub.actorId, p => ({
                ...p,
                revealedCards: [...p.revealedCards, picked]
              }));
              const nextQueue: QueuedNinjaPlay[] = [
                { ownerId: sub.actorId, card: picked },
                ...currentState.resolutionQueue
              ];
              return ok(
                advanceResolutionQueue(
                  {
                    ...currentState,
                    players: nextPlayers,
                    discardPile: nextDiscard,
                    discardCount: nextDiscard.length,
                    privateKnowledge: nextKnowledge,
                    resolutionQueue: nextQueue
                  },
                  events,
                  rng
                ),
                events
              );
            }

            const nextPlayers = updatePlayer(currentState.players, sub.actorId, p => {
              const nextHand = [...p.hand, picked];
              return { ...p, hand: nextHand, handCount: nextHand.length };
            });
            return ok(
              advanceResolutionQueue(
                {
                  ...currentState,
                  players: nextPlayers,
                  discardPile: nextDiscard,
                  discardCount: nextDiscard.length,
                  privateKnowledge: nextKnowledge
                },
                events,
                rng
              ),
              events
            );
          }

          case 'TROUBLEMAKER_DECIDE': {
            if (pld.subType !== 'TROUBLEMAKER_DECIDE') return err('Mismatched payload');
            let nextPlayers = currentState.players;
            if (pld.reveal) {
              const target = currentState.players.find(p => p.id === sub.targetId)!;
              nextPlayers = updatePlayer(currentState.players, target.id, p => ({ ...p, houseRevealed: true }));
              if (target.houseCard) {
                events.push({ type: 'HOUSE_REVEALED', playerId: target.id, houseCard: target.houseCard });
              }
            }
            return ok(advanceResolutionQueue({ ...currentState, players: nextPlayers }, events, rng), events);
          }

          case 'SPIRIT_MERCHANT_PICK': {
            if (pld.subType !== 'SPIRIT_MERCHANT_PICK') return err('Mismatched payload');
            const actor = currentState.players.find(p => p.id === sub.actorId)!;
            const target = currentState.players.find(p => p.id === pld.targetId)!;

            if (pld.mode === 'HOUSE') {
              const nextKnowledge = target.houseCard
                ? recordKnownHouse(currentState.privateKnowledge, sub.actorId, target.id, target.houseCard)
                : currentState.privateKnowledge;
              return ok(
                advanceResolutionQueue({ ...currentState, privateKnowledge: nextKnowledge }, events, rng),
                events
              );
            }

            const tIdx = pld.tokenIndex ?? 0;
            const tokenVal = target.honorTokens[tIdx];
            const nextKnowledge =
              typeof tokenVal === 'number'
                ? recordKnownHonor(currentState.privateKnowledge, sub.actorId, target.id, {
                    tokenIndex: tIdx,
                    value: tokenVal
                  })
                : currentState.privateKnowledge;

            if (actor.honorTokenCount === 0) {
              return ok(
                advanceResolutionQueue({ ...currentState, privateKnowledge: nextKnowledge }, events, rng),
                events
              );
            }

            return ok(
              {
                ...currentState,
                privateKnowledge: nextKnowledge,
                currentResolution: {
                  kind: 'SPIRIT_MERCHANT_DECIDE',
                  card: sub.card,
                  actorId: sub.actorId,
                  targetId: target.id,
                  targetTokenIndex: tIdx
                }
              },
              events
            );
          }

          case 'SPIRIT_MERCHANT_DECIDE': {
            if (pld.subType !== 'SPIRIT_MERCHANT_DECIDE') return err('Mismatched payload');
            if (!pld.swap) {
              return ok(advanceResolutionQueue(currentState, events, rng), events);
            }
            const actor = currentState.players.find(p => p.id === sub.actorId)!;
            const target = currentState.players.find(p => p.id === sub.targetId)!;
            const aIdx = pld.actorTokenIndex ?? 0;
            const tIdx = sub.targetTokenIndex;
            const aToken = actor.honorTokens[aIdx]!;
            const tToken = target.honorTokens[tIdx]!;

            const nextPlayers = currentState.players.map(p => {
              if (p.id === actor.id) {
                const nextTokens = p.honorTokens.map((t, i) => (i === aIdx ? tToken : t));
                return { ...p, honorTokens: nextTokens };
              }
              if (p.id === target.id) {
                const nextTokens = p.honorTokens.map((t, i) => (i === tIdx ? aToken : t));
                return { ...p, honorTokens: nextTokens };
              }
              return p;
            });

            const nextKnowledge = invalidateHonorKnowledge(currentState.privateKnowledge, [actor.id, target.id]);
            events.push({ type: 'HONOR_TOKENS_SWAPPED', playerAId: actor.id, playerBId: target.id });
            return ok(
              advanceResolutionQueue(
                { ...currentState, players: nextPlayers, privateKnowledge: nextKnowledge },
                events,
                rng
              ),
              events
            );
          }

          case 'THIEF_STEAL': {
            if (pld.subType !== 'THIEF_STEAL') return err('Mismatched payload');
            const target = currentState.players.find(p => p.id === pld.targetId)!;
            const stolen = target.honorTokens[pld.tokenIndex]!;
            const nextPlayers = currentState.players.map(p => {
              if (p.id === target.id) {
                const nextTokens = p.honorTokens.filter((_, idx) => idx !== pld.tokenIndex);
                return { ...p, honorTokens: nextTokens, honorTokenCount: nextTokens.length };
              }
              if (p.id === sub.actorId) {
                const nextTokens = [...p.honorTokens, stolen];
                return { ...p, honorTokens: nextTokens, honorTokenCount: nextTokens.length };
              }
              return p;
            });
            const nextKnowledge = invalidateHonorKnowledge(currentState.privateKnowledge, [target.id]);
            events.push({ type: 'HONOR_TOKEN_STOLEN', thiefId: sub.actorId, victimId: target.id });
            return ok(
              advanceResolutionQueue(
                { ...currentState, players: nextPlayers, privateKnowledge: nextKnowledge },
                events,
                rng
              ),
              events
            );
          }

          case 'SHINOBI_DECIDE': {
            if (pld.subType !== 'SHINOBI_DECIDE') return err('Mismatched payload');
            if (!pld.kill) {
              return ok(advanceResolutionQueue(currentState, events, rng), events);
            }
            events.push({
              type: 'PLAYER_TARGETED',
              attackerId: sub.actorId,
              targetId: sub.targetId,
              cardId: sub.card.id
            });
            return ok(
              {
                ...currentState,
                phase: 'REACT_WINDOW',
                activePlayerId: sub.targetId,
                currentResolution: null,
                pendingReact: {
                  attackerId: sub.actorId,
                  targetId: sub.targetId,
                  attackCard: sub.card
                }
              },
              events
            );
          }
        }
      }

      case 'PLAY_REACT': {
        const react = currentState.pendingReact!;
        const target = currentState.players.find(p => p.id === react.targetId)!;
        const card = target.hand.find(c => c.id === action.cardId)!;

        let nextPlayers = updatePlayer(currentState.players, target.id, p => {
          const nextHand = p.hand.filter(c => c.id !== card.id);
          return {
            ...p,
            hand: nextHand,
            handCount: nextHand.length,
            revealedCards: [...p.revealedCards, card]
          };
        });
        let nextPool = currentState.honorTokenPool;

        events.push({ type: 'REACT_PLAYED', playerId: target.id, cardId: card.id });

        if (card.specialKind === 'MIRROR_MONK') {
          nextPlayers = updatePlayer(nextPlayers, react.attackerId, p => ({ ...p, isAlive: false }));
          events.push({
            type: 'PLAYER_KILLED',
            playerId: react.attackerId,
            byPlayerId: target.id,
            cardId: card.id
          });
        } else if (card.specialKind === 'MARTYR') {
          const drawn = drawHonorToken(nextPool, rng);
          nextPool = drawn.nextPool;
          nextPlayers = updatePlayer(nextPlayers, target.id, p => ({
            ...p,
            isAlive: false,
            honorTokens: [...p.honorTokens, drawn.value],
            honorTokenCount: p.honorTokenCount + 1
          }));
          events.push({
            type: 'PLAYER_KILLED',
            playerId: target.id,
            byPlayerId: react.attackerId,
            cardId: react.attackCard.id
          });
          events.push({
            type: 'HONOR_TOKEN_GAINED',
            playerId: target.id,
            source: 'MARTYR'
          });
        }

        return ok(
          advanceResolutionQueue(
            {
              ...currentState,
              players: nextPlayers,
              honorTokenPool: nextPool,
              honorTokenPoolCount: nextPool.length,
              pendingReact: null
            },
            events,
            rng
          ),
          events
        );
      }

      case 'PASS_REACT': {
        const react = currentState.pendingReact!;
        const nextPlayers = updatePlayer(currentState.players, react.targetId, p => ({ ...p, isAlive: false }));
        events.push({
          type: 'PLAYER_KILLED',
          playerId: react.targetId,
          byPlayerId: react.attackerId,
          cardId: react.attackCard.id
        });
        return ok(
          advanceResolutionQueue(
            { ...currentState, players: nextPlayers, pendingReact: null },
            events,
            rng
          ),
          events
        );
      }

      case 'NEXT_ROUND': {
        const nextPending = currentState.pendingPlayers.filter(id => id !== action.playerId);
        if (nextPending.length > 0) {
          return ok({ ...currentState, pendingPlayers: nextPending }, events);
        }

        const playerIds = currentState.players.map(p => p.id);
        const existingTokens: Record<string, readonly (HonorTokenValue | null)[]> = {};
        for (const p of currentState.players) {
          existingTokens[p.id] = p.honorTokens;
        }
        const nextRoundNum = currentState.roundNumber + 1;
        const nextState = setupNewRound(playerIds, existingTokens, nextRoundNum, currentState.honorTokenPool, rng);
        events.push({ type: 'ROUND_STARTED', roundNumber: nextRoundNum });
        return ok(nextState, events);
      }
    }
  },

  getStateForPlayer(currentState: Readonly<NightOfTheNinjaState>, viewerId: PlayerId): NightOfTheNinjaState {
    if (currentState.status === 'FINISHED') {
      return currentState;
    }

    const viewerKnowledge = currentState.privateKnowledge[viewerId];
    const scrubbedKnowledge: Record<string, PlayerPrivateKnowledge> = viewerKnowledge
      ? { [viewerId]: viewerKnowledge }
      : {};

    const scrubbedPlayers: NightOfTheNinjaPlayer[] = currentState.players.map(p => {
      const isSelf = p.id === viewerId;
      const canSeeHouse =
        p.houseRevealed ||
        (isSelf && p.knowsOwnHouse) ||
        Boolean(viewerKnowledge?.knownHouses[p.id]);

      const knownHouse =
        p.houseRevealed || (isSelf && p.knowsOwnHouse)
          ? p.houseCard
          : (viewerKnowledge?.knownHouses[p.id] ?? null);

      const knownHonorMap = new Map<number, HonorTokenValue>();
      if (!isSelf && viewerKnowledge?.knownHonorTokens[p.id]) {
        for (const rec of viewerKnowledge.knownHonorTokens[p.id]!) {
          knownHonorMap.set(rec.tokenIndex, rec.value);
        }
      }

      return {
        ...p,
        houseCard: canSeeHouse ? knownHouse : null,
        hand: isSelf ? p.hand : [],
        honorTokens: isSelf
          ? p.honorTokens
          : p.honorTokens.map((_, idx) => knownHonorMap.get(idx) ?? null)
      };
    });

    const viewerPendingDraft = currentState.pendingDraftPicks[viewerId];
    const scrubbedDraftPicks: Record<string, CardId> = viewerPendingDraft
      ? { [viewerId]: viewerPendingDraft }
      : {};

    const viewerPendingDecl = currentState.pendingNightDeclarations[viewerId];
    const scrubbedDecls: Record<string, readonly CardId[]> = viewerPendingDecl
      ? { [viewerId]: viewerPendingDecl }
      : {};

    const scrubbedResolution =
      currentState.currentResolution?.kind === 'GRAVE_DIGGER_PICK' &&
      currentState.currentResolution.actorId !== viewerId
        ? { ...currentState.currentResolution, options: [] }
        : currentState.currentResolution;

    return {
      ...currentState,
      players: scrubbedPlayers,
      pendingDraftPicks: scrubbedDraftPicks,
      pendingNightDeclarations: scrubbedDecls,
      discardPile: [],
      honorTokenPool: [],
      currentResolution: scrubbedResolution,
      privateKnowledge: scrubbedKnowledge
    };
  }
};
