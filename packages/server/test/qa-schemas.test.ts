import { describe, expect, it } from 'vitest';
import {
  monopolyActionSchema,
  catanActionSchema,
  scotlandYardActionSchema,
  nightOfTheNinjaActionSchema,
  actionSchemaByGame,
} from '../src/schemas';

describe('QA: action schema registry', () => {
  it('maps exactly the four supported game types', () => {
    expect(Object.keys(actionSchemaByGame).sort()).toEqual([
      'catan',
      'monopoly',
      'night-of-the-ninja',
      'scotland-yard',
    ]);
    expect(actionSchemaByGame.monopoly).toBe(monopolyActionSchema);
    expect(actionSchemaByGame.catan).toBe(catanActionSchema);
    expect(actionSchemaByGame['scotland-yard']).toBe(scotlandYardActionSchema);
    expect(actionSchemaByGame['night-of-the-ninja']).toBe(nightOfTheNinjaActionSchema);
  });
});

describe('QA: shared playerId schema boundaries', () => {
  const validMonopolyTypes = ['ROLL_DICE', 'END_TURN', 'RESTART_GAME'];
  it('accepts 1..64 character non-blank ids and rejects blank/too long/non-string ids on every schema', () => {
    for (const type of validMonopolyTypes) {
      expect(monopolyActionSchema.safeParse({ type, playerId: 'a' }).success).toBe(true);
      expect(monopolyActionSchema.safeParse({ type, playerId: 'a'.repeat(64) }).success).toBe(true);
      expect(monopolyActionSchema.safeParse({ type, playerId: 'a'.repeat(65) }).success).toBe(false);
      expect(monopolyActionSchema.safeParse({ type, playerId: '' }).success).toBe(false);
      expect(monopolyActionSchema.safeParse({ type, playerId: '   ' }).success).toBe(false);
      expect(monopolyActionSchema.safeParse({ type, playerId: '\t\n ' }).success).toBe(false);
      expect(monopolyActionSchema.safeParse({ type, playerId: 123 }).success).toBe(false);
      expect(monopolyActionSchema.safeParse({ type, playerId: null }).success).toBe(false);
      expect(monopolyActionSchema.safeParse({ type }).success).toBe(false);
    }
    expect(catanActionSchema.safeParse({ type: 'ROLL_DICE', playerId: '  ' }).success).toBe(false);
    expect(scotlandYardActionSchema.safeParse({ type: 'SKIP_TURN', playerId: '  ' }).success).toBe(false);
    expect(nightOfTheNinjaActionSchema.safeParse({ type: 'NEXT_ROUND', playerId: '  ' }).success).toBe(false);
  });
});

describe('QA: Monopoly schema', () => {
  it('accepts every supported action shape', () => {
    const actions = [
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
      {
        type: 'PROPOSE_TRADE',
        toPlayerId: 'p2',
        offeredProperties: ['boardwalk'],
        requestedProperties: ['mediterranean_avenue'],
        offeredMoney: 0,
        requestedMoney: 1000000,
      },
    ];
    for (const action of actions) {
      expect(monopolyActionSchema.safeParse({ playerId: 'p1', ...action }).success).toBe(true);
    }
  });

  it('rejects malformed trade/property payloads and prototype keys', () => {
    const invalid = [
      { type: 'NOT_AN_ACTION', playerId: 'p1' },
      { type: '__proto__', playerId: 'p1' },
      { type: 'constructor', playerId: 'p1' },
      { type: 'BUY_HOUSE', playerId: 'p1' },
      { type: 'BUY_HOUSE', playerId: 'p1', propertyId: '   ' },
      { type: 'PROPOSE_TRADE', playerId: 'p1', toPlayerId: 'p2', offeredProperties: [], requestedProperties: [], offeredMoney: -1, requestedMoney: 0 },
      { type: 'PROPOSE_TRADE', playerId: 'p1', toPlayerId: 'p2', offeredProperties: [], requestedProperties: [], offeredMoney: 1.5, requestedMoney: 0 },
      { type: 'PROPOSE_TRADE', playerId: 'p1', toPlayerId: 'p2', offeredProperties: ['  '], requestedProperties: [], offeredMoney: 0, requestedMoney: 0 },
      { type: 'PROPOSE_TRADE', playerId: 'p1', toPlayerId: 'p2', offeredProperties: [], requestedProperties: [], offeredMoney: Infinity, requestedMoney: 0 },
      { type: 'PROPOSE_TRADE', playerId: 'p1', toPlayerId: 'p2', offeredProperties: [], requestedProperties: [], offeredMoney: 0 },
      { type: 'PROPOSE_TRADE', playerId: 'p1', toPlayerId: '', offeredProperties: [], requestedProperties: [], offeredMoney: 0, requestedMoney: 0 },
    ];
    for (const action of invalid) {
      expect(monopolyActionSchema.safeParse(action).success).toBe(false);
    }
  });
});

