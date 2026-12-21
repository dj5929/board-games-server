import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/server';
import { roomManager } from '../src/RoomManager';
import { Room } from '../src/Room';
import { MonopolyEngine } from '@packages/monopoly-engine';

const app = buildApp(false);

afterAll(async () => {
  await app.close();
});

/**
 * KNOWN DEFECT BUG-006 (High): stale-socket reconnect race.
 *
 * `Room.addConnection` closes the previous socket for the same player and then
 * installs the new connection. In production (ws) the old socket's `close`
 * event fires asynchronously *after* this method returns, and its handler calls
 * `room.removeConnection(playerId)` unconditionally. That deletes the brand-new
 * connection from the room's map, so the reconnected player never receives
 * further broadcasts and the room thinks nobody is connected.
 */
describe('KNOWN DEFECT BUG-006: late close event from a stale socket does not evict the new connection', () => {
  it('keeps the replacement connection when the stale socket emits close afterwards', () => {
    const room = new Room('reconnect-race', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2']);

    let fireStaleClose: (() => void) | null = null;
    room.addConnection('p1', {
      send: vi.fn(),
      close: () => {
        // Mirror the server's socket.on('close') handler, which fires later
        // once the TCP/WS close handshake actually completes.
        fireStaleClose = () => room.removeConnection('p1');
      }
    });

    const newSend = vi.fn();
    room.addConnection('p1', { send: newSend, close: vi.fn() });

    // The stale socket's close event arrives asynchronously after addConnection.
    expect(fireStaleClose).not.toBeNull();
    fireStaleClose!();

    expect(room.playerConnectionCount()).toBe(1);
    newSend.mockClear();
    room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any);
    expect(newSend).toHaveBeenCalled();
    room.closeAllConnections();
  });
});

/**
 * KNOWN DEFECT BUG-007 (Low): `GET /rooms?gameType=<unknown>` returns the
 * entire public room directory instead of rejecting or returning no matches.
 * The handler only applies the filter when `isGameType(gameType)` is true, so
 * an invalid/typo filter silently falls through to the unfiltered list.
 */
describe('KNOWN DEFECT BUG-007: GET /rooms with an invalid gameType filter does not leak all rooms', () => {
  it('returns 400 or an empty list for an unknown gameType', async () => {
    const created: string[] = [];
    for (const payload of [
      { gameType: 'monopoly', playerCount: 2, isPublic: true },
      { gameType: 'catan', playerCount: 3, isPublic: true }
    ]) {
      const res = await app.inject({ method: 'POST', url: '/rooms', payload });
      expect(res.statusCode).toBe(200);
      created.push(res.json().roomId);
    }

    try {
      const res = await app.inject({ method: 'GET', url: '/rooms?gameType=not-a-real-game' });
      if (res.statusCode === 200) {
        expect(res.json().rooms).toEqual([]);
      } else {
        expect(res.statusCode).toBe(400);
      }
    } finally {
      for (const id of created) roomManager.removeRoom(id);
    }
  });
});

/**
 * KNOWN DEFECT BUG-001 (server impact): `isGameType` uses the `in` operator on
 * a plain object, so Object.prototype keys are accepted. Combined with the
 * plain-object `ENGINES` lookup, `POST /rooms { gameType: 'toString',
 * playerCount: 2 }` bypasses validation and crashes in the constructor with a
 * 500 instead of returning `400 { error: 'Unknown game type' }`.
 */
describe('KNOWN DEFECT BUG-001: POST /rooms rejects prototype-key game types with 400', () => {
  it.each(['toString', 'constructor', '__proto__'])(
    'returns 400 Unknown game type for gameType %s',
    async (gameType) => {
      const res = await app.inject({
        method: 'POST',
        url: '/rooms',
        payload: { gameType, playerCount: 2 }
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'Unknown game type' });
    }
  );
});

/**
 * KNOWN DEFECT BUG-008 (Medium): the global HTTP rate limit is never applied.
 *
 * server.ts calls fastify.register(rateLimit, { max: 100, timeWindow: '1 minute' })
 * and then registers its routes synchronously without awaiting the plugin. The
 * plugin installs its onRoute hook only when its deferred register callback
 * runs, after the routes are already declared, so no route receives the hook.
 * Result: 105+ requests all return 200 (no 429, no X-RateLimit-* headers),
 * leaving POST /rooms and join/spectate endpoints open to trivial flooding.
 */
describe('KNOWN DEFECT BUG-008: HTTP routes enforce the configured 100 req/min rate limit', () => {
  it('returns 429 beyond 100 requests within a minute', async () => {
    const limitedApp = buildApp(false);
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 105; i++) {
        const res = await limitedApp.inject({ method: 'GET', url: '/rooms' });
        statuses.push(res.statusCode);
        if (i === 0) {
          expect(res.headers['x-ratelimit-limit']).toBeDefined();
        }
      }
      expect(statuses[100]).toBe(429);
    } finally {
      await limitedApp.close();
    }
  });
});

/**
 * KNOWN DEFECT BUG-010 (Medium): a single throwing client connection aborts
 * broadcast delivery for every remaining connection and bubbles out of
 * Room.dispatch() after the action has already been committed.
 *
 * Broadcast loops in Room (state / events / chat) call conn.send() with no
 * per-connection try/catch. When one socket send throws (e.g. a socket closed
 * mid-frame), clients later in iteration order never receive the frame and the
 * exception escapes dispatch()/addConnection(), where the server's WS message
 * handler has no catch around dispatch either.
 */
describe('KNOWN DEFECT BUG-010: throwing connection send does not abort broadcasts to other clients', () => {
  it('still delivers STATE_UPDATE and EVENTS to healthy connections without throwing from dispatch', () => {
    const room = new Room('send-throw', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2']);
    let p1ShouldThrow = false;
    room.addConnection('p1', {
      send: () => {
        if (p1ShouldThrow) throw new Error('socket send failed');
      }
    });
    const p2Send = vi.fn();
    room.addConnection('p2', { send: p2Send });
    p2Send.mockClear();
    p1ShouldThrow = true;
    try {
      expect(() => room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any)).not.toThrow();
      const frames = p2Send.mock.calls.map(([raw]) => JSON.parse(raw));
      expect(frames.some((f: any) => f.type === 'STATE_UPDATE')).toBe(true);
      expect(frames.some((f: any) => f.type === 'EVENTS')).toBe(true);
    } finally {
      room.closeAllConnections();
    }
  });
});
