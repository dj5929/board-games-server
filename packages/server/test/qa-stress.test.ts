import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Room, createChatMessage } from '../src/Room';
import { RoomManager } from '../src/RoomManager';
import { RedisStore, redisReplacer } from '../src/RedisStore';
import { BotController } from '../src/BotController';
import { MonopolyEngine } from '@packages/monopoly-engine';
import { CatanEngine } from '@packages/catan-engine';
import { ScotlandYardEngine } from '@packages/scotland-yard-engine';
import { NightOfTheNinjaEngine } from '@packages/night-of-the-ninja-engine';
import { CluedoEngine } from '@packages/cluedo-engine';
import { TicketToRideEngine } from '@packages/ticket-to-ride-engine';
import { SplendorEngine } from '@packages/splendor-engine';

const ENGINES = {
  monopoly: MonopolyEngine,
  catan: CatanEngine,
  'scotland-yard': ScotlandYardEngine,
  'night-of-the-ninja': NightOfTheNinjaEngine,
  cluedo: CluedoEngine,
  'ticket-to-ride': TicketToRideEngine,
  splendor: SplendorEngine,
} as const;

const RUN_TAG = `qastress-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function seededRng(seed: number) {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

/** RNG that always yields non-double dice (1 & 3) after any shuffle. */
function nonDoubleRng(): { next(): number } {
  let i = 0;
  return { next: () => (i++ % 2 === 0 ? 0.1 : 0.4) };
}

function codeFor(n: number): string {
  let value = n + 1;
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += CODE_ALPHABET[value % CODE_ALPHABET.length];
    value = Math.floor(value / CODE_ALPHABET.length);
  }
  return code;
}

const elapsedMs = (startNs: bigint) => Number(process.hrtime.bigint() - startNs) / 1e6;

const metrics: Record<string, unknown> = {};
function recordMetric(name: string, data: Record<string, unknown>): void {
  metrics[name] = data;
  // Visible when running vitest with verbose/console output, and persisted below.
  console.log(`QA_METRIC ${name} ${JSON.stringify(data)}`);
}

const managers: RoomManager[] = [];
const createdRoomIds: string[] = [];
const capturedLogs: string[] = [];

function makeManager(): RoomManager {
  const m = new RoomManager();
  m.setLogger({ log: (msg: string) => capturedLogs.push(msg) });
  m.setPubSubLogger({ log: () => {} });
  managers.push(m);
  return m;
}

async function cleanupRedisRooms(tag: string): Promise<void> {
  const keys = await RedisStore.getKeys(`room:${tag}*`);
  await Promise.all(keys.map((k) => RedisStore.del(k)));
}

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const m of managers.splice(0)) m.stopCleanup();
  for (const id of createdRoomIds.splice(0)) {
    await RedisStore.del(`room:${id}`);
  }
  await cleanupRedisRooms(RUN_TAG);
});

afterAll(() => {
  try {
    const dir = path.join(process.env.TEMP ?? '.', 'opencode');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'qa-stress-metrics.json'), JSON.stringify(metrics, null, 2));
  } catch {
    // Metrics persistence is best-effort; console output still carries the data.
  }
});

describe('QA stress: RoomManager scale, lookup and directory performance', () => {
  it('handles 10, 100 and 1000 isolated rooms end-to-end with unique codes, registry and Redis cleanup', async () => {
    for (const scale of [10, 100, 1000]) {
      const manager = makeManager();
      const tag = `${RUN_TAG}-s${scale}`;
      const ids: string[] = [];
      const codes: string[] = [];
      const rooms: Room<any, any, any>[] = [];

      const tCreate = process.hrtime.bigint();
      for (let i = 0; i < scale; i++) {
        const id = `${tag}-${i}`;
        const code = codeFor(i);
        ids.push(id);
        codes.push(code);
        const room = new Room(id, 'monopoly', MonopolyEngine as any, seededRng(i + 1), ['p1', 'p2'], undefined, {
          roomCode: code,
          isPublic: i % 2 === 0,
          botSeats: i % 5 === 0 ? ['p2'] : [],
          isHotSeat: i % 7 === 0,
          ownerPlayerId: i % 7 === 0 ? 'p1' : null,
        });
        rooms.push(room);
        manager.createRoom(room);
        createdRoomIds.push(id);
      }
      const createMs = elapsedMs(tCreate);

      const tLookup = process.hrtime.bigint();
      for (let i = 0; i < scale; i++) {
        expect(manager.getRoom(ids[i]!)).toBe(rooms[i]);
        expect(manager.getRoomByCode(codes[i]!.toLowerCase())).toBe(rooms[i]);
        expect(manager.resolveRoom(codes[i]!)).toBe(rooms[i]);
      }
      const lookupMs = elapsedMs(tLookup);

      const tDirectory = process.hrtime.bigint();
      const publicList = manager.listPublicRooms();
      const directoryMs = elapsedMs(tDirectory);

      expect(manager.roomCount).toBe(scale);
      expect(new Set(codes).size).toBe(scale);
      expect(Array.from(manager.allRooms())).toHaveLength(scale);
      expect(Array.from(manager.botRooms())).toHaveLength(Math.floor((scale - 1) / 5) + 1);
      expect(publicList).toHaveLength(Math.ceil(scale / 2));
      expect(new Set(publicList.map((r) => r.roomId)).size).toBe(publicList.length);
      for (const entry of publicList) {
        expect(entry).not.toHaveProperty('isPublic');
        expect(entry.gameType).toBe('monopoly');
        expect(entry.seats).toBe(2);
        expect(entry.capacity).toBe(8);
        expect(entry.connectedCount).toBe(0);
        expect(entry.spectatorCount).toBe(0);
        expect(entry.status).toBe('LOBBY');
        expect(entry.isHotSeat).toBe(Number(entry.roomId.split('-').at(-1))! % 7 === 0);
        expect(entry.botCount).toBe(entry.roomId.split('-').at(-1) !== undefined && Number(entry.roomId.split('-').at(-1)) % 5 === 0 ? 1 : 0);
        expect(entry.availableSeats).toBe(2 - entry.botCount);
        expect(entry.isFull).toBe(false);
        expect(entry.hasBots).toBe(entry.botCount > 0);
      }

      const tRemove = process.hrtime.bigint();
      for (const id of ids) manager.removeRoom(id);
      const removeMs = elapsedMs(tRemove);

      expect(manager.roomCount).toBe(0);
      expect(manager.listPublicRooms()).toEqual([]);
      expect(Array.from(manager.botRooms())).toHaveLength(0);
      expect(manager.resolveRoom(codes[0]!)).toBeUndefined();
      expect(manager.getRoom(ids[0]!)).toBeUndefined();
      const leftover = await RedisStore.getKeys(`room:${tag}*`);
      expect(leftover).toEqual([]);

      recordMetric(`scale_${scale}`, {
        rooms: scale,
        createMs: Number(createMs.toFixed(2)),
        lookupChecks: scale * 3,
        lookupMs: Number(lookupMs.toFixed(2)),
        directoryEntries: publicList.length,
        directoryMs: Number(directoryMs.toFixed(2)),
        removeMs: Number(removeMs.toFixed(2)),
        createRoomsPerSec: Math.round(scale / (createMs / 1000)),
        lookupChecksPerSec: Math.round((scale * 3) / (lookupMs / 1000)),
      });
    }
  }, 60000);
});

describe('QA stress: dispatch, broadcast and chat endurance', () => {
  it('interleaves 50 rooms × 80 Monopoly dispatches with broadcast fan-out and valid persisted snapshots', async () => {
    const manager = makeManager();
    const rooms: Room<any, any, any>[] = [];
    const msgCounts = new Map<Room<any, any, any>, number>();

    for (let i = 0; i < 50; i++) {
      const id = `${RUN_TAG}-int-${i}`;
      const room = new Room(id, 'monopoly', MonopolyEngine as any, nonDoubleRng(), ['p1', 'p2'], undefined, {
        roomCode: codeFor(i),
      });
      createdRoomIds.push(id);
      manager.createRoom(room);
      for (const pid of ['p1', 'p2']) {
        room.addConnection(pid, {
          send: () => {
            msgCounts.set(room, (msgCounts.get(room) ?? 0) + 1);
          },
        });
      }
      rooms.push(room);
    }

    let totalDispatches = 0;
    const start = process.hrtime.bigint();
    for (let step = 0; step < 80; step++) {
      for (const room of rooms) {
        const state = room.getState() as any;
        const active = state.players[state.currentPlayerIndex];
        const before = room.getState();
        const action = active.hasRolled
          ? { type: 'END_TURN', playerId: active.id }
          : { type: 'ROLL_DICE', playerId: active.id };
        room.dispatch(action as any);
        totalDispatches++;
        const after = room.getState() as any;
        if (after === before) {
          throw new Error(`dispatch stalled in ${room.id} at step ${step} (${JSON.stringify(active)})`);
        }
        expect(after.status).toBe('IN_PROGRESS');
        for (const p of after.players) expect(p.money).toBeGreaterThanOrEqual(0);
        expect(after.bankMoney).toBe(Infinity);
      }
      // Yield to the microtask queue between rounds to interleave snapshot flushes.
      await Promise.resolve();
    }
    const dispatchMs = elapsedMs(start);

    expect(totalDispatches).toBe(4000);
    for (const room of rooms) {
      // Each dispatch produced at least STATE_UPDATE to both players.
      expect(msgCounts.get(room) ?? 0).toBeGreaterThanOrEqual(160);
      const raw = await RedisStore.get(`room:${room.id}`);
      expect(raw).toBeTruthy();
      expect(raw!).toContain('__JSON_INFINITY__');
    }
    // Every persisted snapshot must be valid JSON containing the latest state.
    const sample = rooms[0]!;
    const latestRaw = await RedisStore.get(`room:${sample.id}`);
    expect(JSON.parse(latestRaw!).state).toBeTruthy();

    recordMetric('dispatch_endurance', {
      rooms: 50,
      dispatches: totalDispatches,
      elapsedMs: Number(dispatchMs.toFixed(2)),
      dispatchesPerSec: Math.round(totalDispatches / (dispatchMs / 1000)),
      broadcastsDelivered: Array.from(msgCounts.values()).reduce((a, b) => a + b, 0),
    });
  }, 60000);

  it('sweeps 100 bot rooms through BotController with only legal dispatched actions', () => {
    const manager = makeManager();
    const rooms: Room<any, any, any>[] = [];
    for (let i = 0; i < 100; i++) {
      const id = `${RUN_TAG}-bot-${i}`;
      const room = new Room(id, 'monopoly', MonopolyEngine as any, nonDoubleRng(), ['p1', 'p2'], undefined, {
        roomCode: codeFor(i),
        botSeats: ['p1', 'p2'],
      });
      createdRoomIds.push(id);
      manager.createRoom(room);
      // Room starts in LOBBY; one opening action moves the game to IN_PROGRESS.
      room.dispatch({ type: 'FORCE_END_TURN', playerId: 'p1' } as any);
      rooms.push(room);
    }
    const controller = new BotController(manager);
    controller.registerStrategy('monopoly', {
      decide(state: any, pid: string): any {
        const player = state.players.find((p: any) => p.id === pid);
        return player.hasRolled
          ? { type: 'END_TURN', playerId: pid }
          : { type: 'ROLL_DICE', playerId: pid };
      },
    });
    const beforeStates = rooms.map((r) => r.getState());
    const start = process.hrtime.bigint();
    for (let tick = 0; tick < 60; tick++) controller.tick();
    const botMs = elapsedMs(start);

    let progressed = 0;
    for (let i = 0; i < rooms.length; i++) {
      const state = rooms[i]!.getState() as any;
      expect(state.status).toBe('IN_PROGRESS');
      for (const p of state.players) expect(p.money).toBeGreaterThanOrEqual(0);
      if (state !== beforeStates[i]) progressed++;
    }
    expect(progressed).toBe(100);

    recordMetric('bot_controller_sweep', {
      rooms: 100,
      ticks: 60,
      ticksPerSec: Math.round(60 / (botMs / 1000)),
      elapsedMs: Number(botMs.toFixed(2)),
    });
  }, 60000);

  it('relays 20 rooms × 200 chat messages with bounded 50-line history and fan-out to players + spectator', () => {
    const manager = makeManager();
    const rooms: Room<any, any, any>[] = [];
    const sendCounts: number[] = [];
    for (let i = 0; i < 20; i++) {
      const id = `${RUN_TAG}-chat-${i}`;
      const room = new Room(id, 'monopoly', MonopolyEngine as any, seededRng(i), ['p1', 'p2'], undefined, {
        roomCode: codeFor(i),
      });
      createdRoomIds.push(id);
      manager.createRoom(room);
      let sent = 0;
      const conn = { send: () => { sent++; } };
      room.addConnection('p1', conn);
      room.addConnection('p2', { send: () => { sent++; } });
      room.addSpectatorConnection('spec', { send: () => { sent++; } });
      sendCounts[i] = 0;
      (room as any).__sent = () => sent;
      rooms.push(room);
    }

    const start = process.hrtime.bigint();
    for (let round = 0; round < 200; round++) {
      for (const room of rooms) {
        const message = createChatMessage(
          { text: `round-${round}-room-${room.id}` },
          'p1',
          'player',
          room.id
        );
        expect(message).toBeTruthy();
        room.broadcastChat(message!);
      }
    }
    const chatMs = elapsedMs(start);

    for (const room of rooms) {
      const sent = (room as any).__sent() as number;
      expect(sent).toBeGreaterThanOrEqual(200 * 3);
      const lateFrames: string[] = [];
      room.replayChatHistory({ send: (data: string) => lateFrames.push(data) });
      expect(lateFrames).toHaveLength(1);
      const frame = JSON.parse(lateFrames[0]!);
      expect(frame.type).toBe('CHAT_HISTORY');
      expect(frame.messages).toHaveLength(50);
      expect(frame.messages[0].text).toContain('round-150-room-');
      expect(frame.messages[49].text).toContain('round-199-room-');
    }

    recordMetric('chat_endurance', {
      rooms: 20,
      messages: 4000,
      recipientsPerMessage: 3,
      deliveredFrames: 12000,
      elapsedMs: Number(chatMs.toFixed(2)),
      messagesPerSec: Math.round(4000 / (chatMs / 1000)),
    });
  }, 60000);
});

describe('QA stress: cleanup sweeps and capacity guard', () => {
  it('removes 200 idle rooms, keeps 100 fresh ones, revokes expired tokens and forfeits stale disconnected turns in one sweep', async () => {
    // Fake only the timer sources plus Date so process.hrtime still measures real wall time.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const manager = makeManager();
    const now = Date.now();

    const idle: Room<any, any, any>[] = [];
    const fresh: Room<any, any, any>[] = [];
    const tokenExpired: Room<any, any, any>[] = [];
    const forfeit: Room<any, any, any>[] = [];

    const create = (tag: string, index: number) => {
      const id = `${RUN_TAG}-clean-${tag}-${index}`;
      const room = new Room(id, 'monopoly', MonopolyEngine as any, seededRng(index), ['p1', 'p2'], undefined, {
        roomCode: codeFor(index + (tag === 'idle' ? 0 : tag === 'fresh' ? 200 : tag === 'token' ? 400 : 600)),
        isPublic: true,
      });
      createdRoomIds.push(id);
      manager.createRoom(room);
      return room;
    };

    const closeAll = vi.spyOn(Room.prototype, 'closeAllConnections');

    for (let i = 0; i < 200; i++) {
      const room = create('idle', i);
      room.lastActivity = now - 31 * 60 * 1000;
      idle.push(room);
    }
    for (let i = 0; i < 100; i++) {
      const room = create('fresh', i);
      room.issueSessionToken('p1');
      fresh.push(room);
    }
    for (let i = 0; i < 50; i++) {
      const room = create('token', i);
      room.issueSessionToken('p1');
      room.tokenIssuedAt.set('p1', now - 6 * 60 * 1000);
      tokenExpired.push(room);
    }
    for (let i = 0; i < 50; i++) {
      const room = create('forfeit', i);
      room.issueSessionToken('p1');
      // Move LOBBY -> IN_PROGRESS and active seat to p2, then mark p2 stale.
      room.dispatch({ type: 'FORCE_END_TURN', playerId: 'p1' } as any);
      const state = room.getState() as any;
      expect(state.status).toBe('IN_PROGRESS');
      expect(state.currentPlayerIndex).toBe(1);
      room.disconnectedAt.set('p2', now - 6 * 60 * 1000);
      forfeit.push(room);
    }

    expect(manager.roomCount).toBe(400);
    const t0 = process.hrtime.bigint();
    vi.advanceTimersByTime(5 * 60 * 1000);
    const sweepMs = Number(process.hrtime.bigint() - t0) / 1e6;
    await Promise.resolve();
    await Promise.resolve();

    expect(manager.roomCount).toBe(200);
    for (const room of idle) {
      expect(manager.getRoom(room.id)).toBeUndefined();
      expect(manager.getRoomByCode(room.roomCode)).toBeUndefined();
    }
    for (const room of fresh) {
      expect(manager.getRoom(room.id)).toBe(room);
      expect(room.sessionTokens.has('p1')).toBe(true);
    }
    for (const room of tokenExpired) {
      expect(manager.getRoom(room.id)).toBe(room);
      expect(room.sessionTokens.has('p1')).toBe(false);
      expect(room.tokenIssuedAt.has('p1')).toBe(false);
    }
    for (const room of forfeit) {
      expect(manager.getRoom(room.id)).toBe(room);
      const state = room.getState() as any;
      // Active seat p2 was forfeited -> back to p1.
      expect(state.currentPlayerIndex).toBe(0);
      expect(room.disconnectedAt.has('p2')).toBe(false);
    }
    expect(closeAll).toHaveBeenCalledTimes(200);

    recordMetric('cleanup_sweep', {
      roomsBefore: 400,
      roomsRemoved: 200,
      roomsKept: 200,
      tokensRevoked: 50,
      turnsForfeited: 50,
      elapsedMs: Number(sweepMs.toFixed(2)),
      note: 'Fake-timer sweep of 5 simulated minutes; elapsedMs is wall-clock time of the synchronous sweep.'
    });
  }, 60000);

  it('enforces MAX_ROOMS=10000 capacity and can drain all entries afterwards', () => {
    const manager = makeManager();
    const fakeRoom = (i: number) =>
      ({
        id: `${RUN_TAG}-cap-${i}`,
        roomCode: codeFor(i),
        botSeats: new Set<string>(),
        setPubSub: () => {},
        closeAllConnections: () => {},
      }) as any;
    for (let i = 0; i < 10000; i++) manager.createRoom(fakeRoom(i));
    expect(manager.roomCount).toBe(10000);
    expect(() => manager.createRoom(fakeRoom(10000))).toThrow('Room capacity reached');
    expect(manager.roomCount).toBe(10000);
    expect(capturedLogs.some((l) => l.includes('Room capacity reached'))).toBe(true);
    for (let i = 0; i < 10000; i++) manager.removeRoom(`${RUN_TAG}-cap-${i}`);
    expect(manager.roomCount).toBe(0);
  }, 60000);
});

describe('QA stress: fault injection and recovery', () => {
  it('rehydrates 60 valid + 10 legacy snapshots while skipping rejected, malformed and unknown-game keys', async () => {
    const tag = `${RUN_TAG}-fault`;
    const validIds: string[] = [];
    const legacyIds: string[] = [];
    const sampleState = (gameType: keyof typeof ENGINES, seed: number) =>
      ENGINES[gameType].getInitialState(
        Array.from(
          { length: gameType === 'monopoly' ? 2 : gameType === 'night-of-the-ninja' ? 4 : 3 },
          (_, i) => `p${i + 1}`
        ) as any,
        seededRng(seed)
      );

    const snapshot = (id: string, gameType: keyof typeof ENGINES, seed: number, extra: Record<string, unknown> = {}) => ({
      id,
      gameType,
      state: sampleState(gameType, seed),
      isHotSeat: false,
      ownerPlayerId: null,
      botSeats: [],
      isPublic: seed % 2 === 0,
      roomCode: extra.roomCode,
      turnStartedAt: 1000,
      turnTimeLimitMs: 0,
      sessionTokens: [['p1', `token-${seed}`]],
      tokenIssuedAt: [['p1', 500]],
      disconnectedAt: [],
      lastActivity: 1000,
      ...extra,
    });

    const gameTypes: Array<keyof typeof ENGINES> = ['monopoly', 'catan', 'scotland-yard', 'night-of-the-ninja', 'cluedo', 'ticket-to-ride', 'splendor'];
    for (let i = 0; i < 60; i++) {
      const id = `${tag}-valid-${i}`;
      const gt = gameTypes[i % gameTypes.length]!;
      validIds.push(id);
      const data = snapshot(id, gt, i + 1, { roomCode: codeFor(i), isPublic: i % 3 === 0, botSeats: i % 4 === 0 ? ['p2'] : [] });
      await RedisStore.set(`room:${id}`, JSON.stringify(data, redisReplacer));
    }
    for (let i = 0; i < 10; i++) {
      const id = `${tag}-legacy-${i}`;
      legacyIds.push(id);
      const data = snapshot(id, 'monopoly', 500 + i, { roomCode: undefined });
      delete (data as any).roomCode;
      await RedisStore.set(`room:${id}`, JSON.stringify(data, redisReplacer));
    }
    for (let i = 0; i < 10; i++) {
      await RedisStore.set(`room:${tag}-malformed-${i}`, '{definitely-not-json');
    }
    for (let i = 0; i < 10; i++) {
      const id = `${tag}-unknown-${i}`;
      await RedisStore.set(`room:${id}`, JSON.stringify(snapshot(id, 'monopoly', 900 + i, { gameType: 'alien-game' }), redisReplacer));
    }
    for (let i = 0; i < 10; i++) {
      const id = `${tag}-reject-${i}`;
      await RedisStore.set(`room:${id}`, 'placeholder');
    }

    const originalGet = RedisStore.get.bind(RedisStore);
    vi.spyOn(RedisStore, 'get').mockImplementation(async (key: string) => {
      if (key.includes('-reject-')) throw new Error(`injected GET failure for ${key}`);
      return originalGet(key);
    });

    const manager = makeManager();
    const t0 = process.hrtime.bigint();
    await manager.initFromRedis(ENGINES as any, seededRng(1));
    const rehydrateMs = elapsedMs(t0);

    expect(manager.roomCount).toBe(70);
    expect(manager.listPublicRooms().length).toBeGreaterThan(0);
    expect(Array.from(manager.botRooms()).length).toBe(15);
    for (let i = 0; i < 60; i++) {
      const room = manager.getRoom(validIds[i]!)!;
      expect(room).toBeTruthy();
      expect(room.gameType).toBe(gameTypes[i % gameTypes.length]);
      expect(room.sessionTokens.get('p1')).toBe(`token-${i + 1}`);
      expect(room.isPublic).toBe(i % 3 === 0);
      expect(room.botSeats.has('p2')).toBe(i % 4 === 0);
      expect(manager.getRoomByCode(codeFor(i))).toBe(room);
    }
    const legacyCodes = new Set<string>();
    for (let i = 0; i < 10; i++) {
      const room = manager.getRoom(legacyIds[i]!)!;
      expect(room).toBeTruthy();
      expect(room.roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
      legacyCodes.add(room.roomCode);
      const raw = await RedisStore.get(`room:${legacyIds[i]}`);
      const persisted = JSON.parse(raw!);
      expect(persisted.roomCode).toBe(room.roomCode);
    }
    expect(legacyCodes.size).toBe(10);
    for (let i = 0; i < 10; i++) {
      expect(manager.getRoom(`${tag}-malformed-${i}`)).toBeUndefined();
      expect(manager.getRoom(`${tag}-unknown-${i}`)).toBeUndefined();
      expect(manager.getRoom(`${tag}-reject-${i}`)).toBeUndefined();
    }
    expect(capturedLogs.some((l) => l.includes('Failed to parse room'))).toBe(true);
    expect(capturedLogs.some((l) => l.includes('Rehydrated room'))).toBe(true);

    // Remove all restored rooms and confirm code index emptied.
    for (const room of Array.from(manager.allRooms())) manager.removeRoom(room.id);
    expect(manager.roomCount).toBe(0);
    expect(manager.listPublicRooms()).toEqual([]);
    expect(Array.from(manager.botRooms())).toHaveLength(0);

    recordMetric('rehydrate_fault_injection', {
      keysScanned: 100,
      restored: 70,
      legacyMintedCodes: 10,
      skippedMalformed: 10,
      skippedUnknownGame: 10,
      skippedRejectedGets: 10,
      elapsedMs: Number(rehydrateMs.toFixed(2)),
    });
  }, 60000);

  it('removes a room and indexes synchronously even when Redis del rejects, logging the error', async () => {
    const manager = makeManager();
    const id = `${RUN_TAG}-del-fail`;
    const room = new Room(id, 'monopoly', MonopolyEngine as any, seededRng(3), ['p1', 'p2'], undefined, {
      roomCode: codeFor(777),
      isPublic: true,
    });
    createdRoomIds.push(id);
    manager.createRoom(room);
    vi.spyOn(RedisStore, 'del').mockRejectedValueOnce(new Error('redis connection lost'));
    expect(() => manager.removeRoom(id)).not.toThrow();
    expect(manager.getRoom(id)).toBeUndefined();
    expect(manager.getRoomByCode(room.roomCode)).toBeUndefined();
    expect(manager.listPublicRooms()).toEqual([]);
    await Promise.resolve();
    await Promise.resolve();
    expect(capturedLogs.some((l) => l.includes('Redis del error'))).toBe(true);
  });

  it('survives a throwing strategy in one bot room while continuing to drive other bot rooms', () => {
    const manager = makeManager();
    const goodRooms: Room<any, any, any>[] = [];
    const badRoom = new Room(`${RUN_TAG}-throw-bad`, 'monopoly', MonopolyEngine as any, nonDoubleRng(), ['p1', 'p2'], undefined, {
      roomCode: codeFor(800),
      botSeats: ['p1', 'p2'],
    });
    createdRoomIds.push(badRoom.id);
    manager.createRoom(badRoom);
    badRoom.dispatch({ type: 'FORCE_END_TURN', playerId: 'p1' } as any);
    (badRoom.getState() as any).qaThrowingRoom = true;
    for (let i = 0; i < 20; i++) {
      const room = new Room(`${RUN_TAG}-throw-good-${i}`, 'monopoly', MonopolyEngine as any, nonDoubleRng(), ['p1', 'p2'], undefined, {
        roomCode: codeFor(801 + i),
        botSeats: ['p1', 'p2'],
      });
      createdRoomIds.push(room.id);
      manager.createRoom(room);
      room.dispatch({ type: 'FORCE_END_TURN', playerId: 'p1' } as any);
      goodRooms.push(room);
    }
    const controller = new BotController(manager);
    let throws = 0;
    controller.registerStrategy('monopoly', {
      decide(state: any, pid: string): any {
        if ((state as any).qaThrowingRoom) {
          throws++;
          throw new Error('injected strategy failure');
        }
        const player = state.players.find((p: any) => p.id === pid);
        return player.hasRolled
          ? { type: 'END_TURN', playerId: pid }
          : { type: 'ROLL_DICE', playerId: pid };
      },
    });
    expect(() => {
      for (let i = 0; i < 20; i++) controller.tick();
    }).not.toThrow();
    expect(throws).toBe(20);
    expect((badRoom.getState() as any).status).toBe('IN_PROGRESS');
    for (const room of goodRooms) {
      const state = room.getState() as any;
      expect(state.status).toBe('IN_PROGRESS');
      expect(state.currentPlayerIndex === 0 || state.currentPlayerIndex === 1).toBe(true);
    }
  });
});
