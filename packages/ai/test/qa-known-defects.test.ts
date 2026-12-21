import { describe, expect, it } from 'vitest';
import { CatanBot } from '../src/CatanBot';
import { CatanEngine } from '@packages/catan-engine';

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

/**
 * KNOWN DEFECT BUG-009 (Medium): CatanBot's MAIN_TURN candidate ladder never
 * proposes BUILD_ROAD (nor plays ROAD_BUILDING / YEAR_OF_PLENTY / MONOPOLY).
 *
 * Consequence: bots can only ever place the two initial settlements and their
 * two free initial roads. They can upgrade those settlements to cities, buy
 * dev cards and rob, but can never expand to a third settlement (no own road
 * ever reaches a legal new vertex), and in sustained all-bot games they loop
 * rolling / bank-trading / ending turns forever instead of reaching 10 VP when
 * the 5 Victory Point dev cards do not happen to align.
 */
describe('KNOWN DEFECT BUG-009: CatanBot never builds roads in MAIN_TURN', () => {
  it('chooses BUILD_ROAD when holding wood+brick and a legal connected edge exists', () => {
    const rng = seededRng(12345);
    let state: any = CatanEngine.getInitialState(['p1', 'p2', 'p3'] as any, rng);
    const bot = new CatanBot();
    // Complete initial placement using the bot so p1 owns settlements/roads,
    // then move to p1's MAIN_TURN with exactly wood=1, brick=1.
    let guard = 0;
    while (state.turnPhase !== 'MAIN_TURN' && guard++ < 50) {
      const action = bot.decide(state, state.activePlayerId, CatanEngine as any);
      const res = CatanEngine.reduce(state, action, rng);
      if (!res.success) throw new Error(`initial placement failed: ${action.type} -> ${res.error}`);
      state = res.data.nextState;
    }
    expect(state.turnPhase).toBe('MAIN_TURN');
    const activeId = state.activePlayerId as string;
    state = {
      ...state,
      hasRolled: true,
      playedDevCardThisTurn: false,
      activeTrade: null,
      players: state.players.map((p: any) =>
        p.id === activeId
          ? { ...p, resources: { WOOD: 1, BRICK: 1, SHEEP: 0, WHEAT: 0, ORE: 0 } }
          : p
      ),
    };
    // Verify at least one legal BUILD_ROAD exists for the active player.
    let legalEdge: string | null = null;
    for (const edgeId of Object.keys(state.board.edges)) {
      const probe = CatanEngine.reduce(state, { type: 'BUILD_ROAD', playerId: activeId, edgeId } as any, seededRng(1));
      if (probe.success) {
        legalEdge = edgeId;
        break;
      }
    }
    expect(legalEdge).toBeTruthy();

    const decision = bot.decide(state, activeId, CatanEngine as any);
    expect(decision.type).toBe('BUILD_ROAD');
  });

  it('completes an all-bot Catan game instead of stalling at 8/7/4 VP for 4000 actions', () => {
    const rng = seededRng(12345);
    let state: any = CatanEngine.getInitialState(['p1', 'p2', 'p3'] as any, rng);
    const bot = new CatanBot();
    let actions = 0;
    while (state.status !== 'FINISHED' && actions < 4000) {
      const pendingDiscard = state.turnPhase === 'DISCARD_PHASE' ? Object.keys(state.pendingDiscards)[0] : null;
      const actor = pendingDiscard ?? state.activePlayerId;
      const action = bot.decide(state, actor, CatanEngine as any);
      const res = CatanEngine.reduce(state, action, rng);
      if (!res.success) throw new Error(`${action.type} rejected: ${res.error}`);
      state = res.data.nextState;
      actions++;
    }
    expect(state.status).toBe('FINISHED');
    expect(state.winner).toBeTruthy();
  }, 20000);
});
