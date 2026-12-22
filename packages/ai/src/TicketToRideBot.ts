import { playerId, type IGameEngine, type PlayerId } from '@packages/engine-core';
import {
  areCitiesConnected,
  canClaimRoute,
  CITIES,
  getPlayerRoutes,
  ROUTES,
  TRAIN_COLORS,
  type CityId,
  type IRoute,
  type ITtrPlayer,
  type TicketToRideAction,
  type TicketToRideEvent,
  type TicketToRideState,
  type TrainColor
} from '@packages/ticket-to-ride-engine';
import type { IBotStrategy } from './IBotStrategy';

type TtrEngineType = IGameEngine<TicketToRideState, TicketToRideAction, TicketToRideEvent>;

interface ClaimOption {
  readonly route: IRoute;
  readonly cardColor: TrainColor;
  readonly locomotives: number;
  readonly priorityScore: number;
}

function isDoublePartnerBlockedForPlayer(
  state: TicketToRideState,
  pid: PlayerId,
  route: IRoute
): boolean {
  if (!route.doublePartnerId) return false;
  const partnerOwner = state.claimedRoutes[route.doublePartnerId];
  if (!partnerOwner) return false;
  if (state.players.length <= 3) return true;
  return partnerOwner === pid;
}

/**
 * Shortest-path (Dijkstra) planner over the North America map:
 * - Already-owned routes cost 0.
 * - Claimable open routes (with enough remaining trains) cost `route.length`.
 * Returns the set of open route IDs along shortest paths for incomplete tickets.
 */
function findTicketPlan(
  state: TicketToRideState,
  player: ITtrPlayer
): {
  neededRoutes: Set<string>;
  neededColors: Set<TrainColor>;
  allTicketsCompleted: boolean;
} {
  const ownedRoutes = getPlayerRoutes(state.claimedRoutes, player.id);
  const incomplete = player.tickets.filter(
    t => !areCitiesConnected(ownedRoutes, t.cityA, t.cityB)
  );

  if (incomplete.length === 0) {
    return {
      neededRoutes: new Set(),
      neededColors: new Set(),
      allTicketsCompleted: true
    };
  }

  // Build adjacency list of usable routes (owned = 0 cost, open = route.length cost)
  const adj = new Map<CityId, Array<{ to: CityId; route: IRoute; cost: number }>>();
  for (const r of ROUTES) {
    const owner = state.claimedRoutes[r.id];
    let cost: number;
    if (owner === player.id) {
      cost = 0;
    } else if (!owner && !isDoublePartnerBlockedForPlayer(state, player.id, r) && player.remainingTrains >= r.length) {
      cost = r.length;
    } else {
      continue;
    }
    let listA = adj.get(r.cityA);
    if (!listA) {
      listA = [];
      adj.set(r.cityA, listA);
    }
    listA.push({ to: r.cityB, route: r, cost });

    let listB = adj.get(r.cityB);
    if (!listB) {
      listB = [];
      adj.set(r.cityB, listB);
    }
    listB.push({ to: r.cityA, route: r, cost });
  }

  const neededRoutes = new Set<string>();
  const neededColors = new Set<TrainColor>();

  for (const ticket of incomplete) {
    const dist = new Map<CityId, number>();
    const prev = new Map<CityId, { from: CityId; route: IRoute }>();
    const visited = new Set<CityId>();
    for (const c of CITIES) {
      dist.set(c.id, Infinity);
    }
    dist.set(ticket.cityA, 0);

    for (let iter = 0; iter < CITIES.length; iter++) {
      let bestCity: CityId | null = null;
      let bestDist = Infinity;
      for (const [city, d] of dist.entries()) {
        if (!visited.has(city) && d < bestDist) {
          bestDist = d;
          bestCity = city;
        }
      }
      if (bestCity === null || bestCity === ticket.cityB) break;
      visited.add(bestCity);

      const edges = adj.get(bestCity);
      if (!edges) continue;
      for (const edge of edges) {
        const alt = bestDist + edge.cost;
        if (alt < (dist.get(edge.to) ?? Infinity)) {
          dist.set(edge.to, alt);
          prev.set(edge.to, { from: bestCity, route: edge.route });
        }
      }
    }

    let curr: CityId | undefined = ticket.cityB;
    while (curr && curr !== ticket.cityA) {
      const step = prev.get(curr);
      if (!step) break;
      if (!state.claimedRoutes[step.route.id]) {
        neededRoutes.add(step.route.id);
        if (step.route.color !== 'GRAY') {
          neededColors.add(step.route.color);
        }
      }
      curr = step.from;
    }
  }

  return {
    neededRoutes,
    neededColors,
    allTicketsCompleted: false
  };
}

