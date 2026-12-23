import type { IGameState, IPlayer, PlayerId } from '@packages/engine-core';
import type { CardId, HonorTokenValue, HouseCard, HouseName, NightPhaseName, NinjaCard } from './cards';

export type RoundPhase =
  | 'DRAFT_PASS_1'
  | 'DRAFT_PASS_2'
  | 'NIGHT_DECLARE'
  | 'NIGHT_RESOLVE'
  | 'REACT_WINDOW'
  | 'ROUND_SUMMARY'
  | 'FINISHED';

export interface NightOfTheNinjaPlayer extends IPlayer {
  readonly id: PlayerId;
  readonly isAlive: boolean;
  /** Null when masked by getStateForPlayer for another viewer. */
  readonly houseCard: HouseCard | null;
  /** True once publicly revealed (Troublemaker, Thief, Judge, or House Reveal). */
  readonly houseRevealed: boolean;
  /** False after being secretly swapped by Shapeshifter. */
  readonly knowsOwnHouse: boolean;
  /** Private hand (active drafted cards + private kept Grave Digger cards). */
  readonly hand: readonly NinjaCard[];
  /** Count of cards in hand, preserved when `hand` is scrubbed for opponents. */
  readonly handCount: number;
  /** Face-up Ninja cards revealed/played this round. */
  readonly revealedCards: readonly NinjaCard[];
  /** Hidden values visible only to owner (or at GAME_OVER). Null entries when masked. */
  readonly honorTokens: readonly (HonorTokenValue | null)[];
  readonly honorTokenCount: number;
}

export interface PeekedNinjaRecord {
  readonly cardIndex: number;
  readonly card: NinjaCard;
}

export interface PeekedHonorRecord {
  readonly tokenIndex: number;
  readonly value: HonorTokenValue;
}

export interface PlayerPrivateKnowledge {
  readonly knownHouses: Readonly<Record<string, HouseCard>>;
  readonly knownNinjaCards: Readonly<Record<string, readonly PeekedNinjaRecord[]>>;
  readonly knownHonorTokens: Readonly<Record<string, readonly PeekedHonorRecord[]>>;
  readonly graveDiggerOptions: readonly NinjaCard[];
}

export interface QueuedNinjaPlay {
  readonly ownerId: PlayerId;
  readonly card: NinjaCard;
}

export type ResolutionSubStep =
  | { readonly kind: 'SELECT_TARGET'; readonly card: NinjaCard; readonly actorId: PlayerId }
  | { readonly kind: 'MYSTIC_PICK'; readonly card: NinjaCard; readonly actorId: PlayerId }
  | { readonly kind: 'SHAPESHIFTER_PICK'; readonly card: NinjaCard; readonly actorId: PlayerId }
  | {
      readonly kind: 'SHAPESHIFTER_DECIDE';
      readonly card: NinjaCard;
      readonly actorId: PlayerId;
      readonly targetAId: PlayerId;
      readonly targetBId: PlayerId;
    }
  | { readonly kind: 'GRAVE_DIGGER_PICK'; readonly card: NinjaCard; readonly actorId: PlayerId; readonly options: readonly NinjaCard[] }
  | { readonly kind: 'TROUBLEMAKER_DECIDE'; readonly card: NinjaCard; readonly actorId: PlayerId; readonly targetId: PlayerId }
  | { readonly kind: 'SPIRIT_MERCHANT_PICK'; readonly card: NinjaCard; readonly actorId: PlayerId }
  | {
      readonly kind: 'SPIRIT_MERCHANT_DECIDE';
      readonly card: NinjaCard;
      readonly actorId: PlayerId;
      readonly targetId: PlayerId;
      readonly targetTokenIndex: number;
    }
  | { readonly kind: 'THIEF_STEAL'; readonly card: NinjaCard; readonly actorId: PlayerId }
  | { readonly kind: 'SHINOBI_DECIDE'; readonly card: NinjaCard; readonly actorId: PlayerId; readonly targetId: PlayerId };

export interface PendingReact {
  readonly attackerId: PlayerId;
  readonly targetId: PlayerId;
  readonly attackCard: NinjaCard;
}

export interface RoundSummary {
  readonly roundNumber: number;
  readonly winningHouse: HouseName | 'TIE' | 'NONE';
  readonly mastermindWinnerId?: PlayerId | undefined;
  readonly roninSurvived: boolean;
  readonly rewardedPlayerIds: readonly PlayerId[];
  readonly totalTie: boolean;
}

export interface NightOfTheNinjaState extends IGameState {
  readonly status: 'IN_PROGRESS' | 'FINISHED';
  readonly players: readonly NightOfTheNinjaPlayer[];
  readonly roundNumber: number;
  readonly phase: RoundPhase;
  readonly nightStep: NightPhaseName;
  /** Players who still need to submit an action in simultaneous phases. */
  readonly pendingPlayers: readonly PlayerId[];
  /** Single active actor in NIGHT_RESOLVE or REACT_WINDOW, otherwise null. */
  readonly activePlayerId: PlayerId | null;
  /** Hidden in-flight draft picks keyed by playerId (scrubbed in getStateForPlayer). */
  readonly pendingDraftPicks: Readonly<Record<string, CardId>>;
  /** Hidden in-flight night declarations keyed by playerId (scrubbed in getStateForPlayer). */
  readonly pendingNightDeclarations: Readonly<Record<string, readonly CardId[]>>;
  /** Cards discarded during Draft Pass 2 (face-down center pile). */
  readonly discardPile: readonly NinjaCard[];
  readonly discardCount: number;
  /** Shuffled Honor token stack (scrubbed in getStateForPlayer). */
  readonly honorTokenPool: readonly HonorTokenValue[];
  readonly honorTokenPoolCount: number;
  /** Sorted resolution queue for the current Night phase. */
  readonly resolutionQueue: readonly QueuedNinjaPlay[];
  readonly currentResolution: ResolutionSubStep | null;
  readonly pendingReact: PendingReact | null;
  readonly privateKnowledge: Readonly<Record<string, PlayerPrivateKnowledge>>;
  readonly lastRoundSummary: RoundSummary | null;
  readonly winners: readonly PlayerId[];
}

