import { Room, generateRoomCode, ROOM_SNAPSHOT_SCHEMA_VERSION, type IRoomSnapshot } from './Room';
import { GAME_CONFIGS, IGameEngine, IGameState, IPlayerAction, IGameEvent, IRandomProvider, createSeededRandom, type GameType } from '@packages/engine-core';
import { RedisStore, redisReviver } from './RedisStore';
import { PubSubManager } from './PubSubManager';
import { resolveTimeoutTargets, type GenericRoomState } from './gameAdapters';
import crypto from 'node:crypto';

const defaultRandomProvider: IRandomProvider = {
  next: () => crypto.randomBytes(4).readUInt32LE(0) / 0xffffffff
};

const ROOM_TTL_MS = 30 * 60 * 1000; // 30 minutes
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000; // Check every 5 minutes
const MAX_ROOMS = 10000;

type Logger = Pick<typeof console, 'log'>;

/**
 * Normalize a persisted room snapshot to the current schema version. Returns
 * null when the snapshot is structurally invalid or from an incompatible
 * future/unknown schema so callers can cleanly discard it (Architecture Rule 16).
 * Unversioned snapshots (pre-schema-version) and explicit v0 snapshots are
 * migrated forward by filling in defaults for fields added since.
 */
export function migrateRoomSnapshot(data: unknown): IRoomSnapshot | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const snapshot = data as Record<string, unknown>;
  if (typeof snapshot.id !== 'string' || snapshot.id.length === 0) return null;
  if (typeof snapshot.gameType !== 'string' || snapshot.gameType.length === 0) return null;
  if (!snapshot.state || typeof snapshot.state !== 'object') return null;

  const version = snapshot.schemaVersion;
  const isLegacy = version === undefined || version === 0;
  if (!isLegacy && version !== ROOM_SNAPSHOT_SCHEMA_VERSION) {
    return null;
  }

  return {
    ...(snapshot as unknown as IRoomSnapshot),
    schemaVersion: ROOM_SNAPSHOT_SCHEMA_VERSION,
    sessionTokens: Array.isArray(snapshot.sessionTokens)
      ? (snapshot.sessionTokens as Array<[string, string]>)
      : [],
    tokenIssuedAt: Array.isArray(snapshot.tokenIssuedAt)
      ? (snapshot.tokenIssuedAt as Array<[string, number]>)
      : [],
    disconnectedAt: Array.isArray(snapshot.disconnectedAt)
      ? (snapshot.disconnectedAt as Array<[string, number]>)
      : [],
    botSeats: Array.isArray(snapshot.botSeats) ? (snapshot.botSeats as string[]) : [],
  };
}

type ManagedRoom = Room<IGameState, IPlayerAction, IGameEvent>;

/** A single row of the public room browser (`GET /rooms`). */
export interface RoomDirectoryEntry {
  roomId: string;
  roomCode: string;
  gameType: string;
  label: string;
  seats: number;
  capacity: number;
  connectedCount: number;
  availableSeats: number;
  status: IGameState['status'];
  isFull: boolean;
  isHotSeat: boolean;
  botCount: number;
  hasBots: boolean;
  spectatorCount: number;
}

export class RoomManager {
  private rooms: Map<string, ManagedRoom> = new Map();
  /** Subset of live rooms that contain at least one server-side bot seat, so
   *  BotController sweeps only rooms that can ever have a bot turn. */
  private botRoomSet: Set<ManagedRoom> = new Set();
  /** Rooms indexed by their human-shareable invite code. Codes are matched
   *  case-insensitively (uppercased at lookup), so `abc123` and `ABC123` hit
   *  the same room. */
  private codeToRoom: Map<string, ManagedRoom> = new Map();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;
  private logger: Logger = console;
  private pubsub: PubSubManager;
  private onBotActivity: ((room: ManagedRoom) => void) | null = null;

  constructor() {
    this.pubsub = new PubSubManager();
    this.startCleanup();
  }

  public setLogger(logger: Logger) {
    this.logger = logger;
  }

  public setPubSubLogger(logger: Logger) {
    this.pubsub.setLogger(logger);
  }

