import type { Brand, IRandomProvider } from '@packages/engine-core';
import { shuffleArray } from '@packages/engine-core';

export type HouseCardId = Brand<string, 'HouseCardId'>;
export const houseCardId = (id: string) => id as HouseCardId;

export type CardId = Brand<string, 'CardId'>;
export const cardId = (id: string) => id as CardId;

export const NIGHT_OF_THE_NINJA_CONFIG = {
  id: 'night-of-the-ninja' as const,
  label: 'Night of the Ninja',
  minPlayers: 4,
  maxPlayers: 11,
  targetHonorPoints: 10
};

export type HouseName = 'LOTUS' | 'CRANE' | 'RONIN';

export interface HouseCard {
  readonly id: HouseCardId;
  readonly house: HouseName;
  /** 1 is highest rank, 5 is lowest; null ('X') for Ronin. */
  readonly rank: number | null;
}

export type NightPhaseName =
  | 'SPY'
  | 'MYSTIC'
  | 'TRICKSTER'
  | 'BLIND_ASSASSIN'
  | 'SHINOBI';

export const NIGHT_PHASE_ORDER: readonly NightPhaseName[] = [
  'SPY',
  'MYSTIC',
  'TRICKSTER',
  'BLIND_ASSASSIN',
  'SHINOBI'
];

export type NinjaCategory = NightPhaseName | 'REACT' | 'REVEAL';

export type TricksterKind =
  | 'SHAPESHIFTER'
  | 'GRAVE_DIGGER'
  | 'TROUBLEMAKER'
  | 'SPIRIT_MERCHANT'
  | 'THIEF'
  | 'JUDGE';

export type SpecialKind = 'MIRROR_MONK' | 'MARTYR' | 'MASTERMIND';

export interface NinjaCard {
  readonly id: CardId;
  readonly category: NinjaCategory;
  readonly name: string;
  /** Resolution order 1..6 within phase; null for out-of-sequence cards. */
  readonly initiative: number | null;
  readonly tricksterKind?: TricksterKind | undefined;
  readonly specialKind?: SpecialKind | undefined;
}

export const ALL_HOUSE_CARDS: readonly HouseCard[] = [
  { id: houseCardId('lotus-1'), house: 'LOTUS', rank: 1 },
  { id: houseCardId('lotus-2'), house: 'LOTUS', rank: 2 },
  { id: houseCardId('lotus-3'), house: 'LOTUS', rank: 3 },
  { id: houseCardId('lotus-4'), house: 'LOTUS', rank: 4 },
  { id: houseCardId('lotus-5'), house: 'LOTUS', rank: 5 },
  { id: houseCardId('crane-1'), house: 'CRANE', rank: 1 },
  { id: houseCardId('crane-2'), house: 'CRANE', rank: 2 },
  { id: houseCardId('crane-3'), house: 'CRANE', rank: 3 },
  { id: houseCardId('crane-4'), house: 'CRANE', rank: 4 },
  { id: houseCardId('crane-5'), house: 'CRANE', rank: 5 },
  { id: houseCardId('ronin-x'), house: 'RONIN', rank: null }
];

/**
 * Build the exact House deck for 4-11 players: equal pairs of Lotus/Crane
 * starting at rank 1..floor(N/2), plus Ronin whenever N is odd.
 */
export function buildHouseDeckForPlayerCount(playerCount: number): readonly HouseCard[] {
  if (playerCount < NIGHT_OF_THE_NINJA_CONFIG.minPlayers || playerCount > NIGHT_OF_THE_NINJA_CONFIG.maxPlayers) {
    throw new Error(`Night of the Ninja requires ${NIGHT_OF_THE_NINJA_CONFIG.minPlayers} to ${NIGHT_OF_THE_NINJA_CONFIG.maxPlayers} players.`);
  }
  const pairs = Math.floor(playerCount / 2);
  const deck: HouseCard[] = [];
  for (let rank = 1; rank <= pairs; rank++) {
    const lotus = ALL_HOUSE_CARDS.find(c => c.house === 'LOTUS' && c.rank === rank);
    const crane = ALL_HOUSE_CARDS.find(c => c.house === 'CRANE' && c.rank === rank);
    if (lotus) deck.push(lotus);
    if (crane) deck.push(crane);
  }
  if (playerCount % 2 === 1) {
    const ronin = ALL_HOUSE_CARDS.find(c => c.house === 'RONIN');
    if (ronin) deck.push(ronin);
  }
  return deck;
}

