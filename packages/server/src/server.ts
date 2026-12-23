import Fastify from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { roomManager } from './RoomManager';
import { Room, createChatMessage, generateRoomCode } from './Room';
import { BotController } from './BotController';
import { RedisStore } from './RedisStore';
import { ErrorCodes, type ErrorCode } from './errorCodes';
import { CatanBot, CluedoBot, MonopolyBot, NightOfTheNinjaBot, ScotlandYardBot, SplendorBot, TicketToRideBot } from '@packages/ai';
import { MonopolyEngine } from '@packages/monopoly-engine';
import { CatanEngine } from '@packages/catan-engine';
import { ScotlandYardEngine } from '@packages/scotland-yard-engine';
import { NightOfTheNinjaEngine } from '@packages/night-of-the-ninja-engine';
import { CluedoEngine } from '@packages/cluedo-engine';
import { TicketToRideEngine } from '@packages/ticket-to-ride-engine';
import { SplendorEngine } from '@packages/splendor-engine';
import type { IGameEngine, IGameState, IPlayerAction, IGameEvent } from '@packages/engine-core';
import { GAME_CONFIGS, isGameType, createSeededRandom } from '@packages/engine-core';
import { actionSchemaByGame, dispatchOptionsSchema } from './schemas';
import { isSystemAction } from './gameAdapters';
import crypto from 'node:crypto';

export const ENGINES: Record<string, IGameEngine<IGameState, IPlayerAction, IGameEvent>> = {
  'monopoly': MonopolyEngine,
  'catan': CatanEngine,
  'scotland-yard': ScotlandYardEngine,
  'night-of-the-ninja': NightOfTheNinjaEngine,
  'cluedo': CluedoEngine,
  'ticket-to-ride': TicketToRideEngine,
  'splendor': SplendorEngine
};

/** Global bot controller; drives AI seats in any live room. */
const BOT_TICK_MS = Number(process.env.BOT_TICK_MS) || 1000;
export const botController = new BotController(roomManager, { tickIntervalMs: BOT_TICK_MS });
botController.registerStrategy('monopoly', new MonopolyBot());
botController.registerStrategy('scotland-yard', new ScotlandYardBot());
botController.registerStrategy('catan', new CatanBot());
botController.registerStrategy('night-of-the-ninja', new NightOfTheNinjaBot());
botController.registerStrategy('cluedo', new CluedoBot());
botController.registerStrategy('ticket-to-ride', new TicketToRideBot());
botController.registerStrategy('splendor', new SplendorBot());

const DEFAULT_CORS_ORIGINS = ['http://localhost:5173', 'http://localhost:8080'];
const HOST = process.env.HOST ?? '0.0.0.0';
const PORT = Number(process.env.PORT) || 3000;
const TURN_TIME_LIMIT_MS = Number(process.env.TURN_TIME_LIMIT_MS) || 0;
const CORS_ORIGINS = (process.env.CORS_ORIGIN ?? DEFAULT_CORS_ORIGINS.join(','))
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

/** Hard byte cap for inbound WebSocket frames (Rule 21). */
export const WS_MAX_PAYLOAD_BYTES = 64 * 1024;

/** Best-effort Origin check for WebSocket upgrades (browsers bypass CORS
 *  preflight on WS upgrades). Non-browser clients that omit Origin are allowed;
 *  a present Origin must match the configured CORS allowlist (Rule 21). */
export function isWsOriginAllowed(
  origin: string | undefined,
  allowedOrigins: readonly string[] = CORS_ORIGINS
): boolean {
  if (!origin) return true;
  if (allowedOrigins.includes('*')) return true;
  return allowedOrigins.includes(origin);
}

function sendError(
  socket: { send: (data: string) => void },
  error: string,
  code: ErrorCode
): void {
  // Rule 11: every socket send is isolated so a closing/broken socket cannot
  // throw outside the request handler and abort sibling work.
  try {
    socket.send(JSON.stringify({ type: 'ERROR', error, code }));
  } catch {
    // Ignore send failures on dead sockets.
  }
}