function findBestClaimOption(
  state: TicketToRideState,
  player: ITtrPlayer,
  neededRoutes: Set<string>
): ClaimOption | null {
  let best: ClaimOption | null = null;

  for (const route of ROUTES) {
    if (state.claimedRoutes[route.id]) continue;
    if (player.remainingTrains < route.length) continue;

    const candidateColors: TrainColor[] =
      route.color === 'GRAY' ? [...TRAIN_COLORS] : [route.color];

    // Pick the color option requiring the fewest Locomotives (and most abundant color on GRAY)
    let chosenColor: TrainColor | null = null;
    let chosenLocos = Infinity;
    let bestReserve = -1;

    for (const color of candidateColors) {
      const have = player.hand[color];
      const locosNeeded = Math.max(0, route.length - have);
      if (canClaimRoute(state, player, route, color, locosNeeded)) {
        const reserveAfter = have - (route.length - locosNeeded);
        if (
          locosNeeded < chosenLocos ||
          (locosNeeded === chosenLocos && reserveAfter > bestReserve)
        ) {
          chosenColor = color;
          chosenLocos = locosNeeded;
          bestReserve = reserveAfter;
        }
      }
    }

    if (!chosenColor) continue;

    const isTicketRoute = neededRoutes.has(route.id);
    const priorityScore =
      (isTicketRoute ? 100 : 0) +
      route.length * 10 -
      chosenLocos * 3 +
      (route.doublePartnerId ? 2 : 0);

    if (!best || priorityScore > best.priorityScore) {
      best = {
        route,
        cardColor: chosenColor,
        locomotives: chosenLocos,
        priorityScore
      };
    }
  }

  return best;
}

/**
 * Ticket-aware AI bot for Ticket to Ride.
 * Plans shortest-path corridors toward incomplete Destination Tickets, collects
 * matching Train Car cards, and claims high-priority routes using minimal wilds.
 */