describe('QA: Catan schema', () => {
  it('accepts every supported action shape including resource maps', () => {
    const actions = [
      { type: 'BUILD_SETTLEMENT', vertexId: 'v1' },
      { type: 'BUILD_ROAD', edgeId: 'e1' },
      { type: 'UPGRADE_CITY', vertexId: 'v1' },
      { type: 'PLACE_INITIAL_SETTLEMENT', vertexId: 'v1' },
      { type: 'PLACE_INITIAL_ROAD', edgeId: 'e1' },
      { type: 'DISCARD_RESOURCES', resources: { WOOD: 1, BRICK: 2 } },
      { type: 'MOVE_ROBBER', hexId: 'h1' },
      { type: 'MOVE_ROBBER', hexId: 'h1', targetPlayerId: 'p2' },
      { type: 'BUY_DEV_CARD' },
      { type: 'PLAY_KNIGHT', hexId: 'h1', targetPlayerId: 'p2' },
      { type: 'PLAY_YEAR_OF_PLENTY', resource1: 'WOOD', resource2: 'ORE' },
      { type: 'PLAY_MONOPOLY', resource: 'SHEEP' },
      { type: 'PLAY_ROAD_BUILDING', edgeId1: 'e1' },
      { type: 'PLAY_ROAD_BUILDING', edgeId1: 'e1', edgeId2: 'e2' },
      { type: 'TRADE_BANK', offerResource: 'WOOD', requestResource: 'ORE', amount: 4 },
      { type: 'PROPOSE_TRADE', toPlayerId: 'p2', offer: { WOOD: 1 }, request: { ORE: 1 } },
      { type: 'ACCEPT_TRADE' },
      { type: 'REJECT_TRADE' },
      { type: 'CANCEL_TRADE' },
      { type: 'ROLL_DICE' },
      { type: 'END_TURN' },
      { type: 'FORCE_END_TURN' },
      { type: 'RESTART_GAME' },
    ];
    for (const action of actions) {
      expect(catanActionSchema.safeParse({ playerId: 'p1', ...action }).success).toBe(true);
    }
  });

  it('rejects invalid resources, negative/float counts, bad amounts and malformed ids', () => {
    const invalid = [
      { type: 'DISCARD_RESOURCES', playerId: 'p1', resources: { WOOD: -1 } },
      { type: 'DISCARD_RESOURCES', playerId: 'p1', resources: { WOOD: 1.5 } },
      { type: 'DISCARD_RESOURCES', playerId: 'p1', resources: { GOLD: 1 } },
      { type: 'DISCARD_RESOURCES', playerId: 'p1' },
      { type: 'TRADE_BANK', playerId: 'p1', offerResource: 'WOOD', requestResource: 'ORE', amount: 0 },
      { type: 'TRADE_BANK', playerId: 'p1', offerResource: 'WOOD', requestResource: 'ORE', amount: -2 },
      { type: 'TRADE_BANK', playerId: 'p1', offerResource: 'WOOD', requestResource: 'ORE', amount: 2.5 },
      { type: 'PLAY_MONOPOLY', playerId: 'p1', resource: 'DESERT' },
      { type: 'PLAY_YEAR_OF_PLENTY', playerId: 'p1', resource1: 'GOLD', resource2: 'WOOD' },
      { type: 'BUILD_SETTLEMENT', playerId: 'p1', vertexId: '   ' },
      { type: 'MOVE_ROBBER', playerId: 'p1', hexId: '' },
      { type: 'MOVE_ROBBER', playerId: 'p1', hexId: 'h1', targetPlayerId: '' },
      { type: 'UNKNOWN', playerId: 'p1' },
      { type: 'PLAY_ROAD_BUILDING', playerId: 'p1' },
      { type: 'PROPOSE_TRADE', playerId: 'p1', toPlayerId: 'p2', offer: { WOOD: -1 }, request: {} },
    ];
    for (const action of invalid) {
      expect(catanActionSchema.safeParse(action).success).toBe(false);
    }
  });
});

