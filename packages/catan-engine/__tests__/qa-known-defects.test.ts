import { describe, expect, it } from 'vitest';
import { playerId } from '@packages/engine-core';
import { DeterministicRNG } from '@packages/engine-core/test/helpers';
import { CatanEngine, type ICatanAction, type ICatanState } from '../src';

function mainTurnState(): ICatanState {
  const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
  const base = CatanEngine.getInitialState(ids, new DeterministicRNG([0.1, 0.2, 0.3, 0.4]));
  return {
    ...base,
    status: 'IN_PROGRESS',
    turnPhase: 'MAIN_TURN',
    placementStep: 'SETTLEMENT',
    activePlayerId: ids[0]!,
    hasRolled: true,
    players: base.players.map(p => ({
      ...p,
      resources: { WOOD: 10, BRICK: 10, SHEEP: 10, WHEAT: 10, ORE: 10 }
    }))
  };
}

/**
 * KNOWN DEFECT BUG-004 (Medium): Catan reducer indexes plain-object board maps
 * (`board.vertices[vertexId]`, `board.edges[edgeId]`) with user-supplied IDs
 * without an own-property check. Object.prototype keys such as `__proto__`,
 * `constructor`, `toString`, and `hasOwnProperty` resolve to inherited
 * values, pass the `!vertex`/`!edge` existence checks, and then crash with a
 * TypeError when the reducer reads `boardGraph.*[...]!.adjacentVertices`
 * (or, in BUILD_ROAD's network check, `boardGraph.edges[edgeId]!`).
 * Malformed actions must return `{ success: false }`, never throw.
 */
describe('KNOWN DEFECT BUG-004: Catan rejects Object.prototype keys as vertex/edge IDs without throwing', () => {
  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
    'PLACE_INITIAL_SETTLEMENT rejects vertexId %s with a failed result',
    (vertexId) => {
      const ids = [playerId('p1'), playerId('p2'), playerId('p3')];
      const state = CatanEngine.getInitialState(ids, new DeterministicRNG([0.5]));
      const action: ICatanAction = { type: 'PLACE_INITIAL_SETTLEMENT', playerId: ids[0]!, vertexId };
      expect(CatanEngine.isValidAction(state, action)).toBe(true);
      let result: ReturnType<typeof CatanEngine.reduce>;
      expect(() => {
        result = CatanEngine.reduce(state, action, new DeterministicRNG([0.5]));
      }).not.toThrow();
      expect(result!.success).toBe(false);
    }
  );

  it('BUILD_SETTLEMENT rejects prototype-key vertexId with a failed result', () => {
    const state = mainTurnState();
    const action: ICatanAction = {
      type: 'BUILD_SETTLEMENT',
      playerId: state.activePlayerId!,
      vertexId: '__proto__'
    };
    let result: ReturnType<typeof CatanEngine.reduce>;
    expect(() => {
      result = CatanEngine.reduce(state, action, new DeterministicRNG([0.5]));
    }).not.toThrow();
    expect(result!.success).toBe(false);
  });

  it('BUILD_ROAD rejects prototype-key edgeId with a failed result', () => {
    const state = mainTurnState();
    const action: ICatanAction = {
      type: 'BUILD_ROAD',
      playerId: state.activePlayerId!,
      edgeId: '__proto__'
    };
    let result: ReturnType<typeof CatanEngine.reduce>;
    expect(() => {
      result = CatanEngine.reduce(state, action, new DeterministicRNG([0.5]));
    }).not.toThrow();
    expect(result!.success).toBe(false);
  });
});