  /** Register a listener notified when a bot room mutates state (used to wake BotController early). */
  public setOnBotActivity(cb: ((room: ManagedRoom) => void) | null) {
    this.onBotActivity = cb;
    for (const room of this.botRoomSet) {
      if (typeof room.setOnBotStateChanged === 'function') {
        room.setOnBotStateChanged(cb ? () => cb(room) : null);
      }
    }
  }

  public createRoom<S extends IGameState, A extends IPlayerAction, E extends IGameEvent>(
    room: Room<S, A, E>
  ): string {
    if (this.rooms.size >= MAX_ROOMS) {
      this.logger.log('[RoomManager] Room capacity reached, rejecting new room');
      throw new Error('Room capacity reached');
    }
    this.rooms.set(room.id, room);
    this.codeToRoom.set(room.roomCode, room);
    if (room.botSeats.size > 0) {
      this.botRoomSet.add(room);
      if (this.onBotActivity && typeof room.setOnBotStateChanged === 'function') {
        const cb = this.onBotActivity;
        room.setOnBotStateChanged(() => cb(room));
      }
    }
    room.setPubSub(this.pubsub);
    return room.id;
  }

  public getRoom(id: string) {
    return this.rooms.get(id);
  }

  /** Look up a room by its short invite code (case-insensitive). */
  public getRoomByCode(code: string) {
    return this.codeToRoom.get(code.trim().toUpperCase());
  }

  /** Resolve a room from either its full UUID id or its shareable invite code.
   *  Exact ids win; otherwise the value is treated as an (uppercased) code. */
  public resolveRoom(idOrCode: string) {
    return this.getRoom(idOrCode) ?? this.getRoomByCode(idOrCode);
  }

  /** Iterate every live room. */
  public *allRooms(): Iterable<Room<IGameState, IPlayerAction, IGameEvent>> {
    yield* this.rooms.values();
  }

  /** Iterate only live rooms that have bot seats. Used by BotController. */
  public *botRooms(): Iterable<Room<IGameState, IPlayerAction, IGameEvent>> {
    yield* this.botRoomSet;
  }

  /** Snapshot of the public rooms for the Lobby browser (`GET /rooms`).
   *  Private rooms are excluded entirely; spectators and empty lobby rooms
   *  that have never been joined still appear so they can be watched. */
  public listPublicRooms(): RoomDirectoryEntry[] {
    const entries: RoomDirectoryEntry[] = [];
    for (const room of this.rooms.values()) {
      if (!room.isPublic) continue;
      const state = room.getState();
      const config = GAME_CONFIGS[room.gameType as GameType];
      const botCount = room.botSeats.size;
      const availableSeats = room.openSeatCount();
      entries.push({
        roomId: room.id,
        roomCode: room.roomCode,
        gameType: room.gameType,
        label: config?.label ?? room.gameType,
        seats: state.players.length,
        capacity: config?.maxPlayers ?? state.players.length,
        connectedCount: room.playerConnectionCount(),
        availableSeats,
        status: state.status,
        isFull: availableSeats === 0,
        isHotSeat: room.isHotSeat,
        botCount,
        hasBots: botCount > 0,
        spectatorCount: room.spectatorConnectionCount()
      });
    }
    return entries;
  }

  public removeRoom(id: string) {
    const room = this.rooms.get(id);
    if (room) {
      room.closeAllConnections();
    }
    this.rooms.delete(id);
    if (room) {
      if (typeof room.setOnBotStateChanged === 'function') {
        room.setOnBotStateChanged(null);
      }
      this.codeToRoom.delete(room.roomCode);
      this.botRoomSet.delete(room);
    }
    RedisStore.del(`room:${id}`).catch(err => this.logger.log(`Redis del error: ${err}`));
  }