describe('QA: Scotland Yard schema', () => {
  it('accepts move/double move/skip/restart payloads', () => {
    const actions = [
      { type: 'MOVE', payload: { targetNode: 1, ticketType: 'taxi' } },
      { type: 'MOVE', payload: { targetNode: 199, ticketType: 'bus' } },
      { type: 'MOVE', payload: { targetNode: 50, ticketType: 'underground' } },
      { type: 'MOVE', payload: { targetNode: 75, ticketType: 'secret' } },
      {
        type: 'DOUBLE_MOVE',
        payload: {
          move1: { targetNode: 2, ticketType: 'taxi' },
          move2: { targetNode: 3, ticketType: 'taxi' },
        },
      },
      { type: 'SKIP_TURN' },
      { type: 'RESTART_GAME' },
    ];
    for (const action of actions) {
      expect(scotlandYardActionSchema.safeParse({ playerId: 'p1', ...action }).success).toBe(true);
    }
  });

  it('rejects non-positive/float/non-numeric nodes, unknown tickets and missing payloads', () => {
    const invalid = [
      { type: 'MOVE', payload: { targetNode: 0, ticketType: 'taxi' } },
      { type: 'MOVE', payload: { targetNode: -5, ticketType: 'taxi' } },
      { type: 'MOVE', payload: { targetNode: 1.5, ticketType: 'taxi' } },
      { type: 'MOVE', payload: { targetNode: '1', ticketType: 'taxi' } },
      { type: 'MOVE', payload: { targetNode: 1, ticketType: 'boat' } },
      { type: 'MOVE', payload: { targetNode: 1 } },
      { type: 'MOVE' },
      { type: 'DOUBLE_MOVE', payload: { move1: { targetNode: 1, ticketType: 'taxi' } } },
      { type: 'DOUBLE_MOVE', payload: { move1: { targetNode: 1, ticketType: 'taxi' }, move2: { targetNode: 0, ticketType: 'taxi' } } },
      { type: 'DOUBLE_MOVE' },
      { type: 'TELEPORT' },
    ];
    for (const action of invalid) {
      expect(scotlandYardActionSchema.safeParse({ playerId: 'p1', ...action }).success).toBe(false);
    }
  });
});

