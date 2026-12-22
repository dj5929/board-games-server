import { playerId, type IGameEngine } from '@packages/engine-core';
import {
  canAffordCard,
  CARD_TIERS,
  computeCardPayment,
  GEM_COLORS,
  getEligibleNobles,
  MAX_RESERVED_CARDS,
  MAX_TOKENS_IN_HAND,
  TOKEN_TYPES,
  VICTORY_POINTS_TARGET,
  type CardTier,
  type GemColor,
  type IDevelopmentCard,
  type ISplendorPlayer,
  type SplendorAction,
  type SplendorEvent,
  type SplendorState,
  type TokenType,
} from '@packages/splendor-engine';
import type { IBotStrategy } from './IBotStrategy';

type SplendorEngineType = IGameEngine<SplendorState, SplendorAction, SplendorEvent>;

interface CardCandidate {
  readonly card: IDevelopmentCard;
  readonly action: SplendorAction;
  readonly score: number;
}

function nobleSynergyScore(
  state: SplendorState,
  player: ISplendorPlayer,
  bonus: GemColor
): number {
  let score = 0;
  const nextBonuses = { ...player.bonuses, [bonus]: player.bonuses[bonus] + 1 };
  const newlyEligible = getEligibleNobles(nextBonuses, state.nobles);
  if (newlyEligible.length > 0) {
    score += 15;
  }
  for (const noble of state.nobles) {
    const req = noble.cost[bonus] ?? 0;
    if (req > player.bonuses[bonus]) {
      score += 4;
    }
  }
  return score;
}

function computeDeficitByColor(
  player: ISplendorPlayer,
  card: IDevelopmentCard
): { readonly totalShortfall: number; readonly byColor: Record<GemColor, number> } {
  const byColor = {
    DIAMOND: 0,
    SAPPHIRE: 0,
    EMERALD: 0,
    RUBY: 0,
    ONYX: 0,
  };
  let totalShortfall = 0;
  for (const c of GEM_COLORS) {
    const need = Math.max(0, (card.cost[c] ?? 0) - player.bonuses[c] - player.tokens[c]);
    byColor[c] = need;
    totalShortfall += need;
  }
  return {
    totalShortfall: Math.max(0, totalShortfall - player.tokens.GOLD),
    byColor,
  };
}

function scoreAffordableCard(
  state: SplendorState,
  player: ISplendorPlayer,
  card: IDevelopmentCard
): number {
  const { paid } = computeCardPayment(player, card);
  const totalPaid = TOKEN_TYPES.reduce((sum, t) => sum + paid[t], 0);
  const nobleScore = nobleSynergyScore(state, player, card.bonus);
  const reachesWin = player.points + card.points >= VICTORY_POINTS_TARGET ? 1000 : 0;
  const tierDiscountValue = card.tier === 1 ? 3 : card.tier === 2 ? 2 : 1;
  return reachesWin + card.points * 10 + nobleScore + tierDiscountValue - totalPaid * 0.4;
}

function pickBestTargetCard(
  state: SplendorState,
  player: ISplendorPlayer
): { readonly card: IDevelopmentCard; readonly source: 'MARKET' | 'RESERVED'; readonly tier: CardTier; readonly slotIndex: number } | null {
  let best: {
    card: IDevelopmentCard;
    source: 'MARKET' | 'RESERVED';
    tier: CardTier;
    slotIndex: number;
    score: number;
  } | null = null;

  for (const res of player.reserved) {
    if (!res.card) continue;
    const { totalShortfall } = computeDeficitByColor(player, res.card);
    const noble = nobleSynergyScore(state, player, res.card.bonus);
    const score = (res.card.points * 6 + 4 + noble) / (totalShortfall + 1);
    if (!best || score > best.score) {
      best = { card: res.card, source: 'RESERVED', tier: res.card.tier, slotIndex: -1, score };
    }
  }

  for (const tier of CARD_TIERS) {
    const row = state.market[tier];
    for (let idx = 0; idx < row.length; idx++) {
      const card = row[idx];
      if (!card) continue;
      const { totalShortfall } = computeDeficitByColor(player, card);
      const noble = nobleSynergyScore(state, player, card.bonus);
      const score = (card.points * 6 + 3 + noble) / (totalShortfall + 1);
      if (!best || score > best.score) {
        best = { card, source: 'MARKET', tier, slotIndex: idx, score };
      }
    }
  }

  return best;
}

