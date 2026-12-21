import { type IGameEngine, playerId } from '@packages/engine-core';
import { boardGraph } from '@packages/catan-engine';
import type {
  CatanPlayer,
  Hex,
  ICatanAction,
  ICatanEvent,
  ICatanState,
  ICatanTradeOffer,
  ResourceType
} from '@packages/catan-engine';
import type { IBotStrategy } from './IBotStrategy';

type CatanEngine = IGameEngine<ICatanState, ICatanAction, ICatanEvent>;
type Resource = Exclude<ResourceType, 'DESERT'>;
type PlayerId = CatanPlayer['id'];

const RESOURCES: readonly Resource[] = ['WOOD', 'BRICK', 'SHEEP', 'WHEAT', 'ORE'];

const BUILD_COST: Readonly<Record<'SETTLEMENT' | 'CITY' | 'ROAD', Readonly<Partial<Record<Resource, number>>>>> = {
  SETTLEMENT: { WOOD: 1, BRICK: 1, SHEEP: 1, WHEAT: 1 },
  CITY: { WHEAT: 2, ORE: 3 },
  ROAD: { WOOD: 1, BRICK: 1 },
};
const DEV_COST: Readonly<Record<Resource, number>> = { WOOD: 0, BRICK: 0, SHEEP: 1, WHEAT: 1, ORE: 1 };

/** Relative roll probability of each number token (5 = best, 6/8 ≈ 5/6 as likely). */
const TOKEN_VALUE: Readonly<Record<number, number>> = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };
/** How much each resource is worth toward an early build (wood/brick scarce in 4p). */
const RESOURCE_VALUE: Readonly<Record<Resource, number>> = { WOOD: 0.9, BRICK: 0.9, SHEEP: 1.0, WHEAT: 1.1, ORE: 1.0 };
const DESERT_PENALTY = 0.3;

/**
 * Heuristic Catan bot. Every action it proposes is re-validated by
 * `engine.isValidAction` in `BotController` before dispatch, and the bot also
 * mirrors the engine's legality rules (distance rule, road connectivity,
 * exact-card discards, victim adjacency) so its candidates survive `reduce`.
 *
 * Per-phase behavior:
 *  - INITIAL_PLACEMENT: settle the highest-scoring LEGAL vertex (never a vertex
 *    adjacent to any building, matching the engine's distance rule), then attach
 *    a road to the pending settlement.
 *  - DISCARD_PHASE: drop the most abundant resources first, always the exact
 *    required count.
 *  - ROBBER_PLACEMENT: rob the victory-point leader (only if they are actually
 *    adjacent to the chosen hex, else move the robber without stealing).
 *  - MAIN_TURN: roll if needed, then city > settlement > dev card > knight >
 *    bank trade > end turn. The bot never initiates player trades, and handles
 *    any incoming offer by accepting only clearly favorable deals.
 */
export class CatanBot implements IBotStrategy<ICatanState, ICatanAction> {
  decide(state: ICatanState, actingPlayerId: string, engine: CatanEngine): ICatanAction {
    const pid = playerId(actingPlayerId);
    const player = state.players.find(p => p.id === pid);
    if (!player) {
      return { type: 'END_TURN', playerId: pid };
    }

    for (const candidate of this.candidates(state, player)) {
      if (engine.isValidAction(state, candidate)) return candidate;
    }
    return { type: 'END_TURN', playerId: pid };
  }

