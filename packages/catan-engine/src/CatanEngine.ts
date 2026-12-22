import { playerId, GAME_CONFIGS, type IGameEngine, type IRandomProvider, type Result, type IStateTransition, type PlayerId } from '@packages/engine-core';
import type { ICatanState, ICatanAction, ICatanEvent, CatanPlayer, ResourceType, Hex, Vertex, Edge, DevCardType } from './types';
import { generateBoard, boardGraph } from './board';

type TradeableResource = Exclude<ResourceType, 'DESERT'>;
const VALID_RESOURCES = new Set<string>(['WOOD', 'BRICK', 'SHEEP', 'WHEAT', 'ORE']);

function isValidResource(resource: string): resource is TradeableResource {
  return VALID_RESOURCES.has(resource);
}

function getOwn<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(record, key)
    ? record[key]
    : undefined;
}

function isValidResourceMap(resources: Record<string, number> | undefined | null): boolean {
  if (!resources || typeof resources !== 'object') return false;
  return Object.entries(resources).every(([res, count]) =>
    isValidResource(res) && typeof count === 'number' && Number.isInteger(count) && count >= 0
  );
}

// Helper type to allow mutating the cloned state in reduce
type MutableCatanState = {
  -readonly [P in keyof ICatanState]:
    P extends 'players' ? CatanPlayer[] :
    P extends 'board' ? { hexes: Hex[]; vertices: Record<string, Vertex>; edges: Record<string, Edge> } :
    P extends 'pendingDiscards' ? Record<PlayerId, number> :
    P extends 'devCardDeck' ? DevCardType[] :
    ICatanState[P];
};

function calculateLongestRoad(playerId: PlayerId, board: ICatanState['board']): number {
  const playerEdges = Object.keys(board.edges).filter(eId => (board.edges[eId] as Edge).owner === playerId);
  if (playerEdges.length === 0) return 0;
  
  // Bitmask over the 72 fixed Catan board edges; bit i = 1 means edge i visited.
  // Edge IDs from boardGraph are per-game but all boards have exactly 72 edges;
  // we map each edgeId to a compact integer index via a static lookup.
  const EDGE_COUNT = 72;
  const edgeToBit = new Map<string, number>();
  let bitIndex = 0;
  for (const eId of Object.keys(boardGraph.edges)) {
    edgeToBit.set(eId, bitIndex++);
  }
  
  let maxLength = 0;
  // Fixed-size bitmask: 72 edges → 5 × 16‑bit words (indices 0‑4 always valid)
  const visited = new Uint16Array(Math.ceil(EDGE_COUNT / 16));

  function dfs(vertexId: string, visitedEdges: Readonly<Uint16Array>): number {
    let maxSubPath = 0;
    // Use boardGraph.vertices for adjacent edges, board.vertices for building check
    const graphVertex = boardGraph.vertices[vertexId];
    if (!graphVertex) return 0;
    const boardVertex = board.vertices[vertexId];
    // Block paths through opponent-occupied vertices (settlements/cities)
    if (boardVertex && boardVertex.building && boardVertex.owner !== playerId) return 0;
    const adjacentEdges = graphVertex.adjacentEdges;
    
    for (const edgeId of adjacentEdges) {
      const graphEdge = boardGraph.edges[edgeId];
      if (!graphEdge) continue;
      const bitIdx = edgeToBit.get(edgeId);
      if (bitIdx === undefined) continue;
      const wordIdx = bitIdx >> 4;   // which 16-word (0‑4 safe)
      const bitWithin = 1 << (bitIdx & 0xF);
      // wordIdx is always < visited.length because EDGE_COUNT=72 → ceil(72/16)=5
      if ((visitedEdges as any)[wordIdx] & bitWithin) continue; // already visited
      
      const edgeOwner: PlayerId | null = (board.edges[edgeId] as Edge).owner;
      if (edgeOwner !== playerId) continue;
      
      // Mark visited
      const newVisited = visitedEdges.slice(); // copy-on-write for recursion
      (newVisited as any)[wordIdx] |= bitWithin; // wordIdx in range by invariant
      
      const nextVertices = graphEdge.adjacentVertices.filter((v2: string) => v2 !== vertexId);
      for (const nextVertex of nextVertices) {
        const subLength = 1 + dfs(nextVertex, newVisited);
        if (subLength > maxSubPath) maxSubPath = subLength;
      }
    }
    
    return maxSubPath;
  }

  // Memoization map: vertexId + visited bitmask → longest path from this state
  const memo = new Map<string, number>();

  function dfsWithMemo(vertexId: string, visitedEdges: Readonly<Uint16Array>): number {
    // Create a hash key from vertexId and visited mask
    let hashKey = vertexId;
    // Add word values to the hash key
    for (let w = 0; w < visitedEdges.length; w++) {
      hashKey += `|${visitedEdges[w]}`;
    }
    if (memo.has(hashKey)) return memo.get(hashKey)!;
    
    // Use boardGraph.vertices for adjacent edges, board.vertices for building check
    const graphVertex = boardGraph.vertices[vertexId];
    if (!graphVertex) { memo.set(hashKey, 0); return 0; }
    const boardVertex = board.vertices[vertexId];
    // Block paths through opponent-occupied vertices (settlements/cities)
    if (boardVertex && boardVertex.building && boardVertex.owner !== playerId) { memo.set(hashKey, 0); return 0; }
    
    let maxSubPath = 0;
    const adjacentEdges = graphVertex.adjacentEdges;
    
    for (const edgeId of adjacentEdges) {
      const graphEdge = boardGraph.edges[edgeId];
      if (!graphEdge) continue;
      const bitIdx = edgeToBit.get(edgeId);
      if (bitIdx === undefined) continue;
      const wordIdx = bitIdx >> 4;
      const bitWithin = 1 << (bitIdx & 0xF);
      if ((visitedEdges as any)[wordIdx] & bitWithin) continue; // already visited
      
      const edgeOwner: PlayerId | null = (board.edges[edgeId] as Edge).owner;
      if (edgeOwner !== playerId) continue;
      
      // Mark visited
      const newVisited = visitedEdges.slice(); // copy-on-write for recursion
      (newVisited as any)[wordIdx] |= bitWithin; // wordIdx in range by invariant
      
      const nextVertices = graphEdge.adjacentVertices.filter((v2: string) => v2 !== vertexId);
      for (const nextVertex of nextVertices) {
        const subLength = 1 + dfsWithMemo(nextVertex, newVisited);
        if (subLength > maxSubPath) maxSubPath = subLength;
      }
    }
    
    memo.set(hashKey, maxSubPath);
    return maxSubPath;
  }

  for (const edgeId of playerEdges) {
    const graphEdge = boardGraph.edges[edgeId];
    if (!graphEdge) continue;
    const bitIdx = edgeToBit.get(edgeId);
    if (bitIdx === undefined) continue;
    const wordIdx = bitIdx >> 4;
    const bitWithin = 1 << (bitIdx & 0xF);
    // wordIdx in range by invariant (EDGE_COUNT=72 → 5 words)
    const initVisited = new Uint16Array(Math.ceil(EDGE_COUNT / 16));
    // Do NOT pre-mark the initial edge - start with empty visited state like the original
    
    const nextVertices = graphEdge.adjacentVertices.filter((v2: string) => v2 !== undefined as unknown as string);
    for (const vId of nextVertices) {
      const len = dfsWithMemo(vId, initVisited);
      if (len > maxLength) maxLength = len;
    }
  }
  
  return maxLength;
}

