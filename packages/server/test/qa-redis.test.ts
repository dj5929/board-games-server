import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Room } from '../src/Room';
import { RoomManager } from '../src/RoomManager';
import { RedisStore, redisReplacer, redisReviver } from '../src/RedisStore';
import { MonopolyEngine } from '@packages/monopoly-engine';
import { CatanEngine } from '@packages/catan-engine';
import { ScotlandYardEngine } from '@packages/scotland-yard-engine';
import { NightOfTheNinjaEngine } from '@packages/night-of-the-ninja-engine';

const ENGINES = {
  monopoly: MonopolyEngine,
  catan: CatanEngine,
  'scotland-yard': ScotlandYardEngine,
  'night-of-the-ninja': NightOfTheNinjaEngine,
};

const managers: RoomManager[] = [];
const cleanupKeys = new Set<string>();

function makeManager(logFn?: (msg: string) => void): RoomManager {
  const m = new RoomManager();
  m.setLogger({ log: logFn ?? (() => {}) });
  m.setPubSubLogger({ log: () => {} });
  managers.push(m);
  return m;
}

async function clearRoomKeys(): Promise<void> {
  const keys = await RedisStore.getKeys('room:*');
  await Promise.all(keys.map(k => RedisStore.del(k)));
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const m of managers.splice(0)) m.stopCleanup();
  for (const k of cleanupKeys) {
    cleanupKeys.delete(k);
    await RedisStore.del(k);
  }
});

describe('QA: redis replacer/reviver serialization', () => {
  it('round-trips Infinity, -Infinity and NaN in primitives, arrays and nested objects', () => {
    const input = {
      bankMoney: Infinity,
      negative: -Infinity,
      invalid: NaN,
      nested: { list: [Infinity, -Infinity, NaN, 0, -0, 42], text: 'ok', bool: false, nil: null },
      tags: {
        plus: '__JSON_INFINITY__',
        minus: '-__JSON_INFINITY__',
        nan: '__JSON_NAN__',
        similar: '__JSON_INFINITY__ ',
      },
    };
    const raw = JSON.stringify(input, redisReplacer);
    expect(raw).toContain('__JSON_INFINITY__');
    expect(raw).toContain('-__JSON_INFINITY__');
    expect(raw).toContain('__JSON_NAN__');
    const parsed = JSON.parse(raw, redisReviver);
    expect(parsed.bankMoney).toBe(Infinity);
    expect(parsed.negative).toBe(-Infinity);
    expect(Number.isNaN(parsed.invalid)).toBe(true);
    expect(parsed.nested.list[0]).toBe(Infinity);
    expect(parsed.nested.list[1]).toBe(-Infinity);
    expect(Number.isNaN(parsed.nested.list[2])).toBe(true);
    expect(parsed.nested.list[3]).toBe(0);
    expect(parsed.nested.list[4]).toBe(0);
    expect(parsed.nested.list[5]).toBe(42);
    expect(parsed.nested.text).toBe('ok');
    // Literal strings matching a sentinel are indistinguishable from the sentinel
    // by design (documented limitation of tag-based JSON encoding).
    expect(parsed.tags.plus).toBe(Infinity);
    expect(parsed.tags.minus).toBe(-Infinity);
    expect(Number.isNaN(parsed.tags.nan)).toBe(true);
    expect(parsed.tags.similar).toBe('__JSON_INFINITY__ ');
  });

  it('preserves ordinary finite numbers and strings', () => {
    const raw = JSON.stringify({ a: 1.5, b: 'x', c: [0, -1, 1e20] }, redisReplacer);
    expect(JSON.parse(raw, redisReviver)).toEqual({ a: 1.5, b: 'x', c: [0, -1, 1e20] });
  });
});

