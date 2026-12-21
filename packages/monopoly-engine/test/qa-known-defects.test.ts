import { describe, expect, it } from 'vitest';
import { playerId, type IRandomProvider } from '@packages/engine-core';
import { MonopolyEngine } from '../src/MonopolyEngine';
import type { IMonopolyState, MonopolyAction } from '../src/types';

function mulberry32(seed: number): IRandomProvider {
  let state = seed >>> 0;
  return {
    next() {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    }
  };
}

/**
 * KNOWN DEFECT BUG-002 (Medium): `MonopolyEngine.isValidAction` accepts
 * BUY_HOUSE for a fully-owned Railroad or Utility group because it only checks
 * `space.colorGroup` (Railroads/Utilities have a colorGroup label) and never
 * checks `space.housePrice`. `reduce` correctly rejects the same action with
 * `NOT_PURCHASABLE`. Bot/client candidate generation that trusts
 * `isValidAction` therefore wastes turns on actions the reducer rejects.
 */
describe('KNOWN DEFECT BUG-002: Monopoly isValidAction must reject house building on Railroads/Utilities', () => {
  const p1 = playerId('p1');
  const p2 = playerId('p2');

  function stateOwnedByP1(propertyIds: string[]): IMonopolyState {
    const base = MonopolyEngine.getInitialState([p1, p2], mulberry32(1));
    const ownership: Record<string, string> = {};
    for (const id of propertyIds) ownership[id] = p1;
    return { ...base, status: 'IN_PROGRESS', ownership } as IMonopolyState;
  }

  it.each([
    ['reading', ['reading', 'penn_rr', 'bo_rr', 'short_line']],
    ['electric', ['electric', 'water']]
  ] as const)('isValidAction rejects BUY_HOUSE on monopolized group for %s', (propertyId, group) => {
    const state = stateOwnedByP1([...group]);
    const action: MonopolyAction = { type: 'BUY_HOUSE', playerId: p1, propertyId: propertyId as never };
    // Reducer rejects it, so the eligibility guard must reject it too.
    expect(MonopolyEngine.reduce(state, action, mulberry32(2)).success).toBe(false);
    expect(MonopolyEngine.isValidAction(state, action)).toBe(false);
  });
});
