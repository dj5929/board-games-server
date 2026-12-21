import type { IGameEngine, IGameState, IPlayerAction, IGameEvent } from '@packages/engine-core';
import type { IBotStrategy } from '@packages/ai';
import type { Room } from './Room';
import type { RoomManager } from './RoomManager';

type BotRoom = Room<IGameState, IPlayerAction, IGameEvent>;

type BotRoomState = IGameState & {
  activePlayerId?: string | null;
  currentPlayerIndex?: number;
  players?: ReadonlyArray<{ id: string }>;
  status: string;
  phase?: string;
  turnPhase?: string;
  pendingDiscards?: Readonly<Record<string, number>>;
  activeTrade?: { toPlayerId?: string } | null;
  pendingPlayers?: readonly string[];
};

export interface IBotControllerOptions {
  /** Sweep interval in milliseconds when `start()` is active (default: 1000ms). */
  tickIntervalMs?: number;
}

/**
 * Drives server-side AI players. On each sweep it inspects live bot rooms
 * and, when a bot seat needs to act (active turn, Catan discard phase, or
 * incoming trade offer), computes a move with that game's strategy and
 * dispatches it through the exact same `Room.dispatch` pipeline a human's
 * WebSocket message travels (validate → reduce → snapshot → broadcast).
 *
 * The action is re-validated with `engine.isValidAction` *before* dispatch as
 * a safety net: a strategy bug can never corrupt a game — worst case the move
 * is skipped and retried on the next tick. Strategies are per-game and pluggable.
 */
export class BotController {
  private strategies = new Map<string, IBotStrategy<IGameState, IPlayerAction, IGameEvent>>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private idleStates = new WeakMap<BotRoom, IGameState>();
  private readonly tickIntervalMs: number;

  constructor(
    private readonly roomManager: Pick<RoomManager, 'allRooms'> & Partial<Pick<RoomManager, 'botRooms'>>,
    options: IBotControllerOptions = {}
  ) {
    const interval = options.tickIntervalMs ?? 1000;
    this.tickIntervalMs = Number.isFinite(interval) && interval > 0 ? Math.max(10, interval) : 1000;
  }

  public registerStrategy(
    gameType: string,
    strategy: IBotStrategy<IGameState, IPlayerAction, IGameEvent>
  ): void {
    this.strategies.set(gameType, strategy);
  }

  public start(): void {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => this.tick(), this.tickIntervalMs);
    if (this.tickTimer.unref) {
      this.tickTimer.unref();
    }
  }

  public stop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  /** Run one sweep over live bot rooms (falls back to allRooms for mocks). */
  public tick(): void {
    const rooms = this.roomManager.botRooms
      ? this.roomManager.botRooms()
      : this.roomManager.allRooms();
    for (const room of rooms) {
      this.tickRoom(room as unknown as BotRoom);
    }
  }

  private resolveBotActorIds(room: BotRoom, state: BotRoomState): string[] {
    // Incoming trade offers require a response from the recipient even when it is
    // still the proposer's turn.
    const tradeRecipient = state.activeTrade?.toPlayerId;
    if (tradeRecipient && room.isBot(tradeRecipient)) {
      return [tradeRecipient];
    }

    // Catan DISCARD_PHASE blocks on any player with pending discards, not just
    // the player who rolled 7.
    if (state.turnPhase === 'DISCARD_PHASE' && state.pendingDiscards) {
      const discarders: string[] = [];
      for (const [discarderId, count] of Object.entries(state.pendingDiscards)) {
        if (count > 0 && room.isBot(discarderId)) {
          discarders.push(discarderId);
        }
      }
      if (discarders.length > 0) return discarders;
    }

    // Simultaneous-action phases (e.g. Night of the Ninja drafting/declarations/ROUND_SUMMARY)
    // list every actor that still needs to submit in `pendingPlayers`.
    if (Array.isArray(state.pendingPlayers) && state.pendingPlayers.length > 0) {
      // Never let bots ready up or advance past ROUND_SUMMARY while any human seat
      // is still pending confirmation; once humans confirm (or in all-bot rooms),
      // bots finish the step on the next tick.
      if (
        state.phase === 'ROUND_SUMMARY' &&
        state.pendingPlayers.some(id => !room.isBot(id))
      ) {
        return [];
      }
      return state.pendingPlayers.filter(id => room.isBot(id));
    }

    // Games that track `activePlayerId` explicitly (including `null` during
    // simultaneous or finished phases) must not fall back to players[0].
    if (state.activePlayerId !== undefined) {
      return state.activePlayerId && room.isBot(state.activePlayerId)
        ? [state.activePlayerId]
        : [];
    }

    const indexedId = state.players?.[state.currentPlayerIndex ?? 0]?.id;
    return indexedId && room.isBot(indexedId) ? [indexedId] : [];
  }

  private tickRoom(room: BotRoom): void {
    const rawState = room.getState();
    // Skip rooms whose immutable state hasn't changed since we confirmed a
    // non-bot turn or non-IN_PROGRESS status.
    if (this.idleStates.get(room) === rawState) return;

    const state = rawState as BotRoomState;
    if (state.status !== 'IN_PROGRESS') {
      this.idleStates.set(room, rawState);
      return;
    }

    // Cheap reject: no bots at all in this room, or no bot currently needs to act.
    if (room.botSeats.size === 0) {
      this.idleStates.set(room, rawState);
      return;
    }
    const actorIds = this.resolveBotActorIds(room, state);
    if (actorIds.length === 0) {
      this.idleStates.set(room, rawState);
      return;
    }

    const strategy = this.strategies.get(room.gameType);
    if (!strategy) return;

    const engine = room.getEngine() as IGameEngine<IGameState, IPlayerAction, IGameEvent>;
    const initialPhase = state.phase;
    const initialTurnPhase = state.turnPhase;

    for (const actorId of actorIds) {
      const latestState = room.getState() as BotRoomState;
      if (latestState.status !== 'IN_PROGRESS') break;
      // If a previous actor in this tick transitioned the phase (e.g. completing
      // a simultaneous draft pass or advancing ROUND_SUMMARY), wait for the next
      // tick before acting in the new phase.
      if (latestState.phase !== initialPhase || latestState.turnPhase !== initialTurnPhase) {
        break;
      }

      let action: IPlayerAction;
      try {
        action = strategy.decide(latestState, actorId, engine);
      } catch {
        // Defensive: a throwing strategy must never crash the sweep or kill the server.
        continue;
      }

      // Safety net: only dispatch a move the engine accepts. If the strategy is
      // buggy, skip this actor (the next tick retries) instead of dispatching a
      // rejected action that would spam the (botless) rejection channel.
      if (!engine.isValidAction(latestState, action)) continue;

      room.dispatch(action);
    }
  }
}