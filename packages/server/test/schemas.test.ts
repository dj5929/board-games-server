import { describe, it, expect } from 'vitest';
import { monopolyActionSchema, catanActionSchema, scotlandYardActionSchema, nightOfTheNinjaActionSchema, actionSchemaByGame } from '../src/schemas';

const base = { playerId: 'p1' };

describe('monopolyActionSchema', () => {
  it('parses every supported monopoly action', () => {
    const validActions = [
      { type: 'ROLL_DICE' },
      { type: 'END_TURN' },
      { type: 'FORCE_END_TURN' },
      { type: 'BUY_PROPERTY' },
      { type: 'PAY_JAIL_FINE' },
      { type: 'USE_JAIL_CARD' },
      { type: 'PAY_DEBT' },
      { type: 'DECLARE_BANKRUPTCY' },
      { type: 'RESTART_GAME' },
      { type: 'MORTGAGE_PROPERTY', propertyId: 'boardwalk' },
      { type: 'UNMORTGAGE_PROPERTY', propertyId: 'boardwalk' },
      { type: 'BUY_HOUSE', propertyId: 'boardwalk' },
      { type: 'SELL_HOUSE', propertyId: 'boardwalk' },
      { type: 'ACCEPT_TRADE' },
      { type: 'REJECT_TRADE' },
      { type: 'CANCEL_TRADE' },
      { type: 'PROPOSE_TRADE', toPlayerId: 'p2', offeredProperties: [], requestedProperties: [], offeredMoney: 100, requestedMoney: 50 },
    ];

    for (const action of validActions) {
      const parsed = monopolyActionSchema.parse({ ...base, ...action });
      expect(parsed.type).toBe(action.type);
      expect(parsed.playerId).toBe('p1');
    }
  });

  it('rejects missing required trade fields', () => {
    expect(() => monopolyActionSchema.parse({ type: 'PROPOSE_TRADE', playerId: 'p1' })).toThrow();
    expect(() => monopolyActionSchema.parse({ type: 'MORTGAGE_PROPERTY', playerId: 'p1' })).toThrow();
  });

  it('rejects non-integer / negative trade money (LOW-1)', () => {
    expect(() => monopolyActionSchema.parse({
      type: 'PROPOSE_TRADE', playerId: 'p1', toPlayerId: 'p2',
      offeredProperties: [], requestedProperties: [], offeredMoney: 1.5, requestedMoney: 0
    })).toThrow();
    expect(() => monopolyActionSchema.parse({
      type: 'PROPOSE_TRADE', playerId: 'p1', toPlayerId: 'p2',
      offeredProperties: [], requestedProperties: [], offeredMoney: -1, requestedMoney: 0
    })).toThrow();
  });

  it('rejects actions from other games', () => {
    expect(() => monopolyActionSchema.parse({ ...base, type: 'MOVE', payload: { targetNode: 5, ticketType: 'taxi' } })).toThrow();
    expect(() => monopolyActionSchema.parse({ ...base, type: 'BUILD_ROAD', edgeId: 'e1' })).toThrow();
  });

  it('rejects empty, blank, or oversized string IDs', () => {
    expect(() => monopolyActionSchema.parse({ playerId: '', type: 'ROLL_DICE' })).toThrow();
    expect(() => monopolyActionSchema.parse({ playerId: '   ', type: 'ROLL_DICE' })).toThrow();
    expect(() => monopolyActionSchema.parse({ ...base, type: 'MORTGAGE_PROPERTY', propertyId: '' })).toThrow();
    expect(() => monopolyActionSchema.parse({ ...base, type: 'MORTGAGE_PROPERTY', propertyId: 'x'.repeat(65) })).toThrow();
    expect(() => catanActionSchema.parse({ ...base, type: 'BUILD_SETTLEMENT', vertexId: ' ' })).toThrow();
  });
});