  /**
   * Gracefully tear down the manager (Rule 17): stop the cleanup sweep, close
   * every room's connections/turn timers, flush pending snapshot writes, and
   * disconnect Pub/Sub clients.
   */
  public async destroy(): Promise<void> {
    this.stopCleanup();
    this.onBotActivity = null;
    const rooms = Array.from(this.rooms.values());
    this.rooms.clear();
    this.codeToRoom.clear();
    this.botRoomSet.clear();
    await Promise.allSettled(
      rooms.map(async (room) => {
        if (typeof room.setOnBotStateChanged === 'function') {
          room.setOnBotStateChanged(null);
        }
        room.closeAllConnections();
        await room.flushState();
      })
    );
    await this.pubsub.destroy();
  }

  public async initFromRedis(
    engines: Record<string, IGameEngine<IGameState, IPlayerAction, IGameEvent>>,
    rng: IRandomProvider = defaultRandomProvider
  ) {
    const keys = await RedisStore.getKeys('room:*');
    // Read the raw snapshots concurrently and build rooms in bounded batches
    // via Promise.allSettled, rather than one sequential `await` round-trip per
    // room (10k rooms = 10k sequential Redis GETs today).
    const BATCH_SIZE = 50;
    const results: Array<{ key: string; data?: unknown }> = [];
    for (let i = 0; i < keys.length; i += BATCH_SIZE) {
      const batch = keys.slice(i, i + BATCH_SIZE);
      const settled = await Promise.allSettled(
        batch.map(async (key) => {
          const dataStr = await RedisStore.get(key);
          return { key, dataStr };
        })
      );
      settled.forEach((res, idx) => {
        const key = batch[idx]!;
        if (res.status === 'fulfilled' && res.value.dataStr) {
          try {
            results.push({ key, data: JSON.parse(res.value.dataStr, redisReviver) });
          } catch (e) {
            this.logger.log(`[RoomManager] Failed to parse room ${key}: ${e}`);
          }
        }
      });
    }

    // Schema gate (Rule 16): migrate legacy snapshots or discard incompatible
    // ones before constructing rooms, so rolling deploys never rehydrate a
    // mismatched state shape. Structurally invalid snapshots are dropped too.
    const compatible: Array<{ key: string; data: IRoomSnapshot; wasLegacy: boolean }> = [];
    for (const { key, data } of results) {
      const rawVersion =
        data && typeof data === 'object' && 'schemaVersion' in data
          ? (data as { schemaVersion?: unknown }).schemaVersion
          : undefined;
      const migrated = migrateRoomSnapshot(data);
      if (!migrated) {
        this.logger.log(
          `[RoomManager] Discarding incompatible room snapshot ${key} (schemaVersion=${String(rawVersion)}, expected ${ROOM_SNAPSHOT_SCHEMA_VERSION})`
        );
        void RedisStore.del(key).catch(() => {});
        continue;
      }
      compatible.push({ key, data: migrated, wasLegacy: rawVersion === undefined || rawVersion === 0 });
    }

    // Build all rooms in parallel; the constructor no longer writes the snapshot
    // back (rehydrate path), so no redundant persistence round-trips occur here.
    //
    // For legacy snapshots missing a stored invite code, track codes we've
    // already minted in this batch so we never produce duplicates.
    const usedCodes = new Set<string>(
      Array.from(this.codeToRoom.keys()).map((c) => c.trim().toUpperCase())
    );
    const built = await Promise.allSettled(
      compatible.map(async ({ key, data, wasLegacy }) => {
        const engine = engines[data.gameType];
        if (!engine) return null;
        let roomCode = data.roomCode;
        if (!roomCode) {
          // Legacy snapshot (pre-Phase-40) with no stored invite code: mint a
          // fresh one that avoids both live rooms and codes assigned to other
          // rooms in this same batch, then persist it below so a restart before
          // any further mutation rehydrates the same code.
          do {
            roomCode = generateRoomCode();
          } while (usedCodes.has(roomCode));
          usedCodes.add(roomCode);
        }
        const storedSeed =
          typeof data.initialSeed === 'number' && Number.isFinite(data.initialSeed)
            ? data.initialSeed
            : undefined;
        const hasStoredSeed = storedSeed !== undefined;
        const roomRng = hasStoredSeed ? createSeededRandom(storedSeed) : rng;
        const room = new Room(data.id, data.gameType, engine, roomRng, [], data.state, {
          isHotSeat: data.isHotSeat === true,
          ownerPlayerId: data.ownerPlayerId ?? null,
          turnTimeLimitMs: data.turnTimeLimitMs ?? 0,
          botSeats: data.botSeats ?? [],
          isPublic: data.isPublic === true,
          roomCode,
          ...(hasStoredSeed ? { seed: storedSeed } : {}),
        });
        room.loadState(data);
        room.setPubSub(this.pubsub);
        if (!data.roomCode || wasLegacy) {
          // Persist migrated fields (fresh invite code / schemaVersion) so a
          // crash before the room's next state mutation keeps the migrated
          // snapshot instead of re-running migration from stale data.
          room.saveState();
        }
        if (wasLegacy) {
          this.logger.log(`[RoomManager] Migrated legacy room snapshot ${key} to schema v${ROOM_SNAPSHOT_SCHEMA_VERSION}`);
        }
        return room;
      })
    );

    for (const res of built) {
      if (res.status === 'fulfilled' && res.value) {
        this.rooms.set(res.value.id, res.value);
        this.codeToRoom.set(res.value.roomCode, res.value);
        if (res.value.botSeats.size > 0) {
          this.botRoomSet.add(res.value);
          if (this.onBotActivity) {
            const cb = this.onBotActivity;
            const restoredRoom = res.value;
            restoredRoom.setOnBotStateChanged(() => cb(restoredRoom));
          }
        }
        this.logger.log(`[RoomManager] Rehydrated room ${res.value.id} (${res.value.gameType}) from Redis`);
      } else if (res.status === 'rejected') {
        this.logger.log(`[RoomManager] Failed to rehydrate room: ${res.reason}`);
      }
    }
  }

