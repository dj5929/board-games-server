import { z } from 'zod';
import type { GameType } from '@packages/engine-core';

const idSchema = z.string().min(1).max(64).refine(s => s.trim().length > 0, 'ID must not be blank');
const baseAction = { playerId: idSchema };

const nonnegativeInt = z.number().int().nonnegative();
const catanResourceSchema = z.enum(['WOOD', 'BRICK', 'SHEEP', 'WHEAT', 'ORE']);
const catanResourceMapSchema = z.partialRecord(catanResourceSchema, nonnegativeInt);
const scotlandYardTicketSchema = z.enum(['taxi', 'bus', 'underground', 'secret']);
const scotlandYardMoveSchema = z.object({
  targetNode: z.number().int().positive(),
  ticketType: scotlandYardTicketSchema
});

export const monopolyActionSchema = z.discriminatedUnion('type', [
  z.object({ ...baseAction, type: z.literal('ROLL_DICE') }),
  z.object({ ...baseAction, type: z.literal('END_TURN') }),
  z.object({ ...baseAction, type: z.literal('FORCE_END_TURN') }),
  z.object({ ...baseAction, type: z.literal('BUY_PROPERTY') }),
  z.object({ ...baseAction, type: z.literal('PAY_JAIL_FINE') }),
  z.object({ ...baseAction, type: z.literal('USE_JAIL_CARD') }),
  z.object({ ...baseAction, type: z.literal('PAY_DEBT') }),
  z.object({ ...baseAction, type: z.literal('DECLARE_BANKRUPTCY') }),
  z.object({ ...baseAction, type: z.literal('RESTART_GAME') }),
  z.object({ ...baseAction, type: z.literal('MORTGAGE_PROPERTY'), propertyId: idSchema }),
  z.object({ ...baseAction, type: z.literal('UNMORTGAGE_PROPERTY'), propertyId: idSchema }),
  z.object({ ...baseAction, type: z.literal('BUY_HOUSE'), propertyId: idSchema }),
  z.object({ ...baseAction, type: z.literal('SELL_HOUSE'), propertyId: idSchema }),
  z.object({ ...baseAction, type: z.literal('ACCEPT_TRADE') }),
  z.object({ ...baseAction, type: z.literal('REJECT_TRADE') }),
  z.object({ ...baseAction, type: z.literal('CANCEL_TRADE') }),
  z.object({
    ...baseAction, type: z.literal('PROPOSE_TRADE'),
    toPlayerId: idSchema,
    offeredProperties: z.array(idSchema),
    requestedProperties: z.array(idSchema),
    offeredMoney: nonnegativeInt,
    requestedMoney: nonnegativeInt,
  }),
]);

export const catanActionSchema = z.discriminatedUnion('type', [
  z.object({ ...baseAction, type: z.literal('BUILD_SETTLEMENT'), vertexId: idSchema }),
  z.object({ ...baseAction, type: z.literal('BUILD_ROAD'), edgeId: idSchema }),
  z.object({ ...baseAction, type: z.literal('UPGRADE_CITY'), vertexId: idSchema }),
  z.object({ ...baseAction, type: z.literal('PLACE_INITIAL_SETTLEMENT'), vertexId: idSchema }),
  z.object({ ...baseAction, type: z.literal('PLACE_INITIAL_ROAD'), edgeId: idSchema }),
  z.object({ ...baseAction, type: z.literal('DISCARD_RESOURCES'), resources: catanResourceMapSchema }),
  z.object({ ...baseAction, type: z.literal('MOVE_ROBBER'), hexId: idSchema, targetPlayerId: idSchema.optional() }),
  z.object({ ...baseAction, type: z.literal('BUY_DEV_CARD') }),
  z.object({ ...baseAction, type: z.literal('PLAY_KNIGHT'), hexId: idSchema, targetPlayerId: idSchema.optional() }),
  z.object({ ...baseAction, type: z.literal('PLAY_YEAR_OF_PLENTY'), resource1: catanResourceSchema, resource2: catanResourceSchema }),
  z.object({ ...baseAction, type: z.literal('PLAY_MONOPOLY'), resource: catanResourceSchema }),
  z.object({ ...baseAction, type: z.literal('PLAY_ROAD_BUILDING'), edgeId1: idSchema, edgeId2: idSchema.optional() }),
  z.object({ ...baseAction, type: z.literal('TRADE_BANK'), offerResource: catanResourceSchema, requestResource: catanResourceSchema, amount: z.number().int().positive() }),
  z.object({ ...baseAction, type: z.literal('PROPOSE_TRADE'), toPlayerId: idSchema, offer: catanResourceMapSchema, request: catanResourceMapSchema }),
  z.object({ ...baseAction, type: z.literal('ACCEPT_TRADE') }),
  z.object({ ...baseAction, type: z.literal('REJECT_TRADE') }),
  z.object({ ...baseAction, type: z.literal('CANCEL_TRADE') }),
  z.object({ ...baseAction, type: z.literal('ROLL_DICE') }),
  z.object({ ...baseAction, type: z.literal('END_TURN') }),
  z.object({ ...baseAction, type: z.literal('FORCE_END_TURN') }),
  z.object({ ...baseAction, type: z.literal('RESTART_GAME') }),
]);