describe('catanActionSchema', () => {
  it('parses every supported catan action', () => {
    const validActions = [
      { type: 'ROLL_DICE' },
      { type: 'END_TURN' },
      { type: 'FORCE_END_TURN' },
      { type: 'BUILD_SETTLEMENT', vertexId: 'v1' },
      { type: 'BUILD_ROAD', edgeId: 'e1' },
      { type: 'UPGRADE_CITY', vertexId: 'v1' },
      { type: 'PLACE_INITIAL_SETTLEMENT', vertexId: 'v1' },
      { type: 'PLACE_INITIAL_ROAD', edgeId: 'e1' },
      { type: 'DISCARD_RESOURCES', resources: { WOOD: 1 } },
      { type: 'MOVE_ROBBER', hexId: 'h1' },
      { type: 'MOVE_ROBBER', hexId: 'h1', targetPlayerId: 'p2' },
      { type: 'BUY_DEV_CARD' },
      { type: 'PLAY_KNIGHT', hexId: 'h1' },
      { type: 'PLAY_YEAR_OF_PLENTY', resource1: 'WOOD', resource2: 'BRICK' },
      { type: 'PLAY_MONOPOLY', resource: 'WOOD' },
      { type: 'PLAY_ROAD_BUILDING', edgeId1: 'e1' },
      { type: 'PLAY_ROAD_BUILDING', edgeId1: 'e1', edgeId2: 'e2' },
      { type: 'TRADE_BANK', offerResource: 'WOOD', requestResource: 'BRICK', amount: 2 },
      { type: 'PROPOSE_TRADE', toPlayerId: 'p2', offer: { WOOD: 1 }, request: { BRICK: 1 } },
      { type: 'ACCEPT_TRADE' },
      { type: 'REJECT_TRADE' },
      { type: 'CANCEL_TRADE' },
      { type: 'RESTART_GAME' },
    ];

    for (const action of validActions) {
      const parsed = catanActionSchema.parse({ ...base, ...action });
      expect(parsed.type).toBe(action.type);
      expect(parsed.playerId).toBe('p1');
    }
  });

  it('rejects negative DISCARD_RESOURCES values (LOW-1)', () => {
    expect(() => catanActionSchema.parse({ ...base, type: 'DISCARD_RESOURCES', resources: { WOOD: -1 } })).toThrow();
  });

  it('rejects float / non-positive TRADE_BANK amounts (LOW-1)', () => {
    expect(() => catanActionSchema.parse({ ...base, type: 'TRADE_BANK', offerResource: 'WOOD', requestResource: 'BRICK', amount: 1.5 })).toThrow();
    expect(() => catanActionSchema.parse({ ...base, type: 'TRADE_BANK', offerResource: 'WOOD', requestResource: 'BRICK', amount: 0 })).toThrow();
    expect(() => catanActionSchema.parse({ ...base, type: 'TRADE_BANK', offerResource: 'WOOD', requestResource: 'BRICK', amount: -2 })).toThrow();
  });

  it('rejects invalid resource names across catan resource actions', () => {
    expect(() => catanActionSchema.parse({ ...base, type: 'PLAY_YEAR_OF_PLENTY', resource1: 'DESERT', resource2: 'WOOD' })).toThrow();
    expect(() => catanActionSchema.parse({ ...base, type: 'PLAY_MONOPOLY', resource: 'GOLD' })).toThrow();
    expect(() => catanActionSchema.parse({ ...base, type: 'TRADE_BANK', offerResource: 'FOO', requestResource: 'WOOD', amount: 1 })).toThrow();
    expect(() => catanActionSchema.parse({ ...base, type: 'DISCARD_RESOURCES', resources: { FOO: 2 } })).toThrow();
    expect(() => catanActionSchema.parse({ ...base, type: 'PROPOSE_TRADE', toPlayerId: 'p2', offer: { FOO: 1 }, request: { WOOD: 1 } })).toThrow();
  });

  it('rejects actions from other games', () => {
    expect(() => catanActionSchema.parse({ ...base, type: 'MOVE', payload: { targetNode: 5, ticketType: 'taxi' } })).toThrow();
    expect(() => catanActionSchema.parse({ ...base, type: 'ROLL_DICE' })).not.toThrow();
  });
});

describe('scotlandYardActionSchema', () => {
  it('parses valid moves', () => {
    const parsed = scotlandYardActionSchema.parse({ ...base, type: 'MOVE', payload: { targetNode: 5, ticketType: 'taxi' } });
    expect(parsed.type).toBe('MOVE');
  });

  it('parses valid double moves', () => {
    const parsed = scotlandYardActionSchema.parse({
      ...base, type: 'DOUBLE_MOVE',
      payload: { move1: { targetNode: 5, ticketType: 'taxi' }, move2: { targetNode: 7, ticketType: 'bus' } }
    });
    expect(parsed.type).toBe('DOUBLE_MOVE');
  });

  it('parses a valid skip turn action', () => {
    const parsed = scotlandYardActionSchema.parse({ ...base, type: 'SKIP_TURN' });
    expect(parsed.type).toBe('SKIP_TURN');
  });

  it('parses a valid restart game action', () => {
    const parsed = scotlandYardActionSchema.parse({ ...base, type: 'RESTART_GAME' });
    expect(parsed.type).toBe('RESTART_GAME');
  });

  it('rejects malformed payloads', () => {
    expect(() => scotlandYardActionSchema.parse({ ...base, type: 'MOVE', payload: { targetNode: 5 } })).toThrow();
    expect(() => scotlandYardActionSchema.parse({ ...base, type: 'MOVE' })).toThrow();
    expect(() => scotlandYardActionSchema.parse({ ...base, type: 'MOVE', payload: { targetNode: 5, ticketType: 'toString' } })).toThrow();
    expect(() => scotlandYardActionSchema.parse({ ...base, type: 'MOVE', payload: { targetNode: -1, ticketType: 'taxi' } })).toThrow();
  });

  it('rejects actions from other games', () => {
    expect(() => scotlandYardActionSchema.parse({ ...base, type: 'ROLL_DICE' })).toThrow();
  });
});

