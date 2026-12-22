import type { IGameEngine, IGameState, IPlayerAction, IGameEvent } from '@packages/engine-core';
import type { IBotStrategy } from '@packages/ai';
import type { Room } from './Room';
import type { RoomManager } from './RoomManager';
import { resolveBotCandidates, type GenericRoomState } from './gameAdapters';

type BotRoom = Room<IGameState, IPlayerAction, IGameEvent>;
type BotRoomState = GenericRoomState;

export interface IBotControllerOptions {
  /** Sweep interval in milliseconds when `start()` is active (default: 1000ms). */
  tickIntervalMs?: number;
  /** Event-driven wakeup delay in milliseconds after a bot-room state change (default: 250ms). */
  wakeupDelayMs?: number;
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
  private scheduledWakeups = new Map<BotRoom, ReturnType<typeof setTimeout>>();
  private idleStates = new WeakMap<BotRoom, IGameState>();
  private readonly tickIntervalMs: number;
  private readonly wakeupDelayMs: number;

  constructor(
    private readonly roomManager: Pick<RoomManager, 'allRooms'> & Partial<Pick<RoomManager, 'botRooms'>>,
    options: IBotControllerOptions = {}
  ) {
    const interval = options.tickIntervalMs ?? 1000;
    this.tickIntervalMs = Number.isFinite(interval) && interval > 0 ? Math.max(10, interval) : 1000;
    const wakeup = options.wakeupDelayMs ?? 250;
    this.wakeupDelayMs = Number.isFinite(wakeup) && wakeup >= 0 ? wakeup : 250;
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
    for (const timer of this.scheduledWakeups.values()) {
      clearTimeout(timer);
    }
    this.scheduledWakeups.clear();
  }

  /** Schedule a fast event-driven single-room check after a bot-room dispatch. */
  public scheduleRoom(room: BotRoom, delayMs: number = this.wakeupDelayMs): void {
    if (!this.tickTimer) return;
    if (this.scheduledWakeups.has(room)) return;
    const timer = setTimeout(() => {
      this.scheduledWakeups.delete(room);
      if (!this.tickTimer) return;
      this.tickRoom(room);
    }, delayMs);
    if (timer.unref) {
      timer.unref();
    }
    this.scheduledWakeups.set(room, timer);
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
    return resolveBotCandidates(state, id => room.isBot(id));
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