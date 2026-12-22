import { shuffleArray, type IRandomProvider } from '@packages/engine-core';

export const SUSPECT_IDS = [
  'PLUM',
  'WHITE',
  'SCARLET',
  'GREEN',
  'MUSTARD',
  'PEACOCK'
] as const;

export type SuspectId = (typeof SUSPECT_IDS)[number];

export const WEAPON_IDS = [
  'ROPE',
  'DAGGER',
  'WRENCH',
  'PISTOL',
  'CANDLESTICK',
  'LEAD_PIPE'
] as const;

export type WeaponId = (typeof WEAPON_IDS)[number];

export const ROOM_IDS = [
  'COURTYARD',
  'GAME_ROOM',
  'STUDY',
  'DINING_ROOM',
  'GARAGE',
  'LIVING_ROOM',
  'KITCHEN',
  'BEDROOM',
  'BATHROOM'
] as const;

export type RoomId = (typeof ROOM_IDS)[number];

export type BoardSpaceId = RoomId | 'CENTER';
export type ClueCardCategory = 'SUSPECT' | 'WEAPON' | 'ROOM';
export type ClueCardId = SuspectId | WeaponId | RoomId;

export interface ClueCard {
  readonly id: ClueCardId;
  readonly category: ClueCardCategory;
  readonly name: string;
}

export const SUSPECT_INFO: Readonly<Record<SuspectId, { readonly name: string; readonly color: string; readonly short: string }>> = {
  PLUM: { name: 'Professor Plum', color: '#7c3aed', short: 'PL' },
  WHITE: { name: 'Mrs. White', color: '#e2e8f0', short: 'WH' },
  SCARLET: { name: 'Miss Scarlet', color: '#dc2626', short: 'SC' },
  GREEN: { name: 'Mr. Green', color: '#16a34a', short: 'GR' },
  MUSTARD: { name: 'Colonel Mustard', color: '#eab308', short: 'MU' },
  PEACOCK: { name: 'Mrs. Peacock', color: '#2563eb', short: 'PE' }
};

export const WEAPON_INFO: Readonly<Record<WeaponId, { readonly name: string; readonly icon: string }>> = {
  ROPE: { name: 'Rope', icon: '🪢' },
  DAGGER: { name: 'Dagger', icon: '🗡️' },
  WRENCH: { name: 'Wrench', icon: '🔧' },
  PISTOL: { name: 'Pistol', icon: '🔫' },
  CANDLESTICK: { name: 'Candlestick', icon: '🕯️' },
  LEAD_PIPE: { name: 'Lead Pipe', icon: '🔩' }
};

export const ROOM_NAMES: Readonly<Record<BoardSpaceId, string>> = {
  COURTYARD: 'Courtyard',
  GAME_ROOM: 'Game Room',
  STUDY: 'Study',
  DINING_ROOM: 'Dining Room',
  GARAGE: 'Garage',
  LIVING_ROOM: 'Living Room',
  KITCHEN: 'Kitchen',
  BEDROOM: 'Bedroom',
  BATHROOM: 'Bathroom',
  CENTER: 'Clue Center'
};

export const SUSPECT_CARDS: readonly ClueCard[] = SUSPECT_IDS.map(id => ({
  id,
  category: 'SUSPECT',
  name: SUSPECT_INFO[id].name
}));

export const WEAPON_CARDS: readonly ClueCard[] = WEAPON_IDS.map(id => ({
  id,
  category: 'WEAPON',
  name: WEAPON_INFO[id].name
}));

export const ROOM_CARDS: readonly ClueCard[] = ROOM_IDS.map(id => ({
  id,
  category: 'ROOM',
  name: ROOM_NAMES[id]
}));

export const ALL_CLUE_CARDS: readonly ClueCard[] = [
  ...SUSPECT_CARDS,
  ...WEAPON_CARDS,
  ...ROOM_CARDS
];

export const CLUE_CARD_MAP: Readonly<Record<ClueCardId, ClueCard>> = Object.fromEntries(
  ALL_CLUE_CARDS.map(card => [card.id, card])
) as Readonly<Record<ClueCardId, ClueCard>>;

export function isSuspectId(value: string): value is SuspectId {
  return (SUSPECT_IDS as readonly string[]).includes(value);
}

export function isWeaponId(value: string): value is WeaponId {
  return (WEAPON_IDS as readonly string[]).includes(value);
}

export function isRoomId(value: string): value is RoomId {
  return (ROOM_IDS as readonly string[]).includes(value);
}

export function isBoardSpaceId(value: string): value is BoardSpaceId {
  return value === 'CENTER' || isRoomId(value);
}

export type RedBonusCardType =
  | 'MOVE_ANYWHERE'
  | 'ADD_SIX'
  | 'EXTRA_TURN'
  | 'BONUS_QUESTION'
  | 'REVEAL_CARD'
  | 'SNEAKY_PEEK';

export interface RedBonusCard {
  readonly id: string;
  readonly type: RedBonusCardType;
  readonly title: string;
  readonly description: string;
}

const RED_BONUS_TEMPLATE: readonly { type: RedBonusCardType; count: number; title: string; description: string }[] = [
  {
    type: 'MOVE_ANYWHERE',
    count: 3,
    title: 'Move Anywhere',
    description: 'Play immediately. Move your character token to any room or the Center.'
  },
  {
    type: 'ADD_SIX',
    count: 2,
    title: 'Add 6 to Roll',
    description: 'Play immediately. Move up to 6 additional spaces this turn.'
  },
  {
    type: 'EXTRA_TURN',
    count: 2,
    title: 'Take Another Turn',
    description: 'Play immediately. Take another full turn right after this one.'
  },
  {
    type: 'BONUS_QUESTION',
    count: 2,
    title: 'Bonus Question',
    description: 'Play immediately. Ask a Clue question about any suspect, weapon, and room.'
  },
  {
    type: 'REVEAL_CARD',
    count: 2,
    title: 'Make Someone Reveal',
    description: 'Play immediately. Choose a player who must secretly show you one of their cards.'
  },
  {
    type: 'SNEAKY_PEEK',
    count: 2,
    title: 'Take a Sneaky Peek',
    description: 'Play immediately. Secretly inspect one card from another player’s hand.'
  }
];

/** Builds and shuffles the 13 Red Bonus cards from the Hasbro 2011 ruleset. */
export function buildRedBonusDeck(rng: IRandomProvider): RedBonusCard[] {
  const cards: RedBonusCard[] = [];
  let seq = 1;
  for (const spec of RED_BONUS_TEMPLATE) {
    for (let i = 0; i < spec.count; i++) {
      cards.push({
        id: `bonus-${seq++}-${spec.type}`,
        type: spec.type,
        title: spec.title,
        description: spec.description
      });
    }
  }
  return shuffleArray(cards, rng);
}
