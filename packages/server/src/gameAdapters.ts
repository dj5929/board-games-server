import type { IGameState, IPlayerAction } from '@packages/engine-core';

export interface GenericRoomState extends IGameState {
  activePlayerId?: string | null;
  activeResponderId?: string | null;
  currentPlayerIndex?: number;
  status: 'LOBBY' | 'IN_PROGRESS' | 'FINISHED';
  phase?: string;
  turnPhase?: string;
  pendingDiscards?: Readonly<Record<string, number>>;
  activeTrade?: { toPlayerId?: string } | null;
  pendingPlayers?: readonly string[];
}

/** Action types that the server's timers/forfeit logic may dispatch on a
 *  player's behalf. They are rejected when submitted by an inbound client
 *  socket (Rule 7/8 server authority); internal callers (bot controller,
 *  timeout timer, disconnect forfeit) dispatch them directly. */
export const SYSTEM_ACTION_TYPES: ReadonlySet<string> = new Set([
  'FORCE_END_TURN',
  'FORCE_SUBPHASE_STEP',
  'FORCE_TIMEOUT_STEP',
  'SKIP_TURN',
]);

export function isSystemAction(action: unknown): boolean {
  return Boolean(
    action &&
    typeof action === 'object' &&
    typeof (action as { type?: unknown }).type === 'string' &&
    SYSTEM_ACTION_TYPES.has((action as { type: string }).type)
  );
}

export interface TimeoutStepTarget {
  playerId: string;
  action: IPlayerAction;
}

/**
 * Resolve the active/blocking player ids and forced timeout action for a room's
 * current state. Shared by `Room.checkTurnTimeout` (per-turn timer) and
 * `RoomManager.startCleanup` (5-minute disconnect forfeit) so game-specific
 * phase/action routing lives in one place.
 */
export function resolveTimeoutTargets(
  gameType: string,
  state: GenericRoomState | undefined | null
): TimeoutStepTarget[] {
  if (!state || (state.status && state.status !== 'IN_PROGRESS')) {
    return [];
  }

  if (gameType === 'cluedo') {
    const target = state.activeResponderId ?? state.activePlayerId;
    return target
      ? [{ playerId: target, action: { type: 'FORCE_TIMEOUT_STEP', playerId: target } as IPlayerAction }]
      : [];
  }

  if (gameType === 'night-of-the-ninja' || gameType === 'ticket-to-ride' || gameType === 'splendor') {
    const targets =
      state.pendingPlayers && state.pendingPlayers.length > 0
        ? state.pendingPlayers
        : state.activePlayerId
          ? [state.activePlayerId]
          : [];
    return targets.map(pid => ({
      playerId: pid,
      action: { type: 'FORCE_TIMEOUT_STEP', playerId: pid } as IPlayerAction,
    }));
  }

  if (gameType === 'catan' && state.turnPhase === 'DISCARD_PHASE') {
    return Object.keys(state.pendingDiscards ?? {}).map(discarderId => ({
      playerId: discarderId,
      action: { type: 'FORCE_SUBPHASE_STEP', playerId: discarderId } as IPlayerAction,
    }));
  }

  const activeId =
    state.activePlayerId ??
    (state.players && state.players[state.currentPlayerIndex || 0]?.id);
  if (!activeId) {
    return [];
  }

  if (gameType === 'scotland-yard') {
    return [{ playerId: activeId, action: { type: 'SKIP_TURN', playerId: activeId } as IPlayerAction }];
  }

  if (gameType === 'catan' && state.turnPhase && state.turnPhase !== 'MAIN_TURN') {
    return [{ playerId: activeId, action: { type: 'FORCE_SUBPHASE_STEP', playerId: activeId } as IPlayerAction }];
  }

  if (gameType === 'monopoly' || gameType === 'catan') {
    return [{ playerId: activeId, action: { type: 'FORCE_END_TURN', playerId: activeId } as IPlayerAction }];
  }

  return [];
}

/**
 * Determine which seats currently owe an action in `state`. Used by
 * `BotController` to identify bot actors across turn-based, simultaneous,
 * discard, and incoming-trade phases.
 */
export function resolveBotCandidates(
  state: GenericRoomState,
  isBot: (playerId: string) => boolean
): string[] {
  const tradeRecipient = state.activeTrade?.toPlayerId;
  if (tradeRecipient && isBot(tradeRecipient)) {
    return [tradeRecipient];
  }

  if (state.turnPhase === 'DISCARD_PHASE' && state.pendingDiscards) {
    const discarders: string[] = [];
    for (const [discarderId, count] of Object.entries(state.pendingDiscards)) {
      if (count > 0 && isBot(discarderId)) {
        discarders.push(discarderId);
      }
    }
    if (discarders.length > 0) return discarders;
  }

  if (Array.isArray(state.pendingPlayers) && state.pendingPlayers.length > 0) {
    if (
      state.phase === 'ROUND_SUMMARY' &&
      state.pendingPlayers.some(id => !isBot(id))
    ) {
      return [];
    }
    return state.pendingPlayers.filter(id => isBot(id));
  }

  if (state.activeResponderId !== undefined && state.activeResponderId !== null) {
    return isBot(state.activeResponderId) ? [state.activeResponderId] : [];
  }

  if (state.activePlayerId !== undefined) {
    return state.activePlayerId && isBot(state.activePlayerId)
      ? [state.activePlayerId]
      : [];
  }

  const indexedId = state.players?.[state.currentPlayerIndex ?? 0]?.id;
  return indexedId && isBot(indexedId) ? [indexedId] : [];
}
