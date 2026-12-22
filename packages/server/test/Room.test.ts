import { describe, it, expect, vi } from 'vitest';
import { Room, SPECTATOR_PLAYER_ID, createChatMessage, MAX_CHAT_LENGTH, MAX_CHAT_HISTORY, generateRoomCode, ROOM_CODE_LENGTH, MAX_REPRO_ACTIONS, ROOM_SNAPSHOT_SCHEMA_VERSION } from '../src/Room';
import { RedisStore } from '../src/RedisStore';
import { MonopolyEngine } from '@packages/monopoly-engine';
import { CatanEngine } from '@packages/catan-engine';
import { NightOfTheNinjaEngine } from '@packages/night-of-the-ninja-engine';
import { ScotlandYardEngine } from '@packages/scotland-yard-engine';
import { CluedoEngine } from '@packages/cluedo-engine';
import { TicketToRideEngine } from '@packages/ticket-to-ride-engine';
import { SplendorEngine } from '@packages/splendor-engine';
describe('Room', () => {
  it('should initialize state correctly', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('test-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);
    const state = room.getState() as any;
    expect(state.players).toHaveLength(2);
    expect(state.currentPlayerIndex).toBe(0);
  });

  it('should broadcast state on connection', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('test-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);
    
    const mockSend = vi.fn();
    room.addConnection('p1', { send: mockSend });
    
    expect(mockSend).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(mockSend.mock.calls[0]![0]!);
    expect(payload.type).toBe('STATE_UPDATE');
    expect(payload.state.players).toHaveLength(2);
  });

  it('should dispatch action and broadcast updates', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('test-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);
    
    const mockSend = vi.fn();
    room.addConnection('p1', { send: mockSend });
    
    // reset mock to clear the initial STATE_UPDATE from connection
    mockSend.mockClear();

    // p1 rolls dice
    room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any);
    
    // Expect 2 broadcasts: STATE_UPDATE and EVENTS
    expect(mockSend).toHaveBeenCalledTimes(2);
    
    const stateUpdate = JSON.parse(mockSend.mock.calls[0]![0]!);
    expect(stateUpdate.type).toBe('STATE_UPDATE');
    expect(stateUpdate.state.players[0].position).toBe(8); // 4 + 4 based on 0.5 rng -> Math.floor(0.5*6)+1 = 4
    
    const eventsUpdate = JSON.parse(mockSend.mock.calls[1]![0]!);
    expect(eventsUpdate.type).toBe('EVENTS');
    expect(eventsUpdate.events[0].type).toBe('DICE_ROLLED');
  });

  it('closes the stale socket when a player reconnects (MED-6)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('test-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

    const staleClose = vi.fn();
    room.addConnection('p1', { send: vi.fn(), close: staleClose });

    // Reconnect the same playerId
    room.addConnection('p1', { send: vi.fn(), close: vi.fn() });

    expect(staleClose).toHaveBeenCalledTimes(1);
  });

  it('does not close a connection when adding a different player', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('test-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

    const p1Close = vi.fn();
    room.addConnection('p1', { send: vi.fn(), close: p1Close });
    room.addConnection('p2', { send: vi.fn(), close: vi.fn() });

    expect(p1Close).not.toHaveBeenCalled();
  });

  it('sends ACTION_REJECTED feedback on a rejected action (MED-4)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('test-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

    const mockSend = vi.fn();
    room.addConnection('p1', { send: mockSend });
    // Clear the initial STATE_UPDATE
    mockSend.mockClear();

    // p1 cannot END_TURN before rolling
    room.dispatch({ type: 'END_TURN', playerId: 'p1' } as any);

    const rejected = mockSend.mock.calls.filter(c => JSON.parse(c[0]!).type === 'ACTION_REJECTED');
    expect(rejected).toHaveLength(1);
    expect(JSON.parse(rejected[0]![0]!).error).toBeTruthy();
  });

  it('closes all connections via closeAllConnections (MED-1)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('test-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

    const p1Close = vi.fn();
    const p2Close = vi.fn();
    room.addConnection('p1', { send: vi.fn(), close: p1Close });
    room.addConnection('p2', { send: vi.fn(), close: p2Close });

    (room as any).closeAllConnections();

    expect(p1Close).toHaveBeenCalledTimes(1);
    expect(p2Close).toHaveBeenCalledTimes(1);
  });

  it('carries hot-seat flags and validates seat membership (hot-seat regression)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('hot-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2'], undefined, {
      isHotSeat: true,
      ownerPlayerId: 'p1'
    });

    expect(room.isHotSeat).toBe(true);
    expect(room.ownerPlayerId).toBe('p1');
    expect(room.hasPlayer('p1')).toBe(true);
    expect(room.hasPlayer('p2')).toBe(true);
    expect(room.hasPlayer('intruder')).toBe(false);
  });

  it('subscribes to the pubsub channel on the first connection and unsubscribes on the last (cross-instance)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('ps-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

    const subscribe = vi.fn();
    const unsubscribe = vi.fn();
    (room as any).setPubSub({ subscribe, unsubscribe, publish: vi.fn() });

    expect(subscribe).not.toHaveBeenCalled();

    room.addConnection('p1', { send: vi.fn() });
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(subscribe.mock.calls[0]![0]).toBe('ps-room');

    // Second connection does not re-subscribe
    room.addConnection('p2', { send: vi.fn() });
    expect(subscribe).toHaveBeenCalledTimes(1);

    // Removing one player keeps subscription; removing the last unsubscribes
    room.removeConnection('p1');
    expect(unsubscribe).not.toHaveBeenCalled();
    room.removeConnection('p2');
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(unsubscribe.mock.calls[0]![0]).toBe('ps-room');
  });

  it('delivers a remote pubsub message to local connections with per-player projection', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('remote-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

    const mockSend = vi.fn();
    room.addConnection('p1', { send: mockSend });
    mockSend.mockClear();

    // Simulate a message published by a remote instance after a reduce().
    (room as any).deliverRemoteMessage({
      state: room.getState(),
      events: [{ type: 'DICE_ROLLED', playerId: 'p1' }]
    });

    expect(mockSend).toHaveBeenCalledTimes(2); // STATE_UPDATE + EVENTS
    const stateUpdate = JSON.parse(mockSend.mock.calls[0]![0]!);
    expect(stateUpdate.type).toBe('STATE_UPDATE');
    const eventsUpdate = JSON.parse(mockSend.mock.calls[1]![0]!);
    expect(eventsUpdate.type).toBe('EVENTS');
    expect(eventsUpdate.events[0].type).toBe('DICE_ROLLED');
  });

  it('publishes to the pubsub channel on broadcast during dispatch', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('pub-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

    const publish = vi.fn();
    (room as any).setPubSub({ publish, subscribe: vi.fn(), unsubscribe: vi.fn() });

    room.addConnection('p1', { send: vi.fn() });
    publish.mockClear();

    room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any);

    expect(publish).toHaveBeenCalledTimes(1);
    const published = publish.mock.calls[0]![1];
    expect(published.state).toBeDefined();
    expect(published.events).toBeDefined();
  });

  it('includes timer metadata (turnStartedAt/turnTimeLimitMs) in STATE_UPDATE', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('timer-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2'], undefined, {
      turnTimeLimitMs: 120000
    });

    const mockSend = vi.fn();
    room.addConnection('p1', { send: mockSend });

    const payload = JSON.parse(mockSend.mock.calls[0]![0]!);
    expect(payload.type).toBe('STATE_UPDATE');
    expect(payload.timer.turnTimeLimitMs).toBe(120000);
    expect(typeof payload.timer.turnStartedAt).toBe('number');
  });

  it('resets turnStartedAt after a successful dispatch', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('timer-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2'], undefined, {
      turnTimeLimitMs: 120000
    });

    const mockSend = vi.fn();
    room.addConnection('p1', { send: mockSend });
    const initialStart = room.turnStartedAt;

    vi.useFakeTimers();
    try {
      vi.setSystemTime(initialStart + 5000);
      room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any);
      expect(room.turnStartedAt).toBe(initialStart + 5000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('auto-advances a stalled Catan sub-phase when turnTimeLimitMs expires', () => {
    const rng = { next: () => 0.5 };
    const initial = CatanEngine.getInitialState(['p1' as any, 'p2' as any, 'p3' as any], rng);
    const robberState = { ...initial, turnPhase: 'ROBBER_PLACEMENT' as const, activePlayerId: 'p1' as any };
    const room = new Room('catan-timer', 'catan', CatanEngine as any, rng, ['p1', 'p2', 'p3'], robberState as any, {
      turnTimeLimitMs: 10000
    });

    const mockSend = vi.fn();
    room.addConnection('p1', { send: mockSend });

    vi.useFakeTimers();
    try {
      vi.setSystemTime(room.turnStartedAt + 11000);
      (room as any).checkTurnTimeout();
      expect((room.getState() as any).turnPhase).toBe('MAIN_TURN');
    } finally {
      vi.useRealTimers();
    }
  });

  it('auto-forfeits the turn when it exceeds the time limit (FORCE_END_TURN)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('timer-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2'], undefined, {
      turnTimeLimitMs: 10000
    });

    const mockSend = vi.fn();
    room.addConnection('p1', { send: mockSend });
    mockSend.mockClear();

    vi.useFakeTimers();
    try {
      // A real first roll moves the game from LOBBY to IN_PROGRESS (regression:
      // LOW-9 left Monopoly in LOBBY forever, silently disabling the AFK timer).
      room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any);
      expect((room.getState() as any).status).toBe('IN_PROGRESS');

      vi.setSystemTime(room.turnStartedAt + 11000);
      (room as any).checkTurnTimeout();

      // The forced turn should advance to p2
      expect((room.getState() as any).currentPlayerIndex).toBe(1);

      // The timeout should have produced a broadcast with the TURN_TIMED_OUT event
      const updates = mockSend.mock.calls.map(c => JSON.parse(c[0]!));
      const events = updates.filter(u => u.type === 'EVENTS');
      const timedOut = events.flatMap(e => e.events).find((ev: any) => ev.type === 'TURN_TIMED_OUT');
      expect(timedOut).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('auto-advances a stalled Catan sub-phase when turnTimeLimitMs expires', () => {
    const rng = { next: () => 0.5 };
    const initial = CatanEngine.getInitialState(['p1' as any, 'p2' as any, 'p3' as any], rng);
    const robberState = { ...initial, turnPhase: 'ROBBER_PLACEMENT' as const, activePlayerId: 'p1' as any };
    const room = new Room('catan-timer', 'catan', CatanEngine as any, rng, ['p1', 'p2', 'p3'], robberState as any, {
      turnTimeLimitMs: 10000
    });

    const mockSend = vi.fn();
    room.addConnection('p1', { send: mockSend });

    vi.useFakeTimers();
    try {
      vi.setSystemTime(room.turnStartedAt + 11000);
      (room as any).checkTurnTimeout();
      expect((room.getState() as any).turnPhase).toBe('MAIN_TURN');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not force a turn when turnTimeLimitMs is 0 (disabled)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('timer-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

    const mockSend = vi.fn();
    room.addConnection('p1', { send: mockSend });

    vi.useFakeTimers();
    try {
      room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any);
      expect((room.getState() as any).status).toBe('IN_PROGRESS');
      vi.setSystemTime(room.turnStartedAt + 60000);
      (room as any).checkTurnTimeout();
      expect((room.getState() as any).currentPlayerIndex).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('auto-advances a stalled Catan sub-phase when turnTimeLimitMs expires', () => {
    const rng = { next: () => 0.5 };
    const initial = CatanEngine.getInitialState(['p1' as any, 'p2' as any, 'p3' as any], rng);
    const robberState = { ...initial, turnPhase: 'ROBBER_PLACEMENT' as const, activePlayerId: 'p1' as any };
    const room = new Room('catan-timer', 'catan', CatanEngine as any, rng, ['p1', 'p2', 'p3'], robberState as any, {
      turnTimeLimitMs: 10000
    });

    const mockSend = vi.fn();
    room.addConnection('p1', { send: mockSend });

    vi.useFakeTimers();
    try {
      vi.setSystemTime(room.turnStartedAt + 11000);
      (room as any).checkTurnTimeout();
      expect((room.getState() as any).turnPhase).toBe('MAIN_TURN');
    } finally {
      vi.useRealTimers();
    }
  });

  it('marks bot seats via options and exposes isBot (Phase 35)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('bot-room-1', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2', 'p3'], undefined, {
      botSeats: ['p2']
    });

    expect(room.isBot('p2')).toBe(true);
    expect(room.isBot('p1')).toBe(false);
    expect(room.isBot('p3')).toBe(false);
  });

  it('excludes bot seats from available seats (Phase 35)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('bot-room-2', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2', 'p3'], undefined, {
      botSeats: ['p2']
    });

    // Real server flow: the creator claims p1 with a session token.
    room.issueSessionToken('p1');

    // p2 is a bot seat and must never be handed to a joining human.
    expect(room.getAvailablePlayerId()).toBe('p3');
  });

  it('restores bot seats from a persisted snapshot (Phase 35)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('bot-persist', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2', 'p3'], undefined, {
      botSeats: ['p2']
    });

    const restored = new Room('bot-persist', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2', 'p3'], undefined, {
      botSeats: []
    });
    (restored as any).loadState({
      state: room.getState(),
      sessionTokens: [],
      tokenIssuedAt: [],
      disconnectedAt: [],
      lastActivity: Date.now(),
      turnStartedAt: Date.now(),
      isHotSeat: false,
      ownerPlayerId: null,
      botSeats: Array.from(room.botSeats)
    });

    expect(restored.isBot('p2')).toBe(true);
    expect(restored.isBot('p1')).toBe(false);
  });

  it('issues one-time spectator tokens and verifies them (Phase 36)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('spec-token', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

    const creds = room.issueSpectatorToken();
    expect(creds.spectatorId).toMatch(/^spectator-/);
    expect(creds.token).toBeTruthy();
    expect(room.verifySpectatorToken(creds.spectatorId, creds.token)).toBe(true);
    expect(room.verifySpectatorToken(creds.spectatorId, 'wrong')).toBe(false);
    expect(room.verifySpectatorToken('spectator-ghost', creds.token)).toBe(false);
  });

  it('streams the fully-hidden projection to a spectator while players get their own (Phase 36)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('spec-proj', 'scotland-yard', ScotlandYardEngine as any, rng, ['p1', 'p2', 'p3']);

    const rawMrX = (room.getState() as any).players.find((p: any) => p.role === 'MR_X');
    expect(rawMrX.position).not.toBe(0);

    const playerSend = vi.fn();
    const spectatorSend = vi.fn();
    // p1 is Mr. X: he sees his real position.
    room.addConnection('p1', { send: playerSend });
    // A spectator must never see the real position.
    room.addSpectatorConnection('spectator-1', { send: spectatorSend });

    const playerPayload = JSON.parse(playerSend.mock.calls[0]![0]!);
    expect(playerPayload.type).toBe('STATE_UPDATE');
    expect(playerPayload.state.players.find((p: any) => p.id === 'p1').position).toBe(rawMrX.position);

    const spectatorPayload = JSON.parse(spectatorSend.mock.calls[0]![0]!);
    expect(spectatorPayload.type).toBe('STATE_UPDATE');
    const projectedMrX = spectatorPayload.state.players.find((p: any) => p.role === 'MR_X');
    expect(projectedMrX.position).toBe(0);
  });

  it('never hands a spectator a seat and keeps the room full', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('spec-seat', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);
    room.issueSessionToken('p1');

    room.addSpectatorConnection('spectator-1', { send: vi.fn() });
    expect(room.getAvailablePlayerId()).toBe('p2');
    expect(room.hasPlayer('spectator-1')).toBe(false);
  });

  it('keeps the pubsub subscription alive while a spectator remains after the last player leaves (Phase 36)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('spec-ps', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

    const subscribe = vi.fn();
    const unsubscribe = vi.fn();
    (room as any).setPubSub({ subscribe, unsubscribe, publish: vi.fn() });

    room.addSpectatorConnection('spectator-1', { send: vi.fn() });
    expect(subscribe).toHaveBeenCalledTimes(1);

    room.addConnection('p1', { send: vi.fn() });
    room.removeConnection('p1');
    // A spectator is still connected, so the remote stream must keep flowing.
    expect(unsubscribe).not.toHaveBeenCalled();

    room.removeSpectatorConnection('spectator-1');
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(unsubscribe.mock.calls[0]![0]).toBe('spec-ps');
  });

  it('includes and live-updates the spectator count in STATE_UPDATE (Phase 36)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('spec-count', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

    const playerSend = vi.fn();
    const spectatorSend = vi.fn();
    room.addConnection('p1', { send: playerSend });

    const initial = JSON.parse(playerSend.mock.calls[0]![0]!);
    expect(initial.spectatorCount).toBe(0);

    playerSend.mockClear();
    room.addSpectatorConnection('spectator-1', { send: spectatorSend });
    // Joining bumps the count for existing players and the newcomer alike.
    const p1Join = JSON.parse(playerSend.mock.calls[0]![0]!);
    expect(p1Join.spectatorCount).toBe(1);
    const specJoin = JSON.parse(spectatorSend.mock.calls[0]![0]!);
    expect(specJoin.spectatorCount).toBe(1);

    playerSend.mockClear();
    room.removeSpectatorConnection('spectator-1');
    // Leaving rebroadcasts so the count falls back to 0 for remaining players.
    const p1Leave = JSON.parse(playerSend.mock.calls[0]![0]!);
    expect(p1Leave.spectatorCount).toBe(0);
  });

  it('does not publish to pubsub or re-broadcast to existing players on join/spectate', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('join-ps', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);
    const publish = vi.fn();
    (room as any).setPubSub({ subscribe: vi.fn(), unsubscribe: vi.fn(), publish });

    const p1Send = vi.fn();
    const p2Send = vi.fn();
    room.addConnection('p1', { send: p1Send });
    expect(p1Send).toHaveBeenCalledTimes(1);
    p1Send.mockClear();

    room.addConnection('p2', { send: p2Send });
    expect(p2Send).toHaveBeenCalledTimes(1);
    expect(p1Send).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();

    room.addSpectatorConnection('spectator-1', { send: vi.fn() });
    room.removeSpectatorConnection('spectator-1');
    expect(publish).not.toHaveBeenCalled();
  });

  it('closes spectator connections via closeAllConnections (Phase 36)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('spec-close', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

    const playerClose = vi.fn();
    const spectatorClose = vi.fn();
    room.addConnection('p1', { send: vi.fn(), close: playerClose });
    room.addSpectatorConnection('spectator-1', { send: vi.fn(), close: spectatorClose });

    (room as any).closeAllConnections();

    expect(playerClose).toHaveBeenCalledTimes(1);
    expect(spectatorClose).toHaveBeenCalledTimes(1);
  });

  it('exposes the room-browser helpers: public flag and live occupancy (Phase 37)', () => {
    const rng = { next: () => 0.5 };
    const room = new Room('dir', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2'], undefined, {
      isPublic: true,
      botSeats: ['p2']
    });

    // p2 is a bot seat, so only p1 is claimable while the room is untouched.
    expect(room.isPublic).toBe(true);
    expect(room.openSeatCount()).toBe(1);

    room.addConnection('p1', { send: vi.fn() });
    expect(room.playerConnectionCount()).toBe(1);
    expect(room.spectatorConnectionCount()).toBe(0);
    expect(room.openSeatCount()).toBe(0);

    room.addSpectatorConnection('spectator-1', { send: vi.fn() });
    // Spectators never narrow the seat count.
    expect(room.spectatorConnectionCount()).toBe(1);
    expect(room.playerConnectionCount()).toBe(1);
    expect(room.openSeatCount()).toBe(0);
  });

  describe('in-room chat (Phase 38)', () => {
    it('relays a chat line to every player and spectator connection', () => {
      const rng = { next: () => 0.5 };
      const room = new Room('chat-room', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

      const p1Send = vi.fn();
      const p2Send = vi.fn();
      const specSend = vi.fn();
      room.addConnection('p1', { send: p1Send });
      room.addConnection('p2', { send: p2Send });
      room.addSpectatorConnection('spectator-1', { send: specSend });
      p1Send.mockClear();
      p2Send.mockClear();
      specSend.mockClear();

      const message = createChatMessage({ text: '  hi everyone ' }, 'p1', 'player', room.id)!;
      room.broadcastChat(message);

      const frame = JSON.stringify({ type: 'CHAT_MESSAGE', message });
      expect(p1Send).toHaveBeenCalledTimes(1);
      expect(p2Send).toHaveBeenCalledTimes(1);
      expect(specSend).toHaveBeenCalledTimes(1);
      expect(p1Send.mock.calls[0]![0]).toBe(frame);
      expect(p2Send.mock.calls[0]![0]).toBe(frame);
      expect(specSend.mock.calls[0]![0]).toBe(frame);
    });

    it('publishes only the chat line on the pubsub channel (no state/events)', () => {
      const rng = { next: () => 0.5 };
      const room = new Room('chat-pub', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);
      const publish = vi.fn();
      (room as any).setPubSub({ publish, subscribe: vi.fn(), unsubscribe: vi.fn() });

      const message = createChatMessage({ text: 'hello' }, 'p1', 'player', room.id)!;
      room.broadcastChat(message);

      expect(publish).toHaveBeenCalledTimes(1);
      expect(publish.mock.calls[0]![0]).toBe('chat-pub');
      expect(publish.mock.calls[0]![1]).toEqual({ chat: message });
    });

    it('re-broadcasts a remote chat line without touching game state', () => {
      const rng = { next: () => 0.5 };
      const room = new Room('chat-remote', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

      const mockSend = vi.fn();
      room.addConnection('p1', { send: mockSend });
      mockSend.mockClear();

      const message = createChatMessage({ text: 'from another instance' }, 'p2', 'player', room.id)!;
      (room as any).deliverRemoteMessage({ chat: message });

      expect(mockSend).toHaveBeenCalledTimes(1);
      const frame = JSON.parse(mockSend.mock.calls[0]![0]!);
      expect(frame.type).toBe('CHAT_MESSAGE');
      expect(frame.message.text).toBe('from another instance');
      // The remote chat never re-projects or mutates the local game state.
      expect((room.getState() as any).players[0].position).toBe(0);
    });

    it('dedupes the same-instance pubsub echo so a line is delivered once', () => {
      const rng = { next: () => 0.5 };
      const room = new Room('chat-echo', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

      const mockSend = vi.fn();
      room.addConnection('p1', { send: mockSend });
      mockSend.mockClear();

      const message = createChatMessage({ text: 'no doubles' }, 'p1', 'player', room.id)!;
      room.broadcastChat(message); // direct local relay
      (room as any).deliverRemoteMessage({ chat: message }); // same id via the pubsub echo

      expect(mockSend).toHaveBeenCalledTimes(1);
    });

    it('validates chat lines: trims, and rejects blank, non-string and oversized text', () => {
      const rng = { next: () => 0.5 };
      const room = new Room('chat-val', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

      const ok = createChatMessage({ text: '  hello  ' }, 'p1', 'player', room.id);
      expect(ok).not.toBeNull();
      expect(ok!.text).toBe('hello');
      expect(ok!.senderId).toBe('p1');
      expect(ok!.senderRole).toBe('player');
      expect(ok!.roomId).toBe('chat-val');

      expect(createChatMessage({ text: '   ' }, 'p1', 'player', room.id)).toBeNull();
      expect(createChatMessage({ text: '' }, 'p1', 'player', room.id)).toBeNull();
      expect(createChatMessage({ text: 42 }, 'p1', 'player', room.id)).toBeNull();
      expect(createChatMessage(null, 'p1', 'player', room.id)).toBeNull();
      expect(createChatMessage({}, 'p1', 'player', room.id)).toBeNull();
      expect(createChatMessage({ text: 'x'.repeat(MAX_CHAT_LENGTH + 1) }, 'p1', 'player', room.id)).toBeNull();
      expect(createChatMessage({ text: 'x'.repeat(MAX_CHAT_LENGTH) }, 'p1', 'player', room.id)).not.toBeNull();

      const spectatorMsg = createChatMessage({ text: 'watch this' }, 'spectator-1', 'spectator', room.id);
      expect(spectatorMsg!.senderRole).toBe('spectator');
      expect(spectatorMsg!.senderId).toBe('spectator-1');
    });

    it('replays the bounded chat history to a late joiner, point-to-point (Phase 39)', () => {
      const rng = { next: () => 0.5 };
      const room = new Room('chat-hist', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);

      const p1Send = vi.fn();
      room.addConnection('p1', { send: p1Send });
      p1Send.mockClear();

      room.broadcastChat(createChatMessage({ text: 'first' }, 'p1', 'player', room.id)!);
      room.broadcastChat(createChatMessage({ text: 'second' }, 'p2', 'player', room.id)!);
      p1Send.mockClear();

      const lateSend = vi.fn();
      room.replayChatHistory({ send: lateSend });

      expect(lateSend).toHaveBeenCalledTimes(1);
      const frame = JSON.parse(lateSend.mock.calls[0]![0]!);
      expect(frame.type).toBe('CHAT_HISTORY');
      expect(frame.messages.map((m: { text: string }) => m.text)).toEqual(['first', 'second']);

      // Replay is point-to-point: existing connections are not re-sent anything.
      expect(p1Send).toHaveBeenCalledTimes(0);
    });

    it('sends nothing when there is no history to replay (Phase 39)', () => {
      const rng = { next: () => 0.5 };
      const room = new Room('chat-empty', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);
      const send = vi.fn();
      room.replayChatHistory({ send });
      expect(send).toHaveBeenCalledTimes(0);
    });

    it('caps the retained history at MAX_CHAT_HISTORY, keeping the most recent (Phase 39)', () => {
      const rng = { next: () => 0.5 };
      const room = new Room('chat-cap', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);
      for (let i = 0; i < MAX_CHAT_HISTORY + 5; i++) {
        room.broadcastChat(createChatMessage({ text: `line-${i}` }, 'p1', 'player', room.id)!);
      }

      const send = vi.fn();
      room.replayChatHistory({ send });
      const frame = JSON.parse(send.mock.calls[0]![0]!);
      const texts = frame.messages.map((m: { text: string }) => m.text);
      expect(texts.length).toBe(MAX_CHAT_HISTORY);
      expect(texts[0]).toBe('line-5');
      expect(texts[texts.length - 1]).toBe(`line-${MAX_CHAT_HISTORY + 4}`);
    });

    it('records remote (cross-instance) chat lines into the history too (Phase 39)', () => {
      const rng = { next: () => 0.5 };
      const room = new Room('chat-remote-hist', 'monopoly', MonopolyEngine as any, rng, ['p1', 'p2']);
      const remote = createChatMessage({ text: 'from elsewhere' }, 'p2', 'player', room.id)!;
      (room as any).deliverRemoteMessage({ chat: remote });

      const send = vi.fn();
      room.replayChatHistory({ send });
      const frame = JSON.parse(send.mock.calls[0]![0]!);
      expect(frame.messages.map((m: { text: string }) => m.text)).toEqual(['from elsewhere']);
    });
  });

  describe('room codes & invite links (Phase 40)', () => {
    it('generates a shareable code from the unambiguous alphabet (Phase 40)', () => {
      const room = new Room('code-room', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2']);
      expect(room.roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
      // generateRoomCode() itself is exported for the create-handler guard loop.
      for (let i = 0; i < 200; i++) {
        expect(generateRoomCode()).toHaveLength(ROOM_CODE_LENGTH);
        expect(generateRoomCode()).toMatch(/^[A-HJ-NP-Z2-9]+$/);
      }
    });

    it('honors a caller-supplied room code via the options (Phase 40)', () => {
      const room = new Room('code-custom', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2'], undefined, { roomCode: 'AAABBB' });
      expect(room.roomCode).toBe('AAABBB');
    });

    it('persists the room code for the Redis snapshot round-trip (Phase 40)', async () => {
      new Room('code-persist', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2'], undefined, { roomCode: 'KLMNOP' });
      // writeSnapshot() runs on construction (fresh, non-rehydrated rooms).
      const raw = await RedisStore.get('room:code-persist');
      expect(raw).toBeTruthy();
      expect(JSON.parse(raw!).roomCode).toBe('KLMNOP');
      await RedisStore.del('room:code-persist');
    });

    it('clears tokenIssuedAt when a player connects so live tokens are not expired', () => {
      const room = new Room('token-redeem', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2']);
      room.issueSessionToken('p1');
      expect(room.tokenIssuedAt.has('p1')).toBe(true);

      room.addConnection('p1', { send: vi.fn() });
      expect(room.tokenIssuedAt.has('p1')).toBe(false);
    });

    it('projects shared-projection engines once per broadcast across all recipients', () => {
      const spy = vi.spyOn(MonopolyEngine, 'getStateForPlayer');
      const room = new Room('shared-proj', 'monopoly', MonopolyEngine as any, { next: () => 0.5 }, ['p1', 'p2', 'p3']);
      const send1 = vi.fn();
      const send2 = vi.fn();
      const sendSpec = vi.fn();
      room.addConnection('p1', { send: send1 });
      room.addConnection('p2', { send: send2 });
      room.addSpectatorConnection('spec-1', { send: sendSpec });

      spy.mockClear();
      send1.mockClear();
      send2.mockClear();
      sendSpec.mockClear();

      room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any);

      expect(spy).toHaveBeenCalledTimes(1);
      expect(send1.mock.calls[0]![0]).toBe(send2.mock.calls[0]![0]);
      expect(send1.mock.calls[0]![0]).toBe(sendSpec.mock.calls[0]![0]);
      spy.mockRestore();
    });

    it('projects per-player hidden info and forces timeout steps for night-of-the-ninja', () => {
      const rng = { next: () => 0.3 };
      const room = new Room('ninja-room', 'night-of-the-ninja', NightOfTheNinjaEngine as any, rng, ['p1', 'p2', 'p3', 'p4'], undefined, {
        turnTimeLimitMs: 10000
      });

      const p1Send = vi.fn();
      const p2Send = vi.fn();
      const specSend = vi.fn();
      room.addConnection('p1', { send: p1Send });
      room.addConnection('p2', { send: p2Send });
      room.addSpectatorConnection('spec-1', { send: specSend });

      const p1View = JSON.parse(p1Send.mock.calls[0]![0]!).state;
      const p2View = JSON.parse(p2Send.mock.calls[0]![0]!).state;
      const specView = JSON.parse(specSend.mock.calls[0]![0]!).state;

      expect(p1View.players[0].hand).toHaveLength(3);
      expect(p1View.players[1].hand).toHaveLength(0);
      expect(p2View.players[1].hand).toHaveLength(3);
      expect(p2View.players[0].hand).toHaveLength(0);
      expect(specView.players[0].houseCard).toBeNull();
      expect(specView.players[0].hand).toHaveLength(0);

      vi.useFakeTimers();
      try {
        vi.setSystemTime(room.turnStartedAt + 11000);
        (room as any).checkTurnTimeout();
        const after = room.getState() as any;
        expect(after.pendingPlayers).not.toContain('p1');
        expect(after.pendingPlayers).toEqual(['p2', 'p3', 'p4']);
      } finally {
        vi.useRealTimers();
      }
    });

    it('switches hot-seat owner projection cleanly and rejects invalid or bot targets', () => {
      const rng = { next: () => 0.3 };
      const room = new Room('ninja-hotseat', 'night-of-the-ninja', NightOfTheNinjaEngine as any, rng, ['p1', 'p2', 'p3', 'p4'], undefined, {
        isHotSeat: true,
        ownerPlayerId: 'p1',
        botSeats: ['p4'],
      });
      const ownerSend = vi.fn();
      room.addConnection('p1', { send: ownerSend });

      const initial = JSON.parse(ownerSend.mock.calls[0]![0]!);
      expect(initial.viewerPlayerId).toBe('p1');
      expect(initial.botSeats).toEqual(['p4']);
      expect(initial.state.players[0].hand).toHaveLength(3);
      expect(initial.state.players[1].hand).toHaveLength(0);

      ownerSend.mockClear();
      expect(room.setHotSeatViewer('p2')).toBe(true);
      const p2Payload = JSON.parse(ownerSend.mock.calls[0]![0]!);
      expect(p2Payload.viewerPlayerId).toBe('p2');
      expect(p2Payload.state.players[0].hand).toHaveLength(0);
      expect(p2Payload.state.players[1].hand).toHaveLength(3);
      expect(p2Payload.state.players[1].houseCard).not.toBeNull();
      expect(p2Payload.state.players[0].houseCard).toBeNull();

      ownerSend.mockClear();
      expect(room.setHotSeatViewer(SPECTATOR_PLAYER_ID)).toBe(true);
      const maskedPayload = JSON.parse(ownerSend.mock.calls[0]![0]!);
      expect(maskedPayload.viewerPlayerId).toBe(SPECTATOR_PLAYER_ID);
      expect(maskedPayload.state.players[0].hand).toHaveLength(0);
      expect(maskedPayload.state.players[1].hand).toHaveLength(0);

      // Bot seats and non-existent seats cannot be viewed.
      expect(room.setHotSeatViewer('p4')).toBe(false);
      expect(room.setHotSeatViewer('p99')).toBe(false);
    });

    it('projects per-player hidden info and forces timeout steps for cluedo', () => {
      const rng = { next: () => 0.3 };
      const room = new Room('cluedo-room', 'cluedo', CluedoEngine as any, rng, ['p1', 'p2', 'p3'], undefined, {
        turnTimeLimitMs: 10000
      });

      const p1Send = vi.fn();
      const p2Send = vi.fn();
      const specSend = vi.fn();
      room.addConnection('p1', { send: p1Send });
      room.addConnection('p2', { send: p2Send });
      room.addSpectatorConnection('spec-1', { send: specSend });

      const p1View = JSON.parse(p1Send.mock.calls[0]![0]!).state;
      const p2View = JSON.parse(p2Send.mock.calls[0]![0]!).state;
      const specView = JSON.parse(specSend.mock.calls[0]![0]!).state;

      expect(p1View.caseFile).toBeNull();
      expect(p1View.players[0].hand).toHaveLength(6);
      expect(p1View.players[1].hand).toHaveLength(0);
      expect(p2View.players[1].hand).toHaveLength(6);
      expect(p2View.players[0].hand).toHaveLength(0);
      expect(specView.caseFile).toBeNull();
      expect(specView.players[0].hand).toHaveLength(0);

      const activeBefore = (room.getState() as any).activePlayerId;
      vi.useFakeTimers();
      try {
        vi.setSystemTime(room.turnStartedAt + 11000);
        (room as any).checkTurnTimeout();
        const after = room.getState() as any;
        expect(after.activePlayerId).not.toBe(activeBefore);
      } finally {
        vi.useRealTimers();
      }
    });

    it('projects per-player hidden info and forces timeout steps for ticket-to-ride', () => {
      const rng = { next: () => 0.3 };
      const room = new Room('ttr-room', 'ticket-to-ride', TicketToRideEngine as any, rng, ['p1', 'p2'], undefined, {
        turnTimeLimitMs: 10000
      });

      const p1Send = vi.fn();
      const p2Send = vi.fn();
      const specSend = vi.fn();
      room.addConnection('p1', { send: p1Send });
      room.addConnection('p2', { send: p2Send });
      room.addSpectatorConnection('spec-1', { send: specSend });

      const p1View = JSON.parse(p1Send.mock.calls[0]![0]!).state;
      const p2View = JSON.parse(p2Send.mock.calls[0]![0]!).state;
      const specView = JSON.parse(specSend.mock.calls[0]![0]!).state;

      expect(p1View.trainDeck).toEqual([]);
      expect(p1View.players[0].pendingTickets).toHaveLength(3);
      expect(p1View.players[1].pendingTickets).toEqual([]);
      expect(p2View.players[1].pendingTickets).toHaveLength(3);
      expect(p2View.players[0].pendingTickets).toEqual([]);
      expect(specView.players[0].pendingTickets).toEqual([]);

      vi.useFakeTimers();
      try {
        // First timeout resolves p1's initial tickets; second resolves p2's and enters MAIN_TURN.
        vi.setSystemTime(room.turnStartedAt + 11000);
        (room as any).checkTurnTimeout();
        expect((room.getState() as any).pendingPlayers).toEqual(['p2']);

        vi.setSystemTime(room.turnStartedAt + 11000);
        (room as any).checkTurnTimeout();
        const afterInit = room.getState() as any;
        expect(afterInit.phase).toBe('MAIN_TURN');
        expect(afterInit.activePlayerId).toBe('p1');

        vi.setSystemTime(room.turnStartedAt + 11000);
        (room as any).checkTurnTimeout();
        expect((room.getState() as any).activePlayerId).toBe('p2');
      } finally {
        vi.useRealTimers();
      }
    });

    it('projects per-player hidden info and forces timeout steps for splendor', () => {
      const rng = { next: () => 0.3 };
      const room = new Room('splendor-room', 'splendor', SplendorEngine as any, rng, ['p1', 'p2'], undefined, {
        turnTimeLimitMs: 10000
      });

      const p1Send = vi.fn();
      const p2Send = vi.fn();
      const specSend = vi.fn();
      room.addConnection('p1', { send: p1Send });
      room.addConnection('p2', { send: p2Send });
      room.addSpectatorConnection('spec-1', { send: specSend });

      room.dispatch({
        type: 'RESERVE_CARD',
        playerId: 'p1',
        target: { source: 'DECK', tier: 2 }
      } as any);

      const p1Latest = JSON.parse(p1Send.mock.calls.filter(c => JSON.parse(c[0]!).type === 'STATE_UPDATE').at(-1)![0]!).state;
      const p2Latest = JSON.parse(p2Send.mock.calls.filter(c => JSON.parse(c[0]!).type === 'STATE_UPDATE').at(-1)![0]!).state;
      const specLatest = JSON.parse(specSend.mock.calls.filter(c => JSON.parse(c[0]!).type === 'STATE_UPDATE').at(-1)![0]!).state;

      expect(p1Latest.decks).toEqual({ 1: [], 2: [], 3: [] });
      expect(p1Latest.players[0].reserved[0].card).not.toBeNull();
      expect(p2Latest.players[0].reserved[0].card).toBeNull();
      expect(specLatest.players[0].reserved[0].card).toBeNull();

      vi.useFakeTimers();
      try {
        vi.setSystemTime(room.turnStartedAt + 11000);
        (room as any).checkTurnTimeout();
        expect((room.getState() as any).activePlayerId).toBe('p1');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('reliability contracts (Rules 14, 15, 26)', () => {
    const counterEngine = {
      getInitialState(players: readonly any[]) {
        return { status: 'IN_PROGRESS', players, count: 0 };
      },
      isValidAction() {
        return true;
      },
      reduce(state: any, action: any) {
        return {
          success: true,
          data: {
            nextState: { ...state, count: state.count + 1, lastTag: action.tag },
            events: [],
          },
        };
      },
    } as any;

    it('queues a synchronous re-entrant dispatch instead of interleaving state swaps (Rule 14)', () => {
      const room = new Room('reenter', 'counter', counterEngine, { next: () => 0.5 }, ['p1', 'p2'], undefined, {
        botSeats: ['p2'],
      });
      let nested = false;
      room.setOnBotStateChanged(() => {
        if (!nested) {
          nested = true;
          room.dispatch({ type: 'INC', playerId: 'p1', tag: 'nested' } as any);
        }
      });

      room.dispatch({ type: 'INC', playerId: 'p1', tag: 'outer' } as any);

      expect((room.getState() as any).count).toBe(2);
      expect(room.getStateVersion()).toBe(2);
      expect(room.getReproInfo().lastNActions.map((a: any) => a.tag)).toEqual(['outer', 'nested']);
      room.closeAllConnections();
    });

    it('increments stateVersion in STATE_UPDATE and rejects stale expectedVersion/clientSeq (Rule 15)', () => {
      const room = new Room('versioned', 'counter', counterEngine, { next: () => 0.5 }, ['p1', 'p2']);
      const send = vi.fn();
      room.addConnection('p1', { send });
      send.mockClear();

      room.dispatch({ type: 'INC', playerId: 'p1' } as any);
      expect(room.getStateVersion()).toBe(1);
      const stateFrame = JSON.parse(send.mock.calls.at(-1)![0] as string);
      expect(stateFrame.type).toBe('STATE_UPDATE');
      expect(stateFrame.stateVersion).toBe(1);

      send.mockClear();
      room.dispatch({ type: 'INC', playerId: 'p1' } as any, { expectedVersion: 0 });
      expect(room.getStateVersion()).toBe(1);
      expect((room.getState() as any).count).toBe(1);
      expect(JSON.parse(send.mock.calls.at(-1)![0]!)).toMatchObject({
        type: 'ACTION_REJECTED',
        code: 'STALE_VERSION',
      });

      send.mockClear();
      room.dispatch({ type: 'INC', playerId: 'p1' } as any, { clientSeq: 7 });
      expect(room.getStateVersion()).toBe(2);
      room.dispatch({ type: 'INC', playerId: 'p1' } as any, { clientSeq: 7 });
      expect(room.getStateVersion()).toBe(2);
      expect(JSON.parse(send.mock.calls.at(-1)![0]!)).toMatchObject({
        type: 'ACTION_REJECTED',
        code: 'STALE_VERSION',
      });
      room.closeAllConnections();
    });

    it('retains a bounded repro ring buffer with the initial seed in memory and snapshots (Rule 26)', async () => {
      const room = new Room('repro-buffer', 'counter', counterEngine, { next: () => 0.5 }, ['p1', 'p2'], undefined, {
        seed: 4242,
      });
      for (let i = 0; i < MAX_REPRO_ACTIONS + 5; i++) {
        room.dispatch({ type: 'INC', playerId: 'p1', tag: `a-${i}` } as any);
      }
      const info = room.getReproInfo();
      expect(info.initialSeed).toBe(4242);
      expect(info.stateVersion).toBe(MAX_REPRO_ACTIONS + 5);
      expect(info.lastNActions).toHaveLength(MAX_REPRO_ACTIONS);
      expect((info.lastNActions[0] as any).tag).toBe('a-5');
      expect((info.lastNActions.at(-1) as any).tag).toBe(`a-${MAX_REPRO_ACTIONS + 4}`);

      await room.flushState();
      const snapshot = JSON.parse((await RedisStore.get('room:repro-buffer'))!);
      expect(snapshot.schemaVersion).toBe(ROOM_SNAPSHOT_SCHEMA_VERSION);
      expect(snapshot.stateVersion).toBe(MAX_REPRO_ACTIONS + 5);
      expect(snapshot.initialSeed).toBe(4242);
      expect(snapshot.reproActions).toHaveLength(MAX_REPRO_ACTIONS);
      await RedisStore.del('room:repro-buffer');
      room.closeAllConnections();
    });
  });
});
