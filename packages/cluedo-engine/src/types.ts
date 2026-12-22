import type { IGameEvent, IGameState, IPlayer, IPlayerAction, PlayerId } from '@packages/engine-core';
import type {
  BoardSpaceId,
  ClueCardId,
  RedBonusCard,
  RoomId,
  SuspectId,
  WeaponId
} from './cards';

export interface Coord {
  readonly row: number;
  readonly col: number;
}

export type CluedoPhase =
  | 'TURN_START'
  | 'MOVE'
  | 'SUGGEST'
  | 'DISPROVE'
  | 'TWO_PLAYER_PEEK'
  | 'BONUS_MOVE_ANYWHERE'
  | 'BONUS_REVEAL_TARGET'
  | 'REVEAL_CARD_PICK'
  | 'BONUS_PEEK'
  | 'CENTER_DECISION'
  | 'TURN_END'
  | 'FINISHED';

export interface CaseFile {
  readonly suspect: SuspectId;
  readonly weapon: WeaponId;
  readonly room: RoomId;
}

export interface TokenLocation {
  readonly room: BoardSpaceId | null;
  readonly coord: Coord | null;
}

export interface CluedoPlayer extends IPlayer {
  readonly suspect: SuspectId;
  readonly hand: readonly ClueCardId[];
  readonly handCount: number;
  readonly eliminated: boolean;
  readonly movedBySuggestion: boolean;
}

export interface SeenClueRecord {
  readonly cardId: ClueCardId;
  readonly source: 'DISPROVE' | 'MYSTERY_SIDE' | 'BONUS_REVEAL' | 'BONUS_PEEK';
  readonly fromPlayerId?: PlayerId;
  readonly slotIndex?: number;
  readonly turn: number;
}

export interface CluedoPrivateKnowledge {
  readonly seenCards: readonly SeenClueRecord[];
  readonly unansweredSuggestions: readonly CaseFile[];
}

export interface PendingSuggestion {
  readonly suggesterId: PlayerId;
  readonly suspect: SuspectId;
  readonly weapon: WeaponId;
  readonly room: RoomId;
  readonly checkOrder: readonly PlayerId[];
  readonly currentResponderIndex: number;
  readonly shownByPlayerId: PlayerId | null;
}

export type MoveDestination =
  | { readonly kind: 'ROOM'; readonly roomId: RoomId }
  | { readonly kind: 'CENTER' }
  | { readonly kind: 'BONUS'; readonly coord: Coord }
  | { readonly kind: 'CORRIDOR'; readonly coord: Coord };

export interface CluedoState extends IGameState {
  readonly status: 'IN_PROGRESS' | 'FINISHED';
  readonly phase: CluedoPhase;
  readonly turnNumber: number;
  readonly players: readonly CluedoPlayer[];
  readonly currentPlayerIndex: number;
  readonly activePlayerId: PlayerId | null;
  readonly activeResponderId: PlayerId | null;
  readonly suspectLocations: Readonly<Record<SuspectId, TokenLocation>>;
  readonly weaponLocations: Readonly<Record<WeaponId, BoardSpaceId>>;
  readonly caseFile: CaseFile | null;
  readonly faceupLeftoverCards: readonly ClueCardId[];
  readonly twoPlayerSideCards: readonly (ClueCardId | null)[];
  readonly useRedBonusCards: boolean;
  readonly redBonusDeck: readonly RedBonusCard[];
  readonly redBonusDeckCount: number;
  readonly redBonusDiscard: readonly RedBonusCard[];
  readonly lastDrawnBonusCard: RedBonusCard | null;
  readonly lastDiceRoll: readonly [number, number] | null;
  readonly remainingSteps: number;
  readonly lastBonusCoord: Coord | null;
  readonly bonusQuestionActive: boolean;
  readonly extraTurnPending: boolean;
  readonly pendingSuggestion: PendingSuggestion | null;
  readonly privateKnowledge: Readonly<Record<string, CluedoPrivateKnowledge>>;
  readonly winners: readonly PlayerId[];
  readonly unsolved: boolean;
}

