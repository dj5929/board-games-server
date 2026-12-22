import type { IGameEvent, IGameState, IPlayer, IPlayerAction, PlayerId } from '@packages/engine-core';

export type PlayerTrainColor = 'BLUE' | 'RED' | 'GREEN' | 'YELLOW' | 'BLACK';

export type TrainColor =
  | 'PURPLE'
  | 'WHITE'
  | 'BLUE'
  | 'YELLOW'
  | 'ORANGE'
  | 'BLACK'
  | 'RED'
  | 'GREEN';

export type TrainCardType = TrainColor | 'LOCOMOTIVE';
export type RouteColor = TrainColor | 'GRAY';

export type CityId =
  | 'ATLANTA'
  | 'BOSTON'
  | 'CALGARY'
  | 'CHARLESTON'
  | 'CHICAGO'
  | 'DALLAS'
  | 'DENVER'
  | 'DULUTH'
  | 'EL_PASO'
  | 'HELENA'
  | 'HOUSTON'
  | 'KANSAS_CITY'
  | 'LAS_VEGAS'
  | 'LITTLE_ROCK'
  | 'LOS_ANGELES'
  | 'MIAMI'
  | 'MONTREAL'
  | 'NASHVILLE'
  | 'NEW_ORLEANS'
  | 'NEW_YORK'
  | 'OKLAHOMA_CITY'
  | 'OMAHA'
  | 'PHOENIX'
  | 'PITTSBURGH'
  | 'PORTLAND'
  | 'RALEIGH'
  | 'SAINT_LOUIS'
  | 'SALT_LAKE_CITY'
  | 'SAN_FRANCISCO'
  | 'SANTA_FE'
  | 'SAULT_ST_MARIE'
  | 'SEATTLE'
  | 'TORONTO'
  | 'VANCOUVER'
  | 'WASHINGTON'
  | 'WINNIPEG';

export interface ICity {
  readonly id: CityId;
  readonly name: string;
  /** Normalized map X coordinate (0..1000 SVG space). */
  readonly x: number;
  /** Normalized map Y coordinate (0..660 SVG space, top-down). */
  readonly y: number;
}

export type RouteLength = 1 | 2 | 3 | 4 | 5 | 6;

export interface IRoute {
  readonly id: string;
  readonly cityA: CityId;
  readonly cityB: CityId;
  readonly length: RouteLength;
  readonly color: RouteColor;
  readonly doublePartnerId: string | null;
}

export interface IDestinationTicket {
  readonly id: string;
  readonly cityA: CityId;
  readonly cityB: CityId;
  readonly points: number;
}

export type TtrPhase = 'INITIAL_TICKETS' | 'MAIN_TURN' | 'FINISHED';
export type TtrTurnSubPhase = 'TURN_START' | 'DRAW_CARDS' | 'DRAW_TICKETS';

export type TrainHand = Readonly<Record<TrainCardType, number>>;

export interface ITtrPlayer extends IPlayer {
  readonly color: PlayerTrainColor;
  readonly remainingTrains: number;
  readonly score: number;
  readonly routeScore: number;
  readonly ticketScore: number;
  readonly longestPathBonus: number;
  readonly longestPathLength: number;
  readonly hasLongestPath: boolean;
  readonly completedTicketCount: number;
  readonly hand: TrainHand;
  readonly handCount: number;
  readonly tickets: readonly IDestinationTicket[];
  readonly ticketCount: number;
  readonly pendingTickets: readonly IDestinationTicket[];
  readonly pendingTicketCount: number;
  readonly completedTicketIds: readonly string[];
}