  private candidates(state: ICatanState, player: CatanPlayer): ICatanAction[] {
    const pid = player.id;
    const outcome: ICatanAction[] = [];

    if (state.activeTrade) {
      if (state.activeTrade.toPlayerId === pid) {
        return this.isFavorableTrade(state.activeTrade)
          ? [{ type: 'ACCEPT_TRADE', playerId: pid }]
          : [{ type: 'REJECT_TRADE', playerId: pid }];
      }
      if (state.activeTrade.fromPlayerId === pid) {
        return [{ type: 'CANCEL_TRADE', playerId: pid }];
      }
    }

    switch (state.turnPhase) {
      case 'INITIAL_PLACEMENT_1':
      case 'INITIAL_PLACEMENT_2': {
        if (state.placementStep === 'SETTLEMENT') {
          const vertexId = this.bestInitialVertex(state);
          if (vertexId) outcome.push({ type: 'PLACE_INITIAL_SETTLEMENT', playerId: pid, vertexId });
        } else {
          const edgeId = this.bestInitialRoad(state);
          if (edgeId) outcome.push({ type: 'PLACE_INITIAL_ROAD', playerId: pid, edgeId });
        }
        return outcome;
      }

      case 'DISCARD_PHASE': {
        if (state.pendingDiscards[pid]) {
          outcome.push({ type: 'DISCARD_RESOURCES', playerId: pid, resources: this.discardSelection(state, player) });
        }
        return outcome;
      }

      case 'ROBBER_PLACEMENT':
        return [this.robberMove(state, pid)];

      case 'MAIN_TURN':
        if (!state.hasRolled) {
          return [{ type: 'ROLL_DICE', playerId: pid }];
        }
        this.pushIf(outcome, this.upgradeCity(state, player));
        this.pushIf(outcome, this.buildSettlement(state, player));
        this.pushIf(outcome, this.buildRoad(state, player));
        this.pushIf(outcome, this.playRoadBuilding(state, player));
        this.pushIf(outcome, this.playYearOfPlenty(state, player));
        this.pushIf(outcome, this.playMonopoly(state, player));
        this.pushIf(outcome, this.buyDevCard(state, player));
        this.pushIf(outcome, this.playKnight(state, player));
        this.pushIf(outcome, this.bankTrade(state, player));
        return outcome;
    }
  }

  // --- Initial placement ---------------------------------------------------

  private bestInitialVertex(state: ICatanState): string | null {
    let best: string | null = null;
    let bestScore = -Infinity;
    for (const vId of Object.keys(state.board.vertices)) {
      if (!this.isLegalVertex(state, vId)) continue;
      const score = this.vertexScore(state, vId);
      if (score > bestScore) {
        bestScore = score;
        best = vId;
      }
    }
    return best;
  }

  private bestInitialRoad(state: ICatanState): string | null {
    const anchor = state.pendingRoadVertex;
    if (!anchor) return null;
    const graph = boardGraph.vertices[anchor];
    if (!graph) return null;
    for (const edgeId of graph.adjacentEdges) {
      const edge = state.board.edges[edgeId];
      if (edge && !edge.owner) return edgeId;
    }
    return null;
  }

  // --- MAIN_TURN ladder ----------------------------------------------------

  private upgradeCity(state: ICatanState, player: CatanPlayer): ICatanAction | null {
    if (!this.hasResources(player, BUILD_COST.CITY)) return null;
    let best: string | null = null;
    let bestScore = -Infinity;
    for (const [vId, v] of Object.entries(state.board.vertices)) {
      if (v.owner !== player.id || v.building !== 'SETTLEMENT') continue;
      const score = this.vertexScore(state, vId);
      if (score > bestScore) {
        bestScore = score;
        best = vId;
      }
    }
    return best ? { type: 'UPGRADE_CITY', playerId: player.id, vertexId: best } : null;
  }

  private buildSettlement(state: ICatanState, player: CatanPlayer): ICatanAction | null {
    if (!this.hasResources(player, BUILD_COST.SETTLEMENT)) return null;
    const settlements = Object.values(state.board.vertices).filter(
      v => v.owner === player.id && v.building === 'SETTLEMENT'
    ).length;
    if (settlements >= 5) return null;
    const hasRoads = Object.values(state.board.edges).some(e => e.owner === player.id);
    let best: string | null = null;
    let bestScore = -Infinity;
    for (const vId of Object.keys(state.board.vertices)) {
      if (!this.isLegalVertex(state, vId)) continue;
      if (hasRoads && !this.hasOwnRoadAdjacent(state, vId, player.id)) continue;
      const score = this.vertexScore(state, vId);
      if (score > bestScore) {
        bestScore = score;
        best = vId;
      }
    }
    return best ? { type: 'BUILD_SETTLEMENT', playerId: player.id, vertexId: best } : null;
  }