export const scotlandYardActionSchema = z.discriminatedUnion('type', [
  z.object({ ...baseAction, type: z.literal('MOVE'), payload: scotlandYardMoveSchema }),
  z.object({ ...baseAction, type: z.literal('DOUBLE_MOVE'), payload: z.object({
    move1: scotlandYardMoveSchema,
    move2: scotlandYardMoveSchema
  }) }),
  z.object({ ...baseAction, type: z.literal('SKIP_TURN') }),
  z.object({ ...baseAction, type: z.literal('RESTART_GAME') }),
]);

const resolveCardPayloadSchema = z.discriminatedUnion('subType', [
  z.object({ subType: z.literal('SELECT_TARGET'), targetId: idSchema }),
  z.object({ subType: z.literal('MYSTIC_PICK'), targetId: idSchema, cardIndex: nonnegativeInt.optional() }),
  z.object({ subType: z.literal('SHAPESHIFTER_PICK'), targetAId: idSchema, targetBId: idSchema }),
  z.object({ subType: z.literal('SHAPESHIFTER_DECIDE'), swap: z.boolean() }),
  z.object({ subType: z.literal('GRAVE_DIGGER_PICK'), cardId: idSchema, playImmediately: z.boolean() }),
  z.object({ subType: z.literal('TROUBLEMAKER_DECIDE'), reveal: z.boolean() }),
  z.object({
    subType: z.literal('SPIRIT_MERCHANT_PICK'),
    targetId: idSchema,
    mode: z.enum(['HOUSE', 'HONOR_TOKEN']),
    tokenIndex: nonnegativeInt.optional()
  }),
  z.object({ subType: z.literal('SPIRIT_MERCHANT_DECIDE'), swap: z.boolean(), actorTokenIndex: nonnegativeInt.optional() }),
  z.object({ subType: z.literal('THIEF_STEAL'), targetId: idSchema, tokenIndex: nonnegativeInt }),
  z.object({ subType: z.literal('SHINOBI_DECIDE'), kill: z.boolean() }),
]);

export const nightOfTheNinjaActionSchema = z.discriminatedUnion('type', [
  z.object({ ...baseAction, type: z.literal('DRAFT_PICK'), cardId: idSchema }),
  z.object({ ...baseAction, type: z.literal('DECLARE_NIGHT_CARDS'), cardIds: z.array(idSchema).max(33) }),
  z.object({ ...baseAction, type: z.literal('RESOLVE_CARD_ACTION'), payload: resolveCardPayloadSchema }),
  z.object({ ...baseAction, type: z.literal('PLAY_REACT'), cardId: idSchema }),
  z.object({ ...baseAction, type: z.literal('PASS_REACT') }),
  z.object({ ...baseAction, type: z.literal('NEXT_ROUND') }),
  z.object({ ...baseAction, type: z.literal('FORCE_TIMEOUT_STEP') }),
  z.object({ ...baseAction, type: z.literal('RESTART_GAME') }),
]);

