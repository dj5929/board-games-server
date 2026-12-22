import { describe, expect, it } from 'vitest';
import {
  monopolyActionSchema,
  catanActionSchema,
  scotlandYardActionSchema,
  nightOfTheNinjaActionSchema,
  cluedoActionSchema,
  ticketToRideActionSchema,
  splendorActionSchema,
  actionSchemaByGame,
} from '../src/schemas';

describe('QA: action schema registry', () => {
  it('maps the seven supported game types', () => {
    expect(Object.keys(actionSchemaByGame).sort()).toEqual([
      'catan',
      'cluedo',
      'monopoly',
      'night-of-the-ninja',
      'scotland-yard',
      'splendor',
      'ticket-to-ride',
    ]);
    expect(actionSchemaByGame.monopoly).toBe(monopolyActionSchema);
    expect(actionSchemaByGame.catan).toBe(catanActionSchema);
    expect(actionSchemaByGame['scotland-yard']).toBe(scotlandYardActionSchema);
    expect(actionSchemaByGame['night-of-the-ninja']).toBe(nightOfTheNinjaActionSchema);
    expect(actionSchemaByGame.cluedo).toBe(cluedoActionSchema);
    expect(actionSchemaByGame['ticket-to-ride']).toBe(ticketToRideActionSchema);
    expect(actionSchemaByGame.splendor).toBe(splendorActionSchema);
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

describe('QA: Cluedo schema', () => {
  it('accepts every supported cluedo action shape', () => {
    const actions = [
      { type: 'ROLL_DICE' },
      { type: 'USE_PASSAGE', targetRoom: 'GARAGE' },
      { type: 'STAY_AND_SUGGEST' },
      { type: 'MOVE', destination: { kind: 'ROOM', roomId: 'KITCHEN' } },
      { type: 'MOVE', destination: { kind: 'CENTER' } },
      { type: 'MOVE', destination: { kind: 'BONUS', coord: { row: 6, col: 7 } } },
      { type: 'MOVE', destination: { kind: 'CORRIDOR', coord: { row: 0, col: 15 } } },
      { type: 'MAKE_SUGGESTION', suspect: 'SCARLET', weapon: 'ROPE', room: 'KITCHEN' },
      { type: 'SHOW_CARD', cardId: 'SCARLET' },
      { type: 'PEEK_MYSTERY_CARD', slotIndex: 2 },
      { type: 'RESOLVE_BONUS_MOVE_ANYWHERE', targetSpace: 'CENTER' },
      { type: 'RESOLVE_BONUS_TARGET', targetPlayerId: 'p2' },
      { type: 'RESOLVE_BONUS_PEEK', targetPlayerId: 'p2', cardIndex: 0 },
      { type: 'MAKE_ACCUSATION', suspect: 'PLUM', weapon: 'PISTOL', room: 'STUDY' },
      { type: 'END_TURN' },
      { type: 'FORCE_TIMEOUT_STEP' },
      { type: 'RESTART_GAME' },
      { type: 'RESTART_GAME', useRedBonusCards: false },
    ];
    for (const action of actions) {
      expect(cluedoActionSchema.safeParse({ playerId: 'p1', ...action }).success).toBe(true);
    }
  });

  it('rejects out-of-bounds coords, invalid cards, and unknown rooms', () => {
    const invalid = [
      { type: 'MOVE', playerId: 'p1', destination: { kind: 'CORRIDOR', coord: { row: 24, col: 0 } } },
      { type: 'USE_PASSAGE', playerId: 'p1', targetRoom: 'CENTER' },
      { type: 'MAKE_SUGGESTION', playerId: 'p1', suspect: 'BODY', weapon: 'ROPE', room: 'KITCHEN' },
      { type: 'PEEK_MYSTERY_CARD', playerId: 'p1', slotIndex: 4 },
      { type: 'SHOW_CARD', playerId: 'p1', cardId: 'JOKER' },
    ];
    for (const action of invalid) {
      expect(cluedoActionSchema.safeParse(action).success).toBe(false);
    }
  });
});

describe('QA: Ticket to Ride schema', () => {
  it('accepts every supported ticket-to-ride action shape', () => {
    const actions = [
      { type: 'KEEP_TICKETS', ticketIds: ['DEN_ELP', 'KC_HOU'] },
      { type: 'DRAW_TRAIN_CARD', source: 'DECK' },
      { type: 'DRAW_TRAIN_CARD', source: 0 },
      { type: 'DRAW_TRAIN_CARD', source: 4 },
      { type: 'CLAIM_ROUTE', routeId: 'SEATTLE__VANCOUVER__1', cardColor: 'BLUE', locomotives: 1 },
      { type: 'DRAW_TICKETS' },
      { type: 'PASS_TURN' },
      { type: 'FORCE_TIMEOUT_STEP' },
      { type: 'RESTART_GAME' },
    ];
    for (const action of actions) {
      expect(ticketToRideActionSchema.safeParse({ playerId: 'p1', ...action }).success).toBe(true);
    }
  });

  it('rejects out-of-range slots, unknown colors, empty ticketIds, and invalid locomotives', () => {
    const invalid = [
      { type: 'KEEP_TICKETS', playerId: 'p1', ticketIds: [] },
      { type: 'DRAW_TRAIN_CARD', playerId: 'p1', source: 5 },
      { type: 'DRAW_TRAIN_CARD', playerId: 'p1', source: -1 },
      { type: 'CLAIM_ROUTE', playerId: 'p1', routeId: 'A__B', cardColor: 'GRAY', locomotives: 0 },
      { type: 'CLAIM_ROUTE', playerId: 'p1', routeId: 'A__B', cardColor: 'BLUE', locomotives: 7 },
    ];
    for (const action of invalid) {
      expect(ticketToRideActionSchema.safeParse(action).success).toBe(false);
    }
  });
});

describe('QA: Splendor schema', () => {
  it('accepts every supported splendor action shape', () => {
    const actions = [
      { type: 'TAKE_TOKENS', tokens: { DIAMOND: 1, SAPPHIRE: 1, EMERALD: 1 } },
      { type: 'TAKE_TOKENS', tokens: { RUBY: 2 } },
      { type: 'RESERVE_CARD', target: { source: 'MARKET', tier: 1, slotIndex: 2 } },
      { type: 'RESERVE_CARD', target: { source: 'DECK', tier: 3 } },
      { type: 'BUY_CARD', target: { source: 'MARKET', tier: 2, slotIndex: 0 } },
      { type: 'BUY_CARD', target: { source: 'RESERVED', cardId: 't1_diamond_1' } },
      { type: 'DISCARD_TOKENS', tokens: { DIAMOND: 1, GOLD: 1 } },
      { type: 'SELECT_NOBLE', nobleId: 'noble_1' },
      { type: 'PASS_TURN' },
      { type: 'FORCE_TIMEOUT_STEP' },
      { type: 'RESTART_GAME' },
    ];
    for (const action of actions) {
      expect(splendorActionSchema.safeParse({ playerId: 'p1', ...action }).success).toBe(true);
    }
  });

  it('rejects GOLD in TAKE_TOKENS, out-of-range tiers/slots, and invalid counts', () => {
    const invalid = [
      { type: 'TAKE_TOKENS', playerId: 'p1', tokens: { GOLD: 1 } },
      { type: 'TAKE_TOKENS', playerId: 'p1', tokens: { DIAMOND: 3 } },
      { type: 'RESERVE_CARD', playerId: 'p1', target: { source: 'MARKET', tier: 4, slotIndex: 0 } },
      { type: 'RESERVE_CARD', playerId: 'p1', target: { source: 'MARKET', tier: 1, slotIndex: 4 } },
      { type: 'BUY_CARD', playerId: 'p1', target: { source: 'RESERVED', cardId: '  ' } },
      { type: 'SELECT_NOBLE', playerId: 'p1', nobleId: '' },
    ];
    for (const action of invalid) {
      expect(splendorActionSchema.safeParse(action).success).toBe(false);
    }
  });
});