/** Per-socket token bucket: refills `refillPerSec` tokens each second up to
 *  `maxBurst`, starting with `initial` tokens. Prevents chat/action spam from
 *  flooding the broadcast pipeline. */
export function createTokenBucket(maxBurst: number, refillPerSec: number, initial = maxBurst) {
  let tokens = initial;
  let lastRefill = Date.now();
  return {
    consume(): boolean {
      const now = Date.now();
      const elapsedSec = Math.max(0, now - lastRefill) / 1000;
      tokens = Math.min(maxBurst, tokens + elapsedSec * refillPerSec);
      lastRefill = now;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    }
  };
}

/** Handle an inbound CHAT line for an authenticated socket. Invalid lines get an
 *  ERROR reply to the sender only and are never relayed. */
function handleChatMessage(room: Room<IGameState, IPlayerAction, IGameEvent>, senderId: string, senderRole: 'player' | 'spectator', socket: { send: (data: string) => void }, raw: unknown) {
  const message = createChatMessage(raw, senderId, senderRole, room.id);
  if (!message) {
    sendError(socket, 'Invalid message', ErrorCodes.INVALID_MESSAGE);
    return;
  }
  room.broadcastChat(message);
}

export interface BuildAppOptions {
  /** Override the global HTTP rate-limit window cap (default: 100 req/min). */
  rateLimitMax?: number;
}