  public get roomCount(): number {
    return this.rooms.size;
  }

  private startCleanup() {
    this.cleanupTimer = setInterval(() => {
      const now = Date.now();
      for (const [id, room] of this.rooms) {
        // Idle timeout
        if (now - room.lastActivity > ROOM_TTL_MS) {
          this.logger.log(`[RoomManager] Removing idle room ${id} (idle for ${Math.round((now - room.lastActivity) / 1000 / 60)}m)`);
          if (typeof room.setOnBotStateChanged === 'function') {
            room.setOnBotStateChanged(null);
          }
          room.closeAllConnections();
          this.rooms.delete(id);
          this.codeToRoom.delete(room.roomCode);
          this.botRoomSet.delete(room);
          RedisStore.del(`room:${id}`).catch(() => {});
          continue;
        }

        // Token expiry (5 mins)
        for (const [playerId, issuedAt] of room.tokenIssuedAt.entries()) {
           if (now - issuedAt > 5 * 60 * 1000) {
              this.logger.log(`[RoomManager] Revoking unredeemed session token for player ${playerId} in room ${id}`);
              room.revokeSessionToken(playerId);
           }
        }

        // Forfeit on 5-min disconnect for active (or pending-discard / pending-step) player
        const state = room.getState() as unknown as GenericRoomState;
        if (state && (!state.status || state.status === 'IN_PROGRESS')) {
          const initialPhase = state.phase;
          const targets = resolveTimeoutTargets(room.gameType, state);
          for (const target of targets) {
            const latestState = room.getState() as unknown as GenericRoomState;
            if (latestState.status !== 'IN_PROGRESS' || latestState.phase !== initialPhase) break;
            const disconnectedAt = room.disconnectedAt.get(target.playerId);
            if (disconnectedAt && now - disconnectedAt > 5 * 60 * 1000) {
              this.logger.log(`[RoomManager] Player ${target.playerId} in room ${id} disconnected for >5 mins. Forfeiting step.`);
              room.disconnectedAt.delete(target.playerId);
              room.dispatch(target.action);
            }
          }
        }
      }
    }, CLEANUP_INTERVAL_MS);

    // Don't let the timer prevent process exit
    if (this.cleanupTimer.unref) {
      this.cleanupTimer.unref();
    }
  }

  public stopCleanup() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }
}

export const roomManager = new RoomManager();