function isLegalInitialVertex(board: ICatanState['board'], vertexId: string): boolean {
  const vertex = getOwn(board.vertices, vertexId);
  const graphVertex = getOwn(boardGraph.vertices, vertexId);
  if (!vertex || !graphVertex || vertex.building) return false;
  return !graphVertex.adjacentVertices.some(adj => board.vertices[adj]?.building);
}

function advanceInitialPlacement(nextState: MutableCatanState, currentState: Readonly<ICatanState>) {
  const order = [...currentState.placementOrder];
  const nextIndex = currentState.placementIndex + 1;
  let nextOrder = order;
  let nextPlacementIndex = nextIndex;
  let nextPlayerId: PlayerId;

  if (nextIndex < order.length) {
    nextPlayerId = order[nextIndex]!;
  } else if (currentState.turnPhase === 'INITIAL_PLACEMENT_1') {
    nextOrder = [...order].reverse();
    nextPlacementIndex = 0;
    nextPlayerId = nextOrder[0]!;
    nextState.turnPhase = 'INITIAL_PLACEMENT_2';
  } else {
    nextPlacementIndex = 0;
    nextPlayerId = order[0]!;
    nextState.turnPhase = 'MAIN_TURN';
  }

  nextState.placementOrder = nextOrder;
  nextState.placementIndex = nextPlacementIndex;
  nextState.placementStep = 'SETTLEMENT';
  nextState.pendingRoadVertex = null;
  nextState.activePlayerId = nextPlayerId;
}

// Checks whether an edge is connected to an existing network owned by the player,
// optionally counting another edge (edgeId2) that is being placed in the same action
// as part of the network to allow chained placement (e.g. Road Building).
function isEdgeConnectedToNetwork(
  board: ICatanState['board'],
  edgeId: string,
  playerId: PlayerId,
  additionallyOwned: string[] = []
): boolean {
  const graphEdge = getOwn(boardGraph.edges, edgeId);
  if (!graphEdge) return false;
  const owned = new Set<string>(additionallyOwned);
  for (const vId of graphEdge.adjacentVertices) {
    const v = board.vertices[vId];
    if (v && v.owner === playerId) return true;
  }
  for (const vId of graphEdge.adjacentVertices) {
    for (const adjEdgeId of boardGraph.vertices[vId]!.adjacentEdges) {
      if (owned.has(adjEdgeId)) return true;
      if (board.edges[adjEdgeId]?.owner === playerId) return true;
    }
  }
  return false;
}

function checkWinConditionAndAwards(nextState: MutableCatanState, events: ICatanEvent[]) {
  if (nextState.status === 'FINISHED') return;

  // 1. Recalculate Longest Road
  let activeMaxRoad = 0;
  let candidates: PlayerId[] = [];
  for (const p of nextState.players) {
    const len = calculateLongestRoad(p.id, nextState.board);
    if (len > activeMaxRoad) {
      activeMaxRoad = len;
      candidates = [p.id];
    } else if (len === activeMaxRoad) {
      candidates.push(p.id);
    }
  }
  
  if (activeMaxRoad >= 5) {
    if (candidates.length === 1 && candidates[0] !== nextState.longestRoadOwner) {
      nextState.longestRoadOwner = candidates[0]!;
      nextState.longestRoadLength = activeMaxRoad;
      events.push({ type: 'LONGEST_ROAD_AWARDED', playerId: candidates[0]!, length: activeMaxRoad });
    } else if (candidates.length > 1 && !candidates.includes(nextState.longestRoadOwner!)) {
      if (nextState.longestRoadOwner !== null) {
         nextState.longestRoadOwner = null;
         nextState.longestRoadLength = 4;
      }
    } else if (candidates.includes(nextState.longestRoadOwner!)) {
      nextState.longestRoadLength = activeMaxRoad;
    }
  } else {
    nextState.longestRoadOwner = null;
    nextState.longestRoadLength = 4;
  }
  
  // 2. Largest Army
  let maxArmy = nextState.largestArmySize || 2;
  for (const p of nextState.players) {
    const knights = p.playedDevelopmentCards.filter(c => c === 'KNIGHT').length;
    if (knights > maxArmy) {
      maxArmy = knights;
      nextState.largestArmyOwner = p.id;
      nextState.largestArmySize = knights;
      events.push({ type: 'LARGEST_ARMY_AWARDED', playerId: p.id, size: knights });
    }
  }

  // 3. Victory Points Calculation
  for (const p of nextState.players) {
    let vp = 0;
    Object.values(nextState.board.vertices).forEach(v => {
      if (v.owner === p.id) {
        if (v.building === 'SETTLEMENT') vp += 1;
        if (v.building === 'CITY') vp += 2;
      }
    });
    
    if (nextState.longestRoadOwner === p.id) vp += 2;
    if (nextState.largestArmyOwner === p.id) vp += 2;
    
    vp += p.developmentCards.filter(c => c.type === 'VICTORY_POINT').length;
    vp += p.playedDevelopmentCards.filter(c => c === 'VICTORY_POINT').length;
    
    p.victoryPoints = vp;
    
    if (vp >= 10 && nextState.activePlayerId === p.id) {
      nextState.winner = p.id;
      nextState.status = 'FINISHED';
      events.push({ type: 'GAME_OVER', winnerId: p.id });
      break;
    }
  }
}