  private buildRoad(state: ICatanState, player: CatanPlayer): ICatanAction | null {
    if (!this.hasResources(player, BUILD_COST.ROAD)) return null;
    const playerRoads = Object.values(state.board.edges).filter(e => e.owner === player.id).length;
    if (playerRoads >= 15) return null;

    const settlements = Object.values(state.board.vertices).filter(
      v => v.owner === player.id && v.building === 'SETTLEMENT'
    ).length;
    const hasSpot = settlements < 5 && this.hasReachableSettlementVertex(state, player.id);
    const hasSurplusRoadMat = (player.resources.WOOD ?? 0) >= 2 && (player.resources.BRICK ?? 0) >= 2;
    const contestingLongest =
      playerRoads >= 4 && state.longestRoadOwner !== player.id && (this.totalResources(player) >= 6 || settlements >= 5);

    if (hasSpot && !hasSurplusRoadMat && !contestingLongest && settlements < 5) {
      return null;
    }

    const edgeId = this.bestConnectedRoadEdge(state, player.id);
    return edgeId ? { type: 'BUILD_ROAD', playerId: player.id, edgeId } : null;
  }

  private playRoadBuilding(state: ICatanState, player: CatanPlayer): ICatanAction | null {
    if (state.playedDevCardThisTurn) return null;
    const hasCard = player.developmentCards.some(c => c.type === 'ROAD_BUILDING' && !c.boughtThisTurn);
    if (!hasCard) return null;
    const playerRoads = Object.values(state.board.edges).filter(e => e.owner === player.id).length;
    if (playerRoads >= 15) return null;

    const edgeId1 = this.bestConnectedRoadEdge(state, player.id);
    if (!edgeId1) return null;
    if (playerRoads + 2 > 15) {
      return { type: 'PLAY_ROAD_BUILDING', playerId: player.id, edgeId1 };
    }
    const edgeId2 = this.bestConnectedRoadEdge(state, player.id, [edgeId1]);
    return edgeId2
      ? { type: 'PLAY_ROAD_BUILDING', playerId: player.id, edgeId1, edgeId2 }
      : { type: 'PLAY_ROAD_BUILDING', playerId: player.id, edgeId1 };
  }

  private playYearOfPlenty(state: ICatanState, player: CatanPlayer): ICatanAction | null {
    if (state.playedDevCardThisTurn) return null;
    const hasCard = player.developmentCards.some(c => c.type === 'YEAR_OF_PLENTY' && !c.boughtThisTurn);
    if (!hasCard) return null;
    const [resource1, resource2] = this.bestTwoNeededResources(state, player);
    return { type: 'PLAY_YEAR_OF_PLENTY', playerId: player.id, resource1, resource2 };
  }

  private playMonopoly(state: ICatanState, player: CatanPlayer): ICatanAction | null {
    if (state.playedDevCardThisTurn) return null;
    const hasCard = player.developmentCards.some(c => c.type === 'MONOPOLY' && !c.boughtThisTurn);
    if (!hasCard) return null;
    let bestRes: Resource | null = null;
    let bestCount = 0;
    for (const r of RESOURCES) {
      let sum = 0;
      for (const other of state.players) {
        if (other.id !== player.id) sum += other.resources[r] ?? 0;
      }
      if (sum > bestCount) {
        bestCount = sum;
        bestRes = r;
      }
    }
    return bestRes && bestCount > 0 ? { type: 'PLAY_MONOPOLY', playerId: player.id, resource: bestRes } : null;
  }

  private buyDevCard(state: ICatanState, player: CatanPlayer): ICatanAction | null {
    if (!this.hasResources(player, DEV_COST)) return null;
    if (state.devCardDeck.length === 0) return null;
    return { type: 'BUY_DEV_CARD', playerId: player.id };
  }

  private playKnight(state: ICatanState, player: CatanPlayer): ICatanAction | null {
    if (state.playedDevCardThisTurn) return null;
    const hasKnight = player.developmentCards.some(c => c.type === 'KNIGHT' && !c.boughtThisTurn);
    if (!hasKnight) return null;
    return this.robberPlay(state, player.id, 'PLAY_KNIGHT');
  }

