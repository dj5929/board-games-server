import { describe, it, expect } from 'vitest';
import { playerId } from '@packages/engine-core';
import { DeterministicRNG } from '../../engine-core/test/helpers';
import {
  ALL_HOUSE_CARDS,
  ALL_NINJA_CARDS,
  buildHouseDeckForPlayerCount,
  buildInitialHonorTokens,
  NightOfTheNinjaEngine
} from '../src';

describe('Night of the Ninja — Setup & Deck Manifest', () => {
  it('defines exactly 33 unique Ninja cards matching the core manifest', () => {
    expect(ALL_NINJA_CARDS).toHaveLength(33);
    const ids = new Set(ALL_NINJA_CARDS.map(c => c.id));
    expect(ids.size).toBe(33);

    expect(ALL_NINJA_CARDS.filter(c => c.category === 'SPY')).toHaveLength(6);
    expect(ALL_NINJA_CARDS.filter(c => c.category === 'MYSTIC')).toHaveLength(6);
    expect(ALL_NINJA_CARDS.filter(c => c.category === 'TRICKSTER')).toHaveLength(6);
    expect(ALL_NINJA_CARDS.filter(c => c.category === 'BLIND_ASSASSIN')).toHaveLength(6);
    expect(ALL_NINJA_CARDS.filter(c => c.category === 'SHINOBI')).toHaveLength(6);
    expect(ALL_NINJA_CARDS.filter(c => c.specialKind === 'MIRROR_MONK')).toHaveLength(1);
    expect(ALL_NINJA_CARDS.filter(c => c.specialKind === 'MARTYR')).toHaveLength(1);
    expect(ALL_NINJA_CARDS.filter(c => c.specialKind === 'MASTERMIND')).toHaveLength(1);
  });

  it('defines 11 House cards and builds exact subsets for 4 to 11 players', () => {
    expect(ALL_HOUSE_CARDS).toHaveLength(11);
    expect(() => buildHouseDeckForPlayerCount(3)).toThrow();
    expect(() => buildHouseDeckForPlayerCount(12)).toThrow();

    for (let n = 4; n <= 11; n++) {
      const deck = buildHouseDeckForPlayerCount(n);
      expect(deck).toHaveLength(n);
      const lotus = deck.filter(c => c.house === 'LOTUS');
      const crane = deck.filter(c => c.house === 'CRANE');
      const ronin = deck.filter(c => c.house === 'RONIN');
      expect(lotus).toHaveLength(Math.floor(n / 2));
      expect(crane).toHaveLength(Math.floor(n / 2));
      expect(ronin).toHaveLength(n % 2);
    }
  });

  it('builds 35 initial Honor tokens weighted 15x2, 12x3, 8x4', () => {
    const tokens = buildInitialHonorTokens(new DeterministicRNG([0.1, 0.7, 0.4]));
    expect(tokens).toHaveLength(35);
    expect(tokens.filter(t => t === 2)).toHaveLength(15);
    expect(tokens.filter(t => t === 3)).toHaveLength(12);
    expect(tokens.filter(t => t === 4)).toHaveLength(8);
  });

  it('initializes state in DRAFT_PASS_1 with 1 House and 3 Ninja cards per player', () => {
    const ids = ['p1', 'p2', 'p3', 'p4', 'p5'].map(playerId);
    const state = NightOfTheNinjaEngine.getInitialState(ids, new DeterministicRNG([0.2, 0.5, 0.8]));

    expect(state.status).toBe('IN_PROGRESS');
    expect(state.roundNumber).toBe(1);
    expect(state.phase).toBe('DRAFT_PASS_1');
    expect(state.pendingPlayers).toEqual(ids);
    expect(state.activePlayerId).toBeNull();
    expect(state.players).toHaveLength(5);

    const dealtNinjaIds = new Set<string>();
    const dealtHouseIds = new Set<string>();
    for (const p of state.players) {
      expect(p.isAlive).toBe(true);
      expect(p.knowsOwnHouse).toBe(true);
      expect(p.houseRevealed).toBe(false);
      expect(p.houseCard).not.toBeNull();
      dealtHouseIds.add(p.houseCard!.id);
      expect(p.hand).toHaveLength(3);
      expect(p.handCount).toBe(3);
      for (const c of p.hand) dealtNinjaIds.add(c.id);
    }
    expect(dealtHouseIds.size).toBe(5);
    expect(dealtNinjaIds.size).toBe(15);
  });
});
