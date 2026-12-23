import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import type { AddressInfo } from 'node:net';
import { buildApp, createTokenBucket, isWsOriginAllowed, WS_MAX_PAYLOAD_BYTES } from '../src/server';
import { roomManager } from '../src/RoomManager';
import { RedisStore } from '../src/RedisStore';

const app = buildApp(false, { rateLimitMax: 10000 });
let baseWsUrl = '';
const liveSockets = new Set<WebSocket>();
const createdRooms = new Set<string>();

function openSocket(url: string) {
  const messages: string[] = [];
  const ws = new WebSocket(url);
  liveSockets.add(ws);
  ws.on('message', (raw: string | Buffer | ArrayBuffer | Buffer[]) => messages.push(raw.toString()));
  ws.on('error', () => {});
  ws.on('close', () => liveSockets.delete(ws));
  return { ws, messages };
}

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    if (ws.readyState === WebSocket.OPEN) return resolve();
    ws.on('open', () => resolve());
    ws.on('close', () => reject(new Error('connection closed before opening')));
  });
}

function waitForClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise(resolve => {
    ws.on('close', (code, reason) => resolve({ code, reason: String(reason) }));
  });
}

async function waitUntil(cond: () => boolean, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('Timed out waiting for condition');
    await new Promise(r => setTimeout(r, 10));
  }
}

async function createRoom(payload: Record<string, unknown> = {}) {
  const res = await app.inject({ method: 'POST', url: '/rooms', payload });
  if (res.statusCode !== 200) {
    throw new Error(`POST /rooms failed with ${res.statusCode}: ${res.body}`);
  }
  const body = res.json() as {
    roomId: string;
    roomCode: string;
    playerIds: string[];
    gameType: string;
    isHotSeat: boolean;
    isPublic: boolean;
    playerId: string;
    sessionToken: string;
  };
  createdRooms.add(body.roomId);
  return body;
}

async function joinRoom(roomId: string) {
  return app.inject({ method: 'POST', url: `/rooms/${roomId}/join` });
}

