import { Room, generateRoomCode } from './Room';
import { GAME_CONFIGS, IGameEngine, IGameState, IPlayerAction, IGameEvent, IRandomProvider, type GameType } from '@packages/engine-core';
import { RedisStore, redisReviver } from './RedisStore';
import { PubSubManager } from './PubSubManager';
import crypto from 'node:crypto';

const defaultRandomProvider: IRandomProvider = {
  next: () => crypto.randomBytes(4).readUInt32LE(0) / 0xffffffff
};

const ROOM_TTL_MS = 30 * 60 * 1000; // 30 minutes
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000; // Check every 5 minutes
const MAX_ROOMS = 10000;

type Logger = Pick<typeof console, 'log'>;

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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private rooms: Map<string, Room<any, any, any>> = new Map();
  /** Subset of live rooms that contain at least one server-side bot seat, so
   *  BotController sweeps only rooms that can ever have a bot turn. */
  private botRoomSet: Set<Room<any, any, any>> = new Set();
  /** Rooms indexed by their human-shareable invite code. Codes are matched
   *  case-insensitively (uppercased at lookup), so `abc123` and `ABC123` hit
   *  the same room. */
  private codeToRoom: Map<string, Room<any, any, any>> = new Map();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;
  private logger: Logger = console;
  private pubsub: PubSubManager;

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
      this.codeToRoom.delete(room.roomCode);
      this.botRoomSet.delete(room);
    }
    RedisStore.del(`room:${id}`).catch(err => this.logger.log(`Redis del error: ${err}`));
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
    const results: Array<{ key: string; data?: any }> = [];
    for (let i = 0; i < keys.length; i += BATCH_SIZE) {
      const batch = keys.slice(i, i + BATCH_SIZE);
      const settled = await Promise.allSettled(
        batch.map(async (key) => {
          const dataStr = await RedisStore.get(key);
          return { key, dataStr };
        })
      );
      settled.forEach((res, idx) => {
        if (res.status === 'fulfilled' && res.value.dataStr) {
          try {
            results.push({ key: batch[idx]!, data: JSON.parse(res.value.dataStr, redisReviver) });
          } catch (e) {
            this.logger.log(`[RoomManager] Failed to parse room ${batch[idx]}: ${e}`);
          }
        }
      });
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
      results.map(async ({ data }) => {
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
        const room = new Room(data.id, data.gameType, engine, rng, [], data.state, {
          isHotSeat: data.isHotSeat === true,
          ownerPlayerId: data.ownerPlayerId ?? null,
          turnTimeLimitMs: data.turnTimeLimitMs ?? 0,
          botSeats: data.botSeats ?? [],
          isPublic: data.isPublic === true,
          roomCode
        });
        room.loadState(data);
        room.setPubSub(this.pubsub);
        if (!data.roomCode) {
          // The fresh code lives only in memory so far; write it back now so it
          // survives a crash before the room's next state mutation.
          room.saveState();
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
        const state = room.getState() as unknown as {
          status?: string;
          phase?: string;
          activePlayerId?: string | null;
          currentPlayerIndex?: number;
          players?: ReadonlyArray<{ id: string }>;
          turnPhase?: string;
          pendingDiscards?: Readonly<Record<string, number>>;
          pendingPlayers?: readonly string[];
        };
        if (state && (!state.status || state.status === 'IN_PROGRESS')) {
          if (room.gameType === 'night-of-the-ninja') {
            const targets = (state.pendingPlayers && state.pendingPlayers.length > 0)
              ? state.pendingPlayers
              : (state.activePlayerId ? [state.activePlayerId] : []);
            for (const targetId of targets) {
              const latestState = room.getState() as unknown as { status?: string; phase?: string };
              if (latestState.status !== 'IN_PROGRESS' || latestState.phase !== state.phase) break;
              const disconnectedAt = room.disconnectedAt.get(targetId);
              if (disconnectedAt && now - disconnectedAt > 5 * 60 * 1000) {
                this.logger.log(`[RoomManager] Player ${targetId} in room ${id} disconnected for >5 mins. Forfeiting step.`);
                room.disconnectedAt.delete(targetId);
                room.dispatch({ type: 'FORCE_TIMEOUT_STEP', playerId: targetId } as any);
              }
            }
          } else if (room.gameType === 'catan' && state.turnPhase === 'DISCARD_PHASE') {
            for (const discarderId of Object.keys(state.pendingDiscards ?? {})) {
              const disconnectedAt = room.disconnectedAt.get(discarderId);
              if (disconnectedAt && now - disconnectedAt > 5 * 60 * 1000) {
                this.logger.log(`[RoomManager] Player ${discarderId} in room ${id} disconnected for >5 mins during discard. Auto-discarding.`);
                room.disconnectedAt.delete(discarderId);
                room.dispatch({ type: 'FORCE_SUBPHASE_STEP', playerId: discarderId } as any);
              }
            }
          } else {
            const activeId = state.activePlayerId ?? (state.players && state.players[state.currentPlayerIndex || 0]?.id);
            if (activeId) {
              const disconnectedAt = room.disconnectedAt.get(activeId);
              if (disconnectedAt && now - disconnectedAt > 5 * 60 * 1000) {
                if (room.gameType === 'scotland-yard') {
                  this.logger.log(`[RoomManager] Player ${activeId} in room ${id} disconnected for >5 mins. Forfeiting turn.`);
                  room.disconnectedAt.delete(activeId);
                  room.dispatch({ type: 'SKIP_TURN', playerId: activeId } as any);
                } else if (room.gameType === 'monopoly' || (room.gameType === 'catan' && (!state.turnPhase || state.turnPhase === 'MAIN_TURN'))) {
                  this.logger.log(`[RoomManager] Player ${activeId} in room ${id} disconnected for >5 mins. Forfeiting turn.`);
                  room.disconnectedAt.delete(activeId);
                  room.dispatch({ type: 'FORCE_END_TURN', playerId: activeId } as any);
                } else if (room.gameType === 'catan') {
                  this.logger.log(`[RoomManager] Player ${activeId} in room ${id} disconnected for >5 mins in ${state.turnPhase}. Advancing sub-phase.`);
                  room.disconnectedAt.delete(activeId);
                  room.dispatch({ type: 'FORCE_SUBPHASE_STEP', playerId: activeId } as any);
                }
              }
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
