/**
 * QA live-Redis smoke test (not part of `npm test`; needs a `redis-server`
 * binary on PATH). Spawns an ephemeral no-persistence Redis, then exercises
 * the real RedisStore persistence path (Infinity/NaN tags, SCAN pagination)
 * and cross-instance PubSubManager delivery with two live managers.
 *
 * Run with: npx tsx scripts/qa-live-redis.mjs
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Redis } = require('ioredis');

const port = 16000 + Math.floor(Math.random() * 2000);
const url = `redis://127.0.0.1:${port}`;
const redisBin = process.platform === 'win32' ? 'redis-server.exe' : 'redis-server';
const redisProc = spawn(redisBin, ['--port', String(port), '--save', '', '--appendonly', 'no'], {
  stdio: 'ignore',
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForRedis() {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
      enableOfflineQueue: false,
    });
    client.on('error', () => {});
    try {
      await client.connect();
      if ((await client.ping()) === 'PONG') {
        await client.quit();
        return;
      }
    } catch {
      // retry until deadline
    }
    client.disconnect();
    await sleep(150);
  }
  throw new Error('redis-server did not become ready');
}

function assert(cond, message) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${message}`);
}

const result = {
  redisStarted: false,
  redisStoreConnected: false,
  serializationRoundTrip: false,
  scanPagination250: false,
  pubSubCrossManager: false,
  pubSubUnsubscribe: false,
};

let managers = [];
try {
  await waitForRedis();
  result.redisStarted = true;

  // RedisStore reads REDIS_URL at module load time.
  process.env.REDIS_URL = url;
  const { RedisStore, redisReplacer, redisReviver } = await import(
    '../packages/server/src/RedisStore.ts'
  );
  const { PubSubManager } = await import('../packages/server/src/PubSubManager.ts');

  result.redisStoreConnected = RedisStore.isRedisConnected();
  assert(result.redisStoreConnected, 'RedisStore should use real redis when REDIS_URL is set');

  // Tagged JSON round-trip through real Redis.
  await RedisStore.set(
    'qa:live:json',
    JSON.stringify({ bankMoney: Infinity, negative: -Infinity, bad: NaN, nested: [{ x: Infinity }] }, redisReplacer)
  );
  const raw = await RedisStore.get('qa:live:json');
  assert(raw !== null, 'raw persisted value should exist');
  const revived = JSON.parse(raw, redisReviver);
  assert(revived.bankMoney === Infinity, 'Infinity should survive live Redis round-trip');
  assert(revived.negative === -Infinity, '-Infinity should survive live Redis round-trip');
  assert(Number.isNaN(revived.bad), 'NaN should survive live Redis round-trip');
  assert(revived.nested[0].x === Infinity, 'nested Infinity should survive');
  result.serializationRoundTrip = true;

  // More than one SCAN page (COUNT 200) plus unrelated keys.
  for (let i = 0; i < 250; i++) {
    await RedisStore.set(`room:qa:live:${String(i).padStart(3, '0')}`, String(i));
  }
  await RedisStore.set('other:key', 'ignore');
  const keys = await RedisStore.getKeys('room:qa:live:*');
  assert(keys.length === 250, `SCAN should return 250 keys, got ${keys.length}`);
  assert(keys.every((k) => k.startsWith('room:qa:live:')), 'SCAN keys must match pattern');
  result.scanPagination250 = true;

  await RedisStore.del('qa:live:json');
  assert((await RedisStore.get('qa:live:json')) === null, 'del should remove key');
  await Promise.all(keys.map((k) => RedisStore.del(k)));
  await RedisStore.del('other:key');
  assert((await RedisStore.getKeys('room:qa:live:*')).length === 0, 'cleanup should remove keys');

  // Cross-instance pub/sub: manager A publishes, manager B is subscribed.
  const managerA = new PubSubManager();
  const managerB = new PubSubManager();
  managers = [managerA, managerB];
  assert(managerA.isAvailable && managerB.isAvailable, 'both managers should have Redis pub/sub');
  managerA.setLogger({ log: () => {} });
  managerB.setLogger({ log: () => {} });

  const received = [];
  let resolveMessage;
  const messagePromise = new Promise((resolve) => {
    resolveMessage = resolve;
  });
  managerB.subscribe('qa-live-room', (message) => {
    received.push(message);
    resolveMessage?.(message);
  });
  // PubSubManager.subscribe calls ioredis subscribe() without awaiting it.
  await sleep(250);

  managerA.publish('qa-live-room', {
    state: { bankMoney: Infinity, bad: NaN, nested: [{ v: -Infinity }] },
    events: [{ type: 'QA_LIVE_EVENT' }],
    timer: { turnStartedAt: 123, turnTimeLimitMs: 0 },
  });
  const msg = await Promise.race([
    messagePromise,
    sleep(3000).then(() => {
      throw new Error('timed out waiting for cross-manager pub/sub message');
    }),
  ]);
  assert(msg.state.bankMoney === Infinity, 'published Infinity should survive pub/sub');
  assert(Number.isNaN(msg.state.bad), 'published NaN should survive pub/sub');
  assert(msg.state.nested[0].v === -Infinity, 'published -Infinity should survive pub/sub');
  assert(msg.events[0].type === 'QA_LIVE_EVENT', 'events should survive pub/sub');
  assert(msg.timer.turnStartedAt === 123, 'timer should survive pub/sub');
  result.pubSubCrossManager = true;

  // After unsubscribe, subsequent publishes must not reach the old handler.
  managerB.unsubscribe('qa-live-room');
  await sleep(250);
  const countBefore = received.length;
  managerA.publish('qa-live-room', { events: [{ type: 'AFTER_UNSUB' }] });
  await sleep(300);
  assert(received.length === countBefore, 'unsubscribed manager must not receive messages');
  result.pubSubUnsubscribe = true;

  console.log(JSON.stringify({ ok: true, port, ...result }, null, 2));
} catch (err) {
  console.error(JSON.stringify({ ok: false, port, ...result, error: String(err?.stack ?? err) }, null, 2));
  process.exitCode = 1;
} finally {
  for (const m of managers) {
    try {
      await m.destroy();
    } catch {
      // ignore cleanup failure
    }
  }
  try {
    redisProc.kill();
  } catch {
    // ignore
  }
  // RedisStore intentionally exposes no close(); force-exit after cleanup so
  // the open client cannot keep the smoke script alive.
  setTimeout(() => process.exit(process.exitCode ?? 0), 100).unref();
  await sleep(150);
  process.exit(process.exitCode ?? 0);
}
