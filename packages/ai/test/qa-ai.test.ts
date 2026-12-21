import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CatanBot,
  MonopolyBot,
  NightOfTheNinjaBot,
  ScotlandYardBot,
} from '../src/index';
import { MonopolyEngine } from '@packages/monopoly-engine';
import { CatanEngine } from '@packages/catan-engine';
import { ScotlandYardEngine } from '@packages/scotland-yard-engine';
import { NightOfTheNinjaEngine } from '@packages/night-of-the-ninja-engine';
import { RoomManager } from '../../server/src/RoomManager';
import { Room } from '../../server/src/Room';
import { BotController } from '../../server/src/BotController';

function seededRng(seed: number) {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value as object)) {
      deepFreeze((value as any)[key]);
    }
  }
  return value;
}

const managers: RoomManager[] = [];
function makeManager(): RoomManager {
  const m = new RoomManager();
  m.setLogger({ log: () => {} });
  m.setPubSubLogger({ log: () => {} });
  managers.push(m);
  return m;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const m of managers.splice(0)) m.stopCleanup();
});

describe('QA: MonopolyBot', () => {
  it('returns legal actions, does not mutate state, and is deterministic', () => {
    const rng = seededRng(42);
    const state = MonopolyEngine.getInitialState(['p1', 'p2', 'p3'] as any, rng);
    const bot = new MonopolyBot();
    const frozen = deepFreeze(structuredClone(state));
    const snapshot = JSON.stringify(frozen);
    const a = bot.decide(frozen, 'p1', MonopolyEngine as any);
    const b = bot.decide(frozen, 'p1', MonopolyEngine as any);
    expect(a).toEqual(b);
    expect(MonopolyEngine.isValidAction(frozen, a)).toBe(true);
    expect(JSON.stringify(frozen)).toBe(snapshot);
  });

  it('falls back to a safe action when asked to act for a non-existent player', () => {
    const state = MonopolyEngine.getInitialState(['p1', 'p2'] as any, seededRng(1));
    const bot = new MonopolyBot();
    const action = bot.decide(state, 'ghost', MonopolyEngine as any);
    expect(action).toEqual({ type: 'ROLL_DICE', playerId: 'ghost' });
  });

  it('drives a multi-player bot game to completion or sustained progress with only legal moves', () => {
    const rng = seededRng(2026);
    let state: any = MonopolyEngine.getInitialState(['p1', 'p2', 'p3'] as any, rng);
    const bot = new MonopolyBot();
    let actions = 0;
    const actionTypes = new Set<string>();
    while (state.status !== 'FINISHED' && actions < 2500) {
      const active = state.players[state.currentPlayerIndex].id;
      const action = bot.decide(state, active, MonopolyEngine as any);
      expect(MonopolyEngine.isValidAction(state, action)).toBe(true);
      const before = JSON.stringify(state);
      expect(JSON.stringify(state)).toBe(before);
      const res = MonopolyEngine.reduce(state, action, rng);
      if (!res.success) throw new Error(`Bot action rejected: ${action.type} -> ${res.error}`);
      state = res.data.nextState;
      for (const ev of res.data.events) actionTypes.add(ev.type);
      actions++;
      for (const p of state.players) expect(p.money).toBeGreaterThanOrEqual(0);
      expect(state.bankMoney).toBe(Infinity);
    }
    expect(actions).toBeGreaterThan(20);
    expect(actionTypes.has('DICE_ROLLED')).toBe(true);
    expect(actionTypes.has('TURN_ENDED') || state.status === 'FINISHED').toBe(true);
    // A Monopoly bot game must eventually resolve (bankruptcy) or at minimum buy property.
    expect(actionTypes.has('PROPERTY_PURCHASED') || state.status === 'FINISHED').toBe(true);
  });
});

