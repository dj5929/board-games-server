import type { IGameEngine, IGameState, IPlayerAction, IGameEvent } from '@packages/engine-core';
import type { IBotStrategy } from '@packages/ai';
import type { Room } from './Room';
import type { RoomManager } from './RoomManager';

type BotRoom = Room<IGameState, IPlayerAction, IGameEvent>;

type BotRoomState = IGameState & {
  activePlayerId?: string;
  currentPlayerIndex?: number;
  players?: ReadonlyArray<{ id: string }>;
  status: string;
  turnPhase?: string;
  pendingDiscards?: Readonly<Record<string, number>>;
  activeTrade?: { toPlayerId?: string } | null;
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

  private resolveBotActorId(room: BotRoom, state: BotRoomState): string | null {
    // Incoming trade offers require a response from the recipient even when it is
    // still the proposer's turn.
    const tradeRecipient = state.activeTrade?.toPlayerId;
    if (tradeRecipient && room.isBot(tradeRecipient)) {
      return tradeRecipient;
    }

    // Catan DISCARD_PHASE blocks on any player with pending discards, not just
    // the player who rolled 7.
    if (state.turnPhase === 'DISCARD_PHASE' && state.pendingDiscards) {
      for (const [discarderId, count] of Object.entries(state.pendingDiscards)) {
        if (count > 0 && room.isBot(discarderId)) {
          return discarderId;
        }
      }
    }

    const activeId = state.activePlayerId ?? state.players?.[state.currentPlayerIndex ?? 0]?.id;
    if (activeId && room.isBot(activeId)) {
      return activeId;
    }
    return null;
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
    const actorId = this.resolveBotActorId(room, state);
    if (!actorId) {
      this.idleStates.set(room, rawState);
      return;
    }

    const strategy = this.strategies.get(room.gameType);
    if (!strategy) return;

    const engine = room.getEngine() as IGameEngine<IGameState, IPlayerAction, IGameEvent>;
    let action: IPlayerAction;
    try {
      action = strategy.decide(state, actorId, engine);
    } catch {
      // Defensive: a throwing strategy must never crash the sweep or kill the server.
      return;
    }

    // Safety net: only dispatch a move the engine accepts. If the strategy is
    // buggy, skip this tick (the next tick retries) instead of dispatching a
    // rejected action that would spam the (botless) rejection channel.
    if (!engine.isValidAction(state, action)) return;

    room.dispatch(action);
  }
}