export type ResolveCardPayload =
  | { readonly subType: 'SELECT_TARGET'; readonly targetId: PlayerId }
  | { readonly subType: 'MYSTIC_PICK'; readonly targetId: PlayerId; readonly cardIndex?: number | undefined }
  | { readonly subType: 'SHAPESHIFTER_PICK'; readonly targetAId: PlayerId; readonly targetBId: PlayerId }
  | { readonly subType: 'SHAPESHIFTER_DECIDE'; readonly swap: boolean }
  | { readonly subType: 'GRAVE_DIGGER_PICK'; readonly cardId: CardId; readonly playImmediately: boolean }
  | { readonly subType: 'TROUBLEMAKER_DECIDE'; readonly reveal: boolean }
  | {
      readonly subType: 'SPIRIT_MERCHANT_PICK';
      readonly targetId: PlayerId;
      readonly mode: 'HOUSE' | 'HONOR_TOKEN';
      readonly tokenIndex?: number | undefined;
    }
  | { readonly subType: 'SPIRIT_MERCHANT_DECIDE'; readonly swap: boolean; readonly actorTokenIndex?: number | undefined }
  | { readonly subType: 'THIEF_STEAL'; readonly targetId: PlayerId; readonly tokenIndex: number }
  | { readonly subType: 'SHINOBI_DECIDE'; readonly kill: boolean };

export type NightOfTheNinjaAction =
  | { readonly type: 'DRAFT_PICK'; readonly playerId: PlayerId; readonly cardId: CardId }
  | { readonly type: 'DECLARE_NIGHT_CARDS'; readonly playerId: PlayerId; readonly cardIds: readonly CardId[] }
  | { readonly type: 'RESOLVE_CARD_ACTION'; readonly playerId: PlayerId; readonly payload: ResolveCardPayload }
  | { readonly type: 'PLAY_REACT'; readonly playerId: PlayerId; readonly cardId: CardId }
  | { readonly type: 'PASS_REACT'; readonly playerId: PlayerId }
  | { readonly type: 'NEXT_ROUND'; readonly playerId: PlayerId }
  | { readonly type: 'FORCE_TIMEOUT_STEP'; readonly playerId: PlayerId }
  | { readonly type: 'RESTART_GAME'; readonly playerId: PlayerId };

export type HonorTokenGainSource = 'WINNING_HOUSE' | 'TIE' | 'RONIN_SURVIVED' | 'MARTYR';

export type CardSkipReason =
  | 'OWNER_DEAD'
  | 'NO_LIVING_TARGETS'
  | 'EMPTY_DISCARD_PILE'
  | 'NO_HONOR_TOKEN_LEADER';

export type NightOfTheNinjaEvent =
  | { readonly type: 'ROUND_STARTED'; readonly roundNumber: number }
  | { readonly type: 'DRAFT_PASS_COMPLETED'; readonly passNumber: 1 | 2 }
  | { readonly type: 'NIGHT_PHASE_STARTED'; readonly nightStep: NightPhaseName }
  | { readonly type: 'CARDS_REVEALED'; readonly nightStep: NightPhaseName; readonly plays: readonly QueuedNinjaPlay[] }
  | { readonly type: 'HOUSE_REVEALED'; readonly playerId: PlayerId; readonly houseCard: HouseCard }
  | { readonly type: 'HOUSES_SWAPPED' }
  | {
      readonly type: 'HONOR_TOKEN_GAINED';
      readonly playerId: PlayerId;
      readonly source: HonorTokenGainSource;
      readonly house?: HouseName | undefined;
      readonly roundNumber?: number | undefined;
    }
  | { readonly type: 'HONOR_TOKEN_STOLEN'; readonly thiefId: PlayerId; readonly victimId: PlayerId }
  | { readonly type: 'HONOR_TOKENS_SWAPPED'; readonly playerAId: PlayerId; readonly playerBId: PlayerId }
  | { readonly type: 'PLAYER_TARGETED'; readonly attackerId: PlayerId; readonly targetId: PlayerId; readonly cardId: CardId }
  | { readonly type: 'REACT_PLAYED'; readonly playerId: PlayerId; readonly cardId: CardId }
  | { readonly type: 'PLAYER_KILLED'; readonly playerId: PlayerId; readonly byPlayerId: PlayerId; readonly cardId: CardId }
  | { readonly type: 'CARD_SKIPPED'; readonly ownerId: PlayerId; readonly cardId: CardId; readonly skipReason: CardSkipReason }
  | { readonly type: 'ROUND_ENDED'; readonly summary: RoundSummary }
  | { readonly type: 'TURN_TIMED_OUT'; readonly playerId: PlayerId }
  | { readonly type: 'GAME_RESTARTED' }
  | { readonly type: 'GAME_OVER'; readonly winners: readonly PlayerId[]; readonly scores: Readonly<Record<string, number>> };