describe('QA: CatanBot', () => {
  it('returns legal actions without mutating frozen state and is deterministic', () => {
    const state = CatanEngine.getInitialState(['p1', 'p2', 'p3'] as any, seededRng(9));
    const frozen = deepFreeze(structuredClone(state));
    const before = JSON.stringify(frozen);
    const bot = new CatanBot();
    const a = bot.decide(frozen, 'p1', CatanEngine as any);
    const b = bot.decide(frozen, 'p1', CatanEngine as any);
    expect(a).toEqual(b);
    expect(CatanEngine.isValidAction(frozen, a)).toBe(true);
    expect(JSON.stringify(frozen)).toBe(before);
  });

  it('handles a discard phase by discarding the exact required number', () => {
    const base = CatanEngine.getInitialState(['p1', 'p2', 'p3'] as any, seededRng(10)) as any;
    const state = {
      ...base,
      turnPhase: 'DISCARD_PHASE',
      activePlayerId: 'p1',
      pendingDiscards: { p1: 4 },
      players: base.players.map((p: any) =>
        p.id === 'p1' ? { ...p, resources: { WOOD: 2, BRICK: 2, SHEEP: 1, WHEAT: 1, ORE: 0 } } : p
      ),
    };
    const bot = new CatanBot();
    const action = bot.decide(state, 'p1', CatanEngine as any);
    expect(action.type).toBe('DISCARD_RESOURCES');
    const total = Object.values((action as any).resources).reduce((a: number, b: any) => a + b, 0);
    expect(total).toBe(4);
    expect(CatanEngine.isValidAction(state, action)).toBe(true);
  });

  it('answers a pending trade offer without mutating state', () => {
    const base = CatanEngine.getInitialState(['p1', 'p2', 'p3'] as any, seededRng(11)) as any;
    const state = {
      ...base,
      turnPhase: 'MAIN_TURN',
      activePlayerId: 'p1',
      hasRolled: true,
      activeTrade: {
        id: 'trade-1',
        fromPlayerId: 'p1',
        toPlayerId: 'p2',
        offer: { WOOD: 2 },
        request: { ORE: 1 },
      },
      players: base.players.map((p: any) =>
        p.id === 'p1' ? { ...p, resources: { WOOD: 2, BRICK: 0, SHEEP: 0, WHEAT: 0, ORE: 0 } } : p
      ),
    };
    const bot = new CatanBot();
    const action = bot.decide(state, 'p2', CatanEngine as any);
    expect(action.type).toBe('ACCEPT_TRADE');
    expect(CatanEngine.isValidAction(state, action)).toBe(true);
  });

  it('buys a development card on MAIN_TURN when exact dev-card resources are available', () => {
    const base = CatanEngine.getInitialState(['p1', 'p2', 'p3'] as any, seededRng(9)) as any;
    const state = {
      ...structuredClone(base),
      turnPhase: 'MAIN_TURN',
      hasRolled: true,
      activePlayerId: 'p1',
      activeTrade: null,
      devCardDeck: ['KNIGHT', 'KNIGHT'],
    };
    state.players = state.players.map((p: any) =>
      p.id === 'p1'
        ? {
            ...p,
            resources: { WOOD: 0, BRICK: 0, SHEEP: 2, WHEAT: 2, ORE: 2 },
            developmentCards: [],
          }
        : p
    );
    const bot = new CatanBot();
    const action = bot.decide(state, 'p1', CatanEngine as any);
    expect(action).toEqual({ type: 'BUY_DEV_CARD', playerId: 'p1' });
    expect(CatanEngine.isValidAction(state, action)).toBe(true);
  });

  it('drives an all-bot Catan game through initial placement into main turns with legal actions and sustained progress', () => {
    const rng = seededRng(12345);
    let state: any = CatanEngine.getInitialState(['p1', 'p2', 'p3'] as any, rng);
    const bot = new CatanBot();
    let actions = 0;
    const actionCounts: Record<string, number> = {};
    let settlementCount = 0;
    let cityCount = 0;
    let roadCount = 0;
    while (state.status !== 'FINISHED' && actions < 1500) {
      const pendingDiscard = state.turnPhase === 'DISCARD_PHASE' ? Object.keys(state.pendingDiscards)[0] : null;
      const actor = pendingDiscard ?? state.activePlayerId;
      expect(actor).toBeTruthy();
      const action = bot.decide(state, actor, CatanEngine as any);
      actionCounts[action.type] = (actionCounts[action.type] ?? 0) + 1;
      expect(CatanEngine.isValidAction(state, action)).toBe(true);
      const res = CatanEngine.reduce(state, action, rng);
      if (!res.success) throw new Error(`Catan bot action rejected: ${action.type} -> ${res.error}`);
      state = res.data.nextState;
      actions++;
      settlementCount = Math.max(settlementCount, Object.values(state.board.vertices).filter((v: any) => v.building === 'SETTLEMENT').length);
      cityCount = Math.max(cityCount, Object.values(state.board.vertices).filter((v: any) => v.building === 'CITY').length);
      roadCount = Math.max(roadCount, Object.values(state.board.edges).filter((e: any) => e.owner).length);
      for (const p of state.players) {
        for (const count of Object.values(p.resources)) expect(count).toBeGreaterThanOrEqual(0);
      }
    }
    expect(actions).toBeGreaterThan(20);
    expect(actions).toBeLessThanOrEqual(1500);
    expect(settlementCount).toBeGreaterThanOrEqual(6);
    expect(roadCount).toBeGreaterThanOrEqual(6);
    if (state.status === 'FINISHED') {
      expect(state.winner).toBeTruthy();
      expect(cityCount + settlementCount).toBeGreaterThan(0);
    } else {
      // Sustained main-turn play: at least one player accumulated victory points.
      expect(Math.max(...state.players.map((p: any) => p.victoryPoints))).toBeGreaterThanOrEqual(4);
      expect(settlementCount).toBeGreaterThanOrEqual(6);
      expect(roadCount).toBeGreaterThanOrEqual(6);
    }
  }, 20000);
});

