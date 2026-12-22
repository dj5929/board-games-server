import type { CardTier, GemColor, GemCost, IDevelopmentCard, INobleTile, TokenType } from './types';

export const GEM_COLORS: readonly GemColor[] = [
  'DIAMOND',
  'SAPPHIRE',
  'EMERALD',
  'RUBY',
  'ONYX',
];

export const TOKEN_TYPES: readonly TokenType[] = [
  'DIAMOND',
  'SAPPHIRE',
  'EMERALD',
  'RUBY',
  'ONYX',
  'GOLD',
];

export const CARD_TIERS: readonly CardTier[] = [1, 2, 3];

export const GEM_INFO: Readonly<Record<TokenType, { readonly label: string; readonly hex: string; readonly short: string }>> = {
  DIAMOND: { label: 'Diamond', hex: '#f8fafc', short: 'W' },
  SAPPHIRE: { label: 'Sapphire', hex: '#2563eb', short: 'B' },
  EMERALD: { label: 'Emerald', hex: '#16a34a', short: 'G' },
  RUBY: { label: 'Ruby', hex: '#dc2626', short: 'R' },
  ONYX: { label: 'Onyx', hex: '#1f2937', short: 'K' },
  GOLD: { label: 'Gold', hex: '#eab308', short: 'Au' },
};

export const VICTORY_POINTS_TARGET = 15;
export const MAX_TOKENS_IN_HAND = 10;
export const MAX_RESERVED_CARDS = 3;
export const MARKET_SLOTS_PER_TIER = 4;

export function getInitialColoredTokenCount(playerCount: number): number {
  if (playerCount <= 2) return 4;
  if (playerCount === 3) return 5;
  return 7;
}

export const INITIAL_GOLD_COUNT = 5;

interface CardTemplate {
  readonly points: number;
  readonly offsets: ReadonlyArray<readonly [number, number]>;
}

// Official 8 Tier-1, 6 Tier-2, and 4 Tier-3 templates rotated cyclically across the 5 gem colors
// so all 90 cards match Space Cowboys' exact symmetric distribution.
const TIER_1_TEMPLATES: readonly CardTemplate[] = [
  { points: 1, offsets: [[1, 4]] },
  { points: 0, offsets: [[1, 3]] },
  { points: 0, offsets: [[2, 2], [3, 1]] },
  { points: 0, offsets: [[1, 2], [3, 2]] },
  { points: 0, offsets: [[1, 1], [2, 1], [3, 1], [4, 1]] },
  { points: 0, offsets: [[1, 2], [2, 1], [3, 1], [4, 1]] },
  { points: 0, offsets: [[1, 2], [2, 2], [4, 1]] },
  { points: 0, offsets: [[0, 1], [1, 3], [4, 1]] },
];

const TIER_2_TEMPLATES: readonly CardTemplate[] = [
  { points: 1, offsets: [[1, 3], [2, 2], [3, 2]] },
  { points: 1, offsets: [[0, 2], [1, 3], [4, 3]] },
  { points: 2, offsets: [[1, 5]] },
  { points: 2, offsets: [[1, 4], [2, 2], [3, 1]] },
  { points: 2, offsets: [[1, 5], [2, 3]] },
  { points: 3, offsets: [[0, 6]] },
];

const TIER_3_TEMPLATES: readonly CardTemplate[] = [
  { points: 3, offsets: [[1, 3], [2, 3], [3, 5], [4, 3]] },
  { points: 4, offsets: [[4, 7]] },
  { points: 4, offsets: [[0, 3], [1, 3], [4, 6]] },
  { points: 5, offsets: [[0, 3], [4, 7]] },
];

function buildTierCards(tier: CardTier, templates: readonly CardTemplate[]): readonly IDevelopmentCard[] {
  const cards: IDevelopmentCard[] = [];
  for (let colorIdx = 0; colorIdx < GEM_COLORS.length; colorIdx++) {
    const bonus = GEM_COLORS[colorIdx]!;
    for (let tplIdx = 0; tplIdx < templates.length; tplIdx++) {
      const tpl = templates[tplIdx]!;
      const cost: Record<GemColor, number> = {} as Record<GemColor, number>;
      for (const [offset, amount] of tpl.offsets) {
        const gem = GEM_COLORS[(colorIdx + offset) % GEM_COLORS.length]!;
        cost[gem] = amount;
      }
      cards.push({
        id: `t${tier}_${bonus.toLowerCase()}_${tplIdx + 1}`,
        tier,
        bonus,
        points: tpl.points,
        cost: cost as GemCost,
      });
    }
  }
  return cards;
}

export const TIER_1_CARDS: readonly IDevelopmentCard[] = buildTierCards(1, TIER_1_TEMPLATES);
export const TIER_2_CARDS: readonly IDevelopmentCard[] = buildTierCards(2, TIER_2_TEMPLATES);
export const TIER_3_CARDS: readonly IDevelopmentCard[] = buildTierCards(3, TIER_3_TEMPLATES);
export const ALL_DEVELOPMENT_CARDS: readonly IDevelopmentCard[] = [
  ...TIER_1_CARDS,
  ...TIER_2_CARDS,
  ...TIER_3_CARDS,
];

export const NOBLE_TILES: readonly INobleTile[] = [
  { id: 'noble_1', name: 'Isabella of Castile', points: 3, cost: { ONYX: 4, DIAMOND: 4 } },
  { id: 'noble_2', name: 'Catherine de Medici', points: 3, cost: { EMERALD: 3, SAPPHIRE: 3, RUBY: 3 } },
  { id: 'noble_3', name: 'Mary Stuart', points: 3, cost: { EMERALD: 4, RUBY: 4 } },
  { id: 'noble_4', name: 'Charles V', points: 3, cost: { DIAMOND: 3, RUBY: 3, ONYX: 3 } },
  { id: 'noble_5', name: 'Suleiman the Magnificent', points: 3, cost: { SAPPHIRE: 4, EMERALD: 4 } },
  { id: 'noble_6', name: 'Anne of Brittany', points: 3, cost: { DIAMOND: 3, SAPPHIRE: 3, EMERALD: 3 } },
  { id: 'noble_7', name: 'Henry VIII', points: 3, cost: { RUBY: 4, ONYX: 4 } },
  { id: 'noble_8', name: 'Francis I of France', points: 3, cost: { DIAMOND: 4, SAPPHIRE: 4 } },
  { id: 'noble_9', name: 'Niccolo Machiavelli', points: 3, cost: { DIAMOND: 3, SAPPHIRE: 3, ONYX: 3 } },
  { id: 'noble_10', name: 'Elisabeth of Austria', points: 3, cost: { EMERALD: 3, RUBY: 3, ONYX: 3 } },
];