  private bankTrade(state: ICatanState, player: CatanPlayer): ICatanAction | null {
    const missing = this.missingForBuild(state, player);
    if (!missing) return null;
    let bestOffer: Resource | null = null;
    let bestRate = Infinity;
    for (const r of RESOURCES) {
      if (r === missing) continue;
      const rate = this.bestTradeRate(state, player.id, r);
      if ((player.resources[r] ?? 0) >= rate && rate < bestRate) {
        bestRate = rate;
        bestOffer = r;
      }
    }
    if (!bestOffer) return null;
    return { type: 'TRADE_BANK', playerId: player.id, offerResource: bestOffer, requestResource: missing, amount: 1 };
  }

  // --- Robber & discard ----------------------------------------------------

  private robberMove(state: ICatanState, pid: PlayerId): ICatanAction {
    return this.robberPlay(state, pid, 'MOVE_ROBBER');
  }

  private robberPlay(state: ICatanState, pid: PlayerId, type: 'MOVE_ROBBER' | 'PLAY_KNIGHT'): ICatanAction {
    const target = this.robberTarget(state, pid);
    const hexId = this.robberHex(state, target, pid);
    if (!hexId) return { type: 'END_TURN', playerId: pid };
    const adjacent = target !== null && this.isHexAdjacentToOwner(hexId, target, state);
    if (adjacent && target !== null) {
      return type === 'MOVE_ROBBER'
        ? { type: 'MOVE_ROBBER', playerId: pid, hexId, targetPlayerId: target }
        : { type: 'PLAY_KNIGHT', playerId: pid, hexId, targetPlayerId: target };
    }
    return type === 'MOVE_ROBBER'
      ? { type: 'MOVE_ROBBER', playerId: pid, hexId }
      : { type: 'PLAY_KNIGHT', playerId: pid, hexId };
  }

  private robberTarget(state: ICatanState, pid: PlayerId): PlayerId | null {
    const others = state.players.filter(p => p.id !== pid);
    if (others.length === 0) return null;
    const leader = [...others].sort(
      (a, b) => b.victoryPoints - a.victoryPoints || this.totalResources(b) - this.totalResources(a)
    )[0]!;
    return leader.id;
  }

  private robberHex(state: ICatanState, target: PlayerId | null, pid?: PlayerId): string | null {
    const movable = state.board.hexes.filter(h => !h.hasRobber);
    if (movable.length === 0) return null;
    const nonSelf = pid ? movable.filter(h => !this.isHexAdjacentToOwner(h.id, pid, state)) : movable;
    const pool = nonSelf.length > 0 ? nonSelf : movable;
    if (target) {
      const onTarget = pool.filter(h => this.isHexAdjacentToOwner(h.id, target, state));
      if (onTarget.length > 0) return this.bestHexId(onTarget);
      const onTargetAny = movable.filter(h => this.isHexAdjacentToOwner(h.id, target, state));
      if (onTargetAny.length > 0) return this.bestHexId(onTargetAny);
    }
    return this.bestHexId(pool);
  }

  private bestHexId(hexes: readonly Hex[]): string {
    const best = [...hexes].sort(
      (a, b) => (TOKEN_VALUE[b.numberToken ?? 0] ?? 0) - (TOKEN_VALUE[a.numberToken ?? 0] ?? 0)
    );
    return best[0]!.id;
  }

  private discardSelection(state: ICatanState, player: CatanPlayer): Record<Resource, number> {
    const needed = state.pendingDiscards[player.id] ?? 0;
    const resources: Record<Resource, number> = { WOOD: 0, BRICK: 0, SHEEP: 0, WHEAT: 0, ORE: 0 };
    let toDrop = needed;
    const byAbundance = [...RESOURCES].sort((a, b) => (player.resources[b] ?? 0) - (player.resources[a] ?? 0));
    for (const r of byAbundance) {
      const drop = Math.min(player.resources[r] ?? 0, toDrop);
      resources[r] = drop;
      toDrop -= drop;
      if (toDrop <= 0) break;
    }
    return resources;
  }

  // --- Scoring / legality --------------------------------------------------

