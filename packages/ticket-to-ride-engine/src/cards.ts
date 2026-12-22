import type {
  IDestinationTicket,
  PlayerTrainColor,
  RouteLength,
  TrainCardType,
  TrainColor,
  TrainHand
} from './types';

export const PLAYER_TRAIN_COLORS: readonly PlayerTrainColor[] = [
  'BLUE',
  'RED',
  'GREEN',
  'YELLOW',
  'BLACK'
];

export const INITIAL_TRAINS_PER_PLAYER = 45;
export const FINAL_ROUND_TRAIN_THRESHOLD = 2;
export const INITIAL_TRAIN_HAND_SIZE = 4;
export const FACE_UP_SLOT_COUNT = 5;
export const FACE_UP_LOCOMOTIVE_WIPE_THRESHOLD = 3;
export const INITIAL_TICKET_DEAL_COUNT = 3;
export const INITIAL_TICKET_MIN_KEEP = 2;
export const TURN_TICKET_DEAL_COUNT = 3;
export const TURN_TICKET_MIN_KEEP = 1;
export const LONGEST_PATH_BONUS_POINTS = 10;

export const TRAIN_COLORS: readonly TrainColor[] = [
  'PURPLE',
  'WHITE',
  'BLUE',
  'YELLOW',
  'ORANGE',
  'BLACK',
  'RED',
  'GREEN'
];

export const TRAIN_CARD_TYPES: readonly TrainCardType[] = [...TRAIN_COLORS, 'LOCOMOTIVE'];

export const TRAIN_COLOR_INFO: Readonly<
  Record<TrainCardType | 'GRAY', { readonly name: string; readonly hex: string; readonly textHex: string }>
> = {
  PURPLE: { name: 'Purple (Box)', hex: '#a855f7', textHex: '#ffffff' },
  WHITE: { name: 'White (Passenger)', hex: '#f8fafc', textHex: '#0f172a' },
  BLUE: { name: 'Blue (Tanker)', hex: '#3b82f6', textHex: '#ffffff' },
  YELLOW: { name: 'Yellow (Reefer)', hex: '#eab308', textHex: '#0f172a' },
  ORANGE: { name: 'Orange (Freight)', hex: '#f97316', textHex: '#ffffff' },
  BLACK: { name: 'Black (Hopper)', hex: '#1e293b', textHex: '#ffffff' },
  RED: { name: 'Red (Coal)', hex: '#ef4444', textHex: '#ffffff' },
  GREEN: { name: 'Green (Caboose)', hex: '#22c55e', textHex: '#ffffff' },
  LOCOMOTIVE: { name: 'Locomotive (Wild)', hex: '#ec4899', textHex: '#ffffff' },
  GRAY: { name: 'Gray (Any Color)', hex: '#64748b', textHex: '#ffffff' }
};

export const ROUTE_SCORE_TABLE: Readonly<Record<RouteLength, number>> = {
  1: 1,
  2: 2,
  3: 4,
  4: 7,
  5: 10,
  6: 15
};

/** 12 of each regular color (96) + 14 Locomotives = 110 Train Car cards. */
export function buildTrainCarDeck(): TrainCardType[] {
  const deck: TrainCardType[] = [];
  for (const color of TRAIN_COLORS) {
    for (let i = 0; i < 12; i++) {
      deck.push(color);
    }
  }
  for (let i = 0; i < 14; i++) {
    deck.push('LOCOMOTIVE');
  }
  return deck;
}

export function createEmptyHand(): Record<TrainCardType, number> {
  return {
    PURPLE: 0,
    WHITE: 0,
    BLUE: 0,
    YELLOW: 0,
    ORANGE: 0,
    BLACK: 0,
    RED: 0,
    GREEN: 0,
    LOCOMOTIVE: 0
  };
}

export function countHandCards(hand: TrainHand): number {
  let total = 0;
  for (const type of TRAIN_CARD_TYPES) {
    total += hand[type];
  }
  return total;
}

