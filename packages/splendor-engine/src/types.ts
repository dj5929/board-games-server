import type { IGameEvent, IGameState, IPlayer, IPlayerAction, PlayerId } from '@packages/engine-core';

export type GemColor = 'DIAMOND' | 'SAPPHIRE' | 'EMERALD' | 'RUBY' | 'ONYX';
export type TokenType = GemColor | 'GOLD';
export type CardTier = 1 | 2 | 3;

export type TokenMap = Readonly<Record<TokenType, number>>;
export type GemCountMap = Readonly<Record<GemColor, number>>;
export type GemCost = Readonly<Partial<Record<GemColor, number>>>;

export interface IDevelopmentCard {
  readonly id: string;
  readonly tier: CardTier;
  readonly bonus: GemColor;
  readonly points: number;
  readonly cost: GemCost;
}

export interface IReservedCard {
  readonly card: IDevelopmentCard | null;
  readonly tier: CardTier;
  readonly isBlind: boolean;
}

export interface INobleTile {
  readonly id: string;
  readonly name: string;
  readonly points: 3;
  readonly cost: GemCost;
}

export type SplendorPhase = 'MAIN_TURN' | 'DISCARD_TOKENS' | 'SELECT_NOBLE' | 'FINISHED';

export interface ISplendorPlayer extends IPlayer {
  readonly tokens: TokenMap;
  readonly tokenCount: number;
  readonly cards: readonly IDevelopmentCard[];
  readonly bonuses: GemCountMap;
  readonly reserved: readonly IReservedCard[];
  readonly reservedCount: number;
  readonly nobles: readonly INobleTile[];
  readonly points: number;
}

export interface SplendorState extends IGameState {
  readonly status: 'LOBBY' | 'IN_PROGRESS' | 'FINISHED';
  readonly phase: SplendorPhase;
  readonly players: readonly ISplendorPlayer[];
  readonly currentPlayerIndex: number;
  readonly activePlayerId: PlayerId | null;
  readonly turnNumber: number;
  readonly bank: TokenMap;
  readonly market: Readonly<Record<CardTier, readonly (IDevelopmentCard | null)[]>>;
  readonly decks: Readonly<Record<CardTier, readonly IDevelopmentCard[]>>;
  readonly deckCounts: Readonly<Record<CardTier, number>>;
  readonly nobles: readonly INobleTile[];
  readonly eligibleNobleIds: readonly string[];
  readonly discardRequired: number;
  readonly finalRoundTriggered: boolean;
  readonly consecutivePasses: number;
  readonly winners: readonly PlayerId[];
}

export type ReserveTarget =
  | { readonly source: 'MARKET'; readonly tier: CardTier; readonly slotIndex: number }
  | { readonly source: 'DECK'; readonly tier: CardTier };

export type BuyTarget =
  | { readonly source: 'MARKET'; readonly tier: CardTier; readonly slotIndex: number }
  | { readonly source: 'RESERVED'; readonly cardId: string };

export type SplendorAction =
  | {
      readonly type: 'TAKE_TOKENS';
      readonly playerId: PlayerId;
      readonly tokens: Readonly<Partial<Record<GemColor, number>>>;
    }
  | {
      readonly type: 'RESERVE_CARD';
      readonly playerId: PlayerId;
      readonly target: ReserveTarget;
    }
  | {
      readonly type: 'BUY_CARD';
      readonly playerId: PlayerId;
      readonly target: BuyTarget;
    }
  | {
      readonly type: 'DISCARD_TOKENS';
      readonly playerId: PlayerId;
      readonly tokens: Readonly<Partial<Record<TokenType, number>>>;
    }
  | {
      readonly type: 'SELECT_NOBLE';
      readonly playerId: PlayerId;
      readonly nobleId: string;
    }
  | {
      readonly type: 'PASS_TURN';
      readonly playerId: PlayerId;
    }
  | {
      readonly type: 'FORCE_TIMEOUT_STEP';
      readonly playerId: PlayerId;
    }
  | {
      readonly type: 'RESTART_GAME';
      readonly playerId: PlayerId;
    };

export type SplendorEvent =
  | { readonly type: 'GAME_STARTED'; readonly firstPlayerId: PlayerId }
  | {
      readonly type: 'TOKENS_TAKEN';
      readonly playerId: PlayerId;
      readonly tokens: Readonly<Partial<Record<GemColor, number>>>;
    }
  | {
      readonly type: 'CARD_RESERVED';
      readonly playerId: PlayerId;
      readonly tier: CardTier;
      readonly source: 'MARKET' | 'DECK';
      readonly cardId: string | null;
      readonly gotGold: boolean;
    }
  | {
      readonly type: 'CARD_BOUGHT';
      readonly playerId: PlayerId;
      readonly cardId: string;
      readonly tier: CardTier;
      readonly points: number;
      readonly bonus: GemColor;
      readonly fromReserved: boolean;
    }
  | {
      readonly type: 'TOKENS_DISCARDED';
      readonly playerId: PlayerId;
      readonly tokens: Readonly<Partial<Record<TokenType, number>>>;
    }
  | {
      readonly type: 'NOBLE_VISITED';
      readonly playerId: PlayerId;
      readonly nobleId: string;
      readonly nobleName: string;
    }
  | { readonly type: 'TURN_PASSED'; readonly playerId: PlayerId }
  | {
      readonly type: 'FINAL_ROUND_TRIGGERED';
      readonly triggerPlayerId: PlayerId;
      readonly points: number;
    }
  | {
      readonly type: 'TURN_ENDED';
      readonly playerId: PlayerId;
      readonly nextPlayerId: PlayerId | null;
    }
  | { readonly type: 'TURN_TIMED_OUT'; readonly playerId: PlayerId }
  | {
      readonly type: 'GAME_OVER';
      readonly winners: readonly PlayerId[];
      readonly finalScores: Readonly<Record<string, number>>;
    }
  | { readonly type: 'GAME_RESTARTED'; readonly firstPlayerId: PlayerId };

export type _SplendorActionCheck = SplendorAction extends IPlayerAction ? true : never;
export type _SplendorEventCheck = SplendorEvent extends IGameEvent ? true : never;