  private vertexScore(state: ICatanState, vId: string): number {
    const graph = boardGraph.vertices[vId];
    if (!graph) return -Infinity;
    let score = 0;
    let desert = false;
    for (const hexId of graph.adjacentHexes) {
      const hex = state.board.hexes.find(h => h.id === hexId);
      if (!hex) continue;
      if (hex.resource === 'DESERT') {
        desert = true;
        continue;
      }
      const token = TOKEN_VALUE[hex.numberToken ?? 0] ?? 0;
      score += (RESOURCE_VALUE[hex.resource as Resource] ?? 0) * (token / 5);
    }
    return desert ? score - DESERT_PENALTY : score;
  }

  /** Mirrors the engine distance rule: vertex unoccupied and no adjacent building. */
  private isLegalVertex(state: ICatanState, vId: string): boolean {
    const vertex = state.board.vertices[vId];
    if (!vertex || vertex.building) return false;
    const graph = boardGraph.vertices[vId];
    if (!graph) return false;
    for (const adj of graph.adjacentVertices) {
      if (state.board.vertices[adj]?.building) return false;
    }
    return true;
  }

  private hasOwnRoadAdjacent(state: ICatanState, vId: string, pid: PlayerId): boolean {
    const graph = boardGraph.vertices[vId];
    if (!graph) return false;
    return graph.adjacentEdges.some(edgeId => state.board.edges[edgeId]?.owner === pid);
  }

  private isHexAdjacentToOwner(hexId: string, ownerId: PlayerId, state: ICatanState): boolean {
    return Object.keys(boardGraph.vertices).some(
      vId => boardGraph.vertices[vId]!.adjacentHexes.includes(hexId) && state.board.vertices[vId]?.owner === ownerId
    );
  }

  private hasResources(player: CatanPlayer, cost: Readonly<Partial<Record<Resource, number>>>): boolean {
    return (Object.entries(cost) as [Resource, number | undefined][]).every(
      ([r, need]) => (player.resources[r] ?? 0) >= (need ?? 0)
    );
  }

  private hasReachableSettlementVertex(state: ICatanState, pid: PlayerId): boolean {
    const hasRoads = Object.values(state.board.edges).some(e => e.owner === pid);
    for (const vId of Object.keys(state.board.vertices)) {
      if (!this.isLegalVertex(state, vId)) continue;
      if (!hasRoads || this.hasOwnRoadAdjacent(state, vId, pid)) return true;
    }
    return false;
  }

  private isEdgeConnected(state: ICatanState, edgeId: string, pid: PlayerId, extraOwned: ReadonlySet<string>): boolean {
    const graphEdge = boardGraph.edges[edgeId];
    if (!graphEdge) return false;
    for (const vId of graphEdge.adjacentVertices) {
      if (state.board.vertices[vId]?.owner === pid) return true;
      for (const adjEdgeId of boardGraph.vertices[vId]?.adjacentEdges ?? []) {
        if (extraOwned.has(adjEdgeId) || state.board.edges[adjEdgeId]?.owner === pid) return true;
      }
    }
    return false;
  }

