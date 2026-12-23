import type { PlayerId } from '@packages/engine-core';
import { boardGraph } from './board';
import type { CatanPlayer, ICatanState, ResourceType } from './types';

export type TradeableResource = Exclude<ResourceType, 'DESERT'>;

export const TRADEABLE_RESOURCES: readonly TradeableResource[] = [
  'WOOD',
  'BRICK',
  'SHEEP',
  'WHEAT',
  'ORE',
];

export const DEV_CARD_COST = {
  ORE: 1,
  WHEAT: 1,
  SHEEP: 1,
} as const satisfies Partial<Record<TradeableResource, number>>;

export function isValidTradeableResource(resource: string): resource is TradeableResource {
  return (TRADEABLE_RESOURCES as readonly string[]).includes(resource);
}

export function getResourceCount(player: Pick<CatanPlayer, 'resources' | 'resourceCount'>): number {
  if (typeof player.resourceCount === 'number') return player.resourceCount;
  return Object.values(player.resources).reduce((sum, count) => sum + count, 0);
}

export function canAffordDevCard(player: Pick<CatanPlayer, 'resources'>): boolean {
  return (
    player.resources.ORE >= DEV_CARD_COST.ORE &&
    player.resources.WHEAT >= DEV_CARD_COST.WHEAT &&
    player.resources.SHEEP >= DEV_CARD_COST.SHEEP
  );
}

export function canBuyDevCard(state: Readonly<ICatanState>, playerId: PlayerId | string): boolean {
  if (state.turnPhase !== 'MAIN_TURN' || state.activePlayerId !== playerId) return false;
  if (state.devCardDeck.length === 0) return false;
  const player = state.players.find(p => p.id === playerId);
  return Boolean(player && canAffordDevCard(player));
}

/**
 * Computes the best bank exchange rate for a player/resource pair from all
 * ports adjacent to that player's settlements/cities.
 */
export function getBankExchangeRate(
  state: Readonly<Pick<ICatanState, 'board'>>,
  playerId: PlayerId | string,
  resource: ResourceType
): number {
  if (!isValidTradeableResource(resource)) return 4;
  let best = 4;
  for (const vertex of Object.values(state.board.vertices)) {
    if (vertex.owner !== playerId || !vertex.building) continue;
    const adjacentEdges = boardGraph.vertices[vertex.id]?.adjacentEdges ?? [];
    for (const edgeId of adjacentEdges) {
      const port = state.board.edges[edgeId]?.port;
      if (port === '3:1') best = Math.min(best, 3);
      else if (port === resource) best = Math.min(best, 2);
    }
  }
  return best;
}

export function getBankExchangeRates(
  state: Readonly<Pick<ICatanState, 'board'>>,
  playerId: PlayerId | string
): Readonly<Record<TradeableResource, number>> {
  const rates = { WOOD: 4, BRICK: 4, SHEEP: 4, WHEAT: 4, ORE: 4 } as Record<TradeableResource, number>;
  for (const vertex of Object.values(state.board.vertices)) {
    if (vertex.owner !== playerId || !vertex.building) continue;
    const adjacentEdges = boardGraph.vertices[vertex.id]?.adjacentEdges ?? [];
    for (const edgeId of adjacentEdges) {
      const port = state.board.edges[edgeId]?.port;
      if (!port) continue;
      if (port === '3:1') {
        for (const resource of TRADEABLE_RESOURCES) {
          rates[resource] = Math.min(rates[resource], 3);
        }
      } else if (isValidTradeableResource(port)) {
        rates[port] = Math.min(rates[port], 2);
      }
    }
  }
  return rates;
}

/**
 * Returns player IDs adjacent to `hexId` (excluding `thiefId`) that have at
 * least one resource card to steal. Uses `resourceCount` for opponents whose
 * per-resource composition is hidden by projection.
 */
export function isPlayerAdjacentToHex(
  board: Readonly<ICatanState['board']>,
  hexId: string,
  playerId: PlayerId | string
): boolean {
  for (const vId of Object.keys(board.vertices)) {
    const graphVertex = boardGraph.vertices[vId];
    if (!graphVertex || !graphVertex.adjacentHexes.includes(hexId)) continue;
    const vertex = board.vertices[vId];
    if (vertex?.building && vertex.owner === playerId) return true;
  }
  return false;
}

export function getRobberVictimIds(
  state: Readonly<Pick<ICatanState, 'board' | 'players'>>,
  hexId: string,
  thiefId: PlayerId | string
): PlayerId[] {
  return state.players
    .filter(
      p =>
        p.id !== thiefId &&
        getResourceCount(p) > 0 &&
        isPlayerAdjacentToHex(state.board, hexId, p.id)
    )
    .map(p => p.id);
}

/**
 * Resources granted by the second initial settlement (official Catan rules:
 * one resource per adjacent non-desert terrain hex).
 */
export function getInitialSettlementResources(
  state: Readonly<Pick<ICatanState, 'board'>>,
  vertexId: string
): Partial<Record<TradeableResource, number>> {
  const graphVertex = boardGraph.vertices[vertexId];
  const hexes = state.board.hexes;
  const granted: Partial<Record<TradeableResource, number>> = {};
  if (!graphVertex) return granted;
  for (const hexId of graphVertex.adjacentHexes) {
    const hex = hexes.find(h => h.id === hexId);
    if (!hex || hex.resource === 'DESERT') continue;
    granted[hex.resource] = (granted[hex.resource] ?? 0) + 1;
  }
  return granted;
}
