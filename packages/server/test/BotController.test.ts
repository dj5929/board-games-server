import { describe, it, expect, vi, afterEach } from 'vitest';
import { RoomManager } from '../src/RoomManager';
import { Room } from '../src/Room';
import { BotController } from '../src/BotController';
import { MonopolyEngine } from '@packages/monopoly-engine';
import { CatanEngine } from '@packages/catan-engine';
import { NightOfTheNinjaEngine } from '@packages/night-of-the-ninja-engine';
import { CatanBot, MonopolyBot, NightOfTheNinjaBot } from '@packages/ai';

// Deterministic rng that yields dice (1,3) = 4 on EVERY roll (no doubles), so
// the turn advances cleanly on END_TURN. The alternation is infinite because
// getInitialState's deck shuffles also consume rng calls.
function makeRng() {
  let i = 0;
  const values = [0.1, 0.4];
  return { next: () => values[i++ % values.length]! };
}

function makeBotRoom(id: string, botSeats: string[] = ['p2']) {
  return new Room(id, 'monopoly', MonopolyEngine as any, makeRng(), ['p1', 'p2'], undefined, {
    botSeats
  });
}

/** Advance a Monopoly room to p2's turn (p1 rolls no-doubles then ends). */
function advanceToBot(room: Room<any, any, any>) {
  room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any);
  room.dispatch({ type: 'END_TURN', playerId: 'p1' } as any);
  expect((room.getState() as any).currentPlayerIndex).toBe(1);
  expect((room.getState() as any).status).toBe('IN_PROGRESS');
}

