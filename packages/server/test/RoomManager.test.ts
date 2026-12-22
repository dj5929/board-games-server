import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RoomManager } from '../src/RoomManager';
import { Room, ROOM_SNAPSHOT_SCHEMA_VERSION } from '../src/Room';
import { RedisStore, redisReplacer } from '../src/RedisStore';
import { MonopolyEngine } from '@packages/monopoly-engine';
import { CatanEngine } from '@packages/catan-engine';

function makeRoom(id: string, isHotSeat = false) {
  return new Room(id, 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2'], undefined, {
    isHotSeat,
    ownerPlayerId: isHotSeat ? 'p1' : null
  });
}

describe('RoomManager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates, retrieves, counts and removes rooms', () => {
    const manager = new RoomManager();
    manager.createRoom(makeRoom('a'));
    manager.createRoom(makeRoom('b'));
    expect(manager.roomCount).toBe(2);
    expect(manager.getRoom('a')?.id).toBe('a');
    expect(manager.getRoom('missing')).toBeUndefined();
    manager.removeRoom('a');
    expect(manager.roomCount).toBe(1);
    expect(manager.getRoom('a')).toBeUndefined();
    manager.stopCleanup();
  });

  it('garbage-collects idle rooms on the periodic cleanup tick', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const manager = new RoomManager();
    const active = makeRoom('active');
    const stale = makeRoom('stale');
    manager.createRoom(active);
    manager.createRoom(stale);

    stale.lastActivity = Date.now() - 31 * 60 * 1000;

    vi.advanceTimersByTime(5 * 60 * 1000);

    expect(manager.getRoom('stale')).toBeUndefined();
    expect(manager.getRoom('active')).toBeDefined();
    expect(logSpy).toHaveBeenCalledTimes(1);
    logSpy.mockRestore();
    manager.stopCleanup();
  });

  it('closes the sockets of an idle room during cleanup (MED-1)', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const manager = new RoomManager();
    const stale = makeRoom('stale');
    manager.createRoom(stale);

    const close = vi.fn();
    (stale as any).addConnection('p1', { send: vi.fn(), close });

    stale.lastActivity = Date.now() - 31 * 60 * 1000;

    vi.advanceTimersByTime(5 * 60 * 1000);

    expect(manager.getRoom('stale')).toBeUndefined();
    expect(close).toHaveBeenCalled();
    logSpy.mockRestore();
    manager.stopCleanup();
  });

  it('rejects room creation beyond the capacity limit (MED-3)', () => {
    const manager = new RoomManager();
    let threw = false;
    (manager as any).rooms.clear();
    // Place the map at capacity
    (manager as any).rooms = new Map(
      Array.from({ length: 10000 }, (_, i) => [`room${i}`, makeRoom(`room${i}`)])
    );
    try {
      manager.createRoom(makeRoom('overflow'));
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    expect(manager.roomCount).toBe(10000);
    manager.stopCleanup();
  });

  it('keeps rooms that are still active', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const manager = new RoomManager();
    manager.createRoom(makeRoom('fresh'));

    vi.advanceTimersByTime(10 * 60 * 1000);

    expect(manager.getRoom('fresh')).toBeDefined();
    expect(logSpy).not.toHaveBeenCalled();
    logSpy.mockRestore();
    manager.stopCleanup();
  });

  it('stops the cleanup timer on stopCleanup', () => {
    const manager = new RoomManager();
    expect((manager as any).cleanupTimer).not.toBeNull();
    manager.stopCleanup();
    expect((manager as any).cleanupTimer).toBeNull();
  });

  it('rehydrates rooms from the store without re-running initial state (regression: empty player list threw)', async () => {
    // Create a room (2 players = valid Monopoly min). Its constructor persists a
    // snapshot to the store. Capture the state so we can assert it's restored.
    const source = makeRoom('restore-me');
    const expectedState = source.getState();

    const manager = new RoomManager();
    await manager.initFromRedis({ monopoly: MonopolyEngine } as any);

    const restored = manager.getRoom('restore-me');
    expect(restored).toBeDefined();
    expect(restored?.getState()).toEqual(expectedState);

    // Regression: Monopoly's unlimited bank must survive the JSON round-trip
    // (JSON.stringify turns Infinity into null without the tagged replacer/reviver).
    const restoredState = restored?.getState() as { bankMoney?: unknown };
    expect(restoredState.bankMoney).toBe(Infinity);
    manager.stopCleanup();
  });

  it('rehydrates hot-seat flags and the owner session (regression: owner lost on restart)', async () => {
    makeRoom('hotseat', true);

    const manager = new RoomManager();
    await manager.initFromRedis({ monopoly: MonopolyEngine } as any);

    const restored = manager.getRoom('hotseat');
    expect(restored?.isHotSeat).toBe(true);
    expect(restored?.ownerPlayerId).toBe('p1');
    manager.stopCleanup();
  });

  it('iterates all rooms via allRooms', () => {
    const manager = new RoomManager();
    manager.createRoom(makeRoom('iter-a'));
    manager.createRoom(makeRoom('iter-b'));
    expect(manager.roomCount).toBe(2);
    expect([...manager.allRooms()].map(r => r.id).sort()).toEqual(['iter-a', 'iter-b']);
    manager.stopCleanup();
  });

  it('rehydrates bot seats alongside the game state (Phase 35)', async () => {
    new Room('botroom', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2', 'p3'], undefined, {
      botSeats: ['p2']
    });

    const manager = new RoomManager();
    await manager.initFromRedis({ monopoly: MonopolyEngine } as any);

    const restored = manager.getRoom('botroom');
    expect(restored?.isBot('p2')).toBe(true);
    expect(restored?.isBot('p1')).toBe(false);
    manager.stopCleanup();
  });

  it('rehydrates the public-room flag alongside the game state (Phase 37)', async () => {
    new Room('pubroom', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2'], undefined, {
      isPublic: true
    });

    const manager = new RoomManager();
    await manager.initFromRedis({ monopoly: MonopolyEngine } as any);

    const restored = manager.getRoom('pubroom');
    expect(restored?.isPublic).toBe(true);
    manager.stopCleanup();
  });

  it('lists only public rooms in the directory with live occupancy (Phase 37)', () => {
    const manager = new RoomManager();
    manager.createRoom(makeRoom('priv'));
    manager.createRoom(
      new Room('pub', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2', 'p3'], undefined, {
        isPublic: true,
        botSeats: ['p3']
      })
    );
    const pub = manager.getRoom('pub') as any;
    pub.addConnection('p1', { send: vi.fn() });

    const entries = manager.listPublicRooms();
    expect(entries).toHaveLength(1);
    const entry = entries[0]!;
    expect(entry.roomId).toBe('pub');
    expect(entry.seats).toBe(3);
    expect(entry.capacity).toBe(8); // Monopoly max
    expect(entry.connectedCount).toBe(1);
    expect(entry.botCount).toBe(1);
    // p1 claimed by connection, p3 is a bot -> only p2 remains open.
    expect(entry.availableSeats).toBe(1);
    expect(entry.isFull).toBe(false);
    manager.stopCleanup();
  });

  it('looks rooms up by their short code, case-insensitively (Phase 40)', () => {
    const manager = new RoomManager();
    const room = makeRoom('code-a');
    manager.createRoom(room);

    expect(manager.getRoomByCode(room.roomCode)).toBe(room);
    expect(manager.getRoomByCode(room.roomCode.toLowerCase())).toBe(room);
    expect(manager.getRoomByCode(`  ${room.roomCode}  `)).toBe(room);
    expect(manager.getRoomByCode('NNNNNN')).toBeUndefined();
    manager.stopCleanup();
  });

  it('resolves rooms by both UUID id and short code (Phase 40)', () => {
    const manager = new RoomManager();
    const room = makeRoom('resolve-id');
    manager.createRoom(room);

    expect(manager.resolveRoom('resolve-id')).toBe(room);
    expect(manager.resolveRoom(room.roomCode)).toBe(room);
    expect(manager.resolveRoom(room.roomCode.toLowerCase())).toBe(room);
    expect(manager.resolveRoom('missing')).toBeUndefined();
    manager.stopCleanup();
  });

  it('drops the code index when a room is removed (Phase 40)', () => {
    const manager = new RoomManager();
    const room = makeRoom('code-removed');
    manager.createRoom(room);
    const code = room.roomCode;
    expect(manager.getRoomByCode(code)).toBe(room);

    manager.removeRoom('code-removed');
    expect(manager.getRoomByCode(code)).toBeUndefined();
    manager.stopCleanup();
  });

  it('rehydrates a room and keeps its shareable code (Phase 40)', async () => {
    new Room('restore-code', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2'], undefined, { roomCode: 'SHARE1' });
    const manager = new RoomManager();
    await manager.initFromRedis({ monopoly: MonopolyEngine } as any);

    expect(manager.getRoom('restore-code')?.roomCode).toBe('SHARE1');
    expect(manager.getRoomByCode('share1')).toBeDefined();
    manager.stopCleanup();
  });

  it('mints and persists fresh codes for legacy snapshots missing one (Phase 40 fix)', async () => {
    // Simulate a pre-Phase-40 snapshot (constructor-written, no roomCode).
    makeRoom('legacy-a');
    makeRoom('legacy-b');
    const rawA = await RedisStore.get('room:legacy-a');
    const rawB = await RedisStore.get('room:legacy-b');
    const legacyA = JSON.parse(rawA!);
    const legacyB = JSON.parse(rawB!);
    delete legacyA.roomCode;
    delete legacyB.roomCode;
    await RedisStore.set('room:legacy-a', JSON.stringify(legacyA, redisReplacer));
    await RedisStore.set('room:legacy-b', JSON.stringify(legacyB, redisReplacer));

    const manager = new RoomManager();
    await manager.initFromRedis({ monopoly: MonopolyEngine } as any);

    const restoredA = manager.getRoom('legacy-a');
    const restoredB = manager.getRoom('legacy-b');
    expect(restoredA).toBeDefined();
    expect(restoredB).toBeDefined();
    // Valid unambiguous-alphabet code, unique within the rehydrated batch.
    expect(restoredA?.roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(restoredB?.roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(restoredB?.roomCode).not.toBe(restoredA?.roomCode);

    // The freshly minted code is persisted immediately so a crash before the
    // room's next mutation rehydrates the same code rather than re-minting.
    const storedA = JSON.parse((await RedisStore.get('room:legacy-a'))!);
    const storedB = JSON.parse((await RedisStore.get('room:legacy-b'))!);
    expect(storedA.roomCode).toBe(restoredA?.roomCode);
    expect(storedB.roomCode).toBe(restoredB?.roomCode);

    await RedisStore.del('room:legacy-a');
    await RedisStore.del('room:legacy-b');
    manager.stopCleanup();
  });

  it('does not revoke redeemed session tokens for connected players after 5 minutes', () => {
    const manager = new RoomManager();
    const room = makeRoom('connected-token');
    manager.createRoom(room);
    const token = room.issueSessionToken('p1');
    room.addConnection('p1', { send: vi.fn() });

    vi.advanceTimersByTime(10 * 60 * 1000);

    expect(room.verifySessionToken('p1', token)).toBe(true);
    manager.stopCleanup();
  });

  it('auto-forfeits a Monopoly room via FORCE_END_TURN when the active player disconnects for >5 minutes', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const manager = new RoomManager();
    const room = makeRoom('disconnect-forfeit');
    manager.createRoom(room);

    room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any);
    expect((room.getState() as any).status).toBe('IN_PROGRESS');
    expect((room.getState() as any).currentPlayerIndex).toBe(0);

    room.removeConnection('p1');
    vi.advanceTimersByTime(10 * 60 * 1000);

    expect((room.getState() as any).currentPlayerIndex).toBe(1);
    logSpy.mockRestore();
    manager.stopCleanup();
  });

  it('auto-advances Catan DISCARD_PHASE when a non-active pending discarder disconnects for >5 minutes', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const manager = new RoomManager();
    const rng = { next: () => 0.5 };
    const base = CatanEngine.getInitialState(['p1' as any, 'p2' as any, 'p3' as any], rng);
    const discardState = {
      ...base,
      turnPhase: 'DISCARD_PHASE' as const,
      activePlayerId: 'p1' as any,
      pendingDiscards: { p2: 4 },
      players: base.players.map(p => p.id === 'p2'
        ? { ...p, resources: { WOOD: 5, BRICK: 3, SHEEP: 0, WHEAT: 0, ORE: 0 } }
        : p)
    };
    const room = new Room('catan-discard-afk', 'catan', CatanEngine as any, rng, ['p1', 'p2', 'p3'], discardState as any);
    manager.createRoom(room);

    room.addConnection('p1', { send: vi.fn() });
    room.addConnection('p2', { send: vi.fn() });
    room.removeConnection('p2');

    vi.advanceTimersByTime(10 * 60 * 1000);

    expect((room.getState() as any).turnPhase).toBe('ROBBER_PLACEMENT');
    expect((room.getState() as any).pendingDiscards.p2).toBeUndefined();
    logSpy.mockRestore();
    manager.stopCleanup();
  });

  it('discards snapshots with an incompatible schemaVersion and deletes the key (Rule 16)', async () => {
    const logs: string[] = [];
    const manager = new RoomManager();
    manager.setLogger({ log: (msg: string) => logs.push(msg) });
    manager.setPubSubLogger({ log: () => {} });
    makeRoom('schema-bad');
    const raw = JSON.parse((await RedisStore.get('room:schema-bad'))!);
    await RedisStore.set('room:schema-bad', JSON.stringify({ ...raw, schemaVersion: 999 }, redisReplacer));

    await manager.initFromRedis({ monopoly: MonopolyEngine } as any);

    expect(manager.getRoom('schema-bad')).toBeUndefined();
    expect(await RedisStore.get('room:schema-bad')).toBeNull();
    expect(logs.some(l => l.includes('Discarding incompatible room snapshot'))).toBe(true);
    manager.stopCleanup();
  });

  it('migrates unversioned legacy snapshots, fills missing fields and persists schemaVersion (Rule 16)', async () => {
    const logs: string[] = [];
    const manager = new RoomManager();
    manager.setLogger({ log: (msg: string) => logs.push(msg) });
    manager.setPubSubLogger({ log: () => {} });
    makeRoom('legacy-schema');
    const raw = JSON.parse((await RedisStore.get('room:legacy-schema'))!);
    delete raw.schemaVersion;
    delete raw.roomCode;
    delete raw.sessionTokens;
    await RedisStore.set('room:legacy-schema', JSON.stringify(raw, redisReplacer));

    await manager.initFromRedis({ monopoly: MonopolyEngine } as any);

    const restored = manager.getRoom('legacy-schema');
    expect(restored).toBeDefined();
    expect(restored!.roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(restored!.sessionTokens.size).toBe(0);
    expect(logs.some(l => l.includes('Migrated legacy room snapshot'))).toBe(true);
    const stored = JSON.parse((await RedisStore.get('room:legacy-schema'))!);
    expect(stored.schemaVersion).toBe(ROOM_SNAPSHOT_SCHEMA_VERSION);
    expect(stored.roomCode).toBe(restored!.roomCode);

    manager.removeRoom('legacy-schema');
    manager.stopCleanup();
    await RedisStore.del('room:legacy-schema');
  });

  it('restores initialSeed, stateVersion and repro actions from a snapshot (Rules 15, 26)', async () => {
    const room = new Room('seeded-restore', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2'], undefined, {
      seed: 99,
    });
    room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any);
    await room.flushState();

    const manager = new RoomManager();
    manager.setPubSubLogger({ log: () => {} });
    await manager.initFromRedis({ monopoly: MonopolyEngine } as any);
    const restored = manager.getRoom('seeded-restore')!;
    expect(restored).toBeDefined();
    expect(restored.getStateVersion()).toBe(room.getStateVersion());
    expect(restored.getReproInfo().initialSeed).toBe(99);
    expect(restored.getReproInfo().lastNActions).toHaveLength(1);
    manager.stopCleanup();
    await RedisStore.del('room:seeded-restore');
  });

  it('destroy flushes pending writes, closes connections, stops cleanup and disconnects Pub/Sub (Rule 17)', async () => {
    const manager = new RoomManager();
    manager.setPubSubLogger({ log: () => {} });
    const room = makeRoom('destroy-room');
    manager.createRoom(room);
    const close = vi.fn();
    room.addConnection('p1', { send: vi.fn(), close });
    const setSpy = vi.spyOn(RedisStore, 'set').mockResolvedValue(undefined);

    await manager.destroy();

    expect(close).toHaveBeenCalled();
    expect(setSpy).toHaveBeenCalled();
    expect(manager.roomCount).toBe(0);
    expect((manager as any).cleanupTimer).toBeNull();
    setSpy.mockRestore();
    await RedisStore.del('room:destroy-room');
  });
});