export const buildApp = (logger: boolean = true, options: BuildAppOptions = {}) => {
  const fastify = Fastify({ logger });
  roomManager.setLogger({ log: (msg: string) => fastify.log.info(msg) });
  roomManager.setPubSubLogger({ log: (msg: string) => fastify.log.info(msg) });

  fastify.register(cors, { origin: CORS_ORIGINS });
  fastify.register(rateLimit, { max: options.rateLimitMax ?? 100, timeWindow: '1 minute' });
  fastify.register(fastifyWebsocket, {
    options: {
      maxPayload: WS_MAX_PAYLOAD_BYTES,
      // Rule 21: validate a browser-supplied Origin before completing the
      // WebSocket upgrade (CORS preflight does not apply to browser WS).
      verifyClient: (
        info: { origin?: string; req?: { headers?: Record<string, string | string[] | undefined> } },
        cb: (verify: boolean, code?: number, name?: string) => void
      ) => {
        const headerOrigin = info.req?.headers?.origin;
        const origin = info.origin ?? (Array.isArray(headerOrigin) ? headerOrigin[0] : headerOrigin);
        if (isWsOriginAllowed(origin)) {
          cb(true);
          return;
        }
        cb(false, 403, 'Origin not allowed');
      },
    },
  });

  // Register routes inside an async plugin so @fastify/rate-limit has finished
  // installing its onRoute hook before any route is declared.
  fastify.register(async function (fastify) {
    // Rule 18: lightweight liveness/readiness probes for Docker/Compose and
    // reverse proxies. Liveness stays cheap; readiness pings Redis when configured.
    fastify.get('/healthz', { config: { rateLimit: false } }, async () => ({ status: 'ok' }));
    fastify.get('/readyz', { config: { rateLimit: false } }, async (_request, reply) => {
      const redisConfigured = Boolean(process.env.REDIS_URL);
      if (redisConfigured) {
        const healthy = await RedisStore.ping();
        if (!healthy) {
          return reply.status(503).send({ status: 'unavailable', redis: 'unavailable' });
        }
        return { status: 'ok', redis: 'ok' };
      }
      return { status: 'ok', redis: 'disabled' };
    });

    fastify.post<{ Body: { playerCount?: number; gameType?: string; hotSeat?: boolean; bots?: string[]; isPublic?: boolean } }>('/rooms', async (request, reply) => {
      const body = request.body || {};
      const gameType = body.gameType || 'monopoly';

      if (!isGameType(gameType)) {
        return reply.status(400).send({ error: 'Unknown game type' });
      }

      const config = GAME_CONFIGS[gameType];
      const playerCount = body.playerCount ?? config.minPlayers;

      if (typeof playerCount !== 'number' || !Number.isInteger(playerCount) ||
          playerCount < config.minPlayers || playerCount > config.maxPlayers) {
        return reply.status(400).send({
          error: `${GAME_CONFIGS[gameType].label} requires ${config.minPlayers} to ${config.maxPlayers} players.`
        });
      }

      const playerIds = Array.from({ length: playerCount }, (_, i) => `p${i + 1}`);

      // Bot seats fill unspecified player slots; unknown ids (not real seats) are ignored.
      const botSeats = Array.isArray(body.bots) ? body.bots.filter(id => playerIds.includes(id)) : [];

      const roomId = crypto.randomUUID();

      const engine = Object.prototype.hasOwnProperty.call(ENGINES, gameType) ? ENGINES[gameType] : undefined;
      if (!engine) {
        return reply.status(400).send({ error: 'Unknown game type' });
      }

      // Hot-seat rooms are driven by a single shared browser, so the creator's
      // session may act for any seat (see the WS dispatch rule below).
      const isHotSeat = body.hotSeat === true;
      const isPublic = body.isPublic === true;

      // Shareable short code for invite links (`?join=<code>`). Regenerate on the
      // (astronomically unlikely) collision with a live room's code.
      let roomCode = generateRoomCode();
      while (roomManager.getRoomByCode(roomCode)) {
        roomCode = generateRoomCode();
      }

      const seed = crypto.randomBytes(4).readUInt32LE(0);
      const room = new Room<IGameState, IPlayerAction, IGameEvent>(
        roomId, gameType, engine, createSeededRandom(seed), playerIds, undefined,
        { isHotSeat, ownerPlayerId: isHotSeat ? playerIds[0]! : null, turnTimeLimitMs: TURN_TIME_LIMIT_MS, botSeats, isPublic, roomCode, seed }
      );
      roomManager.createRoom(room);

      // Auto-join the creator to the first available slot
      const playerId = playerIds[0]!;
      const sessionToken = room.issueSessionToken(playerId);

      return { roomId, roomCode, playerIds, gameType, isHotSeat, isPublic, playerId, sessionToken };
    });

    fastify.get<{ Querystring: { gameType?: string } }>('/rooms', async (request, reply) => {
      const gameType = request.query.gameType;
      if (gameType !== undefined && gameType !== '') {
        if (!isGameType(gameType)) {
          return reply.status(400).send({ error: 'Unknown game type' });
        }
      }
      let rooms = roomManager.listPublicRooms();
      if (gameType && isGameType(gameType)) {
        rooms = rooms.filter(r => r.gameType === gameType);
      }
      return { rooms };
    });

    fastify.post<{ Params: { roomId: string } }>('/rooms/:roomId/join', async (request, reply) => {
      // The param accepts either the full UUID id or the shareable invite code.
      const room = roomManager.resolveRoom(request.params.roomId);

      if (!room) {
        return reply.status(404).send({ error: 'Room not found' });
      }

      const availableId = room.getAvailablePlayerId();
      if (!availableId) {
        return reply.status(400).send({ error: 'Room is full' });
      }

      const sessionToken = room.issueSessionToken(availableId);
      return { roomId: room.id, roomCode: room.roomCode, playerId: availableId, gameType: room.gameType, sessionToken };
    });

    fastify.post<{ Params: { roomId: string } }>('/rooms/:roomId/spectate', async (request, reply) => {
      // The param accepts either the full UUID id or the shareable invite code.
      const room = roomManager.resolveRoom(request.params.roomId);

      if (!room) {
        return reply.status(404).send({ error: 'Room not found' });
      }

      // Spectators may watch any room at any time — full games, hot-seat games,
      // bot-filled games — without ever occupying a seat.
      const { spectatorId, token } = room.issueSpectatorToken();
      return { roomId: room.id, roomCode: room.roomCode, gameType: room.gameType, spectatorId, token };
    });
  });

  fastify.register(async function (fastify) {
    fastify.get<{ Params: { roomId: string }; Querystring: { playerId?: string, token?: string, spectatorId?: string } }>('/rooms/:roomId/ws', { websocket: true }, (socket, req) => {
      const roomId = req.params.roomId;
      const room = roomManager.getRoom(roomId);

      if (!room) {
        socket.close(1008, 'Room not found');
        return;
      }

      const playerId = req.query.playerId;
      const token = req.query.token;
      const spectatorId = req.query.spectatorId;

      if (!token || (!playerId && !spectatorId)) {
        socket.close(1008, 'playerId/spectatorId and token required in query');
        return;
      }

      // Spectator connections only observe the game: they receive the
      // hidden-info projection and their inbound messages are never dispatched.
      if (spectatorId) {
        if (!room.verifySpectatorToken(spectatorId, token)) {
          socket.close(1008, 'Invalid session token');
          return;
        }

        const connection = {
          send: (data: string) => socket.send(data),
          close: () => socket.close()
        };
        room.addSpectatorConnection(spectatorId, connection);
        // Catch up a late-joining spectator on what was already said.
        room.replayChatHistory(connection);
        fastify.log.info(`[WS] Spectator ${spectatorId} connected to room ${roomId}`);

        let isAlive = true;
        socket.on('pong', () => { isAlive = true; });
        const pingInterval = setInterval(() => {
          if (!isAlive) {
            socket.terminate();
            clearInterval(pingInterval);
            return;
          }
          isAlive = false;
          socket.ping();
        }, 30000);
        pingInterval.unref?.();

        // Spectators may participate in chat, and only chat: game actions from a
        // spectator socket are never dispatched and would otherwise be dropped.
        const spectatorLimiter = createTokenBucket(20, 10, 10);
        socket.on('message', (message: string) => {
          if (!spectatorLimiter.consume()) {
            sendError(socket, 'Rate limit exceeded', ErrorCodes.RATE_LIMITED);
            return;
          }
          try {
            const parsed = JSON.parse(message.toString());
            if (parsed && parsed.type === 'CHAT') {
              handleChatMessage(room, spectatorId, 'spectator', socket, parsed);
            }
          } catch {
            sendError(socket, 'Invalid payload', ErrorCodes.INVALID_PAYLOAD);
          }
        });

        socket.on('close', (code, reason) => {
          clearInterval(pingInterval);
          fastify.log.info(`[WS] Spectator ${spectatorId} disconnected from room ${roomId}. Code: ${code}, Reason: ${reason}`);
          room.removeSpectatorConnection(spectatorId, connection);
        });
        socket.on('error', (err) => {
          fastify.log.error(`[WS] Error for room ${roomId}: ${err.message}`);
        });
        return;
      }

      // Remaining path is the player flow; re-narrow the discriminated union.
      if (!playerId || !token) {
        socket.close(1008, 'playerId/spectatorId and token required in query');
        return;
      }

      if (!room.verifySessionToken(playerId, token)) {
        socket.close(1008, 'Invalid session token');
        return;
      }

      const connection = {
        send: (data: string) => socket.send(data),
        close: () => socket.close()
      };
      room.addConnection(playerId, connection);
      // Catch up a late-joining player on what was already said.
      room.replayChatHistory(connection);
      fastify.log.info(`[WS] Connection established for room ${roomId} player ${playerId}`);

      const actionSchema = actionSchemaByGame[room.gameType as keyof typeof actionSchemaByGame];
      if (!actionSchema) {
        socket.close(1008, 'Unsupported game type');
        return;
      }

      let isAlive = true;
      socket.on('pong', () => { isAlive = true; });
      const pingInterval = setInterval(() => {
        if (!isAlive) {
          socket.terminate();
          clearInterval(pingInterval);
          return;
        }
        isAlive = false;
        socket.ping();
      }, 30000);
      pingInterval.unref?.();

      const playerLimiter = createTokenBucket(20, 10, 10);
      socket.on('message', (message: string) => {
        if (!playerLimiter.consume()) {
          sendError(socket, 'Rate limit exceeded', ErrorCodes.RATE_LIMITED);
          return;
        }

        let raw: unknown;
        try {
          raw = JSON.parse(message.toString());
        } catch {
          sendError(socket, 'Invalid payload', ErrorCodes.INVALID_PAYLOAD);
          return;
        }
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          sendError(socket, 'Invalid payload', ErrorCodes.INVALID_SCHEMA);
          return;
        }
        const parsedFrame = raw as Record<string, unknown>;

        // Chat is not a game action: it is validated and relayed directly,
        // entirely outside the engine's action schema.
        if (parsedFrame.type === 'CHAT') {
          handleChatMessage(room, playerId, 'player', socket, parsedFrame);
          return;
        }
        // Hot-seat owner may switch which local seat's projection is streamed
        // to the shared browser during pass-the-device handoff.
        if (parsedFrame.type === 'HOTSEAT_VIEWER') {
          if (!room.isHotSeat || playerId !== room.ownerPlayerId) {
            sendError(socket, 'Hot-seat viewer switching is only allowed for the hot-seat owner', ErrorCodes.FORBIDDEN);
            return;
          }
          const targetId = typeof parsedFrame.playerId === 'string' ? parsedFrame.playerId : null;
          if (!room.setHotSeatViewer(targetId)) {
            sendError(socket, 'Invalid hot-seat viewer seat', ErrorCodes.INVALID_VIEWER);
          }
          return;
        }

        let action: unknown;
        const dispatchOptions: { expectedVersion?: number; clientSeq?: number } = {};
        try {
          action = actionSchema.parse(parsedFrame);
          const envelope = dispatchOptionsSchema.parse(parsedFrame);
          if (envelope.expectedVersion !== undefined) dispatchOptions.expectedVersion = envelope.expectedVersion;
          if (envelope.clientSeq !== undefined) dispatchOptions.clientSeq = envelope.clientSeq;
        } catch {
          sendError(socket, 'Invalid payload', ErrorCodes.INVALID_SCHEMA);
          return;
        }

        // Rule 7/8: server-only timeout/auto-step actions are never accepted
        // from a client socket, even when the schema admits their shape.
        if (isSystemAction(action)) {
          room.rejectAction(
            playerId,
            'System timeout actions cannot be submitted by players',
            ErrorCodes.FORBIDDEN
          );
          return;
        }

        // CRITICAL-1: force playerId to the authenticated socket identity,
        // ignoring any client-supplied value to prevent impersonation.
        // EXCEPTION (hot-seat): in a hot-seat room every seat belongs to the
        // owner's single shared browser, so the owner's session is trusted to
        // dispatch on behalf of any of the room's seats. Other seats in the
        // same room (e.g. online joiners) stay strictly bound to their own id.
        let dispatchPlayerId: string = playerId;
        const claimedPlayerId = (action as { playerId?: string }).playerId;
        if (
          room.isHotSeat &&
          playerId === room.ownerPlayerId &&
          claimedPlayerId &&
          room.hasPlayer(claimedPlayerId) &&
          !room.isBot(claimedPlayerId)
        ) {
          dispatchPlayerId = claimedPlayerId;
        }
        room.dispatch(
          { ...(action as object), playerId: dispatchPlayerId } as Parameters<typeof room.dispatch>[0],
          dispatchOptions
        );
      });

      socket.on('close', (code, reason) => {
        clearInterval(pingInterval);
        fastify.log.info(`[WS] Connection closed for room ${roomId} player ${playerId}. Code: ${code}, Reason: ${reason}`);
        room.removeConnection(playerId, connection);
      });

      socket.on('error', (err) => {
        fastify.log.error(`[WS] Error for room ${roomId}: ${err.message}`);
      });
    });
  });

  return fastify;
};