describe('nightOfTheNinjaActionSchema', () => {
  it('parses every supported night-of-the-ninja action and resolve payload', () => {
    const validActions = [
      { type: 'DRAFT_PICK', cardId: 'spy-1' },
      { type: 'DECLARE_NIGHT_CARDS', cardIds: ['spy-1', 'spy-2'] },
      { type: 'DECLARE_NIGHT_CARDS', cardIds: [] },
      { type: 'PLAY_REACT', cardId: 'react-mirror-monk' },
      { type: 'PASS_REACT' },
      { type: 'NEXT_ROUND' },
      { type: 'FORCE_TIMEOUT_STEP' },
      { type: 'RESTART_GAME' },
      { type: 'RESOLVE_CARD_ACTION', payload: { subType: 'SELECT_TARGET', targetId: 'p2' } },
      { type: 'RESOLVE_CARD_ACTION', payload: { subType: 'MYSTIC_PICK', targetId: 'p2' } },
      { type: 'RESOLVE_CARD_ACTION', payload: { subType: 'MYSTIC_PICK', targetId: 'p2', cardIndex: 1 } },
      { type: 'RESOLVE_CARD_ACTION', payload: { subType: 'SHAPESHIFTER_PICK', targetAId: 'p2', targetBId: 'p3' } },
      { type: 'RESOLVE_CARD_ACTION', payload: { subType: 'SHAPESHIFTER_DECIDE', swap: true } },
      { type: 'RESOLVE_CARD_ACTION', payload: { subType: 'GRAVE_DIGGER_PICK', cardId: 'spy-3', playImmediately: false } },
      { type: 'RESOLVE_CARD_ACTION', payload: { subType: 'TROUBLEMAKER_DECIDE', reveal: true } },
      { type: 'RESOLVE_CARD_ACTION', payload: { subType: 'SPIRIT_MERCHANT_PICK', targetId: 'p2', mode: 'HOUSE' } },
      { type: 'RESOLVE_CARD_ACTION', payload: { subType: 'SPIRIT_MERCHANT_PICK', targetId: 'p2', mode: 'HONOR_TOKEN', tokenIndex: 0 } },
      { type: 'RESOLVE_CARD_ACTION', payload: { subType: 'SPIRIT_MERCHANT_DECIDE', swap: true, actorTokenIndex: 0 } },
      { type: 'RESOLVE_CARD_ACTION', payload: { subType: 'THIEF_STEAL', targetId: 'p2', tokenIndex: 0 } },
      { type: 'RESOLVE_CARD_ACTION', payload: { subType: 'SHINOBI_DECIDE', kill: true } },
    ];

    for (const action of validActions) {
      const parsed = nightOfTheNinjaActionSchema.parse({ ...base, ...action });
      expect(parsed.type).toBe(action.type);
      expect(parsed.playerId).toBe('p1');
    }
  });

  it('rejects malformed payloads and invalid indices', () => {
    expect(() => nightOfTheNinjaActionSchema.parse({ ...base, type: 'DRAFT_PICK' })).toThrow();
    expect(() => nightOfTheNinjaActionSchema.parse({ ...base, type: 'DRAFT_PICK', cardId: '' })).toThrow();
    expect(() => nightOfTheNinjaActionSchema.parse({ ...base, type: 'RESOLVE_CARD_ACTION', payload: { subType: 'MYSTIC_PICK', targetId: 'p2', cardIndex: -1 } })).toThrow();
    expect(() => nightOfTheNinjaActionSchema.parse({ ...base, type: 'RESOLVE_CARD_ACTION', payload: { subType: 'THIEF_STEAL', targetId: 'p2', tokenIndex: 1.5 } })).toThrow();
    expect(() => nightOfTheNinjaActionSchema.parse({ ...base, type: 'RESOLVE_CARD_ACTION', payload: { subType: 'SHINOBI_DECIDE', kill: 'yes' } })).toThrow();
    expect(() => nightOfTheNinjaActionSchema.parse({ ...base, type: 'RESOLVE_CARD_ACTION', payload: { subType: 'UNKNOWN' } })).toThrow();
    expect(() => nightOfTheNinjaActionSchema.parse({ ...base, type: 'ROLL_DICE' })).toThrow();
  });
});

describe('actionSchemaByGame', () => {
  it('maps every game type to its own schema', () => {
    expect(actionSchemaByGame.monopoly).toBe(monopolyActionSchema);
    expect(actionSchemaByGame.catan).toBe(catanActionSchema);
    expect(actionSchemaByGame['scotland-yard']).toBe(scotlandYardActionSchema);
    expect(actionSchemaByGame['night-of-the-ninja']).toBe(nightOfTheNinjaActionSchema);
  });
});