describe('BotController', () => {
  afterEach(() => {
    // Restore any spies created in the tests.
    vi.restoreAllMocks();
  });

  it('does nothing for rooms with no bot in the active seat', () => {
    const manager = new RoomManager();
    manager.createRoom(makeBotRoom('human-turn'));

    const controller = new BotController(manager);
    const dispatchSpy = vi.spyOn(manager.getRoom('human-turn')!, 'dispatch');

    controller.tick();
    expect(dispatchSpy).not.toHaveBeenCalled();
    manager.stopCleanup();
  });

  it('dispatches the strategy action when a bot is the active player', () => {
    const manager = new RoomManager();
    const room = makeBotRoom('bot-turn');
    manager.createRoom(room);

    const decide = vi.fn(() => ({ type: 'ROLL_DICE', playerId: 'p2' }));
    const controller = new BotController(manager);
    controller.registerStrategy('monopoly', { decide } as any);

    advanceToBot(room);
    controller.tick();

    expect(decide).toHaveBeenCalledTimes(1);
    // The bot's ROLL_DICE went through the real dispatch pipeline.
    expect((room.getState() as any).players[1].hasRolled).toBe(true);
    manager.stopCleanup();
  });

  it('passes the authoritative state, acting id and real engine to the strategy', () => {
    const manager = new RoomManager();
    const room = makeBotRoom('bot-passing');
    manager.createRoom(room);

    let captured: { playerId?: string; state?: any; engine?: any } = {};
    const controller = new BotController(manager);
    controller.registerStrategy('monopoly', {
      decide: (state: any, playerId: string, engine: any) => {
        captured = { playerId, state, engine };
        return { type: 'ROLL_DICE', playerId };
      }
    } as any);

    advanceToBot(room);
    controller.tick();

    expect(captured.playerId).toBe('p2');
    expect(captured.engine?.isValidAction).toBeInstanceOf(Function);
    // House rule: strategy sees full state (engine used for legal-move exploration).
    expect(captured.state?.players).toHaveLength(2);
    manager.stopCleanup();
  });

  it('safety-skips an invalid strategy action instead of dispatching it', () => {
    const manager = new RoomManager();
    const room = makeBotRoom('bot-invalid');
    manager.createRoom(room);

    // END_TURN before rolling is illegal for p2; the controller must not dispatch.
    const controller = new BotController(manager);
    controller.registerStrategy('monopoly', {
      decide: () => ({ type: 'END_TURN', playerId: 'p2' })
    } as any);

    advanceToBot(room);
    const dispatchSpy = vi.spyOn(room, 'dispatch');

    controller.tick();

    expect(dispatchSpy).not.toHaveBeenCalled();
    expect((room.getState() as any).players[1].hasRolled).toBe(false);
    manager.stopCleanup();
  });

  it('does nothing for rooms that are not in progress', () => {
    const manager = new RoomManager();
    // Fresh Monopoly room: status LOBBY, active player p1 (human) — bot inactive.
    manager.createRoom(makeBotRoom('lobby-room', ['p1', 'p2']));

    const controller = new BotController(manager);
    const dispatchSpy = vi.spyOn(manager.getRoom('lobby-room')!, 'dispatch');

    controller.tick();
    expect(dispatchSpy).not.toHaveBeenCalled();
    manager.stopCleanup();
  });

  it('tolerates a strategy that throws (defensive: never crashes the sweep)', () => {
    const manager = new RoomManager();
    const room = makeBotRoom('bot-throw');
    manager.createRoom(room);

    const controller = new BotController(manager);
    controller.registerStrategy('monopoly', {
      decide: () => { throw new Error('strategy bug'); }
    } as any);

    advanceToBot(room);
    // Hmm: advanceToBot dispatched via room.dispatch directly (not the controller),
    // so the controller has not seen the state change yet. Run tick — should not throw.
    expect(() => controller.tick()).not.toThrow();
    // And the game state is unchanged (no crash, no illegal dispatch).
    expect((room.getState() as any).players[1].hasRolled).toBe(false);
    manager.stopCleanup();
  });

  it('start/stop manages the interval lifecycle', () => {
    const manager = new RoomManager();
    const controller = new BotController(manager);

    vi.useFakeTimers();
    try {
      controller.start();
      expect((controller as any).tickTimer).not.toBeNull();
      const tickSpy = vi.spyOn(controller, 'tick');
      vi.advanceTimersByTime(3000);
      expect(tickSpy).toHaveBeenCalledTimes(3);

      controller.stop();
      vi.advanceTimersByTime(3000);
      expect(tickSpy).toHaveBeenCalledTimes(3);
      expect((controller as any).tickTimer).toBeNull();
    } finally {
      vi.useRealTimers();
      controller.stop();
    }
    manager.stopCleanup();
  });

  it('sweeps only botRooms and skips unchanged idle states', () => {
    const manager = new RoomManager();
    const humanOnly = makeBotRoom('human-only', []);
    const botRoom = makeBotRoom('with-bot', ['p2']);
    manager.createRoom(humanOnly);
    manager.createRoom(botRoom);

    const humanStateSpy = vi.spyOn(humanOnly, 'getState');
    const botStateSpy = vi.spyOn(botRoom, 'getState');
    const botCheckSpy = vi.spyOn(botRoom, 'isBot');

    const controller = new BotController(manager);
    controller.tick();
    controller.tick();

    // Human-only room is never touched at all; bot room checks active seat once
    // while state reference is unchanged (still LOBBY / p1's turn).
    expect(humanStateSpy).not.toHaveBeenCalled();
    expect(botStateSpy).toHaveBeenCalledTimes(2);
    expect(botCheckSpy).toHaveBeenCalledTimes(0);

    // Moving to bot turn produces a new state reference and triggers bot check.
    advanceToBot(botRoom);
    controller.tick();
    expect(botCheckSpy).toHaveBeenCalledWith('p2');
    manager.stopCleanup();
  });

  it('acts for a bot during a human active trade offer and Catan DISCARD_PHASE', () => {
    const manager = new RoomManager();
    const monopolyRoom = makeBotRoom('trade-bot', ['p2']);
    manager.createRoom(monopolyRoom);
    monopolyRoom.dispatch({
      type: 'PROPOSE_TRADE',
      playerId: 'p1',
      toPlayerId: 'p2',
      offeredProperties: [],
      requestedProperties: [],
      offeredMoney: 50,
      requestedMoney: 0,
    } as any);

    const catanRoom = new Room('catan-discard', 'catan', CatanEngine as any, makeRng(), ['p1', 'p2', 'p3'], undefined, {
      botSeats: ['p2']
    });
    const catanState = catanRoom.getState() as any;
    catanRoom.loadState({
      state: {
        ...catanState,
        turnPhase: 'DISCARD_PHASE',
        activePlayerId: 'p1',
        pendingDiscards: { p2: 4 },
        players: catanState.players.map((p: any) =>
          p.id === 'p2' ? { ...p, resources: { WOOD: 5, BRICK: 3, SHEEP: 0, WHEAT: 0, ORE: 0 } } : p
        ),
      },
      botSeats: ['p2'],
      sessionTokens: [],
      lastActivity: Date.now(),
    });
    manager.createRoom(catanRoom);

    const controller = new BotController(manager, { tickIntervalMs: 250 });
    controller.registerStrategy('monopoly', new MonopolyBot() as any);
    controller.registerStrategy('catan', new CatanBot() as any);

    controller.tick();

    // Monopoly bot accepted the favorable human trade offer while p1 remained active.
    const mState = monopolyRoom.getState() as any;
    expect(mState.activeTrade).toBeNull();
    expect(mState.players[1].money).toBe(1550);

    // Catan bot discarded 4 cards during p1's DISCARD_PHASE and transitioned to ROBBER_PLACEMENT.
    const cState = catanRoom.getState() as any;
    expect(cState.pendingDiscards).toEqual({});
    expect(cState.turnPhase).toBe('ROBBER_PLACEMENT');

    manager.stopCleanup();
  });

  it('supports configurable tickIntervalMs', () => {
    const manager = new RoomManager();
    const controller = new BotController(manager, { tickIntervalMs: 200 });

    vi.useFakeTimers();
    try {
      controller.start();
      const tickSpy = vi.spyOn(controller, 'tick');
      vi.advanceTimersByTime(600);
      expect(tickSpy).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
      controller.stop();
    }
    manager.stopCleanup();
  });

  it('dispatches all pending bots in one tick and halts when only humans remain in pendingPlayers', () => {
    const manager = new RoomManager();
    const ninjaRoom = new Room('ninja-pending', 'night-of-the-ninja', NightOfTheNinjaEngine as any, makeRng(), ['p1', 'p2', 'p3', 'p4'], undefined, {
      botSeats: ['p2', 'p3', 'p4']
    });
    manager.createRoom(ninjaRoom);

    const controller = new BotController(manager);
    controller.registerStrategy('night-of-the-ninja', new NightOfTheNinjaBot() as any);

    // Tick 1: bots p2, p3, p4 all submit their draft picks, leaving only human p1
    controller.tick();
    const stateAfter = ninjaRoom.getState() as any;
    expect(stateAfter.phase).toBe('DRAFT_PASS_1');
    expect(stateAfter.pendingPlayers).toEqual(['p1']);

    // Tick 2: p1 is human and activePlayerId is null -> must not fall back to p1/bot
    const dispatchSpy = vi.spyOn(ninjaRoom, 'dispatch');
    controller.tick();
    expect(dispatchSpy).not.toHaveBeenCalled();

    manager.stopCleanup();
  });

  it('completes an all-bot simultaneous phase in one tick without leaking into the next phase', () => {
    const manager = new RoomManager();
    const ninjaRoom = new Room('ninja-all-bots', 'night-of-the-ninja', NightOfTheNinjaEngine as any, makeRng(), ['p1', 'p2', 'p3', 'p4'], undefined, {
      botSeats: ['p1', 'p2', 'p3', 'p4']
    });
    manager.createRoom(ninjaRoom);

    const controller = new BotController(manager);
    controller.registerStrategy('night-of-the-ninja', new NightOfTheNinjaBot() as any);

    controller.tick();
    const state = ninjaRoom.getState() as any;
    expect(state.phase).toBe('DRAFT_PASS_2');
    expect(state.pendingPlayers).toEqual(['p1', 'p2', 'p3', 'p4']);

    manager.stopCleanup();
  });

  it('does not advance Night of the Ninja ROUND_SUMMARY while human seats are still pending, then advances once humans confirm', () => {
    const manager = new RoomManager();
    const ninjaRoom = new Room('ninja-summary-human', 'night-of-the-ninja', NightOfTheNinjaEngine as any, makeRng(), ['p1', 'p2', 'p3', 'p4'], undefined, {
      botSeats: ['p2', 'p3', 'p4']
    });
    const baseState = ninjaRoom.getState() as any;
    ninjaRoom.loadState({
      state: {
        ...baseState,
        phase: 'ROUND_SUMMARY',
        pendingPlayers: ['p1', 'p2', 'p3', 'p4'],
        activePlayerId: null,
        lastRoundSummary: {
          roundNumber: 1,
          winningHouse: 'LOTUS',
          roninSurvived: false,
          rewardedPlayerIds: ['p1', 'p3'],
          totalTie: false
        }
      },
      botSeats: ['p2', 'p3', 'p4'],
      sessionTokens: [],
      lastActivity: Date.now()
    });
    manager.createRoom(ninjaRoom);

    const controller = new BotController(manager);
    controller.registerStrategy('night-of-the-ninja', new NightOfTheNinjaBot() as any);

    const dispatchSpy = vi.spyOn(ninjaRoom, 'dispatch');
    controller.tick();
    expect(dispatchSpy).not.toHaveBeenCalled();
    expect((ninjaRoom.getState() as any).phase).toBe('ROUND_SUMMARY');
    expect((ninjaRoom.getState() as any).pendingPlayers).toEqual(['p1', 'p2', 'p3', 'p4']);

    // Human p1 clicks Start Next Round -> still ROUND_SUMMARY until bots confirm on next tick
    ninjaRoom.dispatch({ type: 'NEXT_ROUND', playerId: 'p1' } as any);
    expect((ninjaRoom.getState() as any).phase).toBe('ROUND_SUMMARY');
    expect((ninjaRoom.getState() as any).pendingPlayers).toEqual(['p2', 'p3', 'p4']);

    controller.tick();
    const after = ninjaRoom.getState() as any;
    expect(after.roundNumber).toBe(2);
    expect(after.phase).toBe('DRAFT_PASS_1');

    manager.stopCleanup();
  });

  it('advances Night of the Ninja ROUND_SUMMARY immediately in all-bot rooms', () => {
    const manager = new RoomManager();
    const ninjaRoom = new Room('ninja-summary-bots', 'night-of-the-ninja', NightOfTheNinjaEngine as any, makeRng(), ['p1', 'p2', 'p3', 'p4'], undefined, {
      botSeats: ['p1', 'p2', 'p3', 'p4']
    });
    const baseState = ninjaRoom.getState() as any;
    ninjaRoom.loadState({
      state: {
        ...baseState,
        phase: 'ROUND_SUMMARY',
        pendingPlayers: ['p1', 'p2', 'p3', 'p4'],
        activePlayerId: null,
        lastRoundSummary: {
          roundNumber: 1,
          winningHouse: 'CRANE',
          roninSurvived: false,
          rewardedPlayerIds: ['p2', 'p4'],
          totalTie: false
        }
      },
      botSeats: ['p1', 'p2', 'p3', 'p4'],
      sessionTokens: [],
      lastActivity: Date.now()
    });
    manager.createRoom(ninjaRoom);

    const controller = new BotController(manager);
    controller.registerStrategy('night-of-the-ninja', new NightOfTheNinjaBot() as any);

    controller.tick();
    const after = ninjaRoom.getState() as any;
    expect(after.roundNumber).toBe(2);
    expect(after.phase).toBe('DRAFT_PASS_1');

    manager.stopCleanup();
  });

  it('schedules fast event-driven room wakeups when started and cancels them on stop', () => {
    const manager = new RoomManager();
    const room = makeBotRoom('bot-wakeup');
    manager.createRoom(room);

    const controller = new BotController(manager, { tickIntervalMs: 10000, wakeupDelayMs: 250 });
    controller.registerStrategy('monopoly', new MonopolyBot() as any);

    vi.useFakeTimers();
    try {
      controller.start();
      advanceToBot(room);
      controller.scheduleRoom(room as any);

      vi.advanceTimersByTime(249);
      expect((room.getState() as any).players[1].hasRolled).toBe(false);

      vi.advanceTimersByTime(1);
      expect((room.getState() as any).players[1].hasRolled).toBe(true);

      // Scheduling and stopping cancels pending wakeups cleanly
      controller.scheduleRoom(room as any);
      controller.stop();
      vi.advanceTimersByTime(500);
      expect((room.getState() as any).currentPlayerIndex).toBe(1);
    } finally {
      vi.useRealTimers();
      controller.stop();
    }
    manager.stopCleanup();
  });
});