export const start = async () => {
  const fastify = buildApp(process.env.LOG_ENABLED !== 'false');

  // Rule 20: in production with Redis configured, fail fast if Redis is
  // unreachable after bounded retries rather than serving broken rooms.
  if (process.env.NODE_ENV === 'production' && process.env.REDIS_URL) {
    const redisReady = await waitForRedisReady();
    if (!redisReady) {
      fastify.log.error('[Server] Redis is unreachable in production; aborting startup');
      await fastify.close().catch(() => {});
      await RedisStore.disconnect().catch(() => {});
      process.exit(1);
      return;
    }
  }

  try {
    await fastify.listen({ port: PORT, host: HOST });
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
  botController.start();
  roomManager.setOnBotActivity(room => botController.scheduleRoom(room));
  // Rehydrate persisted rooms in the background so the server begins serving
  // immediately rather than delaying time-to-serve behind thousands of Redis
  // GETs. Rooms become joinable as they are restored. Errors are logged by the
  // RoomManager and never crash the process.
  void roomManager.initFromRedis(ENGINES).catch(err => {
    fastify.log.error(`[RoomManager] Rehydration failed: ${err}`);
  });

  // Rule 17: graceful shutdown on SIGTERM/SIGINT.
  let shuttingDown = false;
  const handleSignal = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    fastify.log.info(`[Server] Received ${signal}; shutting down gracefully`);
    void shutdown(fastify)
      .then(() => process.exit(0))
      .catch((err) => {
        fastify.log.error(`[Server] Shutdown error: ${err}`);
        process.exit(1);
      });
  };
  process.once('SIGTERM', () => handleSignal('SIGTERM'));
  process.once('SIGINT', () => handleSignal('SIGINT'));
};

