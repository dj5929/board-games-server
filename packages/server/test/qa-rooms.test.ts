import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Room,
  SPECTATOR_PLAYER_ID,
  createChatMessage,
  generateRoomCode,
  MAX_CHAT_LENGTH,
  MAX_CHAT_HISTORY,
  ROOM_CODE_LENGTH,
} from '../src/Room';
import { RoomManager } from '../src/RoomManager';
import { RedisStore } from '../src/RedisStore';
import { MonopolyEngine } from '@packages/monopoly-engine';
import { CatanEngine } from '@packages/catan-engine';
import { ScotlandYardEngine } from '@packages/scotland-yard-engine';
import { NightOfTheNinjaEngine } from '@packages/night-of-the-ninja-engine';
import type { PubSubManager } from '../src/PubSubManager';

const managers: RoomManager[] = [];
const resetRedisValues: string[] = [];

function makeManager(): RoomManager {
  const m = new RoomManager();
  m.setLogger({ log: () => {} });
  m.setPubSubLogger({ log: () => {} });
  managers.push(m);
  return m;
}

function fixedRng(value = 0.5) {
  return { next: () => value };
}

function monopolyRoom(id: string, options: Record<string, unknown> = {}, playerIds = ['p1', 'p2']) {
  return new Room(id, 'monopoly', MonopolyEngine as any, fixedRng(), playerIds, undefined, options as any);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const m of managers.splice(0)) m.stopCleanup();
  for (const key of resetRedisValues.splice(0)) void RedisStore.del(key);
});

describe('QA: chat message validation', () => {
  it('rejects every malformed shape without throwing', () => {
    const sender = 'p1';
    expect(createChatMessage(null, sender, 'player', 'r')).toBeNull();
    expect(createChatMessage(undefined, sender, 'player', 'r')).toBeNull();
    expect(createChatMessage('hello', sender, 'player', 'r')).toBeNull();
    expect(createChatMessage(42, sender, 'player', 'r')).toBeNull();
    expect(createChatMessage([], sender, 'player', 'r')).toBeNull();
    expect(createChatMessage({}, sender, 'player', 'r')).toBeNull();
    expect(createChatMessage({ text: 123 }, sender, 'player', 'r')).toBeNull();
    expect(createChatMessage({ text: null }, sender, 'player', 'r')).toBeNull();
    expect(createChatMessage({ text: '' }, sender, 'player', 'r')).toBeNull();
    expect(createChatMessage({ text: '     ' }, sender, 'player', 'r')).toBeNull();
    expect(createChatMessage({ text: '\t\n\r' }, sender, 'player', 'r')).toBeNull();
    expect(createChatMessage({ text: 'x'.repeat(MAX_CHAT_LENGTH + 1) }, sender, 'player', 'r')).toBeNull();
    expect(
      createChatMessage({ text: '  ' + 'y'.repeat(MAX_CHAT_LENGTH) + '  ' }, sender, 'player', 'r')
    ).not.toBeNull();
    // Runtime-only oddities must not slip through.
    expect(createChatMessage({ text: new String('hi') }, sender, 'player', 'r')).toBeNull();
    expect(createChatMessage({ text: ['hi'] }, sender, 'player', 'r')).toBeNull();
  });

  it('trims input, binds authenticated sender/role/room and generates unique ids', () => {
    vi.spyOn(Date, 'now').mockReturnValue(123456789);
    const a = createChatMessage({ text: '  hello  ' }, 'p1', 'player', 'room-a')!;
    const b = createChatMessage({ text: 'hello' }, 'spec-1', 'spectator', 'room-a')!;
    expect(a).toMatchObject({ roomId: 'room-a', senderId: 'p1', senderRole: 'player', text: 'hello', sentAt: 123456789 });
    expect(b).toMatchObject({ roomId: 'room-a', senderId: 'spec-1', senderRole: 'spectator', text: 'hello' });
    expect(a.id).not.toBe(b.id);
    expect(a.id.length).toBeGreaterThan(10);
    // A client-supplied senderId cannot override the authenticated identity.
    const c = createChatMessage({ text: 'spoof', senderId: 'p2', roomId: 'other' }, 'p1', 'player', 'room-a')!;
    expect(c.senderId).toBe('p1');
    expect(c.roomId).toBe('room-a');
  });
});

