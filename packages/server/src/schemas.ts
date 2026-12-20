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

export const actionSchemaByGame: Record<GameType, z.ZodType> = {
  'monopoly': monopolyActionSchema,
  'catan': catanActionSchema,
  'scotland-yard': scotlandYardActionSchema,
};