/** Official 30 Destination Ticket cards (USA 2015 ruleset). */
export const DESTINATION_TICKETS: readonly IDestinationTicket[] = [
  { id: 'DEN_ELP', cityA: 'DENVER', cityB: 'EL_PASO', points: 4 },
  { id: 'KC_HOU', cityA: 'KANSAS_CITY', cityB: 'HOUSTON', points: 5 },
  { id: 'NYC_ATL', cityA: 'NEW_YORK', cityB: 'ATLANTA', points: 6 },
  { id: 'CAL_SLC', cityA: 'CALGARY', cityB: 'SALT_LAKE_CITY', points: 7 },
  { id: 'CHI_NO', cityA: 'CHICAGO', cityB: 'NEW_ORLEANS', points: 7 },
  { id: 'DUL_HOU', cityA: 'DULUTH', cityB: 'HOUSTON', points: 8 },
  { id: 'HEL_LA', cityA: 'HELENA', cityB: 'LOS_ANGELES', points: 8 },
  { id: 'SSM_NAS', cityA: 'SAULT_ST_MARIE', cityB: 'NASHVILLE', points: 8 },
  { id: 'CHI_SFE', cityA: 'CHICAGO', cityB: 'SANTA_FE', points: 9 },
  { id: 'MTL_ATL', cityA: 'MONTREAL', cityB: 'ATLANTA', points: 9 },
  { id: 'SSM_OKC', cityA: 'SAULT_ST_MARIE', cityB: 'OKLAHOMA_CITY', points: 9 },
  { id: 'SEA_LA', cityA: 'SEATTLE', cityB: 'LOS_ANGELES', points: 9 },
  { id: 'DUL_ELP', cityA: 'DULUTH', cityB: 'EL_PASO', points: 10 },
  { id: 'TOR_MIA', cityA: 'TORONTO', cityB: 'MIAMI', points: 10 },
  { id: 'DAL_NYC', cityA: 'DALLAS', cityB: 'NEW_YORK', points: 11 },
  { id: 'DEN_PIT', cityA: 'DENVER', cityB: 'PITTSBURGH', points: 11 },
  { id: 'POR_PHX', cityA: 'PORTLAND', cityB: 'PHOENIX', points: 11 },
  { id: 'WIN_LR', cityA: 'WINNIPEG', cityB: 'LITTLE_ROCK', points: 11 },
  { id: 'BOS_MIA', cityA: 'BOSTON', cityB: 'MIAMI', points: 12 },
  { id: 'WIN_HOU', cityA: 'WINNIPEG', cityB: 'HOUSTON', points: 12 },
  { id: 'CAL_PHX', cityA: 'CALGARY', cityB: 'PHOENIX', points: 13 },
  { id: 'MTL_NO', cityA: 'MONTREAL', cityB: 'NEW_ORLEANS', points: 13 },
  { id: 'VAN_SFE', cityA: 'VANCOUVER', cityB: 'SANTA_FE', points: 13 },
  { id: 'LA_CHI', cityA: 'LOS_ANGELES', cityB: 'CHICAGO', points: 16 },
  { id: 'POR_NAS', cityA: 'PORTLAND', cityB: 'NASHVILLE', points: 17 },
  { id: 'SF_ATL', cityA: 'SAN_FRANCISCO', cityB: 'ATLANTA', points: 17 },
  { id: 'LA_MIA', cityA: 'LOS_ANGELES', cityB: 'MIAMI', points: 20 },
  { id: 'VAN_MTL', cityA: 'VANCOUVER', cityB: 'MONTREAL', points: 20 },
  { id: 'LA_NYC', cityA: 'LOS_ANGELES', cityB: 'NEW_YORK', points: 21 },
  { id: 'SEA_NYC', cityA: 'SEATTLE', cityB: 'NEW_YORK', points: 22 }
];

export const DESTINATION_TICKET_MAP: Readonly<Record<string, IDestinationTicket>> = Object.fromEntries(
  DESTINATION_TICKETS.map(t => [t.id, t])
);

export function isTrainColor(value: string): value is TrainColor {
  return (TRAIN_COLORS as readonly string[]).includes(value);
}

export function isTrainCardType(value: string): value is TrainCardType {
  return (TRAIN_CARD_TYPES as readonly string[]).includes(value);
}