export const CatanEngine: IGameEngine<ICatanState, ICatanAction, ICatanEvent> = {
  getInitialState(playerIds: PlayerId[], rng: IRandomProvider): ICatanState {
    if (playerIds.length < GAME_CONFIGS['catan'].minPlayers || playerIds.length > GAME_CONFIGS['catan'].maxPlayers) {
      throw new Error(`Catan requires ${GAME_CONFIGS['catan'].minPlayers} to ${GAME_CONFIGS['catan'].maxPlayers} players.`);
    }

    const colors = ['#e11d48', '#2563eb', '#16a34a', '#d97706'];
    const players: CatanPlayer[] = playerIds.map((id, index) => ({
      id,
      color: colors[index % colors.length]!,
      resources: { WOOD: 0, BRICK: 0, SHEEP: 0, WHEAT: 0, ORE: 0 },
      victoryPoints: 0,
      developmentCards: [],
      playedDevelopmentCards: []
    }));

    // Generate Dev Card Deck
    const devCardDeck: DevCardType[] = [
      ...Array(14).fill('KNIGHT'),
      ...Array(5).fill('VICTORY_POINT'),
      ...Array(2).fill('ROAD_BUILDING'),
      ...Array(2).fill('YEAR_OF_PLENTY'),
      ...Array(2).fill('MONOPOLY')
    ];
    
    // Fisher-Yates shuffle with RNG
    for (let i = devCardDeck.length - 1; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      [devCardDeck[i], devCardDeck[j]] = [devCardDeck[j]!, devCardDeck[i]!];
    }

    const placementOrder = players.map(p => p.id);

    return {
      status: 'IN_PROGRESS',
      players,
      board: generateBoard(rng),
      turnPhase: 'INITIAL_PLACEMENT_1',
      hasRolled: false,
      pendingDiscards: {},
      devCardDeck,
      activePlayerId: placementOrder[0]!,
      activeTrade: null,
      longestRoadOwner: null,
      longestRoadLength: 4,
      largestArmyOwner: null,
      largestArmySize: 2,
      winner: null,
      playedDevCardThisTurn: false,
      placementOrder,
      placementIndex: 0,
      placementStep: 'SETTLEMENT',
      pendingRoadVertex: null
    };
  },

  reduce(
    currentState: Readonly<ICatanState>,
    action: Readonly<ICatanAction>,
    rng: IRandomProvider
  ): Result<IStateTransition<ICatanState, ICatanEvent>, string> {
    const activePlayerIndex = currentState.players.findIndex(p => p.id === currentState.activePlayerId);
    if (activePlayerIndex === -1) return { success: false, error: 'Invalid active player' };
    
    // Clone players (mutable) for mutations. The board is cloned lazily on first
    // mutation (clone-on-mutate / structural sharing): pure-resource, trade and
    // discard actions never materialize the 19-hex / 54-vertex / 72-edge board,
    // so the shallow board clone is fully skipped for them.
    const nextPlayers = currentState.players.map(p => ({ 
      ...p, 
      resources: { ...p.resources },
      developmentCards: p.developmentCards.map(c => ({ ...c })),
      playedDevelopmentCards: [...p.playedDevelopmentCards]
    }));
    const activePlayer = nextPlayers[activePlayerIndex]!;

    // `nextBoard` starts as the (read-only, shared) original board. Board actions
    // call `ensureBoard()` before their first write, which materializes a shallow
    // clone and swaps the reference held by `nextState.board`.
    const nextState: MutableCatanState = {
      ...currentState,
      players: nextPlayers,
      board: currentState.board as unknown as MutableCatanState['board'],
      pendingDiscards: { ...currentState.pendingDiscards },
      devCardDeck: [...currentState.devCardDeck],
      activeTrade: currentState.activeTrade ? { ...currentState.activeTrade } : null
    };
    let nextBoard: MutableCatanState['board'] = currentState.board as unknown as MutableCatanState['board'];
    let boardMaterialized = false;
    const ensureBoard = (): MutableCatanState['board'] => {
      if (!boardMaterialized) {
        const cloned: MutableCatanState['board'] = {
          hexes: [...currentState.board.hexes],
          vertices: { ...currentState.board.vertices },
          edges: { ...currentState.board.edges }
        };
        nextBoard = cloned;
        nextState.board = cloned;
        boardMaterialized = true;
      }
      return nextBoard;
    };

    const events: ICatanEvent[] = [];

    switch (action.type) {
      case 'RESTART_GAME': {
        if (!currentState.players.some(p => p.id === action.playerId)) {
          return { success: false, error: 'Player not found' };
        }
        // Rematch: rebuild a fresh game from the same player order. Short-circuits
        // before any board mutation, so it also works right after game over.
        const playerIds = nextState.players.map(p => p.id);
        const resetState = CatanEngine.getInitialState(playerIds, rng);
        return { success: true, data: { nextState: resetState, events: [{ type: 'GAME_RESTARTED' }] } };
      }

      case 'ROLL_DICE': {
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (currentState.turnPhase !== 'MAIN_TURN') return { success: false, error: 'Cannot roll now' };
        if (currentState.hasRolled) return { success: false, error: 'Already rolled this turn' };
        nextState.hasRolled = true;
        
        const dice1 = Math.floor(rng.next() * 6) + 1;
        const dice2 = Math.floor(rng.next() * 6) + 1;
        const total = dice1 + dice2;
        events.push({ type: 'DICE_ROLLED', dice1, dice2, total });

        if (total === 7) {
          // Check for discards
          let needsDiscard = false;
          nextPlayers.forEach(p => {
            const totalCards = Object.values(p.resources).reduce((sum, count) => sum + count, 0);
            if (totalCards > 7) {
              nextState.pendingDiscards[p.id] = Math.floor(totalCards / 2);
              needsDiscard = true;
            }
          });
          
          if (needsDiscard) {
            nextState.turnPhase = 'DISCARD_PHASE';
          } else {
            nextState.turnPhase = 'ROBBER_PLACEMENT';
          }
        } else {
          const resourceGains: Record<PlayerId, Record<Exclude<ResourceType, 'DESERT'>, number>> = {};
          
          nextBoard.hexes.forEach(hex => {
            if (hex.numberToken === total && !hex.hasRobber && hex.resource !== 'DESERT') {
              const hexId = hex.id;
              Object.values(nextBoard.vertices).forEach(vertex => {
                if (vertex.building && boardGraph.vertices[vertex.id]!.adjacentHexes.includes(hexId)) {
                  const ownerId = vertex.owner!;
                  const amount = vertex.building === 'CITY' ? 2 : 1;
                  
                  if (!resourceGains[ownerId]) {
                    resourceGains[ownerId] = { WOOD: 0, BRICK: 0, SHEEP: 0, WHEAT: 0, ORE: 0 };
                  }
                  resourceGains[ownerId][hex.resource as Exclude<ResourceType, 'DESERT'>] += amount;
                }
              });
            }
          });

          Object.entries(resourceGains).forEach(([pId, gains]) => {
            const player = nextPlayers.find(p => p.id === pId);
            if (player) {
              let gainedAnything = false;
              (Object.keys(gains) as (keyof typeof gains)[]).forEach(res => {
                if (gains[res] > 0) {
                  player.resources[res] += gains[res];
                  gainedAnything = true;
                }
              });
              
              if (gainedAnything) {
                events.push({ type: 'RESOURCES_RECEIVED', playerId: playerId(pId), resources: gains });
              }
            }
          });
        }

        return { success: true, data: { nextState, events } };
      }

      case 'PLACE_INITIAL_SETTLEMENT': {
        if (currentState.turnPhase !== 'INITIAL_PLACEMENT_1' && currentState.turnPhase !== 'INITIAL_PLACEMENT_2') {
          return { success: false, error: 'Not in initial placement' };
        }
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (currentState.placementStep !== 'SETTLEMENT') return { success: false, error: 'Must place a road first' };

        const vertexId = action.vertexId;
        const vertex = getOwn(nextBoard.vertices, vertexId);
        const graphVertex = getOwn(boardGraph.vertices, vertexId);
        if (!vertex || !graphVertex) return { success: false, error: 'Invalid vertex' };
        if (vertex.building) return { success: false, error: 'Vertex is already occupied' };

        for (const adj of graphVertex.adjacentVertices) {
          if (nextBoard.vertices[adj]?.building) {
            return { success: false, error: 'Distance rule violated' };
          }
        }

        ensureBoard().vertices[vertexId] = { ...vertex, owner: action.playerId, building: 'SETTLEMENT' };
        nextState.placementStep = 'ROAD';
        nextState.pendingRoadVertex = vertexId;

        events.push({ type: 'SETTLEMENT_BUILT', playerId: action.playerId, vertexId });
        checkWinConditionAndAwards(nextState, events);
        return { success: true, data: { nextState, events } };
      }

      case 'PLACE_INITIAL_ROAD': {
        if (currentState.turnPhase !== 'INITIAL_PLACEMENT_1' && currentState.turnPhase !== 'INITIAL_PLACEMENT_2') {
          return { success: false, error: 'Not in initial placement' };
        }
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (currentState.placementStep !== 'ROAD') return { success: false, error: 'Must place a settlement first' };

        const edgeId = action.edgeId;
        const edge = getOwn(nextBoard.edges, edgeId);
        if (!edge) return { success: false, error: 'Invalid edge' };
        if (edge.owner) return { success: false, error: 'Edge already occupied' };

        const pendingVertexId = currentState.pendingRoadVertex;
        if (!pendingVertexId) return { success: false, error: 'No settlement to attach road to' };
        const pendingGraph = getOwn(boardGraph.vertices, pendingVertexId);
        if (!pendingGraph || !pendingGraph.adjacentEdges.includes(edgeId)) {
          return { success: false, error: 'Road must connect to your settlement' };
        }

        ensureBoard().edges[edgeId] = { ...edge, owner: action.playerId };
        advanceInitialPlacement(nextState, currentState);

        events.push({ type: 'ROAD_BUILT', playerId: action.playerId, edgeId });
        checkWinConditionAndAwards(nextState, events);
        return { success: true, data: { nextState, events } };
      }

      case 'DISCARD_RESOURCES': {
        if (currentState.turnPhase !== 'DISCARD_PHASE') return { success: false, error: 'Not in discard phase' };
        if (!isValidResourceMap(action.resources)) return { success: false, error: 'Invalid resource type or amount' };
        
        const requiredAmount = currentState.pendingDiscards[action.playerId];
        if (!requiredAmount) return { success: false, error: 'You do not need to discard' };
        
        const discardAmount = Object.values(action.resources).reduce((sum, count) => sum + count, 0);
        if (discardAmount !== requiredAmount) return { success: false, error: `Must discard exactly ${requiredAmount} resources` };
        
        const playerIndex = nextPlayers.findIndex(p => p.id === action.playerId);
        if (playerIndex === -1) return { success: false, error: 'Invalid player' };
        const player = nextPlayers[playerIndex]!;
        
        for (const res of Object.keys(action.resources) as TradeableResource[]) {
          const count = action.resources[res] ?? 0;
          if (player.resources[res] < count) {
            return { success: false, error: `Not enough ${res} to discard` };
          }
          player.resources[res] -= count;
        }
        
        delete nextState.pendingDiscards[action.playerId];
        events.push({ type: 'RESOURCES_DISCARDED', playerId: action.playerId, amount: discardAmount });
        
        if (Object.keys(nextState.pendingDiscards).length === 0) {
          nextState.turnPhase = 'ROBBER_PLACEMENT';
        }
        
        return { success: true, data: { nextState, events } };
      }

      case 'MOVE_ROBBER': {
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (currentState.turnPhase !== 'ROBBER_PLACEMENT') return { success: false, error: 'Not in robber placement phase' };
        
        const targetHexIndex = nextBoard.hexes.findIndex(h => h.id === action.hexId);
        if (targetHexIndex === -1) return { success: false, error: 'Invalid hex' };
        if (nextBoard.hexes[targetHexIndex]!.hasRobber) return { success: false, error: 'Robber must move to a new hex' };
        
        // Remove from old hex
        const oldHexIndex = nextBoard.hexes.findIndex(h => h.hasRobber);
        if (oldHexIndex !== -1) {
          ensureBoard().hexes[oldHexIndex] = { ...nextBoard.hexes[oldHexIndex]!, hasRobber: false };
        }
        
        // Place on new hex
        ensureBoard().hexes[targetHexIndex] = { ...nextBoard.hexes[targetHexIndex]!, hasRobber: true };
        
        events.push({ type: 'ROBBER_MOVED', playerId: action.playerId, hexId: action.hexId });

        if (action.targetPlayerId) {
          if (action.targetPlayerId === action.playerId) return { success: false, error: 'Cannot steal from yourself' };
          const victim = nextPlayers.find(p => p.id === action.targetPlayerId);
          if (!victim) return { success: false, error: 'Invalid victim' };
          
          // Validate victim is adjacent
          const adjacentVertices = Object.keys(boardGraph.vertices).filter(vId => boardGraph.vertices[vId]!.adjacentHexes.includes(action.hexId));
          const hasVictimBuilding = adjacentVertices.some(vId => nextBoard.vertices[vId]?.owner === action.targetPlayerId);
          
          if (!hasVictimBuilding) return { success: false, error: 'Victim is not adjacent to hex' };
          
          const stealableResources: (keyof typeof victim.resources)[] = [];
          for (const res of Object.keys(victim.resources) as (keyof typeof victim.resources)[]) {
            for (let i = 0; i < victim.resources[res]; i++) {
              stealableResources.push(res);
            }
          }
          
          if (stealableResources.length > 0) {
            const stolenIndex = Math.floor(rng.next() * stealableResources.length);
            const stolenResource = stealableResources[stolenIndex]!;
            
            victim.resources[stolenResource] -= 1;
            activePlayer.resources[stolenResource] += 1;
            events.push({ type: 'STOLEN_RESOURCE', thiefId: action.playerId, victimId: action.targetPlayerId, resource: stolenResource as Exclude<ResourceType, 'DESERT'> });
          }
        }
        
        nextState.turnPhase = 'MAIN_TURN';
        return { success: true, data: { nextState, events } };
      }
      
      case 'BUILD_SETTLEMENT': {
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (currentState.turnPhase !== 'MAIN_TURN') return { success: false, error: 'Cannot build now' };
        
        if (activePlayer.resources.WOOD < 1 || activePlayer.resources.BRICK < 1 || 
            activePlayer.resources.SHEEP < 1 || activePlayer.resources.WHEAT < 1) {
          return { success: false, error: 'Not enough resources' };
        }

        const playerSettlements = Object.values(nextBoard.vertices).filter(v => v.owner === action.playerId && v.building === 'SETTLEMENT').length;
        if (playerSettlements >= 5) {
          return { success: false, error: 'Maximum settlements reached' };
        }

        const vertexId = action.vertexId;
        const vertex = getOwn(nextBoard.vertices, vertexId);
        const graphVertex = getOwn(boardGraph.vertices, vertexId);
        if (!vertex || !graphVertex) return { success: false, error: 'Invalid vertex' };
        if (vertex.building) return { success: false, error: 'Vertex is already occupied' };

        for (const adj of graphVertex.adjacentVertices) {
          if (nextBoard.vertices[adj]?.building) {
            return { success: false, error: 'Distance rule violated' };
          }
        }
        
        const hasConnectedRoad = graphVertex.adjacentEdges.some(edgeId => nextBoard.edges[edgeId]?.owner === action.playerId);
        
        const playerHasAnyRoads = Object.values(nextBoard.edges).some(e => e.owner === action.playerId);
        if (playerHasAnyRoads && !hasConnectedRoad) {
          return { success: false, error: 'Must build connected to a road' };
        }

        activePlayer.resources.WOOD -= 1;
        activePlayer.resources.BRICK -= 1;
        activePlayer.resources.SHEEP -= 1;
        activePlayer.resources.WHEAT -= 1;
        
        ensureBoard().vertices[vertexId] = { ...vertex, owner: action.playerId, building: 'SETTLEMENT' };

        events.push({ type: 'SETTLEMENT_BUILT', playerId: action.playerId, vertexId });
        checkWinConditionAndAwards(nextState, events);
        return { success: true, data: { nextState, events } };
      }

      case 'BUILD_ROAD': {
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (currentState.turnPhase !== 'MAIN_TURN') return { success: false, error: 'Cannot build now' };
        
        if (activePlayer.resources.WOOD < 1 || activePlayer.resources.BRICK < 1) {
          return { success: false, error: 'Not enough resources' };
        }

        const playerRoads = Object.values(nextBoard.edges).filter(e => e.owner === action.playerId).length;
        if (playerRoads >= 15) {
          return { success: false, error: 'Maximum roads reached' };
        }

        const edgeId = action.edgeId;
        const edge = getOwn(nextBoard.edges, edgeId);
        if (!edge) return { success: false, error: 'Invalid edge' };
        if (edge.owner) return { success: false, error: 'Edge already occupied' };

        const isConnected = isEdgeConnectedToNetwork(nextBoard, edgeId, action.playerId);
        
        const playerHasAnyBuildings = Object.values(nextBoard.vertices).some(v => v.owner === action.playerId);
        if (playerHasAnyBuildings && !isConnected) {
          return { success: false, error: 'Must build connected to a road or settlement' };
        }

        activePlayer.resources.WOOD -= 1;
        activePlayer.resources.BRICK -= 1;
        
        ensureBoard().edges[edgeId] = { ...edge, owner: action.playerId };
        
        events.push({ type: 'ROAD_BUILT', playerId: action.playerId, edgeId });
        checkWinConditionAndAwards(nextState, events);
        return { success: true, data: { nextState, events } };
      }

      case 'UPGRADE_CITY': {
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (currentState.turnPhase !== 'MAIN_TURN') return { success: false, error: 'Cannot build now' };
        
        if (activePlayer.resources.ORE < 3 || activePlayer.resources.WHEAT < 2) {
          return { success: false, error: 'Not enough resources' };
        }

        const playerCities = Object.values(nextBoard.vertices).filter(v => v.owner === action.playerId && v.building === 'CITY').length;
        if (playerCities >= 4) {
          return { success: false, error: 'Maximum cities reached' };
        }

        const vertexId = action.vertexId;
        const vertex = getOwn(nextBoard.vertices, vertexId);
        if (!vertex) return { success: false, error: 'Invalid vertex' };
        if (vertex.owner !== action.playerId || vertex.building !== 'SETTLEMENT') {
          return { success: false, error: 'Must have a settlement to upgrade' };
        }

        activePlayer.resources.ORE -= 3;
        activePlayer.resources.WHEAT -= 2;
        
        ensureBoard().vertices[vertexId] = { ...vertex, building: 'CITY' };

        events.push({ type: 'CITY_UPGRADED', playerId: action.playerId, vertexId });
        checkWinConditionAndAwards(nextState, events);
        return { success: true, data: { nextState, events } };
      }

      case 'TRADE_BANK': {
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (currentState.turnPhase !== 'MAIN_TURN') return { success: false, error: 'Cannot trade now' };
        
        const { offerResource, requestResource, amount } = action;
        if (!Number.isInteger(amount) || amount <= 0) return { success: false, error: 'Invalid amount' };
        if (offerResource === 'DESERT' || requestResource === 'DESERT') return { success: false, error: 'Cannot trade desert' };
        if (!isValidResource(offerResource) || !isValidResource(requestResource)) {
          return { success: false, error: 'Invalid resource type' };
        }
        if (offerResource === requestResource) {
          return { success: false, error: 'Cannot trade matching resources' };
        }
        
        // Find best exchange rate for offerResource
        let bestRate = 4;
        
        // Check ports owned by player
        Object.values(nextBoard.vertices).forEach(vertex => {
          if (vertex.owner === action.playerId && vertex.building) {
            // Check adjacent edges for ports
            const adjacentEdges = boardGraph.vertices[vertex.id]!.adjacentEdges;
            adjacentEdges.forEach(eId => {
              const edge = nextBoard.edges[eId];
              if (edge && edge.port) {
                if (edge.port === '3:1') {
                  bestRate = Math.min(bestRate, 3);
                } else if (edge.port === offerResource) {
                  bestRate = Math.min(bestRate, 2);
                }
              }
            });
          }
        });
        
        const totalCost = bestRate * amount;
        if (activePlayer.resources[offerResource as keyof typeof activePlayer.resources] < totalCost) {
          return { success: false, error: 'Not enough resources' };
        }
        
        activePlayer.resources[offerResource as keyof typeof activePlayer.resources] -= totalCost;
        activePlayer.resources[requestResource as keyof typeof activePlayer.resources] += amount;
        
        events.push({ type: 'BANK_TRADE', playerId: action.playerId, offerResource, requestResource, amount, cost: totalCost });
        return { success: true, data: { nextState, events } };
      }

      case 'PROPOSE_TRADE': {
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (currentState.turnPhase !== 'MAIN_TURN') return { success: false, error: 'Cannot trade now' };
        if (action.playerId === action.toPlayerId) return { success: false, error: 'Cannot trade with yourself' };
        if (!nextPlayers.some(p => p.id === action.toPlayerId)) return { success: false, error: 'Invalid recipient' };
        if (!isValidResourceMap(action.offer) || !isValidResourceMap(action.request)) {
          return { success: false, error: 'Invalid resource type or amount' };
        }
        
        // Validate offer
        for (const res of Object.keys(action.offer) as TradeableResource[]) {
          if (activePlayer.resources[res] < (action.offer[res] ?? 0)) {
            return { success: false, error: `Not enough ${res}` };
          }
        }
        
        nextState.activeTrade = {
          id: rng.next().toString(36).substring(2, 9),
          fromPlayerId: action.playerId,
          toPlayerId: action.toPlayerId,
          offer: { ...action.offer },
          request: { ...action.request }
        };
        
        events.push({ type: 'TRADE_PROPOSED', trade: nextState.activeTrade });
        return { success: true, data: { nextState, events } };
      }

      case 'ACCEPT_TRADE': {
        if (!currentState.activeTrade) return { success: false, error: 'No active trade' };
        if (action.playerId !== currentState.activeTrade.toPlayerId) return { success: false, error: 'Not the recipient' };
        
        const trade = currentState.activeTrade;
        const fromPlayer = nextPlayers.find(p => p.id === trade.fromPlayerId);
        const toPlayer = nextPlayers.find(p => p.id === trade.toPlayerId);
        
        if (!fromPlayer || !toPlayer) return { success: false, error: 'Invalid players' };
        
        // Double check resources for both
        for (const res of Object.keys(trade.offer) as (keyof typeof trade.offer)[]) {
          if (fromPlayer.resources[res] < trade.offer[res]) return { success: false, error: `Proposer does not have enough ${res}` };
        }
        for (const res of Object.keys(trade.request) as (keyof typeof trade.request)[]) {
          if (toPlayer.resources[res] < trade.request[res]) return { success: false, error: `You do not have enough ${res}` };
        }
        
        // Execute trade
        for (const res of Object.keys(trade.offer) as (keyof typeof trade.offer)[]) {
          fromPlayer.resources[res] -= trade.offer[res];
          toPlayer.resources[res] += trade.offer[res];
        }
        for (const res of Object.keys(trade.request) as (keyof typeof trade.request)[]) {
          fromPlayer.resources[res] += trade.request[res];
          toPlayer.resources[res] -= trade.request[res];
        }
        
        const tradeId = trade.id;
        nextState.activeTrade = null;
        events.push({ type: 'TRADE_ACCEPTED', tradeId });
        return { success: true, data: { nextState, events } };
      }

      case 'REJECT_TRADE': {
        if (!currentState.activeTrade) return { success: false, error: 'No active trade' };
        if (action.playerId !== currentState.activeTrade.toPlayerId) return { success: false, error: 'Not the recipient' };
        
        const tradeId = currentState.activeTrade.id;
        nextState.activeTrade = null;
        events.push({ type: 'TRADE_REJECTED', tradeId });
        return { success: true, data: { nextState, events } };
      }

      case 'BUY_DEV_CARD': {
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (currentState.turnPhase !== 'MAIN_TURN') return { success: false, error: 'Cannot buy development card now' };
        if (activePlayer.resources.ORE < 1 || activePlayer.resources.WHEAT < 1 || activePlayer.resources.SHEEP < 1) {
          return { success: false, error: 'Not enough resources' };
        }
        if (nextState.devCardDeck.length === 0) {
          return { success: false, error: 'Development card deck is empty' };
        }

        activePlayer.resources.ORE -= 1;
        activePlayer.resources.WHEAT -= 1;
        activePlayer.resources.SHEEP -= 1;

        const cardType = nextState.devCardDeck.pop()!;
        activePlayer.developmentCards.push({
          id: rng.next().toString(36).substring(2, 9),
          type: cardType,
          boughtThisTurn: true
        });

        events.push({ type: 'DEV_CARD_BOUGHT', playerId: action.playerId });
        checkWinConditionAndAwards(nextState, events);
        return { success: true, data: { nextState, events } };
      }

      case 'PLAY_KNIGHT': {
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (currentState.turnPhase !== 'MAIN_TURN') return { success: false, error: 'Cannot play development card now' };
        if (currentState.playedDevCardThisTurn) return { success: false, error: 'Already played a development card this turn' };
        const cardIndex = activePlayer.developmentCards.findIndex(c => c.type === 'KNIGHT' && !c.boughtThisTurn);
        if (cardIndex === -1) return { success: false, error: 'No playable Knight card' };

        activePlayer.developmentCards.splice(cardIndex, 1);
        activePlayer.playedDevelopmentCards.push('KNIGHT');
        nextState.playedDevCardThisTurn = true;
        
        events.push({ type: 'DEV_CARD_PLAYED', playerId: action.playerId, cardType: 'KNIGHT' });
        
        // Similar to MOVE_ROBBER but we need to put it into ROBBER_PLACEMENT phase first,
        // Wait, the action requires the hexId and targetPlayerId immediately.
        // Let's implement it like MOVE_ROBBER inline.
        const targetHexIndex = nextBoard.hexes.findIndex(h => h.id === action.hexId);
        if (targetHexIndex === -1) return { success: false, error: 'Invalid hex' };
        if (nextBoard.hexes[targetHexIndex]!.hasRobber) return { success: false, error: 'Robber already there' };

        // Remove old robber
        const oldHexIndex = nextBoard.hexes.findIndex(h => h.hasRobber);
        if (oldHexIndex !== -1) {
          ensureBoard().hexes[oldHexIndex] = { ...nextBoard.hexes[oldHexIndex]!, hasRobber: false };
        }

        ensureBoard().hexes[targetHexIndex] = { ...nextBoard.hexes[targetHexIndex]!, hasRobber: true };
        
        events.push({ type: 'ROBBER_MOVED', playerId: action.playerId, hexId: action.hexId });

        if (action.targetPlayerId) {
          if (action.targetPlayerId === action.playerId) return { success: false, error: 'Cannot steal from yourself' };
          const victim = nextPlayers.find(p => p.id === action.targetPlayerId);
          if (!victim) return { success: false, error: 'Invalid victim' };
          
          const adjacentVertices = Object.keys(boardGraph.vertices).filter(vId => boardGraph.vertices[vId]!.adjacentHexes.includes(action.hexId));
          const hasVictimBuilding = adjacentVertices.some(vId => nextBoard.vertices[vId]?.owner === action.targetPlayerId);
          
          if (!hasVictimBuilding) return { success: false, error: 'Victim is not adjacent to hex' };
          
          const stealableResources: (keyof typeof victim.resources)[] = [];
          for (const res of Object.keys(victim.resources) as (keyof typeof victim.resources)[]) {
            for (let i = 0; i < victim.resources[res]; i++) {
              stealableResources.push(res);
            }
          }
          
          if (stealableResources.length > 0) {
            const stolenIndex = Math.floor(rng.next() * stealableResources.length);
            const stolenResource = stealableResources[stolenIndex]!;
            
            victim.resources[stolenResource] -= 1;
            activePlayer.resources[stolenResource] += 1;
            events.push({ type: 'STOLEN_RESOURCE', thiefId: action.playerId, victimId: action.targetPlayerId, resource: stolenResource as Exclude<ResourceType, 'DESERT'> });
          }
        }
        
        checkWinConditionAndAwards(nextState, events);
        return { success: true, data: { nextState, events } };
      }

      case 'PLAY_YEAR_OF_PLENTY': {
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (currentState.turnPhase !== 'MAIN_TURN') return { success: false, error: 'Cannot play development card now' };
        if (currentState.playedDevCardThisTurn) return { success: false, error: 'Already played a development card this turn' };
        if (!isValidResource(action.resource1) || !isValidResource(action.resource2)) {
          return { success: false, error: 'Invalid resource type' };
        }
        const cardIndex = activePlayer.developmentCards.findIndex(c => c.type === 'YEAR_OF_PLENTY' && !c.boughtThisTurn);
        if (cardIndex === -1) return { success: false, error: 'No playable Year of Plenty card' };

        activePlayer.developmentCards.splice(cardIndex, 1);
        activePlayer.playedDevelopmentCards.push('YEAR_OF_PLENTY');
        nextState.playedDevCardThisTurn = true;
        
        activePlayer.resources[action.resource1] += 1;
        activePlayer.resources[action.resource2] += 1;

        events.push({ type: 'DEV_CARD_PLAYED', playerId: action.playerId, cardType: 'YEAR_OF_PLENTY' });
        return { success: true, data: { nextState, events } };
      }

      case 'PLAY_MONOPOLY': {
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (currentState.turnPhase !== 'MAIN_TURN') return { success: false, error: 'Cannot play development card now' };
        if (currentState.playedDevCardThisTurn) return { success: false, error: 'Already played a development card this turn' };
        if (!isValidResource(action.resource)) {
          return { success: false, error: 'Invalid resource type' };
        }
        const cardIndex = activePlayer.developmentCards.findIndex(c => c.type === 'MONOPOLY' && !c.boughtThisTurn);
        if (cardIndex === -1) return { success: false, error: 'No playable Monopoly card' };

        activePlayer.developmentCards.splice(cardIndex, 1);
        activePlayer.playedDevelopmentCards.push('MONOPOLY');
        nextState.playedDevCardThisTurn = true;
        
        let stolenCount = 0;
        nextPlayers.forEach(p => {
          if (p.id !== action.playerId) {
            const count = p.resources[action.resource];
            if (count > 0) {
              p.resources[action.resource] = 0;
              stolenCount += count;
            }
          }
        });
        
        activePlayer.resources[action.resource] += stolenCount;

        events.push({ type: 'DEV_CARD_PLAYED', playerId: action.playerId, cardType: 'MONOPOLY' });
        return { success: true, data: { nextState, events } };
      }

      case 'PLAY_ROAD_BUILDING': {
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (currentState.turnPhase !== 'MAIN_TURN') return { success: false, error: 'Cannot play development card now' };
        if (currentState.playedDevCardThisTurn) return { success: false, error: 'Already played a development card this turn' };
        const cardIndex = activePlayer.developmentCards.findIndex(c => c.type === 'ROAD_BUILDING' && !c.boughtThisTurn);
        if (cardIndex === -1) return { success: false, error: 'No playable Road Building card' };

        // For simplicity we will handle logic by just pretending they have resources to build 2 roads, 
        // wait, we should just assign the edges if valid. 
        // Re-using logic from BUILD_ROAD could be complex without resources.
        // Let's implement simple check.
        const playerRoads = Object.values(nextBoard.edges).filter(e => e.owner === action.playerId).length;
        const edges = [action.edgeId1];
        if (action.edgeId2) edges.push(action.edgeId2);

        // Validate uniqueness, existence and ownership
        if (new Set(edges).size !== edges.length) {
          return { success: false, error: 'Duplicate road placement' };
        }
        for (const edgeId of edges) {
          const edge = getOwn(nextBoard.edges, edgeId);
          if (!edge) return { success: false, error: `Invalid edge ${edgeId}` };
          if (edge.owner) return { success: false, error: `Edge ${edgeId} already occupied` };
        }

        // CRITICAL-4: enforce connectivity. The first road must connect to the
        // player's existing network; the second may connect to the network OR
        // to the just-placed first road.
        const playerHasAnyRoads = Object.values(nextBoard.edges).some(e => e.owner === action.playerId);
        const playerHasAnyBuildings = Object.values(nextBoard.vertices).some(v => v.owner === action.playerId);
        if (playerHasAnyRoads || playerHasAnyBuildings) {
          if (!isEdgeConnectedToNetwork(nextBoard, edges[0]!, action.playerId)) {
            return { success: false, error: 'First road must connect to your network' };
          }
          if (edges.length === 2 && !isEdgeConnectedToNetwork(nextBoard, edges[1]!, action.playerId, [edges[0]!])) {
            return { success: false, error: 'Second road must connect to your network or the first road' };
          }
        }

        // Enforce 15-road limit
        if (playerRoads + edges.length > 15) {
          return { success: false, error: 'Maximum roads reached' };
        }
        
        activePlayer.developmentCards.splice(cardIndex, 1);
        activePlayer.playedDevelopmentCards.push('ROAD_BUILDING');
        nextState.playedDevCardThisTurn = true;
        
        for (const edgeId of edges) {
          ensureBoard().edges[edgeId] = { ...nextBoard.edges[edgeId]!, owner: action.playerId };
          events.push({ type: 'ROAD_BUILT', playerId: action.playerId, edgeId });
        }
        
        events.push({ type: 'DEV_CARD_PLAYED', playerId: action.playerId, cardType: 'ROAD_BUILDING' });
        checkWinConditionAndAwards(nextState, events);
        return { success: true, data: { nextState, events } };
      }

      case 'CANCEL_TRADE': {
        if (!currentState.activeTrade) return { success: false, error: 'No active trade' };
        if (action.playerId !== currentState.activeTrade.fromPlayerId) return { success: false, error: 'Not the proposer' };
        
        const tradeId = currentState.activeTrade.id;
        nextState.activeTrade = null;
        events.push({ type: 'TRADE_CANCELLED', tradeId });
        return { success: true, data: { nextState, events } };
      }

      case 'END_TURN': {
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        if (!currentState.hasRolled) return { success: false, error: 'Must roll dice before ending turn' };
        nextState.hasRolled = false;
        const nextIndex = (activePlayerIndex + 1) % currentState.players.length;
        const nextPlayerId = currentState.players[nextIndex]!.id;
        
        // Reset boughtThisTurn for active player's cards
        activePlayer.developmentCards.forEach(c => {
          c.boughtThisTurn = false;
        });

        if (nextState.activeTrade) {
           events.push({ type: 'TRADE_CANCELLED', tradeId: nextState.activeTrade.id });
           nextState.activeTrade = null;
        }

        nextState.playedDevCardThisTurn = false;
        nextState.activePlayerId = nextPlayerId;
        events.push({ type: 'TURN_ENDED', nextPlayerId });
        checkWinConditionAndAwards(nextState, events);
        return { success: true, data: { nextState, events } };
      }

      // System-initiated timeout during MAIN_TURN. Unlike END_TURN it does not
      // require the player to have rolled, so an AFK / stalled player advances.
      // It is intentionally NOT valid during DISCARD_PHASE / ROBBER_PLACEMENT
      // (mandatory sub-phases) or the initial placement phases.
      case 'FORCE_END_TURN': {
        if (currentState.turnPhase !== 'MAIN_TURN') return { success: false, error: 'Cannot force end turn now' };
        if (action.playerId !== currentState.activePlayerId) return { success: false, error: 'Not your turn' };
        nextState.hasRolled = false;
        const nextIndex = (activePlayerIndex + 1) % currentState.players.length;
        const nextPlayerId = currentState.players[nextIndex]!.id;

        activePlayer.developmentCards.forEach(c => {
          c.boughtThisTurn = false;
        });

        if (nextState.activeTrade) {
          events.push({ type: 'TRADE_CANCELLED', tradeId: nextState.activeTrade.id });
          nextState.activeTrade = null;
        }

        nextState.playedDevCardThisTurn = false;
        nextState.activePlayerId = nextPlayerId;
        events.push({ type: 'TURN_TIMED_OUT', playerId: action.playerId, nextPlayerId });
        checkWinConditionAndAwards(nextState, events);
        return { success: true, data: { nextState, events } };
      }

      // System-initiated timeout for stalled mandatory sub-phases and initial placement.
      // Explicit AFK policies:
      // - DISCARD_PHASE: drops highest-count resources first (descending by hand count).
      // - ROBBER_PLACEMENT: moves robber to the Desert if available (else first non-robber hex) without stealing.
      // - INITIAL_PLACEMENT_*: places on the first legal vertex with an open adjacent edge, then attaches a road.
      case 'FORCE_SUBPHASE_STEP': {
        if (currentState.turnPhase === 'MAIN_TURN') {
          return { success: false, error: 'Use FORCE_END_TURN during MAIN_TURN' };
        }

        if (currentState.turnPhase === 'DISCARD_PHASE') {
          const requiredAmount = currentState.pendingDiscards[action.playerId];
          if (!requiredAmount) return { success: false, error: 'Player does not need to discard' };
          const player = nextPlayers.find(p => p.id === action.playerId);
          if (!player) return { success: false, error: 'Invalid player' };

          let remaining = requiredAmount;
          const orderedRes = (Object.keys(player.resources) as TradeableResource[])
            .sort((a, b) => player.resources[b] - player.resources[a]);
          for (const res of orderedRes) {
            if (remaining <= 0) break;
            const drop = Math.min(player.resources[res], remaining);
            player.resources[res] -= drop;
            remaining -= drop;
          }

          delete nextState.pendingDiscards[action.playerId];
          events.push({ type: 'RESOURCES_DISCARDED', playerId: action.playerId, amount: requiredAmount - remaining });
          if (Object.keys(nextState.pendingDiscards).length === 0) {
            nextState.turnPhase = 'ROBBER_PLACEMENT';
          }
          return { success: true, data: { nextState, events } };
        }

        if (action.playerId !== currentState.activePlayerId) {
          return { success: false, error: 'Not your turn' };
        }

        if (currentState.turnPhase === 'ROBBER_PLACEMENT') {
          const candidates = nextBoard.hexes.filter(h => !h.hasRobber);
          const targetHex = candidates.find(h => h.resource === 'DESERT') ?? candidates[0];
          if (!targetHex) return { success: false, error: 'No valid robber hex' };

          const oldHexIndex = nextBoard.hexes.findIndex(h => h.hasRobber);
          if (oldHexIndex !== -1) {
            ensureBoard().hexes[oldHexIndex] = { ...nextBoard.hexes[oldHexIndex]!, hasRobber: false };
          }
          const newHexIndex = nextBoard.hexes.findIndex(h => h.id === targetHex.id);
          ensureBoard().hexes[newHexIndex] = { ...nextBoard.hexes[newHexIndex]!, hasRobber: true };
          nextState.turnPhase = 'MAIN_TURN';
          events.push({ type: 'ROBBER_MOVED', playerId: action.playerId, hexId: targetHex.id });
          return { success: true, data: { nextState, events } };
        }

        // INITIAL_PLACEMENT_1 / INITIAL_PLACEMENT_2
        let anchorVertex = currentState.pendingRoadVertex;
        if (currentState.placementStep === 'SETTLEMENT') {
          const vertexId = Object.keys(nextBoard.vertices).find(vId =>
            isLegalInitialVertex(nextBoard, vId) &&
            (boardGraph.vertices[vId]?.adjacentEdges ?? []).some(eId => !nextBoard.edges[eId]?.owner)
          );
          if (!vertexId) return { success: false, error: 'No legal initial vertex' };
          ensureBoard().vertices[vertexId] = { ...nextBoard.vertices[vertexId]!, owner: action.playerId, building: 'SETTLEMENT' };
          events.push({ type: 'SETTLEMENT_BUILT', playerId: action.playerId, vertexId });
          anchorVertex = vertexId;
        }

        if (!anchorVertex) return { success: false, error: 'No settlement to attach road to' };
        const roadEdgeId = (boardGraph.vertices[anchorVertex]?.adjacentEdges ?? []).find(eId => !nextBoard.edges[eId]?.owner);
        if (!roadEdgeId) return { success: false, error: 'No legal initial road' };
        ensureBoard().edges[roadEdgeId] = { ...nextBoard.edges[roadEdgeId]!, owner: action.playerId };
        events.push({ type: 'ROAD_BUILT', playerId: action.playerId, edgeId: roadEdgeId });

        advanceInitialPlacement(nextState, currentState);
        checkWinConditionAndAwards(nextState, events);
        return { success: true, data: { nextState, events } };
      }

      default:
        return { success: false, error: 'Unknown action type' };
    }
  },

  isValidAction(currentState: Readonly<ICatanState>, action: Readonly<ICatanAction>): boolean {
    // Rematch is always legal (works from any seat and even after game over).
    if (action.type === 'RESTART_GAME') return currentState.players.some(p => p.id === action.playerId);
    if (currentState.status === 'FINISHED') return false;
    
    // DISCARD_RESOURCES can be sent by any player who needs to discard
    if (action.type === 'DISCARD_RESOURCES') {
      return !!currentState.pendingDiscards[action.playerId]
        && isValidResourceMap(action.resources);
    }

    if (action.type === 'FORCE_SUBPHASE_STEP') {
      if (currentState.turnPhase === 'DISCARD_PHASE') {
        return !!currentState.pendingDiscards[action.playerId];
      }
      return currentState.turnPhase !== 'MAIN_TURN' && action.playerId === currentState.activePlayerId;
    }
    
    // ACCEPT_TRADE / REJECT_TRADE can be sent by the trade recipient
    if (action.type === 'ACCEPT_TRADE' || action.type === 'REJECT_TRADE') {
      return !!currentState.activeTrade && currentState.activeTrade.toPlayerId === action.playerId;
    }
    
    // All other actions require being the active player
    if (action.playerId !== currentState.activePlayerId) return false;
    
    switch (action.type) {
      case 'ROLL_DICE':
        return currentState.turnPhase === 'MAIN_TURN' && !currentState.hasRolled;
      case 'MOVE_ROBBER':
        return currentState.turnPhase === 'ROBBER_PLACEMENT';
      case 'PLACE_INITIAL_SETTLEMENT':
        return (currentState.turnPhase === 'INITIAL_PLACEMENT_1' || currentState.turnPhase === 'INITIAL_PLACEMENT_2')
          && currentState.placementStep === 'SETTLEMENT';
      case 'PLACE_INITIAL_ROAD':
        return (currentState.turnPhase === 'INITIAL_PLACEMENT_1' || currentState.turnPhase === 'INITIAL_PLACEMENT_2')
          && currentState.placementStep === 'ROAD'
          && !!currentState.pendingRoadVertex;
      case 'BUILD_SETTLEMENT':
      case 'BUILD_ROAD':
      case 'UPGRADE_CITY':
      case 'BUY_DEV_CARD':
      case 'CANCEL_TRADE':
        return currentState.turnPhase === 'MAIN_TURN';
      case 'TRADE_BANK':
        return currentState.turnPhase === 'MAIN_TURN'
          && isValidResource(action.offerResource)
          && isValidResource(action.requestResource)
          && action.offerResource !== action.requestResource
          && Number.isInteger(action.amount)
          && action.amount > 0;
      case 'PROPOSE_TRADE':
        return currentState.turnPhase === 'MAIN_TURN'
          && action.playerId !== action.toPlayerId
          && currentState.players.some(p => p.id === action.toPlayerId)
          && isValidResourceMap(action.offer)
          && isValidResourceMap(action.request);
      case 'PLAY_KNIGHT':
      case 'PLAY_ROAD_BUILDING':
        return currentState.turnPhase === 'MAIN_TURN' && !currentState.playedDevCardThisTurn;
      case 'PLAY_YEAR_OF_PLENTY':
        return currentState.turnPhase === 'MAIN_TURN'
          && !currentState.playedDevCardThisTurn
          && isValidResource(action.resource1)
          && isValidResource(action.resource2);
      case 'PLAY_MONOPOLY':
        return currentState.turnPhase === 'MAIN_TURN'
          && !currentState.playedDevCardThisTurn
          && isValidResource(action.resource);
      case 'END_TURN':
        return currentState.turnPhase === 'MAIN_TURN' && currentState.hasRolled;
      case 'FORCE_END_TURN':
        // System timeout: valid during MAIN_TURN regardless of hasRolled so an
        // AFK player advances. Not valid during sub-phases or initial placement.
        return currentState.turnPhase === 'MAIN_TURN';
      default:
        return false;
    }
  },

  getStateForPlayer(currentState: Readonly<ICatanState>, playerId: PlayerId): ICatanState {
    // CRITICAL-2/3: hide hidden information for each player.
    // - opp's development cards: expose only the count (not id/type/boughtThisTurn)
    // - devCardDeck: expose only the remaining count (not the ordered contents)
    return {
      ...currentState,
      devCardDeck: Array.from({ length: currentState.devCardDeck.length }, () => 'HIDDEN' as DevCardType),
      players: currentState.players.map(p =>
        p.id === playerId
          ? p
          : { ...p, developmentCards: p.developmentCards.map(() => ({ id: 'HIDDEN', type: 'KNIGHT' as DevCardType, boughtThisTurn: false })) }
      )
    };
  }
};