/** Bounded Redis readiness check used at production boot (Rule 20). */
export async function waitForRedisReady(options: {
  attempts?: number;
  retryDelayMs?: number;
  pingTimeoutMs?: number;
  ping?: () => Promise<boolean>;
} = {}): Promise<boolean> {
  const attempts = Math.max(1, options.attempts ?? 5);
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 1000);
  const pingTimeoutMs = Math.max(1, options.pingTimeoutMs ?? 2000);
  const ping = options.ping ?? (() => RedisStore.ping());

  for (let attempt = 1; attempt <= attempts; attempt++) {
    let ok = false;
    try {
      const timeout = new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), pingTimeoutMs);
        timer.unref?.();
      });
      ok = await Promise.race([
        Promise.resolve().then(ping).catch(() => false),
        timeout,
      ]);
    } catch {
      ok = false;
    }
    if (ok) return true;
    if (attempt < attempts && retryDelayMs > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, retryDelayMs);
        timer.unref?.();
      });
    }
  }
  return false;
}

/**
 * Graceful shutdown orchestration (Rule 17): stop bots, stop accepting new
 * HTTP/WS traffic, close sockets/turn timers, flush pending snapshot writes,
 * then disconnect Redis before the process exits.
 */
export async function shutdown(fastify: ReturnType<typeof buildApp>): Promise<void> {
  botController.stop();
  roomManager.setOnBotActivity(null);
  try {
    await fastify.close();
  } catch (err) {
    fastify.log.error(`[Server] Error closing HTTP server: ${err}`);
  }
  try {
    await roomManager.destroy();
  } catch (err) {
    fastify.log.error(`[Server] Error destroying room manager: ${err}`);
  }
  try {
    await RedisStore.disconnect();
  } catch (err) {
    fastify.log.error(`[Server] Error disconnecting Redis: ${err}`);
  }
}

if (typeof require !== 'undefined' && require.main === module) {
  start();
}