beforeAll(async () => {
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address() as AddressInfo;
  baseWsUrl = `ws://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  for (const ws of liveSockets) {
    if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
  }
  liveSockets.clear();
  for (const id of createdRooms) roomManager.removeRoom(id);
  createdRooms.clear();
  await new Promise(r => setTimeout(r, 10));
});

afterAll(async () => {
  await app.close();
});

describe('QA: POST /rooms validation and defaults', () => {
  it('defaults to a minimum-size public? private monopoly room and reports capacity per game', async () => {
    const cases: Array<[string, number]> = [
      ['monopoly', 2],
      ['catan', 3],
      ['scotland-yard', 3],
      ['night-of-the-ninja', 4],
      ['cluedo', 2],
      ['ticket-to-ride', 2],
      ['splendor', 2],
    ];
    for (const [gameType, minPlayers] of cases) {
      const body = await createRoom({ gameType });
      expect(body.playerIds).toHaveLength(minPlayers);
      expect(body.playerIds[0]).toBe('p1');
      expect(body.playerIds.at(-1)).toBe(`p${minPlayers}`);
      expect(body.gameType).toBe(gameType);
      expect(body.playerId).toBe('p1');
      expect(body.sessionToken).toBeTruthy();
      expect(body.isPublic).toBe(false);
      expect(body.isHotSeat).toBe(false);
      expect(body.roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    }
    const defaults = await createRoom({});
    expect(defaults.gameType).toBe('monopoly');
    expect(defaults.playerIds).toEqual(['p1', 'p2']);
  });

  it('rejects unknown game types and out-of-range/non-integer player counts', async () => {
    for (const gameType of ['not-a-game', '', 'MONOPOLY', 'catan2']) {
      const res = await app.inject({ method: 'POST', url: '/rooms', payload: { gameType } });
      // Empty string is falsy and therefore falls back to the monopoly default.
      if (gameType === '') {
        expect(res.statusCode).toBe(200);
        createdRooms.add(res.json().roomId);
      } else {
        expect(res.statusCode).toBe(400);
        expect(res.json()).toEqual({ error: 'Unknown game type' });
      }
    }
    const invalidCounts: Array<Record<string, unknown>> = [
      { gameType: 'monopoly', playerCount: 1 },
      { gameType: 'monopoly', playerCount: 9 },
      { gameType: 'monopoly', playerCount: 2.5 },
      { gameType: 'monopoly', playerCount: 0 },
      { gameType: 'monopoly', playerCount: -3 },
      { gameType: 'monopoly', playerCount: '2' },
      { gameType: 'catan', playerCount: 2 },
      { gameType: 'catan', playerCount: 5 },
      { gameType: 'scotland-yard', playerCount: 2 },
      { gameType: 'scotland-yard', playerCount: 7 },
      { gameType: 'night-of-the-ninja', playerCount: 3 },
      { gameType: 'night-of-the-ninja', playerCount: 12 },
      { gameType: 'cluedo', playerCount: 1 },
      { gameType: 'cluedo', playerCount: 7 },
      { gameType: 'ticket-to-ride', playerCount: 1 },
      { gameType: 'ticket-to-ride', playerCount: 6 },
    ];
    for (const payload of invalidCounts) {
      const res = await app.inject({ method: 'POST', url: '/rooms', payload });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toMatch(/requires \d+ to \d+ players\./);
    }
  });

  it('filters bots to real seats, deduplicates via set, and never exposes bot seats for joining', async () => {
    const body = await createRoom({ playerCount: 4, bots: ['p2', 'p2', 'p4', 'p9', 'nope', '__proto__'] });
    const room = roomManager.getRoom(body.roomId)!;
    expect(Array.from(room.botSeats).sort()).toEqual(['p2', 'p4']);
    expect(room.openSeatCount()).toBe(1); // only p3 is human-open
    const join1 = await joinRoom(body.roomId);
    expect(join1.statusCode).toBe(200);
    expect(join1.json().playerId).toBe('p3');
    const join2 = await joinRoom(body.roomId);
    expect(join2.statusCode).toBe(400);
    expect(join2.json()).toEqual({ error: 'Room is full' });
  });

  it('ignores non-array bots and treats hotSeat/isPublic strictly as booleans', async () => {
    const body = await createRoom({ playerCount: 2, bots: 'p2', hotSeat: 'true', isPublic: 1 });
    const room = roomManager.getRoom(body.roomId)!;
    expect(room.botSeats.size).toBe(0);
    expect(room.isHotSeat).toBe(false);
    expect(room.isPublic).toBe(false);
    expect(body.isHotSeat).toBe(false);
    expect(body.isPublic).toBe(false);
  });

  it('reserves only p1 for the creator and lets p2..pn join exactly once even concurrently', async () => {
    const body = await createRoom({ playerCount: 3 });
    const results = await Promise.all(Array.from({ length: 6 }, () => joinRoom(body.roomId)));
    const ok = results.filter(r => r.statusCode === 200);
    const full = results.filter(r => r.statusCode === 400);
    expect(ok).toHaveLength(2);
    expect(full).toHaveLength(4);
    expect(ok.map(r => r.json().playerId).sort()).toEqual(['p2', 'p3']);
    const room = roomManager.getRoom(body.roomId)!;
    expect(room.openSeatCount()).toBe(0);
    expect(room.sessionTokens.size).toBe(3);
  });
});

describe('QA: join/spectate routes and invite-code lookup', () => {
  it('returns 404 for unknown id/code on join and spectate', async () => {
    for (const route of ['join', 'spectate']) {
      const res = await app.inject({ method: 'POST', url: `/rooms/no-such-room/${route}` });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'Room not found' });
    }
  });

  it('joins and spectates by lowercase/whitespace-padded invite code or raw id', async () => {
    const body = await createRoom({ playerCount: 2, isPublic: true });
    const code = body.roomCode.toLowerCase();
    const joinByCode = await joinRoom(code);
    expect(joinByCode.statusCode).toBe(200);
    expect(joinByCode.json().roomId).toBe(body.roomId);
    expect(joinByCode.json().roomCode).toBe(body.roomCode);
    const spectateByCode = await app.inject({ method: 'POST', url: `/rooms/${body.roomCode.toLowerCase()}/spectate` });
    expect(spectateByCode.statusCode).toBe(200);
    expect(spectateByCode.json().roomId).toBe(body.roomId);
    const spectateByPadded = await app.inject({
      method: 'POST',
      url: `/rooms/${encodeURIComponent(`  ${body.roomCode}  `)}/spectate`,
    });
    // Spaces in URL path are decoded by Fastify; getRoomByCode trims.
    expect(spectateByPadded.statusCode).toBe(200);
    const spectateByFullId = await app.inject({ method: 'POST', url: `/rooms/${body.roomId}/spectate` });
    expect(spectateByFullId.statusCode).toBe(200);
  });

  it('issues unique spectator credentials even to full and bot-filled rooms', async () => {
    const body = await createRoom({ playerCount: 2, bots: ['p2'] });
    await joinRoom(body.roomId); // room is already full (p1 + bot p2)
    const s1 = await app.inject({ method: 'POST', url: `/rooms/${body.roomId}/spectate` });
    const s2 = await app.inject({ method: 'POST', url: `/rooms/${body.roomId}/spectate` });
    expect(s1.statusCode).toBe(200);
    expect(s2.statusCode).toBe(200);
    expect(s1.json().spectatorId).not.toBe(s2.json().spectatorId);
    expect(s1.json().token).not.toBe(s2.json().token);
    expect(s1.json()).toMatchObject({ roomId: body.roomId, roomCode: body.roomCode, gameType: 'monopoly' });
  });
});

describe('QA: GET /rooms directory filters', () => {
  it('excludes private rooms and filters public rooms by every valid game type', async () => {
    const mono = await createRoom({ gameType: 'monopoly', playerCount: 2, isPublic: true });
    const catan = await createRoom({ gameType: 'catan', playerCount: 3, isPublic: true });
    const sy = await createRoom({ gameType: 'scotland-yard', playerCount: 3, isPublic: true });
    const notn = await createRoom({ gameType: 'night-of-the-ninja', playerCount: 4, isPublic: true });
    const cluedo = await createRoom({ gameType: 'cluedo', playerCount: 3, isPublic: true });
    const ttr = await createRoom({ gameType: 'ticket-to-ride', playerCount: 3, isPublic: true });
    await createRoom({ gameType: 'monopoly', playerCount: 2, isPublic: false });

    const all = await app.inject({ method: 'GET', url: '/rooms' });
    const rooms = all.json().rooms as Array<any>;
    expect(rooms.map(r => r.roomId)).toEqual(expect.arrayContaining([mono.roomId, catan.roomId, sy.roomId, notn.roomId, cluedo.roomId, ttr.roomId]));
    expect(rooms.every(r => r.roomId !== undefined && r.isPublic === undefined)).toBe(true);
    expect(rooms.some(r => r.gameType === 'monopoly' && r.roomId !== mono.roomId)).toBe(false);

    for (const [type, expected] of [
      ['monopoly', mono.roomId],
      ['catan', catan.roomId],
      ['scotland-yard', sy.roomId],
      ['night-of-the-ninja', notn.roomId],
      ['cluedo', cluedo.roomId],
      ['ticket-to-ride', ttr.roomId],
    ] as const) {
      const res = await app.inject({ method: 'GET', url: `/rooms?gameType=${type}` });
      expect(res.statusCode).toBe(200);
      const list = res.json().rooms;
      expect(list.map((r: any) => r.roomId)).toEqual([expected]);
    }
  });
});

describe('QA: WebSocket authentication, projections and anti-spoofing', () => {
  it('closes unauthorized sockets with 1008 and specific reasons', async () => {
    const body = await createRoom({ playerCount: 2 });

    let ws = new WebSocket(`${baseWsUrl}/rooms/missing-room/ws?playerId=p1&token=x`);
    ws.on('error', () => {});
    expect(await waitForClose(ws)).toEqual({ code: 1008, reason: 'Room not found' });

    ws = new WebSocket(`${baseWsUrl}/rooms/${body.roomId}/ws`);
    ws.on('error', () => {});
    expect(await waitForClose(ws)).toEqual({
      code: 1008,
      reason: 'playerId/spectatorId and token required in query',
    });

    ws = new WebSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?token=${body.sessionToken}`);
    ws.on('error', () => {});
    expect(await waitForClose(ws)).toEqual({
      code: 1008,
      reason: 'playerId/spectatorId and token required in query',
    });

    ws = new WebSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=p1&token=wrong`);
    ws.on('error', () => {});
    expect(await waitForClose(ws)).toEqual({ code: 1008, reason: 'Invalid session token' });

    ws = new WebSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=p2&token=${body.sessionToken}`);
    ws.on('error', () => {});
    expect(await waitForClose(ws)).toEqual({ code: 1008, reason: 'Invalid session token' });

    ws = new WebSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?spectatorId=spectator-x&token=${body.sessionToken}`);
    ws.on('error', () => {});
    expect(await waitForClose(ws)).toEqual({ code: 1008, reason: 'Invalid session token' });
  });

  it('forces socket identity over forged playerId and accepts authenticated reconnect after clean close', async () => {
    const body = await createRoom({ playerCount: 2 });
    const p1 = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=p1&token=${body.sessionToken}`);
    await waitForOpen(p1.ws);
    await waitUntil(() => p1.messages.length >= 1);
    p1.ws.send(JSON.stringify({ type: 'ROLL_DICE', playerId: 'p2' }));
    await waitUntil(() =>
      p1.messages.some(m => {
        const f = JSON.parse(m);
        return f.type === 'EVENTS' && f.events.some((e: any) => e.type === 'DICE_ROLLED');
      })
    );
    expect(p1.messages.some(m => JSON.parse(m).type === 'ACTION_REJECTED')).toBe(false);

    p1.ws.close();
    await waitUntil(() => (roomManager.getRoom(body.roomId) as any).connections.size === 0);
    const p1Again = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=p1&token=${body.sessionToken}`);
    await waitForOpen(p1Again.ws);
    await waitUntil(() => p1Again.messages.length >= 1);
    expect(JSON.parse(p1Again.messages[0]!).type).toBe('STATE_UPDATE');
    expect((roomManager.getRoom(body.roomId) as any).connections.has('p1')).toBe(true);
  });

  it('rejects malformed, schema-invalid and prototype action payloads with an ERROR frame', async () => {
    const body = await createRoom({ playerCount: 2 });
    const p1 = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=p1&token=${body.sessionToken}`);
    await waitForOpen(p1.ws);
    await waitUntil(() => p1.messages.length >= 1);
    p1.ws.send('{broken');
    p1.ws.send(JSON.stringify({ type: 'ROLL_DICE' }));
    p1.ws.send(JSON.stringify({ type: '__proto__', playerId: 'p1' }));
    p1.ws.send(JSON.stringify({ type: 'PROPOSE_TRADE', playerId: 'p1', toPlayerId: 'p2', offeredProperties: [], requestedProperties: [], offeredMoney: -1, requestedMoney: 0 }));
    await waitUntil(() => p1.messages.filter(m => JSON.parse(m).type === 'ERROR').length >= 4);
    const errors = p1.messages.map(m => JSON.parse(m)).filter(f => f.type === 'ERROR');
    expect(errors.every(e => e.error === 'Invalid payload')).toBe(true);
    expect((roomManager.getRoom(body.roomId)!.getState() as any).status).toBe('LOBBY');
  });

  it('gives spectators only public projections (Catan masks decks and all hands) and no action ability', async () => {
    const body = await createRoom({ gameType: 'catan', playerCount: 3 });
    const p2 = await joinRoom(body.roomId);
    const cred2 = p2.json() as { playerId: string; sessionToken: string };
    const p2Sock = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=p2&token=${cred2.sessionToken}`);
    await waitForOpen(p2Sock.ws);
    await waitUntil(() => p2Sock.messages.length >= 1);
    const p2View = JSON.parse(p2Sock.messages[0]!).state;
    expect(p2View.devCardDeck.every((c: string) => c === 'HIDDEN')).toBe(true);
    expect(p2View.players.find((p: any) => p.id === 'p1').developmentCards).toEqual([]);
    expect(p2View.players.find((p: any) => p.id === 'p2').developmentCards).toEqual([]);

    const specRes = await app.inject({ method: 'POST', url: `/rooms/${body.roomId}/spectate` });
    const cred = specRes.json() as { spectatorId: string; token: string };
    const spec = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?spectatorId=${cred.spectatorId}&token=${cred.token}`);
    await waitForOpen(spec.ws);
    await waitUntil(() => spec.messages.length >= 1);
    const specView = JSON.parse(spec.messages[0]!).state;
    expect(specView.devCardDeck.every((c: string) => c === 'HIDDEN')).toBe(true);
    expect(specView.players.every((p: any) => p.developmentCards.every((c: any) => c.type === 'HIDDEN'))).toBe(true);
    expect(JSON.parse(spec.messages[0]!).viewerPlayerId).toBe('__spectator__');

    const stateBefore = JSON.stringify(roomManager.getRoom(body.roomId)!.getState());
    spec.ws.send(JSON.stringify({ type: 'ROLL_DICE', playerId: 'p2' }));
    spec.ws.send('{not json');
    await waitUntil(() => spec.messages.some(m => JSON.parse(m).type === 'ERROR'));
    await new Promise(r => setTimeout(r, 50));
    expect(JSON.stringify(roomManager.getRoom(body.roomId)!.getState())).toBe(stateBefore);
  });

  it('allows hot-seat owner viewer switching and seat dispatch, denies non-owner and invalid seats', async () => {
    const body = await createRoom({ gameType: 'night-of-the-ninja', playerCount: 4, hotSeat: true, bots: ['p4'] });
    const owner = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=p1&token=${body.sessionToken}`);
    await waitForOpen(owner.ws);
    await waitUntil(() => owner.messages.length >= 1);

    owner.ws.send(JSON.stringify({ type: 'HOTSEAT_VIEWER', playerId: 'p2' }));
    await waitUntil(() => owner.messages.some(m => JSON.parse(m).viewerPlayerId === 'p2'));
    const p2Frame = owner.messages.map(m => JSON.parse(m)).find(m => m.viewerPlayerId === 'p2');
    expect(p2Frame.state.players.find((p: any) => p.id === 'p2').hand.length).toBeGreaterThan(0);
    expect(p2Frame.state.players.find((p: any) => p.id === 'p1').hand).toEqual([]);

    owner.ws.send(JSON.stringify({ type: 'HOTSEAT_VIEWER', playerId: 'p4' }));
    await waitUntil(() => owner.messages.some(m => JSON.parse(m).type === 'ERROR'));
    expect(owner.messages.map(m => JSON.parse(m)).find(f => f.type === 'ERROR')).toMatchObject({
      error: 'Invalid hot-seat viewer seat',
      code: 'INVALID_VIEWER',
    });

    owner.ws.send(JSON.stringify({ type: 'HOTSEAT_VIEWER', playerId: 'ghost' }));
    await waitUntil(() => owner.messages.filter(m => JSON.parse(m).type === 'ERROR').length >= 2);

    // Owner can act on behalf of a real seat: p2 picks a draft card from p2's hand.
    const p2Hand = p2Frame.state.players.find((p: any) => p.id === 'p2').hand;
    owner.ws.send(JSON.stringify({ type: 'DRAFT_PICK', playerId: 'p2', cardId: p2Hand[0].id }));
    await waitUntil(() => owner.messages.some(m => {
      const f = JSON.parse(m);
      return f.type === 'STATE_UPDATE' && f.state.pendingDraftPicks && f.state.pendingDraftPicks.p2 === p2Hand[0].id;
    }));

    // A non-owner joiner gets an error for HOTSEAT_VIEWER and cannot act for p1.
    const joinRes = await joinRoom(body.roomId);
    const p3 = joinRes.json() as { playerId: string; sessionToken: string };
    const p3Sock = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=${p3.playerId}&token=${p3.sessionToken}`);
    await waitForOpen(p3Sock.ws);
    await waitUntil(() => p3Sock.messages.length >= 1);
    p3Sock.ws.send(JSON.stringify({ type: 'HOTSEAT_VIEWER', playerId: 'p1' }));
    await waitUntil(() => p3Sock.messages.some(m => JSON.parse(m).type === 'ERROR'));
    expect(p3Sock.messages.map(m => JSON.parse(m)).find(f => f.type === 'ERROR')).toMatchObject({
      error: expect.stringMatching(/only allowed for the hot-seat owner/),
      code: 'FORBIDDEN',
    });

    const before = JSON.stringify(roomManager.getRoom(body.roomId)!.getState());
    p3Sock.ws.send(JSON.stringify({ type: 'DRAFT_PICK', playerId: 'p1', cardId: p2Hand[0].id }));
    await waitUntil(() => p3Sock.messages.some(m => JSON.parse(m).type === 'ACTION_REJECTED'));
    expect(JSON.stringify(roomManager.getRoom(body.roomId)!.getState())).toBe(before);
  });

  it('replies with an error for HOTSEAT_VIEWER in a non-hot-seat room', async () => {
    const body = await createRoom({ playerCount: 2 });
    const p1 = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=p1&token=${body.sessionToken}`);
    await waitForOpen(p1.ws);
    await waitUntil(() => p1.messages.length >= 1);
    p1.ws.send(JSON.stringify({ type: 'HOTSEAT_VIEWER', playerId: 'p2' }));
    await waitUntil(() => p1.messages.some(m => JSON.parse(m).type === 'ERROR'));
    expect(p1.messages.map(m => JSON.parse(m)).find(f => f.type === 'ERROR').error).toMatch(/only allowed for the hot-seat owner/);
  });
});

describe('QA: WebSocket chat, history replay and token-bucket flood protection', () => {
  it('validates chat, binds sender identity, replays history to late joiners and broadcasts spectator chat', async () => {
    const body = await createRoom({ playerCount: 2 });
    const p1 = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=p1&token=${body.sessionToken}`);
    await waitForOpen(p1.ws);
    await waitUntil(() => p1.messages.length >= 1);

    p1.ws.send(JSON.stringify({ type: 'CHAT', text: '   ', senderId: 'p2' }));
    p1.ws.send(JSON.stringify({ type: 'CHAT', text: 'x'.repeat(501) }));
    p1.ws.send(JSON.stringify({ type: 'CHAT', text: 42 }));
    await waitUntil(() => p1.messages.filter(m => JSON.parse(m).type === 'ERROR').length >= 3);
    expect(p1.messages.filter(m => JSON.parse(m).type === 'ERROR').every(m => JSON.parse(m).error === 'Invalid message')).toBe(true);

    p1.ws.send(JSON.stringify({ type: 'CHAT', text: '  hello  ', senderId: 'p2' }));
    await waitUntil(() => p1.messages.some(m => JSON.parse(m).type === 'CHAT_MESSAGE'));
    const chat = p1.messages.map(m => JSON.parse(m)).find(f => f.type === 'CHAT_MESSAGE');
    expect(chat.message).toMatchObject({ text: 'hello', senderId: 'p1', senderRole: 'player', roomId: body.roomId });

    const joinRes = await joinRoom(body.roomId);
    const p2 = joinRes.json() as { playerId: string; sessionToken: string };
    const p2Sock = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=p2&token=${p2.sessionToken}`);
    await waitForOpen(p2Sock.ws);
    await waitUntil(() => p2Sock.messages.some(m => JSON.parse(m).type === 'CHAT_HISTORY'));
    const history = p2Sock.messages.map(m => JSON.parse(m)).find(f => f.type === 'CHAT_HISTORY');
    expect(history.messages).toHaveLength(1);
    expect(history.messages[0].text).toBe('hello');

    const specRes = await app.inject({ method: 'POST', url: `/rooms/${body.roomId}/spectate` });
    const cred = specRes.json() as { spectatorId: string; token: string };
    const spec = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?spectatorId=${cred.spectatorId}&token=${cred.token}`);
    await waitForOpen(spec.ws);
    await waitUntil(() => spec.messages.some(m => JSON.parse(m).type === 'CHAT_HISTORY'));
    spec.ws.send(JSON.stringify({ type: 'CHAT', text: 'from spec' }));
    await waitUntil(() => p1.messages.some(m => JSON.parse(m).type === 'CHAT_MESSAGE' && JSON.parse(m).message.text === 'from spec'));
    const specMsg = p1.messages.map(m => JSON.parse(m)).find(f => f.type === 'CHAT_MESSAGE' && f.message.text === 'from spec');
    expect(specMsg.message).toMatchObject({ senderId: cred.spectatorId, senderRole: 'spectator' });
  });

  it('enforces per-socket token bucket on player sockets and returns Rate limit exceeded', async () => {
    const body = await createRoom({ playerCount: 2 });
    const p1 = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=p1&token=${body.sessionToken}`);
    await waitForOpen(p1.ws);
    await waitUntil(() => p1.messages.length >= 1);
    for (let i = 0; i < 30; i++) {
      p1.ws.send(JSON.stringify({ type: 'CHAT', text: `flood-${i}` }));
    }
    await waitUntil(() => {
      const parsed = p1.messages.map(m => JSON.parse(m));
      const limited = parsed.filter(f => f.type === 'ERROR' && f.error === 'Rate limit exceeded').length;
      const chats = parsed.filter(f => f.type === 'CHAT_MESSAGE').length;
      return limited > 0 && chats + limited >= 30;
    });
    const parsed = p1.messages.map(m => JSON.parse(m));
    const out = parsed.filter(f => f.type === 'ERROR' && f.error === 'Rate limit exceeded');
    expect(out.length).toBeGreaterThan(0);
    expect(out.every(f => f.code === 'RATE_LIMITED')).toBe(true);
    const chats = parsed.filter(f => f.type === 'CHAT_MESSAGE');
    expect(chats.length).toBeLessThan(30);
  });

  it('enforces the token bucket on spectator sockets too', async () => {
    const body = await createRoom({ playerCount: 2 });
    const specRes = await app.inject({ method: 'POST', url: `/rooms/${body.roomId}/spectate` });
    const cred = specRes.json() as { spectatorId: string; token: string };
    const spec = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?spectatorId=${cred.spectatorId}&token=${cred.token}`);
    await waitForOpen(spec.ws);
    await waitUntil(() => spec.messages.length >= 1);
    for (let i = 0; i < 30; i++) {
      spec.ws.send(JSON.stringify({ type: 'CHAT', text: `spec-flood-${i}` }));
    }
    await waitUntil(() =>
      spec.messages.some(m => {
        const f = JSON.parse(m);
        return f.type === 'ERROR' && f.error === 'Rate limit exceeded';
      })
    );
  });

  it('rejects actions after a session token is revoked', async () => {
    const body = await createRoom({ playerCount: 2 });
    const room = roomManager.getRoom(body.roomId)!;
    room.revokeSessionToken('p1');
    const ws = new WebSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=p1&token=${body.sessionToken}`);
    ws.on('error', () => {});
    expect(await waitForClose(ws)).toEqual({ code: 1008, reason: 'Invalid session token' });
  });

  it('refills token bucket smoothly across sub-second intervals without starving steady traffic', () => {
    let now = 1000;
    const origNow = Date.now;
    Date.now = () => now;
    try {
      const bucket = createTokenBucket(2, 10, 2); // 10 tokens/sec => 1 token per 100ms
      expect(bucket.consume()).toBe(true);
      expect(bucket.consume()).toBe(true);
      expect(bucket.consume()).toBe(false);

      // Advance 150ms (< 1 second!) -> refills 1.5 tokens so 1 consume succeeds
      now += 150;
      expect(bucket.consume()).toBe(true);
      expect(bucket.consume()).toBe(false);
    } finally {
      Date.now = origNow;
    }
  });
});

describe('QA: health probes, error codes, versions and WS hardening (Rules 15, 18, 21, 25)', () => {
  it('serves /healthz and /readyz (Redis disabled fallback)', async () => {
    const health = await app.inject({ method: 'GET', url: '/healthz' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok' });

    const ready = await app.inject({ method: 'GET', url: '/readyz' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: 'ok', redis: 'disabled' });
  });

  it('returns 503 from /readyz when Redis is configured and PING fails', async () => {
    const previous = process.env.REDIS_URL;
    process.env.REDIS_URL = 'redis://127.0.0.1:6399';
    const pingSpy = vi.spyOn(RedisStore, 'ping').mockResolvedValue(false);
    try {
      const ready = await app.inject({ method: 'GET', url: '/readyz' });
      expect(ready.statusCode).toBe(503);
      expect(ready.json()).toEqual({ status: 'unavailable', redis: 'unavailable' });
      expect(pingSpy).toHaveBeenCalledTimes(1);
    } finally {
      pingSpy.mockRestore();
      if (previous === undefined) delete process.env.REDIS_URL;
      else process.env.REDIS_URL = previous;
    }
  });

  it('pairs ERROR and ACTION_REJECTED frames with machine-readable codes (Rule 25)', async () => {
    const body = await createRoom({ playerCount: 2 });
    const p1 = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=${body.playerId}&token=${body.sessionToken}`);
    await waitForOpen(p1.ws);
    await waitUntil(() => p1.messages.length >= 1);

    p1.ws.send('{broken');
    p1.ws.send(JSON.stringify({ type: 'ROLL_DICE' }));
    p1.ws.send(JSON.stringify({ type: 'END_TURN', playerId: 'p1' }));
    p1.ws.send(JSON.stringify({ type: 'CHAT', text: '   ' }));

    await waitUntil(() => {
      const frames = p1.messages.map(m => JSON.parse(m));
      return frames.some(f => f.type === 'ACTION_REJECTED')
        && frames.filter(f => f.type === 'ERROR').length >= 3;
    });
    const frames = p1.messages.map(m => JSON.parse(m));
    expect(frames.find(f => f.type === 'ERROR' && f.code === 'INVALID_PAYLOAD')).toMatchObject({ error: 'Invalid payload' });
    expect(frames.find(f => f.type === 'ERROR' && f.code === 'INVALID_SCHEMA')).toMatchObject({ error: 'Invalid payload' });
    expect(frames.find(f => f.type === 'ERROR' && f.code === 'INVALID_MESSAGE')).toMatchObject({ error: 'Invalid message' });
    expect(frames.find(f => f.type === 'ACTION_REJECTED')).toMatchObject({
      error: 'Action is not valid in the current game state',
      code: 'INVALID_ACTION',
    });
  });

  it('sends stateVersion and rejects stale expectedVersion / duplicate clientSeq over WS (Rule 15)', async () => {
    const body = await createRoom({ playerCount: 2 });
    const p1 = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=${body.playerId}&token=${body.sessionToken}`);
    await waitForOpen(p1.ws);
    await waitUntil(() => p1.messages.length >= 1);
    const initial = JSON.parse(p1.messages[0]!);
    expect(initial.type).toBe('STATE_UPDATE');
    expect(initial.stateVersion).toBe(0);

    p1.ws.send(JSON.stringify({ type: 'ROLL_DICE', playerId: 'p1', expectedVersion: 0, clientSeq: 1 }));
    await waitUntil(() => p1.messages.some(m => {
      const f = JSON.parse(m);
      return f.type === 'STATE_UPDATE' && f.stateVersion === 1;
    }));
    expect(p1.messages.map(m => JSON.parse(m)).some(m => m.type === 'ACTION_REJECTED')).toBe(false);

    // Even if END_TURN would be legal after the roll, a stale version must reject.
    p1.ws.send(JSON.stringify({ type: 'END_TURN', playerId: 'p1', expectedVersion: 0 }));
    await waitUntil(() => p1.messages.some(m => {
      const f = JSON.parse(m);
      return f.type === 'ACTION_REJECTED' && f.code === 'STALE_VERSION';
    }));

    // Duplicate clientSeq is also rejected idempotently.
    p1.ws.send(JSON.stringify({ type: 'END_TURN', playerId: 'p1', expectedVersion: 1, clientSeq: 1 }));
    await waitUntil(() => p1.messages.filter(m => {
      const f = JSON.parse(m);
      return f.type === 'ACTION_REJECTED' && f.code === 'STALE_VERSION';
    }).length >= 2);
    const latestState = p1.messages.map(m => JSON.parse(m)).filter(f => f.type === 'STATE_UPDATE').at(-1);
    expect(latestState.stateVersion).toBe(1);
  });

  it('validates WS Origin against CORS_ORIGIN and rejects disallowed upgrades (Rule 21)', async () => {
    expect(isWsOriginAllowed(undefined)).toBe(true);
    expect(isWsOriginAllowed('http://localhost:5173')).toBe(true);
    expect(isWsOriginAllowed('http://evil.example')).toBe(false);
    expect(isWsOriginAllowed('http://anything.example', ['*'])).toBe(true);

    const body = await createRoom({ playerCount: 2 });
    const status = await new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(
        `${baseWsUrl}/rooms/${body.roomId}/ws?playerId=${body.playerId}&token=${body.sessionToken}`,
        { headers: { Origin: 'http://evil.example' } }
      );
      const timer = setTimeout(() => reject(new Error('Timed out waiting for rejected upgrade')), 5000);
      ws.on('unexpected-response', (_req, res) => {
        clearTimeout(timer);
        resolve(res.statusCode ?? 0);
        res.resume();
        ws.terminate();
      });
      ws.on('open', () => {
        clearTimeout(timer);
        ws.terminate();
        reject(new Error('Disallowed origin unexpectedly connected'));
      });
      ws.on('error', () => {});
    });
    expect(status).toBe(403);
  });

  it('enforces the maxPayload frame cap with a 1009 close (Rule 21)', async () => {
    const body = await createRoom({ playerCount: 2 });
    const p1 = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=${body.playerId}&token=${body.sessionToken}`);
    await waitForOpen(p1.ws);
    await waitUntil(() => p1.messages.length >= 1);
    const closed = waitForClose(p1.ws);
    p1.ws.send('x'.repeat(WS_MAX_PAYLOAD_BYTES + 1024));
    const { code } = await closed;
    expect(code).toBe(1009);
  });

  it('rejects player-submitted system timeout actions with ACTION_REJECTED (Rule 7/8)', async () => {
    const cases: Array<{ gameType: string; action: Record<string, unknown> }> = [
      { gameType: 'monopoly', action: { type: 'FORCE_END_TURN', playerId: 'p1' } },
      { gameType: 'catan', action: { type: 'FORCE_END_TURN', playerId: 'p1' } },
      { gameType: 'scotland-yard', action: { type: 'SKIP_TURN', playerId: 'p1' } },
      { gameType: 'night-of-the-ninja', action: { type: 'FORCE_TIMEOUT_STEP', playerId: 'p1' } },
      { gameType: 'cluedo', action: { type: 'FORCE_TIMEOUT_STEP', playerId: 'p1' } },
      { gameType: 'ticket-to-ride', action: { type: 'FORCE_TIMEOUT_STEP', playerId: 'p1' } },
      { gameType: 'splendor', action: { type: 'FORCE_TIMEOUT_STEP', playerId: 'p1' } },
    ];
    for (const { gameType, action } of cases) {
      const body = await createRoom({ gameType });
      const p1 = openSocket(`${baseWsUrl}/rooms/${body.roomId}/ws?playerId=${body.playerId}&token=${body.sessionToken}`);
      await waitForOpen(p1.ws);
      await waitUntil(() => p1.messages.length >= 1);
      const before = JSON.stringify(roomManager.getRoom(body.roomId)?.getReproInfo().lastNActions ?? []);
      p1.ws.send(JSON.stringify(action));
      await waitUntil(() => p1.messages.some(m => JSON.parse(m).type === 'ACTION_REJECTED'));
      const rejected = p1.messages.map(m => JSON.parse(m)).find(f => f.type === 'ACTION_REJECTED');
      expect(rejected).toMatchObject({ type: 'ACTION_REJECTED', code: 'FORBIDDEN' });
      expect(rejected.error).not.toBe('FORBIDDEN');
      expect(JSON.stringify(roomManager.getRoom(body.roomId)?.getReproInfo().lastNActions ?? [])).toBe(before);
    }
  });
});