const cluedoSuspectSchema = z.enum(['PLUM', 'WHITE', 'SCARLET', 'GREEN', 'MUSTARD', 'PEACOCK']);
const cluedoWeaponSchema = z.enum(['ROPE', 'DAGGER', 'WRENCH', 'PISTOL', 'CANDLESTICK', 'LEAD_PIPE']);
const cluedoRoomSchema = z.enum([
  'COURTYARD',
  'GAME_ROOM',
  'STUDY',
  'DINING_ROOM',
  'GARAGE',
  'LIVING_ROOM',
  'KITCHEN',
  'BEDROOM',
  'BATHROOM'
]);
const cluedoBoardSpaceSchema = z.enum([
  'COURTYARD',
  'GAME_ROOM',
  'STUDY',
  'DINING_ROOM',
  'GARAGE',
  'LIVING_ROOM',
  'KITCHEN',
  'BEDROOM',
  'BATHROOM',
  'CENTER'
]);
const cluedoCardSchema = z.enum([
  'PLUM', 'WHITE', 'SCARLET', 'GREEN', 'MUSTARD', 'PEACOCK',
  'ROPE', 'DAGGER', 'WRENCH', 'PISTOL', 'CANDLESTICK', 'LEAD_PIPE',
  'COURTYARD', 'GAME_ROOM', 'STUDY', 'DINING_ROOM', 'GARAGE', 'LIVING_ROOM', 'KITCHEN', 'BEDROOM', 'BATHROOM'
]);
const cluedoCoordSchema = z.object({
  row: nonnegativeInt.max(23),
  col: nonnegativeInt.max(23)
});
const cluedoDestinationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ROOM'), roomId: cluedoRoomSchema }),
  z.object({ kind: z.literal('CENTER') }),
  z.object({ kind: z.literal('BONUS'), coord: cluedoCoordSchema }),
  z.object({ kind: z.literal('CORRIDOR'), coord: cluedoCoordSchema }),
]);

export const cluedoActionSchema = z.discriminatedUnion('type', [
  z.object({ ...baseAction, type: z.literal('ROLL_DICE') }),
  z.object({ ...baseAction, type: z.literal('USE_PASSAGE'), targetRoom: cluedoRoomSchema }),
  z.object({ ...baseAction, type: z.literal('STAY_AND_SUGGEST') }),
  z.object({ ...baseAction, type: z.literal('MOVE'), destination: cluedoDestinationSchema }),
  z.object({
    ...baseAction,
    type: z.literal('MAKE_SUGGESTION'),
    suspect: cluedoSuspectSchema,
    weapon: cluedoWeaponSchema,
    room: cluedoRoomSchema,
  }),
  z.object({ ...baseAction, type: z.literal('SHOW_CARD'), cardId: cluedoCardSchema }),
  z.object({ ...baseAction, type: z.literal('PEEK_MYSTERY_CARD'), slotIndex: nonnegativeInt.max(3) }),
  z.object({ ...baseAction, type: z.literal('RESOLVE_BONUS_MOVE_ANYWHERE'), targetSpace: cluedoBoardSpaceSchema }),
  z.object({ ...baseAction, type: z.literal('RESOLVE_BONUS_TARGET'), targetPlayerId: idSchema }),
  z.object({
    ...baseAction,
    type: z.literal('RESOLVE_BONUS_PEEK'),
    targetPlayerId: idSchema,
    cardIndex: nonnegativeInt.max(10),
  }),
  z.object({
    ...baseAction,
    type: z.literal('MAKE_ACCUSATION'),
    suspect: cluedoSuspectSchema,
    weapon: cluedoWeaponSchema,
    room: cluedoRoomSchema,
  }),
  z.object({ ...baseAction, type: z.literal('END_TURN') }),
  z.object({ ...baseAction, type: z.literal('FORCE_TIMEOUT_STEP') }),
  z.object({ ...baseAction, type: z.literal('RESTART_GAME'), useRedBonusCards: z.boolean().optional() }),
]);

