import { IGameEngine, IGameState, IPlayerAction, IGameEvent, IRandomProvider, playerId } from '@packages/engine-core';
import crypto from 'node:crypto';
import { RedisStore, redisReplacer } from './RedisStore';
import type { PubSubManager, RoomBroadcastMessage, ChatMessage } from './PubSubManager';
import { resolveTimeoutTargets, type GenericRoomState } from './gameAdapters';
import { ErrorCodes, type ErrorCode } from './errorCodes';

const ROOM_TTL_SECONDS = 30 * 60;

/** Version stamped into persisted room snapshots (Architecture Rule 16). */
export const ROOM_SNAPSHOT_SCHEMA_VERSION = 1;

/** Upper bound on the in-memory crash/repro action ring buffer (Rule 26). */
export const MAX_REPRO_ACTIONS = 50;

/** Hard cap on a single chat line. Longer messages are rejected before they
 *  are ever relayed, keeping the broadcast stream light and the log readable. */
export const MAX_CHAT_LENGTH = 500;

/** Max lines of history retained for late joiners; bounds memory usage so a
 *  long session can never grow the buffer without limit. */
export const MAX_CHAT_HISTORY = 50;

/** Alphabet for human-shareable room codes: unambiguous uppercase letters and
 *  digits (no I/L/O/0/1) so codes are easy to read aloud, type, and paste. */
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Length in characters of the generated shareable room code. */
export const ROOM_CODE_LENGTH = 6;

/** Generate a short, URL-safe room code for shareable invite links. Collisions
 *  with a live room are guarded against at registration time (RoomManager). */