  private bestConnectedRoadEdge(state: ICatanState, pid: PlayerId, additionallyOwned: string[] = []): string | null {
    const extraSet = new Set(additionallyOwned);
    const hasBuildings = Object.values(state.board.vertices).some(v => v.owner === pid);
    let bestEdge: string | null = null;
    let bestScore = -Infinity;

    for (const [edgeId, edge] of Object.entries(state.board.edges)) {
      if (edge.owner || extraSet.has(edgeId)) continue;
      if (hasBuildings && !this.isEdgeConnected(state, edgeId, pid, extraSet)) continue;
      const graphEdge = boardGraph.edges[edgeId];
      if (!graphEdge) continue;

      let score = 0;
      for (const vId of graphEdge.adjacentVertices) {
        if (this.isLegalVertex(state, vId)) {
          score = Math.max(score, 100 + this.vertexScore(state, vId));
        } else {
          // 2-hop lookahead toward a legal settlement vertex
          for (const nextEdgeId of boardGraph.vertices[vId]?.adjacentEdges ?? []) {
            if (nextEdgeId === edgeId) continue;
            const nextEdge = state.board.edges[nextEdgeId];
            if (nextEdge?.owner && nextEdge.owner !== pid) continue;
            for (const v2 of boardGraph.edges[nextEdgeId]?.adjacentVertices ?? []) {
              if (v2 !== vId && this.isLegalVertex(state, v2)) {
                score = Math.max(score, 40 + this.vertexScore(state, v2));
              }
            }
          }
          if (!state.board.vertices[vId]?.building) {
            score = Math.max(score, 1);
          }
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestEdge = edgeId;
      }
    }
    return bestEdge;
  }

  private bestTradeRate(state: ICatanState, pid: PlayerId, resource: Resource): number {
    let bestRate = 4;
    for (const vertex of Object.values(state.board.vertices)) {
      if (vertex.owner !== pid || !vertex.building) continue;
      for (const eId of boardGraph.vertices[vertex.id]?.adjacentEdges ?? []) {
        const port = state.board.edges[eId]?.port;
        if (port === '3:1') bestRate = Math.min(bestRate, 3);
        else if (port === resource) bestRate = Math.min(bestRate, 2);
      }
    }
    return bestRate;
  }

  private bestTwoNeededResources(state: ICatanState, player: CatanPlayer): [Resource, Resource] {
    const missing: Resource[] = [];
    const goals: ReadonlyArray<Readonly<Partial<Record<Resource, number>>>> = [
      BUILD_COST.CITY,
      BUILD_COST.SETTLEMENT,
      DEV_COST,
      BUILD_COST.ROAD,
    ];
    for (const cost of goals) {
      for (const [r, need] of Object.entries(cost) as [Resource, number | undefined][]) {
        const deficit = Math.max(0, (need ?? 0) - (player.resources[r] ?? 0));
        for (let i = 0; i < deficit; i++) missing.push(r);
      }
      if (missing.length >= 2) break;
    }
    const r1 = missing[0] ?? 'ORE';
    const r2 = missing[1] ?? (state.devCardDeck.length > 0 ? 'WHEAT' : 'WOOD');
    return [r1, r2];
  }

  private missingForBuild(state: ICatanState, player: CatanPlayer): Resource | null {
    const hasSettlement = Object.values(state.board.vertices).some(
      v => v.owner === player.id && v.building === 'SETTLEMENT'
    );
    const cities = Object.values(state.board.vertices).filter(
      v => v.owner === player.id && v.building === 'CITY'
    ).length;
    const settlements = Object.values(state.board.vertices).filter(
      v => v.owner === player.id && v.building === 'SETTLEMENT'
    ).length;
    const hasSpot = settlements < 5 && this.hasReachableSettlementVertex(state, player.id);

    const goals: ReadonlyArray<Readonly<Partial<Record<Resource, number>>>> = [
      ...(hasSettlement && cities < 4 ? [BUILD_COST.CITY] : []),
      ...(hasSpot ? [BUILD_COST.SETTLEMENT] : []),
      ...(!hasSpot && settlements < 5 ? [BUILD_COST.ROAD] : []),
      ...(state.devCardDeck.length > 0 ? [DEV_COST] : []),
    ];

    for (const cost of goals) {
      const missing = (Object.entries(cost) as [Resource, number | undefined][]).filter(
        ([r, need]) => (player.resources[r] ?? 0) < (need ?? 0)
      );
      if (missing.length === 1) return missing[0]![0];
    }
    // Avoid exceeding 7 cards with an idle surplus resource
    if (this.totalResources(player) >= 7) {
      return [...RESOURCES].sort((a, b) => (player.resources[a] ?? 0) - (player.resources[b] ?? 0))[0]!;
    }
    return null;
  }

  private totalResources(player: CatanPlayer): number {
    return RESOURCES.reduce((sum, r) => sum + (player.resources[r] ?? 0), 0);
  }

  private isFavorableTrade(trade: ICatanTradeOffer): boolean {
    let gain = 0;
    for (const r of RESOURCES) {
      gain += (trade.offer[r] ?? 0) - (trade.request[r] ?? 0);
    }
    return gain >= 1;
  }

  private pushIf(outcome: ICatanAction[], action: ICatanAction | null): void {
    if (action) outcome.push(action);
  }
}