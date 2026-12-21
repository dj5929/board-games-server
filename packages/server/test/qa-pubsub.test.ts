import { describe, expect, it, vi } from 'vitest';
import { PubSubManager } from '../src/PubSubManager';
import { redisReplacer, redisReviver } from '../src/RedisStore';

class FakeRedisClient {
  handlers = new Map<string, Array<(...args: any[]) => void>>();
  subscribed = new Set<string>();
  unsubscribedCalls: string[][] = [];
  published: Array<{ channel: string; message: string }> = [];
  disconnected = false;
  failPublish = false;

  on(event: string, handler: (...args: any[]) => void) {
    const list = this.handlers.get(event) ?? [];
    list.push(handler);
    this.handlers.set(event, list);
    return this;
  }

  emit(event: string, ...args: any[]) {
    for (const h of this.handlers.get(event) ?? []) h(...args);
  }

  subscribe(channel: string) {
    this.subscribed.add(channel);
    return Promise.resolve(1);
  }

  unsubscribe(...channels: string[]) {
    this.unsubscribedCalls.push(channels);
    for (const c of channels) this.subscribed.delete(c);
    return Promise.resolve(1);
  }

  publish(channel: string, message: string) {
    if (this.failPublish) throw new Error('publish failed');
    this.published.push({ channel, message });
    return Promise.resolve(1);
  }

  disconnect() {
    this.disconnected = true;
  }
}

describe('QA: PubSubManager with injected Redis clients', () => {
  it('is unavailable and safely no-ops without Redis clients', async () => {
    const manager = new PubSubManager(undefined);
    expect(manager.isAvailable).toBe(false);
    expect(() => manager.publish('room-1', { state: {} })).not.toThrow();
    expect(() => manager.subscribe('room-1', vi.fn())).not.toThrow();
    expect(() => manager.unsubscribe('room-1')).not.toThrow();
    await expect(manager.destroy()).resolves.toBeUndefined();
  });

  it('publishes to the room channel with tagged JSON', async () => {
    const pub = new FakeRedisClient();
    const sub = new FakeRedisClient();
    const manager = new PubSubManager(pub as any, sub as any);
    expect(manager.isAvailable).toBe(true);

    const timer = { turnStartedAt: 123, turnTimeLimitMs: 0 };
    manager.publish('room-abc', { state: { bankMoney: Infinity, bad: NaN }, timer });
    expect(pub.published).toHaveLength(1);
    expect(pub.published[0]!.channel).toBe('ps:room:room-abc');
    expect(pub.published[0]!.message).toContain('__JSON_INFINITY__');
    expect(pub.published[0]!.message).toContain('__JSON_NAN__');
    const parsed = JSON.parse(pub.published[0]!.message, redisReviver);
    expect(parsed.state.bankMoney).toBe(Infinity);
    expect(Number.isNaN(parsed.state.bad)).toBe(true);
    expect(parsed.timer).toEqual(timer);
  });

  it('subscribes once per channel and replaces the handler on repeat subscribe', async () => {
    const pub = new FakeRedisClient();
    const sub = new FakeRedisClient();
    const manager = new PubSubManager(pub as any, sub as any);
    const h1 = vi.fn();
    const h2 = vi.fn();

    manager.subscribe('r1', h1);
    expect(sub.subscribed).toEqual(new Set(['ps:room:r1']));
    manager.subscribe('r1', h2);
    expect(sub.subscribed).toEqual(new Set(['ps:room:r1']));

    sub.emit('message', 'ps:room:r1', JSON.stringify({ state: { n: 1 } }, redisReplacer));
    expect(h1).not.toHaveBeenCalled();
    expect(h2).toHaveBeenCalledTimes(1);
    expect(h2.mock.calls[0]![0]).toEqual({ state: { n: 1 } });
  });

  it('revives Infinity/NaN messages and ignores channels with no handler', () => {
    const pub = new FakeRedisClient();
    const sub = new FakeRedisClient();
    const manager = new PubSubManager(pub as any, sub as any);
    const handler = vi.fn();
    manager.subscribe('r2', handler);

    sub.emit('message', 'ps:room:other', JSON.stringify({ state: { x: 1 } }));
    expect(handler).not.toHaveBeenCalled();

    sub.emit(
      'message',
      'ps:room:r2',
      JSON.stringify({ state: { bankMoney: Infinity, weird: NaN, neg: -Infinity } }, redisReplacer)
    );
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]![0].state.bankMoney).toBe(Infinity);
    expect(Number.isNaN(handler.mock.calls[0]![0].state.weird)).toBe(true);
    expect(handler.mock.calls[0]![0].state.neg).toBe(-Infinity);
  });

  it('logs and swallows malformed published messages, publish failures and subscriber errors', () => {
    const pub = new FakeRedisClient();
    const sub = new FakeRedisClient();
    const logger = { log: vi.fn() };
    const manager = new PubSubManager(pub as any, sub as any);
    manager.setLogger(logger);
    const handler = vi.fn();
    manager.subscribe('r3', handler);

    sub.emit('message', 'ps:room:r3', '{broken json');
    expect(handler).not.toHaveBeenCalled();
    expect(logger.log).toHaveBeenCalledWith(expect.stringContaining('Failed to parse message'));

    sub.emit('error', new Error('socket reset'));
    expect(logger.log).toHaveBeenCalledWith(expect.stringContaining('Subscriber error: socket reset'));

    pub.failPublish = true;
    manager.publish('r3', { state: {} });
    expect(logger.log).toHaveBeenCalledWith(expect.stringContaining('Failed to publish to ps:room:r3'));
  });

  it('unsubscribes once, deletes handler, and destroy cleans both clients', async () => {
    const pub = new FakeRedisClient();
    const sub = new FakeRedisClient();
    const manager = new PubSubManager(pub as any, sub as any);
    const handler = vi.fn();
    manager.subscribe('r4', handler);
    manager.subscribe('r5', handler);

    manager.unsubscribe('r4');
    expect(sub.unsubscribedCalls).toEqual([['ps:room:r4']]);
    sub.emit('message', 'ps:room:r4', JSON.stringify({ state: {} }));
    expect(handler).not.toHaveBeenCalled();
    // Repeated unsubscribe is a no-op.
    manager.unsubscribe('r4');
    expect(sub.unsubscribedCalls).toHaveLength(1);
    // Unknown channel is a no-op.
    manager.unsubscribe('never');

    await manager.destroy();
    expect(sub.unsubscribedCalls.at(-1)).toEqual(['ps:room:r5']);
    expect(sub.disconnected).toBe(true);
    expect(pub.disconnected).toBe(true);
    expect(manager.isAvailable).toBe(false);
    // Second destroy is safe.
    await expect(manager.destroy()).resolves.toBeUndefined();
    manager.publish('r6', { state: {} });
    manager.subscribe('r6', handler);
    manager.unsubscribe('r6');
  });
});