const TRICKSTER_DEFS: readonly { initiative: number; kind: TricksterKind; name: string }[] = [
  { initiative: 1, kind: 'SHAPESHIFTER', name: 'Shapeshifter' },
  { initiative: 2, kind: 'GRAVE_DIGGER', name: 'Grave Digger' },
  { initiative: 3, kind: 'TROUBLEMAKER', name: 'Troublemaker' },
  { initiative: 4, kind: 'SPIRIT_MERCHANT', name: 'Spirit Merchant' },
  { initiative: 5, kind: 'THIEF', name: 'Thief' },
  { initiative: 6, kind: 'JUDGE', name: 'Judge' }
];

function createNumberedCards(category: Exclude<NightPhaseName, 'TRICKSTER'>, label: string, prefix: string): NinjaCard[] {
  const cards: NinjaCard[] = [];
  for (let n = 1; n <= 6; n++) {
    cards.push({
      id: cardId(`${prefix}-${n}`),
      category,
      name: `${label} ${n}`,
      initiative: n
    });
  }
  return cards;
}

/**
 * Complete 33-card Ninja deck:
 * - 6 Spy (1-6)
 * - 6 Mystic (1-6)
 * - 6 Trickster (1-6)
 * - 6 Blind Assassin (1-6)
 * - 6 Shinobi (1-6)
 * - 1 Mirror Monk (react)
 * - 1 Martyr (react)
 * - 1 Mastermind (reveal)
 */
export const ALL_NINJA_CARDS: readonly NinjaCard[] = [
  ...createNumberedCards('SPY', 'Spy', 'spy'),
  ...createNumberedCards('MYSTIC', 'Mystic', 'mystic'),
  ...TRICKSTER_DEFS.map((t): NinjaCard => ({
    id: cardId(`trickster-${t.initiative}`),
    category: 'TRICKSTER',
    name: t.name,
    initiative: t.initiative,
    tricksterKind: t.kind
  })),
  ...createNumberedCards('BLIND_ASSASSIN', 'Blind Assassin', 'blind-assassin'),
  ...createNumberedCards('SHINOBI', 'Shinobi', 'shinobi'),
  {
    id: cardId('react-mirror-monk'),
    category: 'REACT',
    name: 'Mirror Monk',
    initiative: null,
    specialKind: 'MIRROR_MONK'
  },
  {
    id: cardId('react-martyr'),
    category: 'REACT',
    name: 'Martyr',
    initiative: null,
    specialKind: 'MARTYR'
  },
  {
    id: cardId('reveal-mastermind'),
    category: 'REVEAL',
    name: 'Mastermind',
    initiative: null,
    specialKind: 'MASTERMIND'
  }
];

export function getNinjaCardName(cardId: string): string {
  return ALL_NINJA_CARDS.find(card => card.id === cardId)?.name ?? cardId;
}

export type HonorTokenValue = 2 | 3 | 4;

/** Initial 35 Honor tokens: 15x 2pt, 12x 3pt, 8x 4pt. */
export function buildInitialHonorTokens(rng: IRandomProvider): readonly HonorTokenValue[] {
  const pool: HonorTokenValue[] = [
    ...Array<HonorTokenValue>(15).fill(2),
    ...Array<HonorTokenValue>(12).fill(3),
    ...Array<HonorTokenValue>(8).fill(4)
  ];
  return shuffleArray(pool, rng);
}

/** Replenishment 5-token batch (+5 extra from box) when the main stack depletes. */
export function buildExtraHonorTokenBatch(rng: IRandomProvider): readonly HonorTokenValue[] {
  const extra: HonorTokenValue[] = [2, 2, 3, 3, 4];
  return shuffleArray(extra, rng);
}
