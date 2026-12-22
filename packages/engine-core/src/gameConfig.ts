export type GameType =
  | 'monopoly'
  | 'catan'
  | 'scotland-yard'
  | 'night-of-the-ninja'
  | 'cluedo'
  | 'ticket-to-ride'
  | 'splendor';

export interface GameConfig {
  readonly id: GameType;
  readonly label: string;
  readonly minPlayers: number;
  readonly maxPlayers: number;
}

export const GAME_CONFIGS: Record<GameType, GameConfig> = {
  'monopoly': {
    id: 'monopoly',
    label: 'Monopoly',
    minPlayers: 2,
    maxPlayers: 8
  },
  'catan': {
    id: 'catan',
    label: 'Catan',
    minPlayers: 3,
    maxPlayers: 4
  },
  'scotland-yard': {
    id: 'scotland-yard',
    label: 'Scotland Yard',
    minPlayers: 3,
    maxPlayers: 6
  },
  'night-of-the-ninja': {
    id: 'night-of-the-ninja',
    label: 'Night of the Ninja',
    minPlayers: 4,
    maxPlayers: 11
  },
  'cluedo': {
    id: 'cluedo',
    label: 'Cluedo',
    minPlayers: 2,
    maxPlayers: 6
  },
  'ticket-to-ride': {
    id: 'ticket-to-ride',
    label: 'Ticket to Ride',
    minPlayers: 2,
    maxPlayers: 5
  },
  'splendor': {
    id: 'splendor',
    label: 'Splendor',
    minPlayers: 2,
    maxPlayers: 4
  }
};

export function isGameType(value: string): value is GameType {
  return Object.prototype.hasOwnProperty.call(GAME_CONFIGS, value);
}