export function generateRoomCode(length: number = ROOM_CODE_LENGTH): string {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += ROOM_CODE_ALPHABET[crypto.randomInt(ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

/** Build a validated ChatMessage from a raw inbound payload, or null when the
 *  payload is not a usable chat line (missing/blank/non-string/oversized text).
 *  The sender identity is supplied by the authenticated socket — never trusted
 *  from the client message itself. */
export function createChatMessage(
  raw: unknown,
  senderId: string,
  senderRole: 'player' | 'spectator',
  roomId: string
): ChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const text = (raw as { text?: unknown }).text;
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_CHAT_LENGTH) return null;
  return {
    id: crypto.randomUUID(),
    roomId,
    senderId,
    senderRole,
    text: trimmed,
    sentAt: Date.now()
  };
}

/** Persisted room snapshot shape (Rule 16). Legacy snapshots may omit fields
 *  added later; `migrateRoomSnapshot` fills defaults before rehydration. */
export interface IRoomSnapshot {
  schemaVersion?: number;
  id: string;
  gameType: string;
  state: IGameState;
  sessionTokens?: Array<[string, string]>;
  tokenIssuedAt?: Array<[string, number]>;
  disconnectedAt?: Array<[string, number]>;
  botSeats?: string[];
  isHotSeat?: boolean;
  ownerPlayerId?: string | null;
  turnTimeLimitMs?: number;
  isPublic?: boolean;
  roomCode?: string;
  initialSeed?: number | null;
  turnStartedAt?: number;
  lastActivity?: number;
  stateVersion?: number;
  reproActions?: IPlayerAction[];
  lastClientSeq?: Array<[string, number]>;
}

export type IRoomSnapshotData<S extends IGameState = IGameState> = Omit<
  IRoomSnapshot,
  'state' | 'id' | 'gameType'
> & { state: S };

export interface IClientConnection {
  send(data: string): void;
  close?(): void;
}

/** Sentinel player id passed to `getStateForPlayer` for spectators. It never
 *  matches a real seat, so every engine produces its fully-hidden projection
 *  (Monopoly decks, Catan dev cards, Scotland Yard Mr. X position). */
export const SPECTATOR_PLAYER_ID = '__spectator__';

function classifyActionError(error: string): ErrorCode {
  return /turn/i.test(error) ? ErrorCodes.NOT_YOUR_TURN : ErrorCodes.INVALID_ACTION;
}

export interface IRoomOptions {
  /** Hot-seat rooms are played from a single shared browser. The room's owner
   *  session is then allowed to dispatch actions for *any* seat, because all
   *  seats belong to the same physical screen. Online rooms keep one-seat-one-token. */
  isHotSeat?: boolean;
  /** The seat whose session may act for every seat in a hot-seat room
   *  (normally the room's creator, i.e. `p1`). */
  ownerPlayerId?: string | null;
  /** Turn time limit in ms. When the active player exceeds it, their turn is
   *  force-advanced (FORCE_END_TURN / SKIP_TURN). 0 or undefined disables. */
  turnTimeLimitMs?: number;
  /** Seats controlled by the server-side AI (`BotController`) rather than a
   *  human connection. Bot seats are never handed out to joining clients and
   *  never hold session tokens or WebSocket connections. */
  botSeats?: ReadonlyArray<string>;
  /** Rooms opted into the public browser directory (`GET /rooms`) so players
   *  can discover and join them from the Lobby without the room id. */
  isPublic?: boolean;
  /** Human-shareable short code used for invite links (`?join=<code>`).
   *  Generated from the unambiguous alphabet when not supplied, and persisted /
   *  restored with the Redis snapshot so rehydrated rooms keep their code. */
  roomCode?: string;
  /** Per-room RNG seed used to reproduce a room's transitions (Rule 26). */
  seed?: number;
}

/** Optional optimistic-concurrency metadata supplied by a client action. */
export interface IDispatchOptions {
  /** Reject the action unless the authoritative stateVersion matches. */
  expectedVersion?: number;
  /** Per-player monotonic sequence number for duplicate-click suppression. */
  clientSeq?: number;
}

export class Room<S extends IGameState, A extends IPlayerAction, E extends IGameEvent> {
  private state: S;
  private connections: Map<string, IClientConnection> = new Map();
  /** Chat line ids this instance has already relayed. Room publishes to its own
   *  Redis channel (so other instances re-broadcast), and Redis delivers the
   *  message to the publishing instance's own subscriber too — this set lets the
   *  local instance skip that echo instead of double-delivering a line. */
  private recentChatIds: Set<string> = new Set();
  /** Recent chat lines this instance has relayed, kept for replaying to late
   *  joiners (players and spectators connecting after the lines were sent).
   *  Ephemeral like connections: history is never persisted to the Redis
   *  snapshot and evaporates with the room on a server restart. */
  private chatHistory: ChatMessage[] = [];
  /** Spectators observe the game through the hidden-info projection. They never
   *  hold a seat, never receive a session token and can never dispatch actions.
   *  Spectator tokens are in-memory only: like connections, they evaporate on a
   *  server restart and are not part of the persisted Redis snapshot. */
  private spectatorConnections: Map<string, IClientConnection> = new Map();
  private spectatorTokens: Map<string, string> = new Map();
  private pubsub: PubSubManager | null = null;
  private turnTimer: ReturnType<typeof setInterval> | null = null;
  private hotSeatViewerId: string | null = null;
  // Dirty-flag persistence: back-to-back saveState() calls (constructor write +
  // token issuance, connection events, every dispatch's state write) coalesce
  // into a single Redis write per microtask turn instead of N serialized writes.
  private supersededCloses: Map<string, number> = new Map();
  private dirty = false;
  private saveScheduled = false;
  private isRehydrated = false;
  private onBotStateChanged: (() => void) | null = null;
  private botSeatsList: readonly string[];
  /** Monotonic state version incremented on every accepted transition (Rule 15). */
  private stateVersion = 0;
  /** Replay metadata ring buffer (Rule 26); bounded and serializable. */
  private initialSeed: number | null = null;
  private reproActions: A[] = [];
  /** Last accepted client sequence per player for duplicate-click suppression. */
  private lastClientSeq: Map<string, number> = new Map();
  /** Synchronous re-entrancy guard/queue for dispatch() (Rule 14). */
  private dispatching = false;
  private dispatchQueue: Array<{ action: A; options: IDispatchOptions }> = [];
  /** Ordered chain of pending Redis writes so graceful shutdown can flush. */
  private pendingWrites: Promise<void> = Promise.resolve();
  public turnStartedAt: number;
  public readonly turnTimeLimitMs: number;
  public sessionTokens: Map<string, string> = new Map();
  public tokenIssuedAt: Map<string, number> = new Map();
  public disconnectedAt: Map<string, number> = new Map();
  public lastActivity: number;
  public readonly isHotSeat: boolean;
  public readonly ownerPlayerId: string | null;
  public readonly botSeats: ReadonlySet<string>;
  public readonly isPublic: boolean;
  public readonly roomCode: string;

  constructor(
    public readonly id: string,
    public readonly gameType: string,
    private engine: IGameEngine<S, A, E>,
    private rng: IRandomProvider,
    initialPlayerIds: string[],
    initialState?: S,
    options: IRoomOptions = {}
  ) {
    this.state = initialState ?? this.engine.getInitialState(initialPlayerIds.map(id => playerId(id)), this.rng);
    this.lastActivity = Date.now();
    this.turnStartedAt = this.lastActivity;
    this.turnTimeLimitMs = options.turnTimeLimitMs ?? 0;
    this.isHotSeat = options.isHotSeat ?? false;
    this.ownerPlayerId = options.ownerPlayerId ?? null;
    this.botSeats = new Set(options.botSeats ?? []);
    this.botSeatsList = Array.from(this.botSeats);
    this.isPublic = options.isPublic ?? false;
    this.roomCode = options.roomCode ?? generateRoomCode();
    this.initialSeed = typeof options.seed === 'number' ? options.seed : null;
    this.isRehydrated = !!initialState;
    // Skip the redundant persistence write on the rehydrate path: loadState()
    // has just read this exact snapshot from the store, so writing it straight
    // back is wasted work. Fresh rooms do persist their initial snapshot.
    if (!this.isRehydrated) {
      this.saveState();
    }
  }

  /** True when the given id corresponds to a seat in this room's game state. */
  public hasPlayer(playerId: string): boolean {
    return this.state.players.some(p => p.id === playerId);
  }

  /** True when the given seat is controlled by the server-side AI. */
  public isBot(playerId: string): boolean {
    return this.botSeats.has(playerId);
  }

  /** Register a callback invoked after `dispatch()` mutates state in a bot room. */
  public setOnBotStateChanged(cb: (() => void) | null): void {
    this.onBotStateChanged = cb;
  }

  /** The game engine this room is running (used by the AI to explore legal moves). */
  public getEngine(): IGameEngine<S, A, E> {
    return this.engine;
  }

  /** Switch the active projection seat for a hot-seat owner connection so
   *  multiple humans on one shared screen can view their own secret hands
   *  during pass-the-device handoff without exposing other players' secrets. */
  public setHotSeatViewer(viewerId: string | null): boolean {
    if (!this.isHotSeat) return false;
    if (
      viewerId !== null &&
      viewerId !== SPECTATOR_PLAYER_ID &&
      (!this.hasPlayer(viewerId) || this.isBot(viewerId))
    ) {
      return false;
    }
    this.hotSeatViewerId = viewerId;
    if (this.ownerPlayerId) {
      const ownerConn = this.connections.get(this.ownerPlayerId);
      if (ownerConn) {
        this.deliverStateToConnection(ownerConn, this.effectiveViewerId(this.ownerPlayerId), this.timerMeta());
      }
    }
    return true;
  }

  private effectiveViewerId(pid: string): string {
    if (this.isHotSeat && pid === this.ownerPlayerId && this.hotSeatViewerId) {
      return this.hotSeatViewerId;
    }
    return pid;
  }

  /**
   * Attach a PubSubManager so this room can receive a cross-instance
   * STATE_UPDATE / EVENTS streams and re-broadcast to local connections.
   * In single-instance mode this is null (messages delivered directly).
   */
  public setPubSub(pubsub: PubSubManager): void {
    this.pubsub = pubsub;
    if (this.connectionCount() > 0 && this.pubsub) {
      this.pubsub.subscribe(this.id, msg => this.deliverRemoteMessage(msg));
    }
  }

  /**
   * Persist the room's current snapshot. The first call in a scheduling tick
   * writes immediately (preserving ordering so a subsequent rehydration read
   * observes the write), while any further calls within the same tick are
   * coalesced into a single microtask flush — collapsing bursts (e.g. a room
   * creation whose constructor save is quickly followed by token issuance,
   * or several connection events) into one final Redis write.
   */
  public saveState() {
    if (this.saveScheduled) {
      // A write already happened this tick; fold the latest mutations into the
      // pending microtask flush instead of issuing another serialization.
      this.dirty = true;
      return;
    }
    this.saveScheduled = true;
    this.dirty = false;
    this.writeSnapshot();
    queueMicrotask(() => {
      this.saveScheduled = false;
      if (this.dirty) {
        this.dirty = false;
        this.writeSnapshot();
      }
    });
  }

  private writeSnapshot(): Promise<void> {
    const data = {
      schemaVersion: ROOM_SNAPSHOT_SCHEMA_VERSION,
      id: this.id,
      gameType: this.gameType,
      state: this.state,
      isHotSeat: this.isHotSeat,
      ownerPlayerId: this.ownerPlayerId,
      botSeats: Array.from(this.botSeats),
      isPublic: this.isPublic,
      roomCode: this.roomCode,
      turnStartedAt: this.turnStartedAt,
      turnTimeLimitMs: this.turnTimeLimitMs,
      sessionTokens: Array.from(this.sessionTokens.entries()),
      tokenIssuedAt: Array.from(this.tokenIssuedAt.entries()),
      disconnectedAt: Array.from(this.disconnectedAt.entries()),
      lastActivity: this.lastActivity,
      stateVersion: this.stateVersion,
      initialSeed: this.initialSeed,
      reproActions: this.reproActions,
      lastClientSeq: Array.from(this.lastClientSeq.entries())
    };
    const write = RedisStore.set(`room:${this.id}`, JSON.stringify(data, redisReplacer), ROOM_TTL_SECONDS)
      .catch(() => {});
    this.pendingWrites = this.pendingWrites.then(() => write).catch(() => {});
    return write;
  }

  /** Force a final coalesced snapshot write and await all pending Redis writes.
   *  Used by graceful shutdown (Architecture Rule 17). */
  public async flushState(): Promise<void> {
    this.dirty = false;
    this.writeSnapshot();
    await this.pendingWrites;
  }

  // Restore state from Redis (used by RoomManager)
  public loadState(data: IRoomSnapshotData<S>) {
    this.state = data.state;
    this.sessionTokens = new Map(data.sessionTokens);
    this.tokenIssuedAt = new Map(data.tokenIssuedAt || []);
    this.disconnectedAt = new Map(data.disconnectedAt || []);
    this.lastActivity = data.lastActivity ?? Date.now();
    this.turnStartedAt = data.turnStartedAt ?? this.turnStartedAt;
    // `isHotSeat`/`ownerPlayerId` are `readonly` fields set by the constructor,
    // so restore them via the optional snapshot-backed constructor values
    // (see RoomManager.initFromRedis) rather than direct reassignment.
    (this as { isHotSeat: boolean }).isHotSeat = data.isHotSeat === true;
    (this as { ownerPlayerId: string | null }).ownerPlayerId = data.ownerPlayerId ?? null;
    (this as { botSeats: ReadonlySet<string> }).botSeats = new Set(data.botSeats ?? []);
    this.botSeatsList = Array.from(this.botSeats);
    (this as { isPublic: boolean }).isPublic = data.isPublic === true;
    if (data.roomCode) {
      (this as { roomCode: string }).roomCode = data.roomCode;
    }
    this.stateVersion = typeof data.stateVersion === 'number' && data.stateVersion >= 0 ? data.stateVersion : 0;
    if (typeof data.initialSeed === 'number') {
      this.initialSeed = data.initialSeed;
    }
    this.reproActions = (Array.isArray(data.reproActions)
      ? data.reproActions.slice(-MAX_REPRO_ACTIONS)
      : []) as A[];
    this.lastClientSeq = new Map(Array.isArray(data.lastClientSeq) ? data.lastClientSeq : []);
  }

  public getState(): S {
    return this.state;
  }

  /** Monotonic version of the authoritative state (incremented per accept). */
  public getStateVersion(): number {
    return this.stateVersion;
  }

  /** Bounded replay metadata for reproducing rare rules bugs (Rule 26). */
  public getReproInfo(): { initialSeed: number | null; stateVersion: number; lastNActions: A[] } {
    return {
      initialSeed: this.initialSeed,
      stateVersion: this.stateVersion,
      lastNActions: this.reproActions.slice()
    };
  }

  public addConnection(playerId: string, connection: IClientConnection) {
    const existing = this.connections.get(playerId);
    const noPlayers = this.connections.size === 0;
    const noClients = this.connectionCount() === 0;
    this.connections.set(playerId, connection);
    if (existing && existing !== connection && typeof (existing as { close?: () => void }).close === 'function') {
      this.supersededCloses.set(playerId, (this.supersededCloses.get(playerId) ?? 0) + 1);
      (existing as { close: () => void }).close();
    }
    if (noClients && this.pubsub) {
      this.pubsub.subscribe(this.id, msg => this.deliverRemoteMessage(msg));
    }
    if (noPlayers) {
      this.startTurnTimer();
    }
    this.tokenIssuedAt.delete(playerId);
    this.disconnectedAt.delete(playerId);
    this.lastActivity = Date.now();
    this.saveState();
    this.deliverStateToConnection(connection, this.effectiveViewerId(playerId), this.timerMeta());
  }

  public removeConnection(playerId: string, connection?: IClientConnection) {
    if (connection !== undefined) {
      if (this.connections.get(playerId) !== connection) {
        const pending = this.supersededCloses.get(playerId) ?? 0;
        if (pending > 1) {
          this.supersededCloses.set(playerId, pending - 1);
        } else {
          this.supersededCloses.delete(playerId);
        }
        return;
      }
    } else {
      const pending = this.supersededCloses.get(playerId) ?? 0;
      if (pending > 0) {
        if (pending > 1) {
          this.supersededCloses.set(playerId, pending - 1);
        } else {
          this.supersededCloses.delete(playerId);
        }
        return;
      }
    }
    this.connections.delete(playerId);
    if (this.connections.size === 0) {
      this.stopTurnTimer();
    }
    if (this.connectionCount() === 0 && this.pubsub) {
      this.pubsub.unsubscribe(this.id);
    }
    this.disconnectedAt.set(playerId, Date.now());
    this.saveState();
  }

  /** Number of live WebSocket connections (players + spectators) to this room. */
  private connectionCount(): number {
    return this.connections.size + this.spectatorConnections.size;
  }

  public addSpectatorConnection(spectatorId: string, connection: IClientConnection) {
    const existing = this.spectatorConnections.get(spectatorId);
    if (existing && existing !== connection && typeof (existing as { close?: () => void }).close === 'function') {
      (existing as { close: () => void }).close();
    }
    const noClients = this.connectionCount() === 0;
    this.spectatorConnections.set(spectatorId, connection);
    if (noClients && this.pubsub) {
      this.pubsub.subscribe(this.id, msg => this.deliverRemoteMessage(msg));
    }
    // Spectators are not persisted and do not extend the room's activity TTL
    // (lastActivity) — they merely observe the broadcast stream.
    this.broadcastState(false);
  }

  public removeSpectatorConnection(spectatorId: string, connection?: IClientConnection) {
    if (connection !== undefined && this.spectatorConnections.get(spectatorId) !== connection) {
      return;
    }
    this.spectatorConnections.delete(spectatorId);
    if (this.connectionCount() === 0 && this.pubsub) {
      this.pubsub.unsubscribe(this.id);
    } else if (this.connectionCount() > 0) {
      // Notify the remaining local players/spectators that the live count changed.
      this.broadcastState(false);
    }
  }

  public closeAllConnections() {
    this.supersededCloses.clear();
    for (const conn of this.connections.values()) {
      if (typeof conn.close === 'function') {
        conn.close();
      }
    }
    this.connections.clear();
    for (const conn of this.spectatorConnections.values()) {
      if (typeof conn.close === 'function') {
        conn.close();
      }
    }
    this.spectatorConnections.clear();
    this.stopTurnTimer();
    if (this.pubsub) {
      this.pubsub.unsubscribe(this.id);
    }
  }

  /**
   * Start the per-room turn timer. It ticks every second and force-advances
   * the active player's turn once it exceeds `turnTimeLimitMs`.
   */
  private startTurnTimer() {
    if (this.turnTimer || this.turnTimeLimitMs <= 0) return;
    this.turnTimer = setInterval(() => this.checkTurnTimeout(), 1000);
    if (this.turnTimer.unref) {
      this.turnTimer.unref();
    }
  }

  private stopTurnTimer() {
    if (this.turnTimer) {
      clearInterval(this.turnTimer);
      this.turnTimer = null;
    }
  }

  /**
   * Called every second. If the active player has exceeded the turn time limit,
   * dispatch the game-appropriate forced-turn action. On a successful dispatch
   * the timer is re-armed inside `dispatch`; on a rejected force (e.g. Catan is
   * in a sub-phase like ROBBER_PLACEMENT) we re-arm here so we do not spam.
   */
  private checkTurnTimeout() {
    if (this.turnTimeLimitMs <= 0) return;
    const state = this.state as unknown as GenericRoomState;
    // Only enforce the timer while a game is actively in progress; otherwise
    // (lobby, finished) never force a turn. The timer itself is kept alive by
    // the connection lifecycle (started on first connection, stopped on last).
    if (!state || (state.status && state.status !== 'IN_PROGRESS')) {
      return;
    }
    if (this.connections.size === 0) {
      this.stopTurnTimer();
      return;
    }
    if (Date.now() - this.turnStartedAt < this.turnTimeLimitMs) return;

    const targets = resolveTimeoutTargets(this.gameType, state);
    if (targets.length === 0) {
      this.turnStartedAt = Date.now();
      return;
    }

    const beforeState = this.state;
    this.dispatch(targets[0]!.action as A);
    // If the force did not change the turn (rejected), re-arm to avoid spam.
    if (this.state === beforeState) {
      this.turnStartedAt = Date.now();
    }
  }

  public dispatch(action: A, options: IDispatchOptions = {}) {
    // Rule 14: keep the dispatch critical section atomic. If a synchronous
    // listener (e.g. a send callback) re-enters dispatch(), queue the nested
    // action and run it only after the current transition has fully committed.
    if (this.dispatching) {
      this.dispatchQueue.push({ action, options });
      return;
    }
    this.dispatching = true;
    try {
      this.dispatchInternal(action, options);
      while (this.dispatchQueue.length > 0) {
        const next = this.dispatchQueue.shift()!;
        this.dispatchInternal(next.action, next.options);
      }
    } finally {
      this.dispatching = false;
    }
  }

  private dispatchInternal(action: A, options: IDispatchOptions) {
    this.lastActivity = Date.now();

    // Rule 15: optimistic-concurrency checks before any state mutation.
    if (options.expectedVersion !== undefined && options.expectedVersion !== this.stateVersion) {
      this.sendRejected(
        action.playerId,
        `Stale action: expected version ${options.expectedVersion}, current version is ${this.stateVersion}`,
        ErrorCodes.STALE_VERSION
      );
      return;
    }
    if (options.clientSeq !== undefined) {
      const lastSeq = this.lastClientSeq.has(action.playerId)
        ? this.lastClientSeq.get(action.playerId)!
        : -1;
      if (options.clientSeq <= lastSeq) {
        this.sendRejected(
          action.playerId,
          'Duplicate or out-of-order action sequence',
          ErrorCodes.STALE_VERSION
        );
        return;
      }
    }

    if (!this.engine.isValidAction(this.state, action)) {
      this.sendRejected(action.playerId, 'Action is not valid in the current game state', ErrorCodes.INVALID_ACTION);
      return;
    }
    const result = this.engine.reduce(this.state, action, this.rng);
    if (!result.success) {
      this.sendRejected(action.playerId, result.error, classifyActionError(result.error));
      return;
    }
    if (options.clientSeq !== undefined) {
      this.lastClientSeq.set(action.playerId, options.clientSeq);
    }
    this.state = result.data.nextState;
    this.stateVersion += 1;
    this.reproActions.push(action);
    if (this.reproActions.length > MAX_REPRO_ACTIONS) {
      this.reproActions.shift();
    }
    this.turnStartedAt = Date.now();
    this.saveState();
    if (result.data.events.length > 0) {
      this.broadcastState(false);
      this.broadcastEvents(result.data.events);
    } else {
      this.broadcastState(true);
    }
    if (this.onBotStateChanged && this.botSeats.size > 0 && this.state.status === 'IN_PROGRESS') {
      this.onBotStateChanged();
    }
  }

  /**
   * Deliver a message published by a remote server instance. The message
   *  carries the raw authoritative state plus any events produced by the
   *  originating reduce(). We re-project per local player (state) and
   *  deliver (events), mirroring the local-instance broadcast ordering.
   */
  private deliverRemoteMessage(message: RoomBroadcastMessage) {
    // Chat-only broadcasts never carry state or events.
    if (message.chat) {
      if (this.recentChatIds.has(message.chat.id)) return;
      this.markChatDelivered(message.chat.id);
      this.broadcastChatRemote(message.chat);
      return;
    }
    this.state = message.state as S;
    if (typeof message.stateVersion === 'number') {
      this.stateVersion = message.stateVersion;
    }
    if (message.events && message.events.length > 0) {
      this.broadcastRemoteState(message.timer);
      this.broadcastRemoteEvents(message.events as E[]);
    } else {
      this.broadcastRemoteState(message.timer);
    }
  }

  private safeSend(conn: IClientConnection, data: string): void {
    try {
      conn.send(data);
    } catch {
      // Ignore send errors on closing/broken sockets so one bad connection
      // never aborts delivery to remaining clients or escapes dispatch().
    }
  }

  private broadcastRemoteEvents(events: E[]) {
    const payload = JSON.stringify({ type: 'EVENTS', events });
    for (const conn of this.connections.values()) {
      this.safeSend(conn, payload);
    }
    for (const conn of this.spectatorConnections.values()) {
      this.safeSend(conn, payload);
    }
  }

  private sendRejected(playerId: string, error: string, code: ErrorCode = ErrorCodes.INVALID_ACTION) {
    let conn = this.connections.get(playerId);
    if (!conn && this.isHotSeat && this.ownerPlayerId) {
      conn = this.connections.get(this.ownerPlayerId);
    }
    if (conn && typeof conn.send === 'function') {
      this.safeSend(conn, JSON.stringify({ type: 'ACTION_REJECTED', error, code }));
    }
  }

  /** Reject a client-originated action without running it through the engine
   *  (e.g. system-only timeout actions submitted over WebSocket). */
  public rejectAction(playerId: string, error: string, code: ErrorCode = ErrorCodes.INVALID_ACTION) {
    this.sendRejected(playerId, error, code);
  }

  /** Serialize a STATE_UPDATE message for one recipient. `stateForConn` is the
   *  per-player projection (or the raw state when an engine has no hidden info),
   *  and `spectatorCount` reports the live observer tally on this instance. */
  private stateMessage(stateForConn: S, timer: unknown, viewerId?: string): string {
    return JSON.stringify({
      type: 'STATE_UPDATE',
      state: stateForConn,
      timer,
      stateVersion: this.stateVersion,
      spectatorCount: this.spectatorConnections.size,
      botSeats: this.botSeatsList,
      ...(viewerId !== undefined ? { viewerPlayerId: viewerId } : {}),
    });
  }

  private deliverStateToConnection(connection: IClientConnection, targetPlayerId: string, timer: unknown) {
    const stateForConn = typeof this.engine.getStateForPlayer === 'function'
      ? this.engine.getStateForPlayer(this.state, playerId(targetPlayerId))
      : this.state;
    this.safeSend(connection, this.stateMessage(stateForConn, timer, targetPlayerId));
  }

  private deliverStateToConnections(timer: unknown) {
    const hasProjection = typeof this.engine.getStateForPlayer === 'function';
    if (!hasProjection) {
      // No hidden info: serialize ONCE and reuse for all connections and spectators.
      const payload = this.stateMessage(this.state, timer);
      for (const conn of this.connections.values()) {
        this.safeSend(conn, payload);
      }
      for (const conn of this.spectatorConnections.values()) {
        this.safeSend(conn, payload);
      }
      return;
    }

    // Always compute the spectator projection so engines whose per-player
    // projection collapses to the same public view can share one payload.
    const spectatorState = this.engine.getStateForPlayer!(this.state, playerId(SPECTATOR_PLAYER_ID));
    const spectatorPayload = this.stateMessage(spectatorState, timer, SPECTATOR_PLAYER_ID);

    // Engines with a shared projection (e.g. Monopoly masked decks) or states
    // where the spectator projection equals the raw state (e.g. finished-game
    // reveals) produce the same frame for every recipient.
    if (this.engine.hasSharedProjection || spectatorState === this.state) {
      for (const conn of this.connections.values()) {
        this.safeSend(conn, spectatorPayload);
      }
      for (const conn of this.spectatorConnections.values()) {
        this.safeSend(conn, spectatorPayload);
      }
      return;
    }

    for (const [pid, conn] of this.connections.entries()) {
      const viewerId = this.effectiveViewerId(pid);
      const stateForPlayer = this.engine.getStateForPlayer!(this.state, playerId(viewerId));
      if (stateForPlayer === spectatorState && viewerId === SPECTATOR_PLAYER_ID) {
        this.safeSend(conn, spectatorPayload);
      } else {
        this.safeSend(conn, this.stateMessage(stateForPlayer, timer, viewerId));
      }
    }
    for (const conn of this.spectatorConnections.values()) {
      this.safeSend(conn, spectatorPayload);
    }
  }

  /** Broadcast the projected state to local connections. `publishToPubSub`
   *  publishes the raw authoritative state for other instances; event-producing
   *  transitions suppress this here and publish state+events together via
   *  `broadcastEvents()` instead. */
  private broadcastState(publishToPubSub = true): void {
    const timer = this.timerMeta();
    this.deliverStateToConnections(timer);

    if (publishToPubSub && this.pubsub) {
      const pubPayload: RoomBroadcastMessage = { state: this.state, timer, stateVersion: this.stateVersion };
      this.pubsub.publish(this.id, pubPayload);
    }
  }

  private broadcastRemoteState(timer?: unknown) {
    this.deliverStateToConnections(timer ?? this.timerMeta());
  }

  private timerMeta() {
    return {
      turnStartedAt: this.turnStartedAt,
      turnTimeLimitMs: this.turnTimeLimitMs
    };
  }

  private broadcastEvents(events: E[]) {
    const payload = JSON.stringify({ type: 'EVENTS', events });
    for (const conn of this.connections.values()) {
      this.safeSend(conn, payload);
    }
    for (const conn of this.spectatorConnections.values()) {
      this.safeSend(conn, payload);
    }
    if (this.pubsub) {
      const pubPayload: RoomBroadcastMessage = {
        state: this.state,
        events,
        timer: this.timerMeta(),
        stateVersion: this.stateVersion,
      };
      this.pubsub.publish(this.id, pubPayload);
    }
  }

  /** Relay one chat line to every local player and spectator, then publish it on
   *  the room's channel so other server instances deliver it to their own
   *  connections. Chat never touches the game state or the event stream. */
  public broadcastChat(message: ChatMessage) {
    this.markChatDelivered(message.id);
    this.broadcastChatRemote(message);
    if (this.pubsub) {
      this.pubsub.publish(this.id, { chat: message });
    }
  }

  /** Re-broadcast a chat line coming from the local instance or another server
   *  instance, and keep it in the bounded history for late-joining clients. */
  private broadcastChatRemote(message: ChatMessage) {
    this.chatHistory.push(message);
    if (this.chatHistory.length > MAX_CHAT_HISTORY) {
      this.chatHistory.shift();
    }
    const payload = JSON.stringify({ type: 'CHAT_MESSAGE', message });
    for (const conn of this.connections.values()) {
      this.safeSend(conn, payload);
    }
    for (const conn of this.spectatorConnections.values()) {
      this.safeSend(conn, payload);
    }
  }

  /** Deliver the bounded recent chat history to a just-connected client so a
   *  late joiner catches up on what was said before they arrived. Point-to-point:
   *  only the new connection receives the frame — there is no re-broadcast and
   *  no pub/sub publish. No-op when nothing has been said yet. */
  public replayChatHistory(connection: IClientConnection): void {
    if (this.chatHistory.length === 0) return;
    this.safeSend(connection, JSON.stringify({ type: 'CHAT_HISTORY', messages: this.chatHistory.slice() }));
  }

  /** Remember that a chat line was already relayed on this instance, capping the
   *  set so a long session never balloons memory. */
  private markChatDelivered(id: string) {
    if (this.recentChatIds.size >= 200) {
      this.recentChatIds.clear();
    }
    this.recentChatIds.add(id);
  }

  public getAvailablePlayerId(): string | null {
    const allPlayerIds = this.state.players.map(p => p.id);
    for (const id of allPlayerIds) {
      // Bots occupy their seats permanently: never offer a bot seat to a joiner.
      if (this.botSeats.has(id)) continue;
      if (!this.connections.has(id) && !this.sessionTokens.has(id)) return id;
    }
    return null;
  }

  /** How many human seats are still claimable (not bot-owned, not yet claimed
   *  by a connection or a session token). Drives the room browser's "Join" state. */
  public openSeatCount(): number {
    let count = 0;
    for (const p of this.state.players) {
      if (this.botSeats.has(p.id)) continue;
      if (!this.connections.has(p.id) && !this.sessionTokens.has(p.id)) count++;
    }
    return count;
  }

  /** Live number of seated player connections (spectators excluded). */
  public playerConnectionCount(): number {
    return this.connections.size;
  }

  /** Live number of connected spectators. */
  public spectatorConnectionCount(): number {
    return this.spectatorConnections.size;
  }

  public issueSessionToken(playerId: string): string {
    const token = crypto.randomUUID();
    this.sessionTokens.set(playerId, token);
    this.tokenIssuedAt.set(playerId, Date.now());
    this.saveState();
    return token;
  }

  public revokeSessionToken(playerId: string) {
    this.sessionTokens.delete(playerId);
    this.tokenIssuedAt.delete(playerId);
    this.saveState();
  }

  public verifySessionToken(playerId: string, token: string): boolean {
    return this.sessionTokens.get(playerId) === token;
  }

  /** Issue a one-time spectator credential. The pair is intentionally in-memory
   *  only — spectators vanish with the connections on a server restart. */
  public issueSpectatorToken(): { spectatorId: string; token: string } {
    const spectatorId = `spectator-${crypto.randomUUID()}`;
    const token = crypto.randomUUID();
    this.spectatorTokens.set(spectatorId, token);
    return { spectatorId, token };
  }

  public revokeSpectatorToken(spectatorId: string) {
    this.spectatorTokens.delete(spectatorId);
  }

  public verifySpectatorToken(spectatorId: string, token: string): boolean {
    return this.spectatorTokens.get(spectatorId) === token;
  }
}