export interface TicketToRideState extends IGameState {
  readonly status: 'IN_PROGRESS' | 'FINISHED';
  readonly phase: TtrPhase;
  readonly turnSubPhase: TtrTurnSubPhase;
  readonly turnNumber: number;
  readonly players: readonly ITtrPlayer[];
  readonly currentPlayerIndex: number;
  readonly activePlayerId: PlayerId | null;
  readonly pendingPlayers: readonly PlayerId[];
  readonly claimedRoutes: Readonly<Record<string, PlayerId>>;
  readonly faceUpCards: readonly (TrainCardType | null)[];
  readonly trainDeck: readonly TrainCardType[];
  readonly trainDeckCount: number;
  readonly trainDiscardPile: readonly TrainCardType[];
  readonly trainDiscardCount: number;
  readonly destinationDeck: readonly IDestinationTicket[];
  readonly destinationDeckCount: number;
  readonly drawsRemaining: number;
  readonly finalRoundTriggerPlayerId: PlayerId | null;
  readonly finalTurnsRemaining: number;
  readonly longestPathPlayerIds: readonly PlayerId[];
  readonly winners: readonly PlayerId[];
}

export type DrawTrainCardSource = 'DECK' | number;

export type TicketToRideAction =
  | (IPlayerAction & { readonly type: 'KEEP_TICKETS'; readonly ticketIds: readonly string[] })
  | (IPlayerAction & { readonly type: 'DRAW_TRAIN_CARD'; readonly source: DrawTrainCardSource })
  | (IPlayerAction & {
      readonly type: 'CLAIM_ROUTE';
      readonly routeId: string;
      readonly cardColor: TrainColor;
      readonly locomotives: number;
    })
  | (IPlayerAction & { readonly type: 'DRAW_TICKETS' })
  | (IPlayerAction & { readonly type: 'PASS_TURN' })
  | (IPlayerAction & { readonly type: 'FORCE_TIMEOUT_STEP' })
  | (IPlayerAction & { readonly type: 'RESTART_GAME' });

export type TicketToRideEvent =
  | (IGameEvent & {
      readonly type: 'GAME_STARTED';
      readonly firstPlayerId: PlayerId;
      readonly playerCount: number;
    })
  | (IGameEvent & {
      readonly type: 'INITIAL_TICKETS_KEPT';
      readonly playerId: PlayerId;
      readonly keptCount: number;
    })
  | (IGameEvent & {
      readonly type: 'TRAIN_CARD_DRAWN';
      readonly playerId: PlayerId;
      readonly source: DrawTrainCardSource;
      readonly card: TrainCardType | 'HIDDEN';
    })
  | (IGameEvent & {
      readonly type: 'FACE_UP_WIPED';
      readonly reason: 'THREE_LOCOMOTIVES';
    })
  | (IGameEvent & {
      readonly type: 'TRAIN_DECK_RESHUFFLED';
      readonly count: number;
    })
  | (IGameEvent & {
      readonly type: 'ROUTE_CLAIMED';
      readonly playerId: PlayerId;
      readonly routeId: string;
      readonly cityA: CityId;
      readonly cityB: CityId;
      readonly length: RouteLength;
      readonly points: number;
      readonly cardColor: TrainColor;
      readonly locomotives: number;
    })
  | (IGameEvent & {
      readonly type: 'TICKETS_DRAWN';
      readonly playerId: PlayerId;
      readonly count: number;
    })
  | (IGameEvent & {
      readonly type: 'TICKETS_KEPT';
      readonly playerId: PlayerId;
      readonly keptCount: number;
    })
  | (IGameEvent & {
      readonly type: 'TURN_PASSED';
      readonly playerId: PlayerId;
    })
  | (IGameEvent & {
      readonly type: 'FINAL_ROUND_TRIGGERED';
      readonly triggerPlayerId: PlayerId;
      readonly remainingTrains: number;
    })
  | (IGameEvent & {
      readonly type: 'TURN_ENDED';
      readonly playerId: PlayerId;
      readonly nextPlayerId: PlayerId | null;
    })
  | (IGameEvent & {
      readonly type: 'TURN_TIMED_OUT';
      readonly playerId: PlayerId;
    })
  | (IGameEvent & {
      readonly type: 'GAME_OVER';
      readonly winners: readonly PlayerId[];
      readonly longestPathPlayerIds: readonly PlayerId[];
      readonly longestPathLength: number;
    })
  | (IGameEvent & { readonly type: 'GAME_RESTARTED' });