describe('QA: Night of the Ninja schema', () => {
  it('accepts every action and resolution payload subtype', () => {
    const payloads = [
      { subType: 'SELECT_TARGET', targetId: 'p2' },
      { subType: 'MYSTIC_PICK', targetId: 'p2' },
      { subType: 'MYSTIC_PICK', targetId: 'p2', cardIndex: 0 },
      { subType: 'SHAPESHIFTER_PICK', targetAId: 'p2', targetBId: 'p3' },
      { subType: 'SHAPESHIFTER_DECIDE', swap: true },
      { subType: 'GRAVE_DIGGER_PICK', cardId: 'card-1', playImmediately: false },
      { subType: 'TROUBLEMAKER_DECIDE', reveal: false },
      { subType: 'SPIRIT_MERCHANT_PICK', targetId: 'p2', mode: 'HOUSE' },
      { subType: 'SPIRIT_MERCHANT_PICK', targetId: 'p2', mode: 'HONOR_TOKEN', tokenIndex: 0 },
      { subType: 'SPIRIT_MERCHANT_DECIDE', swap: true },
      { subType: 'SPIRIT_MERCHANT_DECIDE', swap: false, actorTokenIndex: 2 },
      { subType: 'THIEF_STEAL', targetId: 'p2', tokenIndex: 0 },
      { subType: 'SHINOBI_DECIDE', kill: false },
    ];
    for (const payload of payloads) {
      expect(
        nightOfTheNinjaActionSchema.safeParse({ playerId: 'p1', type: 'RESOLVE_CARD_ACTION', payload }).success
      ).toBe(true);
    }
    const others = [
      { type: 'DRAFT_PICK', cardId: 'c1' },
      { type: 'DECLARE_NIGHT_CARDS', cardIds: [] },
      { type: 'DECLARE_NIGHT_CARDS', cardIds: Array.from({ length: 33 }, (_, i) => `c${i}`) },
      { type: 'PLAY_REACT', cardId: 'c1' },
      { type: 'PASS_REACT' },
      { type: 'NEXT_ROUND' },
      { type: 'FORCE_TIMEOUT_STEP' },
      { type: 'RESTART_GAME' },
    ];
    for (const action of others) {
      expect(nightOfTheNinjaActionSchema.safeParse({ playerId: 'p1', ...action }).success).toBe(true);
    }
  });

  it('rejects missing/unknown payload subtypes, oversized card lists and invalid fields', () => {
    const invalid = [
      { type: 'RESOLVE_CARD_ACTION', playerId: 'p1' },
      { type: 'RESOLVE_CARD_ACTION', playerId: 'p1', payload: {} },
      { type: 'RESOLVE_CARD_ACTION', playerId: 'p1', payload: { subType: 'TELEPORT', targetId: 'p2' } },
      { type: 'RESOLVE_CARD_ACTION', playerId: 'p1', payload: { subType: 'SELECT_TARGET' } },
      { type: 'RESOLVE_CARD_ACTION', playerId: 'p1', payload: { subType: 'SELECT_TARGET', targetId: '  ' } },
      { type: 'RESOLVE_CARD_ACTION', playerId: 'p1', payload: { subType: 'MYSTIC_PICK', targetId: 'p2', cardIndex: -1 } },
      { type: 'RESOLVE_CARD_ACTION', playerId: 'p1', payload: { subType: 'MYSTIC_PICK', targetId: 'p2', cardIndex: 1.2 } },
      { type: 'RESOLVE_CARD_ACTION', playerId: 'p1', payload: { subType: 'SHAPESHIFTER_DECIDE', swap: 'yes' } },
      { type: 'RESOLVE_CARD_ACTION', playerId: 'p1', payload: { subType: 'GRAVE_DIGGER_PICK', cardId: 'c1' } },
      { type: 'RESOLVE_CARD_ACTION', playerId: 'p1', payload: { subType: 'SPIRIT_MERCHANT_PICK', targetId: 'p2', mode: 'CARD' } },
      { type: 'RESOLVE_CARD_ACTION', playerId: 'p1', payload: { subType: 'THIEF_STEAL', targetId: 'p2', tokenIndex: -1 } },
      { type: 'RESOLVE_CARD_ACTION', playerId: 'p1', payload: { subType: 'SHINOBI_DECIDE' } },
      { type: 'DECLARE_NIGHT_CARDS', playerId: 'p1', cardIds: ['x'.repeat(65)] },
      { type: 'DRAFT_PICK', playerId: 'p1', cardId: '' },
      { type: 'DECLARE_NIGHT_CARDS', playerId: 'p1' },
      { type: 'TELEPORT', playerId: 'p1' },
    ];
    for (const action of invalid) {
      expect(nightOfTheNinjaActionSchema.safeParse(action).success).toBe(false);
    }
    // 34 exceeds the schema max(33).
    expect(
      nightOfTheNinjaActionSchema.safeParse({
        playerId: 'p1',
        type: 'DECLARE_NIGHT_CARDS',
        cardIds: Array.from({ length: 34 }, (_, i) => `c${i}`),
      }).success
    ).toBe(false);
  });
});