describe('QA: in-memory RedisStore fallback', () => {
  it('supports set/get/overwrite/del and wildcard key scans', async () => {
    const prefix = `qa-store-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const k1 = `${prefix}:one`;
    const k2 = `${prefix}:two`;
    const k3 = `${prefix}-other`;
    cleanupKeys.add(k1);
    cleanupKeys.add(k2);
    cleanupKeys.add(k3);

    expect(await RedisStore.get(k1)).toBeNull();
    await RedisStore.set(k1, 'v1');
    await RedisStore.set(k2, 'v2');
    await RedisStore.set(k3, 'v3');
    expect(await RedisStore.get(k1)).toBe('v1');
    await RedisStore.set(k1, 'v1-updated');
    expect(await RedisStore.get(k1)).toBe('v1-updated');
    const keys = await RedisStore.getKeys(`${prefix}:*`);
    expect(keys.sort()).toEqual([k1, k2].sort());
    expect(keys).not.toContain(k3);
    await RedisStore.del(k1);
    expect(await RedisStore.get(k1)).toBeNull();
    await RedisStore.del(k1); // idempotent
  });

  it('reports no live Redis client without REDIS_URL and no-ops duplicateClient', () => {
    expect(RedisStore.isRedisConnected()).toBe(false);
    expect(RedisStore.duplicateClient()).toBeNull();
  });
});

describe('QA: Room snapshot persistence and coalescing', () => {
  it('coalesces a burst of saveState calls into one immediate and one microtask write', async () => {
    const setSpy = vi.spyOn(RedisStore, 'set').mockResolvedValue(undefined);
    const room = new Room('burst', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2']);
    expect(setSpy).toHaveBeenCalledTimes(1);
    const token = room.issueSessionToken('p1');
    room.saveState();
    room.saveState();
    expect(setSpy).toHaveBeenCalledTimes(1);
    await flushMicrotasks();
    expect(setSpy).toHaveBeenCalledTimes(2);
    const payload = JSON.parse(setSpy.mock.calls[1]![1] as string);
    expect(payload.sessionTokens).toEqual([['p1', token]]);
    room.closeAllConnections();
  });

  it('skips the initial write when constructed with a rehydrated state', () => {
    const setSpy = vi.spyOn(RedisStore, 'set').mockResolvedValue(undefined);
    const state = MonopolyEngine.getInitialState(['p1', 'p2'] as any, { next: () => 0.5 });
    const room = new Room('rehydrated', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, [], state as any);
    expect(setSpy).not.toHaveBeenCalled();
    room.saveState();
    expect(setSpy).toHaveBeenCalledTimes(1);
  });

  it('survives JSON round-trip of Monopoly infinite bank and NaN fields', async () => {
    vi.spyOn(RedisStore, 'set').mockResolvedValue(undefined);
    const room = new Room('infinite', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2']);
    const data = {
      ...JSON.parse(JSON.stringify({ state: room.getState() }, redisReplacer), redisReviver),
    };
    expect(data.state.bankMoney).toBe(Infinity);
  });
});

describe('QA: RoomManager initFromRedis resilience', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await clearRoomKeys();
  });

  it('skips malformed JSON and unknown game types while restoring valid rooms', async () => {
    const logs: string[] = [];
    const room = new Room('qa-good', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2']);
    await RedisStore.set('room:qa-bad', '{not valid json');
    await RedisStore.set(
      'room:qa-unknown-game',
      JSON.stringify({ id: 'qa-unknown-game', gameType: 'battleship', state: { status: 'LOBBY', players: [] } }, redisReplacer)
    );
    const manager = makeManager(msg => logs.push(msg));
    await manager.initFromRedis(ENGINES);

    expect(manager.roomCount).toBe(1);
    expect(manager.getRoom('qa-good')).toBeDefined();
    expect(manager.getRoom('qa-good')!.getState()).toEqual(room.getState());
    expect(manager.getRoom('qa-bad')).toBeUndefined();
    expect(manager.getRoom('qa-unknown-game')).toBeUndefined();
    expect(logs.some(l => l.includes('Failed to parse room'))).toBe(true);
    expect(logs.some(l => l.includes('qa-good'))).toBe(true);
    manager.removeRoom('qa-good');
  });

  it('isolates a rejected Redis GET for one key and restores the others', async () => {
    const a = new Room('qa-reject-a', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2']);
    const b = new Room('qa-ok-b', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2']);
    const originalGet = RedisStore.get.bind(RedisStore);
    vi.spyOn(RedisStore, 'get').mockImplementation(async (key: string) => {
      if (key === 'room:qa-reject-a') throw new Error('transient redis failure');
      return originalGet(key);
    });
    const manager = makeManager();
    await manager.initFromRedis(ENGINES);
    expect(manager.getRoom('qa-reject-a')).toBeUndefined();
    expect(manager.getRoom('qa-ok-b')).toBeDefined();
    expect(manager.getRoom('qa-ok-b')!.getState()).toEqual(b.getState());
    expect(a).toBeDefined();
    manager.removeRoom('qa-ok-b');
  });

  it('restores batches larger than the 50-key read batch size', async () => {
    new Room('qa-batch-source', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2']);
    const base = JSON.parse((await RedisStore.get('room:qa-batch-source'))!);
    await RedisStore.del('room:qa-batch-source');
    cleanupKeys.add('room:qa-batch-source');
    const total = 55;
    for (let i = 0; i < total; i++) {
      const id = `qa-batch-${String(i).padStart(3, '0')}`;
      cleanupKeys.add(`room:${id}`);
      await RedisStore.set(`room:${id}`, JSON.stringify({ ...base, id }, redisReplacer));
    }
    const manager = makeManager();
    await manager.initFromRedis(ENGINES);
    expect(manager.roomCount).toBe(total);
    for (let i = 0; i < total; i++) {
      const id = `qa-batch-${String(i).padStart(3, '0')}`;
      expect(manager.getRoom(id)).toBeDefined();
      expect((manager.getRoom(id)!.getState() as any).bankMoney).toBe(Infinity);
      manager.removeRoom(id);
    }
  });

  it('restores tokens, hot-seat, bot seats, public flag, disconnect timestamps and timer config', async () => {
    const room = new Room(
      'qa-metadata',
      'monopoly',
      MonopolyEngine as any,
      { next: () => 0.5 },
      ['p1', 'p2'],
      undefined,
      {
        isHotSeat: true,
        ownerPlayerId: 'p1',
        botSeats: ['p2'],
        isPublic: true,
        turnTimeLimitMs: 12000,
        roomCode: 'ZXCV34',
      }
    );
    const token = room.issueSessionToken('p2'); // token for a bot is possible via API, snapshot should preserve exact data
    room.addConnection('p1', { send: vi.fn() });
    room.removeConnection('p1');
    const disconnectedAt = room.disconnectedAt.get('p1');
    await flushMicrotasks();
    await RedisStore.set('room:qa-metadata', (await RedisStore.get('room:qa-metadata'))!);

    const manager = makeManager();
    await manager.initFromRedis(ENGINES);
    const restored = manager.getRoom('qa-metadata')!;
    expect(restored.isHotSeat).toBe(true);
    expect(restored.ownerPlayerId).toBe('p1');
    expect(Array.from(restored.botSeats)).toEqual(['p2']);
    expect(restored.isPublic).toBe(true);
    expect(restored.roomCode).toBe('ZXCV34');
    expect(restored.turnTimeLimitMs).toBe(12000);
    expect(restored.sessionTokens.get('p2')).toBe(token);
    expect(restored.disconnectedAt.get('p1')).toBe(disconnectedAt);
    expect(Array.from(manager.botRooms())).toContain(restored);
    expect(manager.resolveRoom('zxcv34')).toBe(restored);
    manager.removeRoom('qa-metadata');
  });

  it('mints distinct valid invite codes for legacy snapshots and persists them', async () => {
    const baseRoom = new Room('qa-legacy-a', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2']);
    const snapA = JSON.parse((await RedisStore.get('room:qa-legacy-a'))!);
    delete snapA.roomCode;
    const snapB = { ...snapA, id: 'qa-legacy-b' };
    await RedisStore.set('room:qa-legacy-a', JSON.stringify(snapA, redisReplacer));
    await RedisStore.set('room:qa-legacy-b', JSON.stringify(snapB, redisReplacer));
    cleanupKeys.add('room:qa-legacy-b');
    expect(baseRoom).toBeDefined();

    const manager = makeManager();
    await manager.initFromRedis(ENGINES);
    const a = manager.getRoom('qa-legacy-a')!;
    const b = manager.getRoom('qa-legacy-b')!;
    expect(a.roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(b.roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(a.roomCode).not.toBe(b.roomCode);
    await flushMicrotasks();
    expect(JSON.parse((await RedisStore.get('room:qa-legacy-a'))!).roomCode).toBe(a.roomCode);
    expect(JSON.parse((await RedisStore.get('room:qa-legacy-b'))!).roomCode).toBe(b.roomCode);
    manager.removeRoom('qa-legacy-a');
    manager.removeRoom('qa-legacy-b');
  });

  it('restores rooms for all four game engines after snapshot serialization', async () => {
    const configs: Array<[string, string, any, string[], Record<string, unknown>]> = [
      ['qa-mono', 'monopoly', MonopolyEngine, ['p1', 'p2'], {}],
      ['qa-catan', 'catan', CatanEngine, ['p1', 'p2', 'p3'], {}],
      ['qa-sy', 'scotland-yard', ScotlandYardEngine, ['p1', 'p2', 'p3'], {}],
      ['qa-notn', 'night-of-the-ninja', NightOfTheNinjaEngine, ['p1', 'p2', 'p3', 'p4'], {}],
    ];
    for (const [id, gameType, engine, players, options] of configs) {
      cleanupKeys.add(`room:${id}`);
      new Room(id, gameType, engine as any, { next: () => 0.4 }, players, undefined, options as any);
      await flushMicrotasks();
    }
    const manager = makeManager();
    await manager.initFromRedis(ENGINES);
    expect(manager.getRoom('qa-mono')).toBeDefined();
    expect(manager.getRoom('qa-catan')).toBeDefined();
    expect(manager.getRoom('qa-sy')).toBeDefined();
    expect(manager.getRoom('qa-notn')).toBeDefined();
    expect(manager.roomCount).toBe(4);
    for (const id of ['qa-mono', 'qa-catan', 'qa-sy', 'qa-notn']) manager.removeRoom(id);
  });
});