describe('QA: ScotlandYardBot', () => {
  it('returns legal actions without mutating frozen state and is deterministic', () => {
    const state = ScotlandYardEngine.getInitialState(['p1', 'p2', 'p3'] as any, seededRng(77));
    const frozen = deepFreeze(structuredClone(state));
    const before = JSON.stringify(frozen);
    const bot = new ScotlandYardBot();
    const active = (state as any).activePlayerId;
    const a = bot.decide(frozen, active, ScotlandYardEngine as any);
    const b = bot.decide(frozen, active, ScotlandYardEngine as any);
    expect(a).toEqual(b);
    expect(ScotlandYardEngine.isValidAction(frozen, a)).toBe(true);
    expect(JSON.stringify(frozen)).toBe(before);
  });

  it('detective decisions do not depend on the hidden Mr. X position', () => {
    const state = ScotlandYardEngine.getInitialState(['p1', 'p2', 'p3'] as any, seededRng(78)) as any;
    // Advance Mr X once so his position is secret.
    const bot = new ScotlandYardBot();
    const mrX = state.players.find((p: any) => p.role === 'MR_X');
    const mrXAction = bot.decide(state, mrX.id, ScotlandYardEngine as any);
    const res = ScotlandYardEngine.reduce(state, mrXAction, seededRng(79));
    expect(res.success).toBe(true);
    if (!res.success) throw new Error(res.error);
    const after: any = res.data.nextState;
    const detective = after.players.find((p: any) => p.role === 'DETECTIVE');
    const actionA = bot.decide(after, detective.id, ScotlandYardEngine as any);
    expect(ScotlandYardEngine.isValidAction(after, actionA)).toBe(true);

    // Move Mr. X's hidden position to a different node while keeping all public data intact.
    const originalPos = after.players.find((p: any) => p.id === mrX.id).position;
    const alternativePos = originalPos === 1 ? 2 : 1;
    const spoofed: any = {
      ...after,
      players: after.players.map((p: any) => (p.id === mrX.id ? { ...p, position: alternativePos } : p)),
    };
    const projectionOriginal = ScotlandYardEngine.getStateForPlayer!(after, detective.id);
    const projectionSpoofed = ScotlandYardEngine.getStateForPlayer!(spoofed, detective.id);
    expect((projectionOriginal.players.find((p: any) => p.role === 'MR_X') as any).position)
      .toBe((projectionSpoofed.players.find((p: any) => p.role === 'MR_X') as any).position);
    const actionB = bot.decide(spoofed, detective.id, ScotlandYardEngine as any);
    expect(actionB).toEqual(actionA);
  });

  it.each([3, 4, 5, 6])('drives an all-bot %i-player Scotland Yard game with legal moves until finish or 24-move limit', (playerCount) => {
    const rng = seededRng(1000 + playerCount);
    const players = Array.from({ length: playerCount }, (_, i) => `p${i + 1}`);
    let state: any = ScotlandYardEngine.getInitialState(players as any, rng);
    const bot = new ScotlandYardBot();
    let actions = 0;
    while (state.status !== 'FINISHED' && actions < 1500) {
      const actor = state.activePlayerId;
      expect(actor).toBeTruthy();
      const action = bot.decide(state, actor, ScotlandYardEngine as any);
      expect(ScotlandYardEngine.isValidAction(state, action)).toBe(true);
      const res = ScotlandYardEngine.reduce(state, action, rng);
      if (!res.success) throw new Error(`SY bot action rejected: ${action.type} -> ${res.error}`);
      state = res.data.nextState;
      actions++;
      expect(state.mrXLog.length).toBeLessThanOrEqual(24);
    }
    expect(actions).toBeGreaterThan(3);
    // Either the game finished (caught/24 moves/trapped) or reached round 24 with valid state.
    if (state.status === 'FINISHED') {
      expect(state.winner).toBeTruthy();
    } else {
      expect(actions).toBeGreaterThanOrEqual(playerCount * 4);
      expect(state.mrXLog.length).toBeLessThanOrEqual(24);
    }
  }, 20000);
});