const ttrTrainColorSchema = z.enum([
  'PURPLE',
  'WHITE',
  'BLUE',
  'YELLOW',
  'ORANGE',
  'BLACK',
  'RED',
  'GREEN',
]);

export const ticketToRideActionSchema = z.discriminatedUnion('type', [
  z.object({
    ...baseAction,
    type: z.literal('KEEP_TICKETS'),
    ticketIds: z.array(idSchema).min(1).max(30),
  }),
  z.object({
    ...baseAction,
    type: z.literal('DRAW_TRAIN_CARD'),
    source: z.union([z.literal('DECK'), nonnegativeInt.max(4)]),
  }),
  z.object({
    ...baseAction,
    type: z.literal('CLAIM_ROUTE'),
    routeId: idSchema,
    cardColor: ttrTrainColorSchema,
    locomotives: nonnegativeInt.max(6),
  }),
  z.object({ ...baseAction, type: z.literal('DRAW_TICKETS') }),
  z.object({ ...baseAction, type: z.literal('PASS_TURN') }),
  z.object({ ...baseAction, type: z.literal('FORCE_TIMEOUT_STEP') }),
  z.object({ ...baseAction, type: z.literal('RESTART_GAME') }),
]);

const splendorGemColorSchema = z.enum(['DIAMOND', 'SAPPHIRE', 'EMERALD', 'RUBY', 'ONYX']);
const splendorTokenTypeSchema = z.enum(['DIAMOND', 'SAPPHIRE', 'EMERALD', 'RUBY', 'ONYX', 'GOLD']);
const splendorTierSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const splendorSlotSchema = nonnegativeInt.max(3);

export const splendorActionSchema = z.discriminatedUnion('type', [
  z.object({
    ...baseAction,
    type: z.literal('TAKE_TOKENS'),
    tokens: z.partialRecord(splendorGemColorSchema, nonnegativeInt.max(2)),
  }),
  z.object({
    ...baseAction,
    type: z.literal('RESERVE_CARD'),
    target: z.discriminatedUnion('source', [
      z.object({ source: z.literal('MARKET'), tier: splendorTierSchema, slotIndex: splendorSlotSchema }),
      z.object({ source: z.literal('DECK'), tier: splendorTierSchema }),
    ]),
  }),
  z.object({
    ...baseAction,
    type: z.literal('BUY_CARD'),
    target: z.discriminatedUnion('source', [
      z.object({ source: z.literal('MARKET'), tier: splendorTierSchema, slotIndex: splendorSlotSchema }),
      z.object({ source: z.literal('RESERVED'), cardId: idSchema }),
    ]),
  }),
  z.object({
    ...baseAction,
    type: z.literal('DISCARD_TOKENS'),
    tokens: z.partialRecord(splendorTokenTypeSchema, nonnegativeInt.max(15)),
  }),
  z.object({ ...baseAction, type: z.literal('SELECT_NOBLE'), nobleId: idSchema }),
  z.object({ ...baseAction, type: z.literal('PASS_TURN') }),
  z.object({ ...baseAction, type: z.literal('FORCE_TIMEOUT_STEP') }),
  z.object({ ...baseAction, type: z.literal('RESTART_GAME') }),
]);

export const dispatchOptionsSchema = z.object({
  expectedVersion: z.number().int().nonnegative().optional(),
  clientSeq: z.number().int().nonnegative().optional(),
}).passthrough();

export const actionSchemaByGame: Record<GameType, z.ZodType> = {
  'monopoly': monopolyActionSchema,
  'catan': catanActionSchema,
  'scotland-yard': scotlandYardActionSchema,
  'night-of-the-ninja': nightOfTheNinjaActionSchema,
  'cluedo': cluedoActionSchema,
  'ticket-to-ride': ticketToRideActionSchema,
  'splendor': splendorActionSchema,
};