export type CluedoAction =
  | (IPlayerAction & { readonly type: 'ROLL_DICE' })
  | (IPlayerAction & { readonly type: 'USE_PASSAGE'; readonly targetRoom: RoomId })
  | (IPlayerAction & { readonly type: 'STAY_AND_SUGGEST' })
  | (IPlayerAction & { readonly type: 'MOVE'; readonly destination: MoveDestination })
  | (IPlayerAction & {
      readonly type: 'MAKE_SUGGESTION';
      readonly suspect: SuspectId;
      readonly weapon: WeaponId;
      readonly room: RoomId;
    })
  | (IPlayerAction & { readonly type: 'SHOW_CARD'; readonly cardId: ClueCardId })
  | (IPlayerAction & { readonly type: 'PEEK_MYSTERY_CARD'; readonly slotIndex: number })
  | (IPlayerAction & { readonly type: 'RESOLVE_BONUS_MOVE_ANYWHERE'; readonly targetSpace: BoardSpaceId })
  | (IPlayerAction & { readonly type: 'RESOLVE_BONUS_TARGET'; readonly targetPlayerId: PlayerId })
  | (IPlayerAction & {
      readonly type: 'RESOLVE_BONUS_PEEK';
      readonly targetPlayerId: PlayerId;
      readonly cardIndex: number;
    })
  | (IPlayerAction & {
      readonly type: 'MAKE_ACCUSATION';
      readonly suspect: SuspectId;
      readonly weapon: WeaponId;
      readonly room: RoomId;
    })
  | (IPlayerAction & { readonly type: 'END_TURN' })
  | (IPlayerAction & { readonly type: 'FORCE_TIMEOUT_STEP' })
  | (IPlayerAction & { readonly type: 'RESTART_GAME'; readonly useRedBonusCards?: boolean });

export type CluedoEvent =
  | (IGameEvent & { readonly type: 'GAME_STARTED'; readonly firstPlayerId: PlayerId; readonly useRedBonusCards: boolean })
  | (IGameEvent & { readonly type: 'DICE_ROLLED'; readonly playerId: PlayerId; readonly dice: readonly [number, number] })
  | (IGameEvent & {
      readonly type: 'PLAYER_MOVED';
      readonly playerId: PlayerId;
      readonly suspect: SuspectId;
      readonly destination: MoveDestination | { readonly kind: 'PASSAGE'; readonly roomId: RoomId };
    })
  | (IGameEvent & {
      readonly type: 'BONUS_CARD_DRAWN';
      readonly playerId: PlayerId;
      readonly card: RedBonusCard;
    })
  | (IGameEvent & {
      readonly type: 'SUGGESTION_MADE';
      readonly playerId: PlayerId;
      readonly suspect: SuspectId;
      readonly weapon: WeaponId;
      readonly room: RoomId;
      readonly isBonusQuestion: boolean;
    })
  | (IGameEvent & { readonly type: 'SUGGESTION_PASSED'; readonly playerId: PlayerId })
  | (IGameEvent & { readonly type: 'CARD_SHOWN'; readonly byPlayerId: PlayerId; readonly toPlayerId: PlayerId })
  | (IGameEvent & { readonly type: 'SUGGESTION_UNANSWERED'; readonly playerId: PlayerId })
  | (IGameEvent & { readonly type: 'MYSTERY_CARD_PEEKED'; readonly playerId: PlayerId; readonly slotIndex: number })
  | (IGameEvent & { readonly type: 'BONUS_CARD_PEEKED'; readonly playerId: PlayerId; readonly targetPlayerId: PlayerId })
  | (IGameEvent & { readonly type: 'ACCUSATION_RESULT'; readonly playerId: PlayerId; readonly correct: boolean })
  | (IGameEvent & { readonly type: 'TURN_ENDED'; readonly playerId: PlayerId; readonly nextPlayerId: PlayerId | null })
  | (IGameEvent & { readonly type: 'TURN_TIMED_OUT'; readonly playerId: PlayerId })
  | (IGameEvent & { readonly type: 'GAME_RESTARTED' })
  | (IGameEvent & { readonly type: 'GAME_OVER'; readonly winners: readonly PlayerId[]; readonly unsolved: boolean });