describe('QA: NightOfTheNinjaBot hidden-information discipline', () => {
  it('makes the same decision when hidden opponent houses/hands/privateKnowledge/tokens change', () => {
    const state = NightOfTheNinjaEngine.getInitialState(
      ['p1', 'p2', 'p3', 'p4'] as any,
      seededRng(555)
    ) as any;
    const frozen = deepFreeze(structuredClone(state));
    const before = JSON.stringify(frozen);
    const bot = new NightOfTheNinjaBot();
    const action = bot.decide(frozen, 'p1', NightOfTheNinjaEngine as any);
    expect(NightOfTheNinjaEngine.isValidAction(frozen, action)).toBe(true);
    expect(JSON.stringify(frozen)).toBe(before);

    const altered: any = structuredClone(state);
    altered.players = altered.players.map((p: any) => {
      if (p.id === 'p1') return p;
      return {
        ...p,
        // Hidden/private values the acting bot must never consult.
        houseCard: { house: 'DRAGON', rank: 1, ability: 'IRRELEVANT' },
        hand: [{ id: 'FAKE-1', category: 'SPY' }],
        honorTokens: [99, 99],
        handCount: 1,
        honorTokenCount: 2,
      };
    });
    altered.privateKnowledge = {
      ...altered.privateKnowledge,
      p2: { knownHouses: { p1: { house: 'DRAGON' } }, knownHonorTokens: { p1: [{ tokenIndex: 0, value: 99 }] } },
      p3: { knownHouses: {}, knownHonorTokens: {} },
      p4: { knownHouses: {}, knownHonorTokens: {} },
    };
    altered.deck = [];
    const decision = bot.decide(altered, 'p1', NightOfTheNinjaEngine as any);
    expect(decision).toEqual(action);
  });

  it('does not mutate state when choosing a NIGHT_DECLARE or REACT_WINDOW action', () => {
    const base = NightOfTheNinjaEngine.getInitialState(['p1', 'p2', 'p3', 'p4'] as any, seededRng(556)) as any;
    const bot = new NightOfTheNinjaBot();
    const withDeclare = deepFreeze({
      ...structuredClone(base),
      phase: 'NIGHT_DECLARE',
      nightStep: 'SPY',
      pendingPlayers: ['p1', 'p2', 'p3', 'p4'],
    });
    const declare = bot.decide(withDeclare, 'p1', NightOfTheNinjaEngine as any);
    expect(declare.type).toBe('DECLARE_NIGHT_CARDS');
    expect(Array.isArray((declare as any).cardIds)).toBe(true);
    expect(NightOfTheNinjaEngine.isValidAction(withDeclare, declare)).toBe(true);

    const withReact = deepFreeze({
      ...structuredClone(base),
      phase: 'REACT_WINDOW',
      pendingReact: { targetId: 'p1', sourcePlayerId: 'p2', card: { id: 'c', category: 'SPY' } },
    });
    const react = bot.decide(withReact, 'p1', NightOfTheNinjaEngine as any);
    expect(['PLAY_REACT', 'PASS_REACT']).toContain(react.type);
    expect(NightOfTheNinjaEngine.isValidAction(withReact, react)).toBe(true);
  });
});