export class SplendorBot implements IBotStrategy<SplendorState, SplendorAction, SplendorEvent> {
  decide(state: SplendorState, pidStr: string, engine: SplendorEngineType): SplendorAction {
    const pid = playerId(pidStr);
    const player = state.players.find(p => p.id === pid);
    if (!player) {
      return { type: 'PASS_TURN', playerId: pid };
    }

    if (state.phase === 'DISCARD_TOKENS') {
      const target = pickBestTargetCard(state, player);
      const desired = target ? computeDeficitByColor(player, target.card).byColor : null;
      let remaining = state.discardRequired;
      const tokens: Partial<Record<TokenType, number>> = {};

      // Drop least-needed colored gems first, then highest counts, keeping GOLD last
      const sortedGems = [...GEM_COLORS].sort((a, b) => {
        const needA = desired ? desired[a] : 0;
        const needB = desired ? desired[b] : 0;
        if (needA !== needB) return needA - needB;
        return player.tokens[b] - player.tokens[a];
      });

      for (const t of [...sortedGems, 'GOLD' as const]) {
        if (remaining <= 0) break;
        const held = player.tokens[t];
        if (held > 0) {
          const drop = Math.min(held, remaining);
          tokens[t] = drop;
          remaining -= drop;
        }
      }

      return { type: 'DISCARD_TOKENS', playerId: pid, tokens };
    }

    if (state.phase === 'SELECT_NOBLE') {
      return {
        type: 'SELECT_NOBLE',
        playerId: pid,
        nobleId: state.eligibleNobleIds[0]!,
      };
    }

    // 1. Buy the highest-scoring affordable card (reserved or market)
    const affordable: CardCandidate[] = [];
    for (const res of player.reserved) {
      if (res.card && canAffordCard(player, res.card)) {
        affordable.push({
          card: res.card,
          action: { type: 'BUY_CARD', playerId: pid, target: { source: 'RESERVED', cardId: res.card.id } },
          score: scoreAffordableCard(state, player, res.card) + 0.5,
        });
      }
    }
    for (const tier of CARD_TIERS) {
      const row = state.market[tier];
      for (let i = 0; i < row.length; i++) {
        const card = row[i];
        if (card && canAffordCard(player, card)) {
          affordable.push({
            card,
            action: { type: 'BUY_CARD', playerId: pid, target: { source: 'MARKET', tier, slotIndex: i } },
            score: scoreAffordableCard(state, player, card),
          });
        }
      }
    }
    if (affordable.length > 0) {
      affordable.sort((a, b) => b.score - a.score);
      const bestBuy = affordable[0]!.action;
      if (engine.isValidAction(state, bestBuy)) {
        return bestBuy;
      }
    }

    // 2. Plan tokens toward the best target card
    const target = pickBestTargetCard(state, player);
    const shortfall = target ? computeDeficitByColor(player, target.card).byColor : null;
    const availColors = GEM_COLORS.filter(c => state.bank[c] > 0);

    // If holding < 10 tokens and a single needed color has >= 2 deficit & >= 4 in bank, consider taking 2
    if (player.tokenCount <= MAX_TOKENS_IN_HAND - 2 && shortfall) {
      const doubleCandidate = GEM_COLORS.find(
        c => shortfall[c] >= 2 && state.bank[c] >= 4
      );
      if (doubleCandidate) {
        const act: SplendorAction = {
          type: 'TAKE_TOKENS',
          playerId: pid,
          tokens: { [doubleCandidate]: 2 },
        };
        if (engine.isValidAction(state, act)) return act;
      }
    }

    // 3. Take up to 3 distinct colored gems prioritized by target need & bank count
    if (availColors.length > 0 && player.tokenCount < MAX_TOKENS_IN_HAND) {
      const ranked = [...availColors].sort((a, b) => {
        const needA = shortfall ? shortfall[a] : 0;
        const needB = shortfall ? shortfall[b] : 0;
        if (needA !== needB) return needB - needA;
        return state.bank[b] - state.bank[a];
      });
      const takeCount = Math.min(3, ranked.length);
      const tokens: Partial<Record<GemColor, number>> = {};
      for (const c of ranked.slice(0, takeCount)) {
        tokens[c] = 1;
      }
      const act: SplendorAction = { type: 'TAKE_TOKENS', playerId: pid, tokens };
      if (engine.isValidAction(state, act)) return act;
    }

    // 4. Reserve a high-value target card (gain Gold when available)
    if (player.reserved.length < MAX_RESERVED_CARDS) {
      if (target && target.source === 'MARKET') {
        const act: SplendorAction = {
          type: 'RESERVE_CARD',
          playerId: pid,
          target: { source: 'MARKET', tier: target.tier, slotIndex: target.slotIndex },
        };
        if (engine.isValidAction(state, act)) return act;
      }
      for (const tier of CARD_TIERS) {
        const slotIndex = state.market[tier].findIndex(c => c !== null);
        if (slotIndex !== -1) {
          const act: SplendorAction = {
            type: 'RESERVE_CARD',
            playerId: pid,
            target: { source: 'MARKET', tier, slotIndex },
          };
          if (engine.isValidAction(state, act)) return act;
        }
        if (state.decks[tier].length > 0) {
          const act: SplendorAction = {
            type: 'RESERVE_CARD',
            playerId: pid,
            target: { source: 'DECK', tier },
          };
          if (engine.isValidAction(state, act)) return act;
        }
      }
    }

    // 5. Even at 10 tokens, take tokens if reserve isn't possible (will discard excess next tick)
    if (availColors.length > 0) {
      const tokens: Partial<Record<GemColor, number>> = {};
      for (const c of availColors.slice(0, Math.min(3, availColors.length))) {
        tokens[c] = 1;
      }
      const act: SplendorAction = { type: 'TAKE_TOKENS', playerId: pid, tokens };
      if (engine.isValidAction(state, act)) return act;
    }

    return { type: 'PASS_TURN', playerId: pid };
  }
}