export class TicketToRideBot
  implements IBotStrategy<TicketToRideState, TicketToRideAction, TicketToRideEvent>
{
  decide(
    state: TicketToRideState,
    actingPlayerId: string,
    engine: TtrEngineType
  ): TicketToRideAction {
    const pid = playerId(actingPlayerId);
    const player = state.players.find(p => p.id === pid);
    if (!player) {
      return { type: 'PASS_TURN', playerId: pid };
    }

    const candidate = this.chooseAction(state, player);
    if (engine.isValidAction(state, candidate)) {
      return candidate;
    }

    for (const fallback of this.fallbacks(state, player)) {
      if (engine.isValidAction(state, fallback)) {
        return fallback;
      }
    }

    return candidate;
  }

  private chooseAction(state: TicketToRideState, player: ITtrPlayer): TicketToRideAction {
    if (state.phase === 'INITIAL_TICKETS') {
      const sorted = [...player.pendingTickets].sort((a, b) => a.points - b.points);
      const keepIds =
        sorted.every(t => t.points <= 11)
          ? sorted.map(t => t.id)
          : sorted.slice(0, 2).map(t => t.id);
      return { type: 'KEEP_TICKETS', playerId: player.id, ticketIds: keepIds };
    }

    if (state.turnSubPhase === 'DRAW_TICKETS') {
      const owned = getPlayerRoutes(state.claimedRoutes, player.id);
      const completed = player.pendingTickets.filter(t =>
        areCitiesConnected(owned, t.cityA, t.cityB)
      );
      if (completed.length > 0) {
        return {
          type: 'KEEP_TICKETS',
          playerId: player.id,
          ticketIds: completed.map(t => t.id)
        };
      }
      const easiest = [...player.pendingTickets].sort((a, b) => a.points - b.points)[0];
      return {
        type: 'KEEP_TICKETS',
        playerId: player.id,
        ticketIds: easiest ? [easiest.id] : []
      };
    }

    const plan = findTicketPlan(state, player);

    if (state.turnSubPhase === 'DRAW_CARDS') {
      return this.pickTrainDraw(state, player, plan.neededColors, false);
    }

    // TURN_START
    const bestClaim = findBestClaimOption(state, player, plan.neededRoutes);
    if (bestClaim) {
      const isTicketRoute = plan.neededRoutes.has(bestClaim.route.id);
      const finishingPush = player.remainingTrains <= 12 || state.finalRoundTriggerPlayerId !== null;
      const handFull = player.handCount >= 11;
      if (isTicketRoute || finishingPush || handFull || bestClaim.route.length >= 4) {
        return {
          type: 'CLAIM_ROUTE',
          playerId: player.id,
          routeId: bestClaim.route.id,
          cardColor: bestClaim.cardColor,
          locomotives: bestClaim.locomotives
        };
      }
    }

    if (
      plan.allTicketsCompleted &&
      player.remainingTrains >= 18 &&
      state.destinationDeckCount > 0 &&
      player.ticketCount < 5
    ) {
      return { type: 'DRAW_TICKETS', playerId: player.id };
    }

    if (state.trainDeckCount + state.trainDiscardCount > 0 || state.faceUpCards.some(c => c !== null)) {
      return this.pickTrainDraw(state, player, plan.neededColors, true);
    }

    if (bestClaim) {
      return {
        type: 'CLAIM_ROUTE',
        playerId: player.id,
        routeId: bestClaim.route.id,
        cardColor: bestClaim.cardColor,
        locomotives: bestClaim.locomotives
      };
    }

    if (state.destinationDeckCount > 0) {
      return { type: 'DRAW_TICKETS', playerId: player.id };
    }

    return { type: 'PASS_TURN', playerId: player.id };
  }

  private pickTrainDraw(
    state: TicketToRideState,
    player: ITtrPlayer,
    neededColors: Set<TrainColor>,
    allowLoco: boolean
  ): TicketToRideAction {
    // 1. Prefer a non-locomotive face-up card matching a needed ticket route color
    for (let i = 0; i < state.faceUpCards.length; i++) {
      const card = state.faceUpCards[i];
      if (card && card !== 'LOCOMOTIVE' && neededColors.has(card)) {
        return { type: 'DRAW_TRAIN_CARD', playerId: player.id, source: i };
      }
    }

    // 2. Prefer a non-locomotive face-up card matching the color we already hold most of
    let bestSlot = -1;
    let bestCount = -1;
    for (let i = 0; i < state.faceUpCards.length; i++) {
      const card = state.faceUpCards[i];
      if (card && card !== 'LOCOMOTIVE') {
        const count = player.hand[card];
        if (count >= 2 && count > bestCount) {
          bestCount = count;
          bestSlot = i;
        }
      }
    }
    if (bestSlot !== -1) {
      return { type: 'DRAW_TRAIN_CARD', playerId: player.id, source: bestSlot };
    }

    // 3. Blind draw from deck if cards remain
    if (state.trainDeckCount + state.trainDiscardCount > 0) {
      return { type: 'DRAW_TRAIN_CARD', playerId: player.id, source: 'DECK' };
    }

    // 4. Take any legal face-up card
    for (let i = 0; i < state.faceUpCards.length; i++) {
      const card = state.faceUpCards[i];
      if (card && (allowLoco || card !== 'LOCOMOTIVE')) {
        return { type: 'DRAW_TRAIN_CARD', playerId: player.id, source: i };
      }
    }

    return { type: 'DRAW_TRAIN_CARD', playerId: player.id, source: 'DECK' };
  }

  private *fallbacks(state: TicketToRideState, player: ITtrPlayer): Iterable<TicketToRideAction> {
    if (state.phase === 'INITIAL_TICKETS') {
      yield {
        type: 'KEEP_TICKETS',
        playerId: player.id,
        ticketIds: player.pendingTickets.slice(0, 2).map(t => t.id)
      };
      return;
    }

    if (state.turnSubPhase === 'DRAW_TICKETS') {
      yield {
        type: 'KEEP_TICKETS',
        playerId: player.id,
        ticketIds: player.pendingTickets.slice(0, 1).map(t => t.id)
      };
      return;
    }

    yield { type: 'DRAW_TRAIN_CARD', playerId: player.id, source: 'DECK' };
    for (let i = 0; i < state.faceUpCards.length; i++) {
      yield { type: 'DRAW_TRAIN_CARD', playerId: player.id, source: i };
    }

    const anyClaim = findBestClaimOption(state, player, new Set());
    if (anyClaim) {
      yield {
        type: 'CLAIM_ROUTE',
        playerId: player.id,
        routeId: anyClaim.route.id,
        cardColor: anyClaim.cardColor,
        locomotives: anyClaim.locomotives
      };
    }

    yield { type: 'DRAW_TICKETS', playerId: player.id };
    yield { type: 'PASS_TURN', playerId: player.id };
  }
}
