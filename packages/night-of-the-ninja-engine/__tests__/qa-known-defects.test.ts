import { describe, expect, it } from 'vitest';
import { playerId } from '@packages/engine-core';
import { DeterministicRNG } from '@packages/engine-core/test/helpers';
import { NightOfTheNinjaEngine } from '../src';

/**
 * KNOWN DEFECT BUG-003 (Low): `NightOfTheNinjaEngine.isValidAction` has no
 * default branch in its action switch. For an unknown/inherited action type in
 * an IN_PROGRESS game it falls off the end and returns `undefined` despite its
 * `boolean` return contract. Reducer callers using truthiness work, but strict
 * `=== false` callers and type-safe consumers can misbehave.
 */
describe('KNOWN DEFECT BUG-003: isValidAction returns a strict boolean for unknown action types', () => {
  it.each(['TELEPORT', '__proto__', 'constructor'])('returns false for unknown action type %s', (type) => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3'), playerId('p4')];
    const state = NightOfTheNinjaEngine.getInitialState(ids, new DeterministicRNG([0.5]));
    expect(
      NightOfTheNinjaEngine.isValidAction(state, { type, playerId: ids[0]! } as never)
    ).toBe(false);
  });
});

/**
 * KNOWN DEFECT BUG-005 (Low): `resolveCardActionValid` dereferences
 * `action.payload.subType` before verifying that `payload` exists. A
 * RESOLVE_CARD_ACTION without a payload (e.g. a truncated/forged WebSocket
 * message that reaches the engine directly) throws a TypeError from
 * `isValidAction`/`reduce` instead of returning `false`/a failed result.
 */
describe('KNOWN DEFECT BUG-005: RESOLVE_CARD_ACTION without payload is rejected without throwing', () => {
  it('isValidAction returns false instead of throwing', () => {
    const ids = [playerId('p1'), playerId('p2'), playerId('p3'), playerId('p4')];
    const base = NightOfTheNinjaEngine.getInitialState(ids, new DeterministicRNG([0.5]));
    const state = {
      ...base,
      phase: 'NIGHT_RESOLVE',
      nightStep: 'SPY',
      pendingPlayers: [],
      activePlayerId: ids[0]!,
      currentResolution: {
        kind: 'SELECT_TARGET',
        card: base.players[0]!.hand[0]!,
        actorId: ids[0]!
      }
    } as typeof base;
    const malformed = { type: 'RESOLVE_CARD_ACTION', playerId: ids[0]! } as never;
    expect(() => NightOfTheNinjaEngine.isValidAction(state, malformed)).not.toThrow();
    expect(NightOfTheNinjaEngine.isValidAction(state, malformed)).toBe(false);
    expect(() =>
      NightOfTheNinjaEngine.reduce(state, malformed, new DeterministicRNG([0.5]))
    ).not.toThrow();
  });
});