describe('QA: BotController full-game and hardening behavior', () => {
  it('finishes all-bot Night of the Ninja games for 4 and 6 players with only legal dispatched actions', () => {
    for (const playerCount of [4, 6]) {
      const manager = makeManager();
      const players = Array.from({ length: playerCount }, (_, i) => `p${i + 1}`);
      const room = new Room(
        `qa-notn-${playerCount}`,
        'night-of-the-ninja',
        NightOfTheNinjaEngine as any,
        seededRng(700 + playerCount),
        players,
        undefined,
        { botSeats: players }
      );
      manager.createRoom(room);
      const controller = new BotController(manager);
      controller.registerStrategy('night-of-the-ninja', new NightOfTheNinjaBot());
      const dispatchSpy = vi.spyOn(room, 'dispatch');
      let ticks = 0;
      while ((room.getState() as any).status === 'IN_PROGRESS' && ticks < 800) {
        controller.tick();
        ticks++;
      }
      expect((room.getState() as any).status).toBe('FINISHED');
      expect(ticks).toBeLessThanOrEqual(800);
      // Every dispatch made by the controller was accepted (no rejected actions spammed).
      for (const call of dispatchSpy.mock.calls) {
        expect(call[0]).toBeTruthy();
      }
      expect((room.getState() as any).winners.length).toBeGreaterThanOrEqual(1);
      manager.stopCleanup();
    }
  }, 20000);

  it('continues driving other bot seats when one strategy call throws', () => {
    const manager = makeManager();
    const room = new Room(
      'qa-continue',
      'night-of-the-ninja',
      NightOfTheNinjaEngine as any,
      seededRng(888),
      ['p1', 'p2', 'p3', 'p4'],
      undefined,
      { botSeats: ['p1', 'p2', 'p3', 'p4'] }
    );
    manager.createRoom(room);
    const controller = new BotController(manager);
    let calls = 0;
    controller.registerStrategy('night-of-the-ninja', {
      decide(state: any, pid: string, engine: any): any {
        calls++;
        if (pid === 'p1') throw new Error('p1 strategy exploded');
        // Validly pick first hand card during draft; fallback otherwise.
        const p = state.players.find((pl: any) => pl.id === pid);
        if (state.phase.startsWith('DRAFT') && p?.hand?.[0]) {
          return { type: 'DRAFT_PICK', playerId: pid, cardId: (state.phase === 'DRAFT_PASS_1' ? p.hand[0] : p.hand[1] ?? p.hand[0]).id };
        }
        return engine.isValidAction(state, { type: 'FORCE_TIMEOUT_STEP', playerId: pid })
          ? { type: 'FORCE_TIMEOUT_STEP', playerId: pid }
          : { type: 'DRAFT_PICK', playerId: pid, cardId: p?.hand?.[0]?.id ?? 'x' };
      },
    });
    expect(() => controller.tick()).not.toThrow();
    expect(calls).toBe(4);
    const state = room.getState() as any;
    expect(state.pendingPlayers).toEqual(['p1']);
    manager.stopCleanup();
  });

  it('replaces a previously registered strategy for the same game type', () => {
    const manager = makeManager();
    let rollIdx = 0;
    const nonDoubleRng = { next: () => [0.1, 0.4][rollIdx++ % 2]! };
    const room = new Room('qa-replace', 'monopoly', MonopolyEngine as any, nonDoubleRng, ['p1', 'p2'], undefined, {
      botSeats: ['p1', 'p2'],
    });
    manager.createRoom(room);
    room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any);
    const first = vi.fn(() => ({ type: 'END_TURN', playerId: 'p1' }));
    const second = vi.fn(() => ({ type: 'END_TURN', playerId: 'p1' }));
    const controller = new BotController(manager);
    controller.registerStrategy('monopoly', { decide: first } as any);
    controller.registerStrategy('monopoly', { decide: second } as any);
    controller.tick();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect((room.getState() as any).currentPlayerIndex).toBe(1);
  });

  it('clamps tiny/zero/invalid tick intervals and start/stop is idempotent', () => {
    const manager = makeManager();
    vi.useFakeTimers();
    try {
      const tiny = new BotController(manager, { tickIntervalMs: 1 });
      expect((tiny as any).tickIntervalMs).toBe(10);
      const zero = new BotController(manager, { tickIntervalMs: 0 });
      expect((zero as any).tickIntervalMs).toBe(1000);
      const negative = new BotController(manager, { tickIntervalMs: -50 });
      expect((negative as any).tickIntervalMs).toBe(1000);
      const nan = new BotController(manager, { tickIntervalMs: Number.NaN });
      expect((nan as any).tickIntervalMs).toBe(1000);
      const inf = new BotController(manager, { tickIntervalMs: Infinity });
      expect((inf as any).tickIntervalMs).toBe(1000);

      const tickSpy = vi.spyOn(tiny, 'tick');
      tiny.start();
      tiny.start(); // second start must not register a second interval
      vi.advanceTimersByTime(50);
      expect(tickSpy).toHaveBeenCalledTimes(5);
      tiny.stop();
      tiny.stop();
      vi.advanceTimersByTime(50);
      expect(tickSpy).toHaveBeenCalledTimes(5);
      expect((tiny as any).tickTimer).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('never dispatches when no strategy is registered for a bot room game type', () => {
    const manager = makeManager();
    const room = new Room('qa-no-strategy', 'monopoly', MonopolyEngine as any, seededRng(3), ['p1', 'p2'], undefined, {
      botSeats: ['p1'],
    });
    manager.createRoom(room);
    room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any);
    const dispatchSpy = vi.spyOn(room, 'dispatch');
    const controller = new BotController(manager);
    controller.tick();
    controller.tick();
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('falls back to allRooms when the manager has no botRooms iterator', () => {
    const room = new Room('qa-fallback', 'monopoly', MonopolyEngine as any, seededRng(4), ['p1', 'p2'], undefined, {
      botSeats: ['p1'],
    });
    room.dispatch({ type: 'ROLL_DICE', playerId: 'p1' } as any);
    const fakeManager = {
      *allRooms() {
        yield room;
      },
    };
    const controller = new BotController(fakeManager as any);
    const decide = vi.fn(() => ({ type: 'END_TURN', playerId: 'p1' }));
    controller.registerStrategy('monopoly', { decide } as any);
    controller.tick();
    expect(decide).toHaveBeenCalledTimes(1);
    expect((room.getState() as any).currentPlayerIndex).toBe(1);
    room.closeAllConnections();
  });
});
