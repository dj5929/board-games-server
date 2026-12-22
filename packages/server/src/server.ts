import Fastify from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { roomManager } from './RoomManager';
import { Room, createChatMessage, generateRoomCode } from './Room';
import { BotController } from './BotController';
import { CatanBot, CluedoBot, MonopolyBot, NightOfTheNinjaBot, ScotlandYardBot, SplendorBot, TicketToRideBot } from '@packages/ai';
import { MonopolyEngine } from '@packages/monopoly-engine';
import { CatanEngine } from '@packages/catan-engine';
import { ScotlandYardEngine } from '@packages/scotland-yard-engine';
import { NightOfTheNinjaEngine } from '@packages/night-of-the-ninja-engine';
import { CluedoEngine } from '@packages/cluedo-engine';
import { TicketToRideEngine } from '@packages/ticket-to-ride-engine';
import { SplendorEngine } from '@packages/splendor-engine';
import type { IGameEngine, IGameState, IPlayerAction, IGameEvent } from '@packages/engine-core';
import { GAME_CONFIGS, isGameType } from '@packages/engine-core';
import { actionSchemaByGame } from './schemas';
import crypto from 'node:crypto';

const CryptoRandomProvider = {
  next: () => crypto.randomBytes(4).readUInt32LE(0) / 0xffffffff
};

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
    socket.send(JSON.stringify({ type: 'ERROR', error: 'Invalid message' }));
    return;
  }
  room.broadcastChat(message);
}

export const buildApp = (logger: boolean = true) => {
  const fastify = Fastify({ logger });
  roomManager.setLogger({ log: (msg: string) => fastify.log.info(msg) });
  roomManager.setPubSubLogger({ log: (msg: string) => fastify.log.info(msg) });

  fastify.register(cors, { origin: CORS_ORIGINS });
  fastify.register(rateLimit, { max: 100, timeWindow: '1 minute' });
  fastify.register(fastifyWebsocket);

  // Register routes inside an async plugin so @fastify/rate-limit has finished
  // installing its onRoute hook before any route is declared.
  fastify.register(async function (fastify) {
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

      const room = new Room<IGameState, IPlayerAction, IGameEvent>(
        roomId, gameType, engine, CryptoRandomProvider, playerIds, undefined,
        { isHotSeat, ownerPlayerId: isHotSeat ? playerIds[0]! : null, turnTimeLimitMs: TURN_TIME_LIMIT_MS, botSeats, isPublic, roomCode }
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

        // Spectators may participate in chat, and only chat: game actions from a
        // spectator socket are never dispatched and would otherwise be dropped.
        const spectatorLimiter = createTokenBucket(20, 10, 10);
        socket.on('message', (message: string) => {
          if (!spectatorLimiter.consume()) {
            socket.send(JSON.stringify({ type: 'ERROR', error: 'Rate limit exceeded' }));
            return;
          }
          try {
            const parsed = JSON.parse(message.toString());
            if (parsed.type === 'CHAT') {
              handleChatMessage(room, spectatorId, 'spectator', socket, parsed);
            }
          } catch {
            socket.send(JSON.stringify({ type: 'ERROR', error: 'Invalid payload' }));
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

      const playerLimiter = createTokenBucket(20, 10, 10);
      socket.on('message', (message: string) => {
        if (!playerLimiter.consume()) {
           socket.send(JSON.stringify({ type: 'ERROR', error: 'Rate limit exceeded' }));
           return;
        }

        try {
          const parsed = JSON.parse(message.toString());
          // Chat is not a game action: it is validated and relayed directly,
          // entirely outside the engine's action schema.
          if (parsed.type === 'CHAT') {
            handleChatMessage(room, playerId, 'player', socket, parsed);
            return;
          }
          // Hot-seat owner may switch which local seat's projection is streamed
          // to the shared browser during pass-the-device handoff.
          if (parsed.type === 'HOTSEAT_VIEWER') {
            if (!room.isHotSeat || playerId !== room.ownerPlayerId) {
              socket.send(JSON.stringify({ type: 'ERROR', error: 'Hot-seat viewer switching is only allowed for the hot-seat owner' }));
              return;
            }
            const targetId = typeof parsed.playerId === 'string' ? parsed.playerId : null;
            if (!room.setHotSeatViewer(targetId)) {
              socket.send(JSON.stringify({ type: 'ERROR', error: 'Invalid hot-seat viewer seat' }));
            }
            return;
          }
          const action = actionSchema.parse(parsed);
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
          room.dispatch({ ...(action as object), playerId: dispatchPlayerId } as Parameters<typeof room.dispatch>[0]);
        } catch {
          socket.send(JSON.stringify({ type: 'ERROR', error: 'Invalid payload' }));
        }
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
};

if (typeof require !== 'undefined' && require.main === module) {
  start();
}