describe('QA: room code generation', () => {
  it('uses only the unambiguous alphabet and the requested length', () => {
    expect(ROOM_CODE_LENGTH).toBe(6);
    expect(generateRoomCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(generateRoomCode(12)).toMatch(/^[A-HJ-NP-Z2-9]{12}$/);
    for (let i = 0; i < 300; i++) {
      expect(generateRoomCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    }
    expect(new Set(Array.from({ length: 300 }, () => generateRoomCode())).size).toBeGreaterThan(250);
  });
});

describe('QA: Room seats, tokens, bot seats and snapshot metadata', () => {
  it('offers only human seats and never bot seats', () => {
    const room = monopolyRoom('seats', { botSeats: ['p2'] });
    expect(room.isBot('p2')).toBe(true);
    expect(room.isBot('p1')).toBe(false);
    expect(room.getAvailablePlayerId()).toBe('p1');
    expect(room.openSeatCount()).toBe(1);

    const token = room.issueSessionToken('p1');
    expect(room.getAvailablePlayerId()).toBeNull();
    expect(room.openSeatCount()).toBe(0);
    expect(room.verifySessionToken('p1', token)).toBe(true);
    expect(room.sessionTokens.has('p1')).toBe(true);
    expect(room.tokenIssuedAt.get('p1')).toBeTypeOf('number');
    room.revokeSessionToken('p1');
    expect(room.sessionTokens.has('p1')).toBe(false);
    expect(room.tokenIssuedAt.has('p1')).toBe(false);
    expect(room.verifySessionToken('p1', token)).toBe(false);
    expect(room.getAvailablePlayerId()).toBe('p1');
  });

  it('issues unguessable distinct player and spectator tokens and verifies exact pairs', () => {
    const room = monopolyRoom('tokens');
    const t1 = room.issueSessionToken('p1');
    const t2 = room.issueSessionToken('p1');
    expect(t1).not.toBe(t2);
    expect(t1).toMatch(/^[0-9a-f-]{36}$/);
    expect(room.verifySessionToken('p1', t1)).toBe(false);
    expect(room.verifySessionToken('p1', t2)).toBe(true);
    expect(room.verifySessionToken('p2', t2)).toBe(false);
    expect(room.verifySessionToken('__proto__', t2)).toBe(false);

    const s1 = room.issueSpectatorToken();
    const s2 = room.issueSpectatorToken();
    expect(s1.spectatorId).not.toBe(s2.spectatorId);
    expect(s1.token).not.toBe(s2.token);
    expect(room.verifySpectatorToken(s1.spectatorId, s1.token)).toBe(true);
    expect(room.verifySpectatorToken(s2.spectatorId, s1.token)).toBe(false);
    expect(room.verifySpectatorToken('unknown', s1.token)).toBe(false);
    room.revokeSpectatorToken(s1.spectatorId);
    expect(room.verifySpectatorToken(s1.spectatorId, s1.token)).toBe(false);
  });

  it('does not persist spectator tokens or chat history in the snapshot', async () => {
    const id = `snapshot-${Math.random().toString(36).slice(2)}`;
    resetRedisValues.push(`room:${id}`);
    const room = monopolyRoom(id);
    const spec = room.issueSpectatorToken();
    room.broadcastChat(createChatMessage({ text: 'ZZZ_CHAT_SENTINEL' }, 'p1', 'player', id)!);
    room.addConnection('p1', { send: vi.fn() });
    await Promise.resolve();
    await Promise.resolve();
    const raw = await RedisStore.get(`room:${id}`);
    expect(raw).toBeTruthy();
    expect(raw!).not.toContain(spec.token);
    expect(raw!).not.toContain(spec.spectatorId);
    expect(raw!).not.toContain('ZZZ_CHAT_SENTINEL');
    const parsed = JSON.parse(raw!);
    expect(parsed).toMatchObject({
      id,
      gameType: 'monopoly',
      botSeats: [],
      isPublic: false,
      isHotSeat: false,
      ownerPlayerId: null,
    });
    expect(parsed.roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    room.closeAllConnections();
  });

  it('persists botSeats, public flag, hot-seat owner and session tokens', async () => {
    const id = `snapshot-meta-${Math.random().toString(36).slice(2)}`;
    resetRedisValues.push(`room:${id}`);
    const room = monopolyRoom(id, {
      botSeats: ['p2'],
      isPublic: true,
      isHotSeat: true,
      ownerPlayerId: 'p1',
      turnTimeLimitMs: 9000,
    });
    const token = room.issueSessionToken('p1');
    await Promise.resolve();
    await Promise.resolve();
    const parsed = JSON.parse((await RedisStore.get(`room:${id}`))!);
    expect(parsed.isPublic).toBe(true);
    expect(parsed.isHotSeat).toBe(true);
    expect(parsed.ownerPlayerId).toBe('p1');
    expect(parsed.botSeats).toEqual(['p2']);
    expect(parsed.turnTimeLimitMs).toBe(9000);
    expect(parsed.sessionTokens).toEqual([['p1', token]]);
  });
});

describe('QA: Room projection and connection lifecycle', () => {
  it('delivers hidden-info projections per player and to spectators', () => {
    const room = new Room(
      'projection',
      'night-of-the-ninja',
      NightOfTheNinjaEngine as any,
      fixedRng(0.3),
      ['p1', 'p2', 'p3', 'p4']
    );
    const p1Send = vi.fn();
    const p2Send = vi.fn();
    const specSend = vi.fn();
    room.addConnection('p1', { send: p1Send });
    room.addConnection('p2', { send: p2Send });
    room.addSpectatorConnection('s1', { send: specSend });

    const p1Frame = JSON.parse(p1Send.mock.calls.at(-1)![0] as string);
    const p2Frame = JSON.parse(p2Send.mock.calls.at(-1)![0] as string);
    const specFrame = JSON.parse(specSend.mock.calls[0]![0] as string);
    expect(p1Frame.type).toBe('STATE_UPDATE');
    expect(p1Frame.viewerPlayerId).toBe('p1');
    expect(p2Frame.viewerPlayerId).toBe('p2');
    expect(specFrame.viewerPlayerId).toBe(SPECTATOR_PLAYER_ID);
    expect(p1Frame.spectatorCount).toBe(1);
    expect(specFrame.spectatorCount).toBe(1);
    expect(p1Frame.state.players.find((p: any) => p.id === 'p1').hand.length).toBeGreaterThan(0);
    expect(p1Frame.state.players.find((p: any) => p.id === 'p2').hand).toEqual([]);
    expect(p2Frame.state.players.find((p: any) => p.id === 'p2').hand.length).toBeGreaterThan(0);
    expect(specFrame.state.players.every((p: any) => p.hand.length === 0)).toBe(true);
    expect(room.playerConnectionCount()).toBe(2);
    expect(room.spectatorConnectionCount()).toBe(1);
  });

  it('re-delivers state when a spectator leaves and tracks counts', () => {
    const room = monopolyRoom('spectator-leave');
    const pSend = vi.fn();
    const sSend = vi.fn();
    room.addConnection('p1', { send: pSend });
    room.addSpectatorConnection('s1', { send: sSend });
    pSend.mockClear();
    room.removeSpectatorConnection('s1');
    expect(room.spectatorConnectionCount()).toBe(0);
    expect(pSend).toHaveBeenCalledTimes(1);
    expect(JSON.parse(pSend.mock.calls[0]![0] as string).spectatorCount).toBe(0);
  });

  it('stops the turn timer and closes every socket on closeAllConnections', () => {
    vi.useFakeTimers();
    const room = monopolyRoom('close-all', { turnTimeLimitMs: 1000 });
    const pClose = vi.fn();
    const sClose = vi.fn();
    room.addConnection('p1', { send: vi.fn(), close: pClose });
    room.addSpectatorConnection('sp', { send: vi.fn(), close: sClose });
    expect((room as any).turnTimer).not.toBeNull();
    room.closeAllConnections();
    expect(pClose).toHaveBeenCalledTimes(1);
    expect(sClose).toHaveBeenCalledTimes(1);
    expect(room.playerConnectionCount()).toBe(0);
    expect(room.spectatorConnectionCount()).toBe(0);
    expect((room as any).turnTimer).toBeNull();
  });

  it('switches hot-seat viewer projection only for the owner and valid seats', () => {
    const room = new Room(
      'hotseat-viewer',
      'night-of-the-ninja',
      NightOfTheNinjaEngine as any,
      fixedRng(0.3),
      ['p1', 'p2', 'p3', 'p4'],
      undefined,
      { isHotSeat: true, ownerPlayerId: 'p1', botSeats: ['p4'] }
    );
    const ownerSend = vi.fn();
    room.addConnection('p1', { send: ownerSend });
    ownerSend.mockClear();

    expect(room.setHotSeatViewer('p2')).toBe(true);
    expect(ownerSend).toHaveBeenCalledTimes(1);
    let frame = JSON.parse(ownerSend.mock.calls[0]![0] as string);
    expect(frame.viewerPlayerId).toBe('p2');
    expect(frame.state.players.find((p: any) => p.id === 'p2').hand.length).toBeGreaterThan(0);
    expect(frame.state.players.find((p: any) => p.id === 'p1').hand).toEqual([]);

    expect(room.setHotSeatViewer('p4')).toBe(false); // bot seat
    expect(room.setHotSeatViewer('nope')).toBe(false);
    expect(room.setHotSeatViewer(null)).toBe(true);
    frame = JSON.parse(ownerSend.mock.calls.at(-1)![0] as string);
    expect(frame.viewerPlayerId).toBe('p1');
    expect(frame.state.players.find((p: any) => p.id === 'p1').hand.length).toBeGreaterThan(0);

    const notHotSeat = monopolyRoom('not-hotseat');
    expect(notHotSeat.setHotSeatViewer('p1')).toBe(false);
  });

  it('rejects invalid actions to the actor and hot-seat owner fallback without changing state', () => {
    const room = new Room(
      'rejections',
      'monopoly',
      MonopolyEngine as any,
      fixedRng(),
      ['p1', 'p2'],
      undefined,
      { isHotSeat: true, ownerPlayerId: 'p1' }
    );
    const p1Send = vi.fn();
    const p2Send = vi.fn();
    room.addConnection('p1', { send: p1Send });
    room.addConnection('p2', { send: p2Send });
    p1Send.mockClear();
    p2Send.mockClear();
    const before = room.getState();

    // Wrong turn -> rejected to p2.
    room.dispatch({ type: 'ROLL_DICE', playerId: 'p2' } as any);
    expect(room.getState()).toBe(before);
    expect(JSON.parse(p2Send.mock.calls.at(-1)![0] as string)).toEqual({
      type: 'ACTION_REJECTED',
      error: 'Action is not valid in the current game state',
      code: 'INVALID_ACTION',
    });

    // Hot-seat p2 has no socket: rejection falls back to the owner (p1).
    room.removeConnection('p2');
    room.dispatch({ type: 'END_TURN', playerId: 'p2' } as any);
    expect(JSON.parse(p1Send.mock.calls.at(-1)![0] as string).type).toBe('ACTION_REJECTED');
    expect(room.getState()).toBe(before);
  });

  it('tracks disconnectedAt on remove and clears it on reconnect', () => {
    const room = monopolyRoom('disconnect-track');
    room.addConnection('p1', { send: vi.fn() });
    room.removeConnection('p1');
    expect(room.disconnectedAt.get('p1')).toBeTypeOf('number');
    expect(room.playerConnectionCount()).toBe(0);
    room.addConnection('p1', { send: vi.fn() });
    expect(room.disconnectedAt.has('p1')).toBe(false);
  });
});

describe('QA: Room chat broadcast, history cap and echo dedupe', () => {
  it('fans out chat to players and spectators and replays capped history to late joiners', () => {
    const room = monopolyRoom('chat', { isPublic: false });
    expect(MAX_CHAT_HISTORY).toBe(50);
    const pSend = vi.fn();
    const sSend = vi.fn();
    room.addConnection('p1', { send: pSend });
    room.addSpectatorConnection('sp', { send: sSend });
    pSend.mockClear();
    sSend.mockClear();

    for (let i = 0; i < MAX_CHAT_HISTORY + 7; i++) {
      room.broadcastChat(createChatMessage({ text: `line-${i}` }, 'p1', 'player', 'chat')!);
    }
    expect(pSend).toHaveBeenCalledTimes(MAX_CHAT_HISTORY + 7);
    expect(sSend).toHaveBeenCalledTimes(MAX_CHAT_HISTORY + 7);

    const lateSend = vi.fn();
    room.replayChatHistory({ send: lateSend });
    expect(lateSend).toHaveBeenCalledTimes(1);
    const frame = JSON.parse(lateSend.mock.calls[0]![0] as string);
    expect(frame.type).toBe('CHAT_HISTORY');
    expect(frame.messages).toHaveLength(MAX_CHAT_HISTORY);
    expect(frame.messages[0].text).toBe('line-7');
    expect(frame.messages.at(-1).text).toBe(`line-${MAX_CHAT_HISTORY + 6}`);
    // Replay is point-to-point, not broadcast.
    expect(pSend).toHaveBeenCalledTimes(MAX_CHAT_HISTORY + 7);

    const emptyRoom = monopolyRoom('chat-empty');
    const emptySend = vi.fn();
    emptyRoom.replayChatHistory({ send: emptySend });
    expect(emptySend).not.toHaveBeenCalled();
  });

  it('deduplicates an echo of its own published chat message', () => {
    const room = monopolyRoom('chat-dedupe');
    const pSend = vi.fn();
    room.addConnection('p1', { send: pSend });
    pSend.mockClear();

    let remoteHandler: ((msg: any) => void) | null = null;
    const published: Array<{ roomId: string; message: any }> = [];
    const fakePubSub = {
      subscribe: (roomId: string, handler: (msg: any) => void) => {
        expect(roomId).toBe('chat-dedupe');
        remoteHandler = handler;
      },
      unsubscribe: vi.fn(),
      publish: (roomId: string, message: any) => {
        published.push({ roomId, message });
      },
    } as unknown as PubSubManager;
    room.setPubSub(fakePubSub);

    const msg = createChatMessage({ text: 'hello' }, 'p1', 'player', 'chat-dedupe')!;
    room.broadcastChat(msg);
    expect(published).toHaveLength(1);
    expect(published[0]!.roomId).toBe('chat-dedupe');
    expect(pSend).toHaveBeenCalledTimes(1);

    // Redis echoes the same message back to the publishing instance.
    remoteHandler!({ chat: msg });
    expect(pSend).toHaveBeenCalledTimes(1);

    // A distinct message from another instance is delivered normally.
    const remote = { ...msg, id: 'remote-msg-id', text: 'from-elsewhere' };
    remoteHandler!({ chat: remote });
    expect(pSend).toHaveBeenCalledTimes(2);
    expect(JSON.parse(pSend.mock.calls[1]![0] as string).message.text).toBe('from-elsewhere');
  });

  it('delivers remote state and events through pub/sub and projects locally', () => {
    const room = new Room(
      'remote-state',
      'night-of-the-ninja',
      NightOfTheNinjaEngine as any,
      fixedRng(0.3),
      ['p1', 'p2', 'p3', 'p4']
    );
    const p1Send = vi.fn();
    room.addConnection('p1', { send: p1Send });
    p1Send.mockClear();
    let handler: ((msg: any) => void) | null = null;
    const fakePubSub = {
      subscribe: (_id: string, h: (msg: any) => void) => {
        handler = h;
      },
      unsubscribe: vi.fn(),
      publish: vi.fn(),
    } as unknown as PubSubManager;
    room.setPubSub(fakePubSub);
    const baseState = room.getState();
    const nextState = {
      ...baseState,
      players: baseState.players.map(p => (p.id === 'p1' ? { ...p, honorTokens: [1, 2, 3] } : p)),
    };
    handler!({ state: nextState, events: [{ type: 'TEST_EVENT' }], timer: { turnStartedAt: 1, turnTimeLimitMs: 0 } });
    expect(room.getState()).toBe(nextState);
    const frames = p1Send.mock.calls.map(c => JSON.parse(c[0] as string));
    expect(frames[0].type).toBe('STATE_UPDATE');
    expect(frames[0].state.players.find((p: any) => p.id === 'p1').honorTokens).toEqual([1, 2, 3]);
    expect(frames[1]).toEqual({ type: 'EVENTS', events: [{ type: 'TEST_EVENT' }] });
  });
});

describe('QA: RoomManager directory, code lookup and cleanup', () => {
  it('resolves rooms by id or case-insensitive trimmed invite code, with id precedence', () => {
    const manager = makeManager();
    const room = new Room('room-uuid-1', 'monopoly', MonopolyEngine as any, fixedRng(), ['p1', 'p2'], undefined, {
      roomCode: 'ABC234',
    });
    manager.createRoom(room);
    expect(manager.getRoomByCode('abc234')).toBe(room);
    expect(manager.getRoomByCode(' ABC234 ')).toBe(room);
    expect(manager.resolveRoom('room-uuid-1')).toBe(room);
    expect(manager.resolveRoom('abc234')).toBe(room);
    expect(manager.resolveRoom('missing')).toBeUndefined();
    manager.removeRoom(room.id);
    expect(manager.getRoomByCode('ABC234')).toBeUndefined();
  });

  it('lists only public rooms with accurate seat, bot, connection and spectator metrics', () => {
    const manager = makeManager();
    const publicRoom = new Room('public-room', 'monopoly', MonopolyEngine as any, fixedRng(), ['p1', 'p2'], undefined, {
      isPublic: true,
      botSeats: ['p2'],
      isHotSeat: true,
      ownerPlayerId: 'p1',
    });
    const privateRoom = new Room('private-room', 'monopoly', MonopolyEngine as any, fixedRng(), ['p1', 'p2']);
    manager.createRoom(publicRoom);
    manager.createRoom(privateRoom);
    publicRoom.issueSessionToken('p1');
    publicRoom.addSpectatorConnection('s1', { send: vi.fn() });

    const entries = manager.listPublicRooms();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      roomId: 'public-room',
      gameType: 'monopoly',
      label: 'Monopoly',
      seats: 2,
      capacity: 8,
      connectedCount: 0,
      availableSeats: 0,
      status: 'LOBBY',
      isFull: true,
      isHotSeat: true,
      botCount: 1,
      hasBots: true,
      spectatorCount: 1,
    });
    expect(entries[0]!.roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(Array.from(manager.botRooms())).toEqual([publicRoom]);
  });

  it('removes a public room from the directory when deleted', () => {
    const manager = makeManager();
    const room = new Room('dir-room', 'monopoly', MonopolyEngine as any, fixedRng(), ['p1', 'p2'], undefined, {
      isPublic: true,
    });
    manager.createRoom(room);
    expect(manager.listPublicRooms()).toHaveLength(1);
    manager.removeRoom(room.id);
    expect(manager.listPublicRooms()).toHaveLength(0);
    expect(manager.roomCount).toBe(0);
  });

  it('rejects room creation at capacity without mutating indexes', () => {
    const manager = makeManager();
    const fakeMap = new Map<string, any>();
    for (let i = 0; i < 10000; i++) fakeMap.set(`filler-${i}`, {});
    (manager as any).rooms = fakeMap;
    expect(() => manager.createRoom(monopolyRoom('overflow'))).toThrow('Room capacity reached');
    expect(manager.roomCount).toBe(10000);
    expect(manager.getRoom('overflow')).toBeUndefined();
  });

  it('expires unredeemed session tokens after five minutes but keeps fresh ones', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const manager = makeManager();
    const room = monopolyRoom('token-expiry');
    manager.createRoom(room);
    room.issueSessionToken('p1');
    vi.advanceTimersByTime(6 * 60 * 1000);
    room.issueSessionToken('p2');
    // Advance to t=10m cleanup tick: p1 issued at 0m expired, p2 issued at 6m is 4m old.
    vi.advanceTimersByTime(4 * 60 * 1000);
    expect(room.sessionTokens.has('p1')).toBe(false);
    expect(room.tokenIssuedAt.has('p1')).toBe(false);
    expect(room.sessionTokens.has('p2')).toBe(true);
  });

  it('forfeits a disconnected active Monopoly player after five minutes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const manager = makeManager();
    const room = monopolyRoom('forfeit-mono');
    manager.createRoom(room);
    room.addConnection('p1', { send: vi.fn() });
    room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any);
    room.removeConnection('p1');
    expect((room.getState() as any).currentPlayerIndex).toBe(0);
    vi.advanceTimersByTime(6 * 60 * 1000);
    // 6 minutes triggers FIRST cleanup at t=5m (disconnected for ~1m only, no forfeit),
    // then the next tick at t=10m.
    expect((room.getState() as any).currentPlayerIndex).toBe(0);
    vi.advanceTimersByTime(5 * 60 * 1000);
    expect((room.getState() as any).currentPlayerIndex).toBe(1);
    room.closeAllConnections();
  });

  it('auto-advances a disconnected Catan discarder during DISCARD_PHASE', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const manager = makeManager();
    const baseState = CatanEngine.getInitialState(['p1', 'p2', 'p3'] as any, fixedRng(0.4));
    const state: any = {
      ...baseState,
      status: 'IN_PROGRESS',
      turnPhase: 'MAIN_TURN',
      hasRolled: true,
      activePlayerId: 'p1',
      pendingDiscards: { p1: 1 },
    };
    state.players = state.players.map((p: any) =>
      p.id === 'p1' ? { ...p, resources: { WOOD: 1, BRICK: 1, SHEEP: 0, WHEAT: 0, ORE: 0 } } : p
    );
    const room = new Room('forfeit-catan', 'catan', CatanEngine as any, fixedRng(0.4), [], state);
    manager.createRoom(room);
    room.addConnection('p1', { send: vi.fn() });
    // Enter discard phase as a test fixture for the cleanup branch.
    (state as any).turnPhase = 'DISCARD_PHASE';
    room.removeConnection('p1');
    vi.advanceTimersByTime(6 * 60 * 1000);
    expect((room.getState() as any).turnPhase).toBe('DISCARD_PHASE');
    vi.advanceTimersByTime(5 * 60 * 1000);
    expect((room.getState() as any).turnPhase).not.toBe('DISCARD_PHASE');
    expect((room.getState() as any).pendingDiscards).toEqual({});
    room.closeAllConnections();
  });

  it('skips a disconnected active Scotland Yard player after five minutes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const manager = makeManager();
    const room = new Room('forfeit-sy', 'scotland-yard', ScotlandYardEngine as any, fixedRng(0.4), ['p1', 'p2', 'p3']);
    manager.createRoom(room);
    const before = room.getState() as any;
    const active = before.activePlayerId ?? before.players[before.currentPlayerIndex ?? 0].id;
    room.addConnection(active, { send: vi.fn() });
    // Ensure the game is in progress (SY initial state usually is; guard for LOBBY).
    if (before.status !== 'IN_PROGRESS') {
      (room as any).state = { ...before, status: 'IN_PROGRESS' };
    }
    const beforeState = room.getState();
    room.removeConnection(active);
    vi.advanceTimersByTime(11 * 60 * 1000);
    expect(room.getState()).not.toBe(beforeState);
    room.closeAllConnections();
  });

  it('forces timeout steps for disconnected pending Night of the Ninja players', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const manager = makeManager();
    const room = new Room(
      'forfeit-notn',
      'night-of-the-ninja',
      NightOfTheNinjaEngine as any,
      fixedRng(0.3),
      ['p1', 'p2', 'p3', 'p4']
    );
    manager.createRoom(room);
    const before = room.getState() as any;
    expect(before.status).toBe('IN_PROGRESS');
    const target = before.pendingPlayers?.[0] ?? before.activePlayerId;
    expect(target).toBeTruthy();
    room.addConnection(target, { send: vi.fn() });
    const phaseBefore = (room.getState() as any).phase;
    room.removeConnection(target);
    vi.advanceTimersByTime(11 * 60 * 1000);
    const after = room.getState() as any;
    // Either the phase advanced or the step resolved; state must not be untouched.
    expect(after === before && after.pendingPlayers?.[0] === target && after.phase === phaseBefore).toBe(false);
    room.closeAllConnections();
  });

  it('stops cleanup permanently so no timers leak', () => {
    vi.useFakeTimers();
    const manager = makeManager();
    const room = monopolyRoom('after-stop');
    manager.createRoom(room);
    manager.stopCleanup();
    expect((manager as any).cleanupTimer).toBeNull();
    room.lastActivity = Date.now() - 60 * 60 * 1000;
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(manager.getRoom('after-stop')).toBe(room);
  });
});
