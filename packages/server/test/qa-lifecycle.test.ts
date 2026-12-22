import { describe, expect, it, vi } from 'vitest';
import { buildApp, shutdown, waitForRedisReady } from '../src/server';
import { roomManager } from '../src/RoomManager';
import { RedisStore } from '../src/RedisStore';
import { ROOM_SNAPSHOT_SCHEMA_VERSION } from '../src/Room';

describe('QA: startup readiness and graceful shutdown (Rules 17, 20)', () => {
  it('retries a bounded number of times and succeeds once Redis responds', async () => {
    let calls = 0;
    const ready = await waitForRedisReady({
      attempts: 4,
      retryDelayMs: 0,
      pingTimeoutMs: 50,
      ping: async () => {
        calls += 1;
        return calls === 3;
      },
    });
    expect(ready).toBe(true);
    expect(calls).toBe(3);
  });

  it('returns false after bounded retries when ping throws, times out or stays false', async () => {
    let calls = 0;
    const ready = await waitForRedisReady({
      attempts: 3,
      retryDelayMs: 0,
      pingTimeoutMs: 20,
      ping: async () => {
        calls += 1;
        if (calls === 1) throw new Error('redis down');
        if (calls === 2) return new Promise<boolean>(() => {});
        return false;
      },
    });
    expect(ready).toBe(false);
    expect(calls).toBe(3);
  });

  it('gracefully closes HTTP/WS, flushes room snapshots and clears the manager on shutdown', async () => {
    const app = buildApp(false);
    await app.listen({ port: 0, host: '127.0.0.1' });
    const res = await app.inject({
      method: 'POST',
      url: '/rooms',
      payload: { playerCount: 2 },
    });
    expect(res.statusCode).toBe(200);
    const { roomId } = res.json() as { roomId: string };
    expect(roomManager.getRoom(roomId)).toBeDefined();
    const setSpy = vi.spyOn(RedisStore, 'set');

    await shutdown(app);

    expect(setSpy).toHaveBeenCalled();
    expect(app.server.listening).toBe(false);
    expect(roomManager.getRoom(roomId)).toBeUndefined();
    expect(roomManager.roomCount).toBe(0);
    const raw = await RedisStore.get(`room:${roomId}`);
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!).schemaVersion).toBe(ROOM_SNAPSHOT_SCHEMA_VERSION);
    await RedisStore.del(`room:${roomId}`);
    setSpy.mockRestore();
  });
});
