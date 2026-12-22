import {
  shuffleArray,
  type IGameEngine,
  type IRandomProvider,
  type IStateTransition,
  type PlayerId,
  type Result
} from '@packages/engine-core';
import {
  buildTrainCarDeck,
  countHandCards,
  createEmptyHand,
  DESTINATION_TICKETS,
  FACE_UP_LOCOMOTIVE_WIPE_THRESHOLD,
  FACE_UP_SLOT_COUNT,
  FINAL_ROUND_TRAIN_THRESHOLD,
  INITIAL_TICKET_DEAL_COUNT,
  INITIAL_TICKET_MIN_KEEP,
  INITIAL_TRAIN_HAND_SIZE,
  INITIAL_TRAINS_PER_PLAYER,
  isTrainColor,
  LONGEST_PATH_BONUS_POINTS,
  PLAYER_TRAIN_COLORS,
  ROUTE_SCORE_TABLE,
  TRAIN_COLORS,
  TURN_TICKET_DEAL_COUNT,
  TURN_TICKET_MIN_KEEP
} from './cards';
import { areCitiesConnected, computeLongestContinuousPath, getPlayerRoutes } from './graph';
import { ROUTE_MAP, ROUTES } from './map';
import type {
  IRoute,
  ITtrPlayer,
  TicketToRideAction,
  TicketToRideEvent,
  TicketToRideState,
  TrainCardType,
  TrainColor,
  TrainHand
} from './types';

function ok(
  nextState: TicketToRideState,
  events: TicketToRideEvent[]
): Result<IStateTransition<TicketToRideState, TicketToRideEvent>, string> {
  return { success: true, data: { nextState, events } };
}

function err(error: string): Result<IStateTransition<TicketToRideState, TicketToRideEvent>, string> {
  return { success: false, error };
}

function assertNever(value: never): never {
  throw new Error(`Unhandled action: ${JSON.stringify(value)}`);
}

function getPlayer(state: TicketToRideState, id: PlayerId): ITtrPlayer | undefined {
  return state.players.find(p => p.id === id);
}

function updatePlayer(
  players: readonly ITtrPlayer[],
  id: PlayerId,
  updater: (p: ITtrPlayer) => ITtrPlayer
): ITtrPlayer[] {
  return players.map(p => (p.id === id ? updater(p) : p));
}

function addCardToHand(hand: TrainHand, card: TrainCardType, delta = 1): Record<TrainCardType, number> {
  return {
    ...hand,
    [card]: hand[card] + delta
  };
}

function drawFromTrainDeck(
  deck: readonly TrainCardType[],
  discard: readonly TrainCardType[],
  rng: IRandomProvider,
  events: TicketToRideEvent[]
): { card: TrainCardType | null; deck: TrainCardType[]; discard: TrainCardType[] } {
  let currDeck = [...deck];
  let currDiscard = [...discard];

  if (currDeck.length === 0 && currDiscard.length > 0) {
    currDeck = shuffleArray(currDiscard, rng);
    currDiscard = [];
    events.push({ type: 'TRAIN_DECK_RESHUFFLED', count: currDeck.length });
  }

  if (currDeck.length === 0) {
    return { card: null, deck: currDeck, discard: currDiscard };
  }

  const card = currDeck[0]!;
  return {
    card,
    deck: currDeck.slice(1),
    discard: currDiscard
  };
}

function refillFaceUpDisplay(
  faceUp: readonly (TrainCardType | null)[],
  deck: readonly TrainCardType[],
  discard: readonly TrainCardType[],
  rng: IRandomProvider,
  events: TicketToRideEvent[]
): {
  faceUpCards: (TrainCardType | null)[];
  trainDeck: TrainCardType[];
  trainDiscardPile: TrainCardType[];
} {
  const slots: (TrainCardType | null)[] = Array.from(
    { length: FACE_UP_SLOT_COUNT },
    (_, i) => faceUp[i] ?? null
  );
  let currDeck = [...deck];
  let currDiscard = [...discard];

  for (let i = 0; i < FACE_UP_SLOT_COUNT; i++) {
    if (slots[i] === null) {
      const drawn = drawFromTrainDeck(currDeck, currDiscard, rng, events);
      slots[i] = drawn.card;
      currDeck = drawn.deck;
      currDiscard = drawn.discard;
    }
  }

  // Official 3-Locomotive face-up wipe rule (with mathematical guard against impossible pools).
  let wipeAttempts = 0;
  while (wipeAttempts < 20) {
    const locoCount = slots.filter(c => c === 'LOCOMOTIVE').length;
    if (locoCount < FACE_UP_LOCOMOTIVE_WIPE_THRESHOLD) break;

    const poolCards: TrainCardType[] = [];
    for (const c of slots) if (c !== null) poolCards.push(c);
    for (const c of currDeck) poolCards.push(c);
    for (const c of currDiscard) poolCards.push(c);

    const nonLocoCount = poolCards.filter(c => c !== 'LOCOMOTIVE').length;
    const minNonLocoNeeded = Math.max(0, Math.min(FACE_UP_SLOT_COUNT, poolCards.length) - 2);
    if (nonLocoCount < minNonLocoNeeded) {
      // Cannot mathematically form a face-up row with fewer than 3 Locomotives.
      break;
    }

    wipeAttempts++;
    for (let i = 0; i < FACE_UP_SLOT_COUNT; i++) {
      const c = slots[i];
      if (c !== null && c !== undefined) {
        currDiscard.push(c);
        slots[i] = null;
      }
    }
    events.push({ type: 'FACE_UP_WIPED', reason: 'THREE_LOCOMOTIVES' });

    for (let i = 0; i < FACE_UP_SLOT_COUNT; i++) {
      const drawn = drawFromTrainDeck(currDeck, currDiscard, rng, events);
      slots[i] = drawn.card;
      currDeck = drawn.deck;
      currDiscard = drawn.discard;
    }
  }

  return {
    faceUpCards: slots,
    trainDeck: currDeck,
    trainDiscardPile: currDiscard
  };
}

function isDoubleRoutePartnerBlocked(
  state: TicketToRideState,
  playerId: PlayerId,
  route: IRoute
): boolean {
  if (!route.doublePartnerId) return false;
  const partnerOwner = state.claimedRoutes[route.doublePartnerId];
  if (!partnerOwner) return false;
  if (state.players.length <= 3) return true;
  return partnerOwner === playerId;
}

export function canClaimRoute(
  state: TicketToRideState,
  player: ITtrPlayer,
  route: IRoute,
  cardColor: TrainColor,
  locomotives: number
): boolean {
  if (state.claimedRoutes[route.id]) return false;
  if (isDoubleRoutePartnerBlocked(state, player.id, route)) return false;
  if (player.remainingTrains < route.length) return false;
  if (!Number.isInteger(locomotives) || locomotives < 0 || locomotives > route.length) return false;

  const regularNeeded = route.length - locomotives;
  if (regularNeeded > 0) {
    if (route.color !== 'GRAY' && route.color !== cardColor) return false;
    if (player.hand[cardColor] < regularNeeded) return false;
  }
  if (player.hand.LOCOMOTIVE < locomotives) return false;
  return true;
}

function canPlayerClaimAnyRoute(state: TicketToRideState, player: ITtrPlayer): boolean {
  for (const route of ROUTES) {
    if (state.claimedRoutes[route.id]) continue;
    if (isDoubleRoutePartnerBlocked(state, player.id, route)) continue;
    if (player.remainingTrains < route.length) continue;

    const locos = player.hand.LOCOMOTIVE;
    if (route.color === 'GRAY') {
      for (const color of TRAIN_COLORS) {
        if (player.hand[color] + locos >= route.length) return true;
      }
      if (locos >= route.length) return true;
    } else {
      if (player.hand[route.color] + locos >= route.length) return true;
    }
  }
  return false;
}

function canDrawTrainAtTurnStart(state: TicketToRideState): boolean {
  if (state.trainDeck.length > 0 || state.trainDiscardPile.length > 0) return true;
  return state.faceUpCards.some(c => c !== null);
}

function canDrawSecondTrainCard(state: TicketToRideState): boolean {
  if (state.trainDeck.length > 0 || state.trainDiscardPile.length > 0) return true;
  return state.faceUpCards.some(c => c !== null && c !== 'LOCOMOTIVE');
}

function finalizeGame(
  state: TicketToRideState,
  events: TicketToRideEvent[]
): TicketToRideState {
  const pathLengths = new Map<PlayerId, number>();
  let maxPath = 0;

  for (const player of state.players) {
    const ownedRoutes = getPlayerRoutes(state.claimedRoutes, player.id);
    const len = computeLongestContinuousPath(ownedRoutes);
    pathLengths.set(player.id, len);
    if (len > maxPath) maxPath = len;
  }

  const longestPathPlayerIds: PlayerId[] =
    maxPath > 0
      ? state.players.filter(p => (pathLengths.get(p.id) ?? 0) === maxPath).map(p => p.id)
      : [];

  const longestSet = new Set(longestPathPlayerIds);

  const scoredPlayers: ITtrPlayer[] = state.players.map(player => {
    const ownedRoutes = getPlayerRoutes(state.claimedRoutes, player.id);
    let ticketScore = 0;
    const completedTicketIds: string[] = [];

    for (const ticket of player.tickets) {
      if (areCitiesConnected(ownedRoutes, ticket.cityA, ticket.cityB)) {
        ticketScore += ticket.points;
        completedTicketIds.push(ticket.id);
      } else {
        ticketScore -= ticket.points;
      }
    }

    const hasLongestPath = longestSet.has(player.id);
    const longestPathBonus = hasLongestPath ? LONGEST_PATH_BONUS_POINTS : 0;
    const longestPathLength = pathLengths.get(player.id) ?? 0;
    const totalScore = player.routeScore + ticketScore + longestPathBonus;

    return {
      ...player,
      score: totalScore,
      ticketScore,
      longestPathBonus,
      longestPathLength,
      hasLongestPath,
      completedTicketCount: completedTicketIds.length,
      completedTicketIds
    };
  });

  // Tie-breakers:
  // 1. Highest total score
  // 2. Most completed Destination Tickets
  // 3. Holds Longest Continuous Path bonus
  let bestPlayers: ITtrPlayer[] = [];
  for (const p of scoredPlayers) {
    if (bestPlayers.length === 0) {
      bestPlayers = [p];
      continue;
    }
    const leader = bestPlayers[0]!;
    if (p.score > leader.score) {
      bestPlayers = [p];
    } else if (p.score === leader.score) {
      if (p.completedTicketCount > leader.completedTicketCount) {
        bestPlayers = [p];
      } else if (p.completedTicketCount === leader.completedTicketCount) {
        if (p.hasLongestPath && !leader.hasLongestPath) {
          bestPlayers = [p];
        } else if (p.hasLongestPath === leader.hasLongestPath) {
          bestPlayers.push(p);
        }
      }
    }
  }

  const winners = bestPlayers.map(p => p.id);
  events.push({
    type: 'GAME_OVER',
    winners,
    longestPathPlayerIds,
    longestPathLength: maxPath
  });

  return {
    ...state,
    status: 'FINISHED',
    phase: 'FINISHED',
    turnSubPhase: 'TURN_START',
    activePlayerId: null,
    pendingPlayers: [],
    drawsRemaining: 0,
    players: scoredPlayers,
    longestPathPlayerIds,
    winners
  };
}

function advanceTurn(
  state: TicketToRideState,
  endingPlayerId: PlayerId,
  events: TicketToRideEvent[]
): TicketToRideState {
  const endingPlayer = getPlayer(state, endingPlayerId)!;
  let finalRoundTriggerPlayerId = state.finalRoundTriggerPlayerId;
  let finalTurnsRemaining = state.finalTurnsRemaining;

  if (finalRoundTriggerPlayerId !== null) {
    finalTurnsRemaining -= 1;
    if (finalTurnsRemaining <= 0) {
      return finalizeGame(
        {
          ...state,
          finalTurnsRemaining: 0
        },
        events
      );
    }
  } else if (endingPlayer.remainingTrains <= FINAL_ROUND_TRAIN_THRESHOLD) {
    finalRoundTriggerPlayerId = endingPlayer.id;
    finalTurnsRemaining = state.players.length;
    events.push({
      type: 'FINAL_ROUND_TRIGGERED',
      triggerPlayerId: endingPlayer.id,
      remainingTrains: endingPlayer.remainingTrains
    });
  }

  const nextIndex = (state.currentPlayerIndex + 1) % state.players.length;
  const nextPlayerId = state.players[nextIndex]!.id;
  events.push({
    type: 'TURN_ENDED',
    playerId: endingPlayerId,
    nextPlayerId
  });

  return {
    ...state,
    turnSubPhase: 'TURN_START',
    turnNumber: state.turnNumber + 1,
    currentPlayerIndex: nextIndex,
    activePlayerId: nextPlayerId,
    drawsRemaining: 2,
    finalRoundTriggerPlayerId,
    finalTurnsRemaining
  };
}

function buildInitialState(
  playerIds: readonly PlayerId[],
  rng: IRandomProvider
): TicketToRideState {
  if (playerIds.length < 2 || playerIds.length > 5) {
    throw new Error('Ticket to Ride requires 2 to 5 players');
  }

  let trainDeck = shuffleArray(buildTrainCarDeck(), rng);
  let destinationDeck = shuffleArray(DESTINATION_TICKETS, rng);

  const players: ITtrPlayer[] = playerIds.map((id, idx) => {
    const hand = createEmptyHand();
    for (let i = 0; i < INITIAL_TRAIN_HAND_SIZE; i++) {
      const card = trainDeck[0]!;
      trainDeck = trainDeck.slice(1);
      hand[card] += 1;
    }

    const dealtTickets = destinationDeck.slice(0, INITIAL_TICKET_DEAL_COUNT);
    destinationDeck = destinationDeck.slice(INITIAL_TICKET_DEAL_COUNT);

    return {
      id,
      color: PLAYER_TRAIN_COLORS[idx]!,
      remainingTrains: INITIAL_TRAINS_PER_PLAYER,
      score: 0,
      routeScore: 0,
      ticketScore: 0,
      longestPathBonus: 0,
      longestPathLength: 0,
      hasLongestPath: false,
      completedTicketCount: 0,
      hand,
      handCount: INITIAL_TRAIN_HAND_SIZE,
      tickets: [],
      ticketCount: 0,
      pendingTickets: dealtTickets,
      pendingTicketCount: dealtTickets.length,
      completedTicketIds: []
    };
  });

  const initialEvents: TicketToRideEvent[] = [];
  const display = refillFaceUpDisplay(
    [null, null, null, null, null],
    trainDeck,
    [],
    rng,
    initialEvents
  );

  return {
    status: 'IN_PROGRESS',
    phase: 'INITIAL_TICKETS',
    turnSubPhase: 'TURN_START',
    turnNumber: 1,
    players,
    currentPlayerIndex: 0,
    activePlayerId: null,
    pendingPlayers: [...playerIds],
    claimedRoutes: {},
    faceUpCards: display.faceUpCards,
    trainDeck: display.trainDeck,
    trainDeckCount: display.trainDeck.length,
    trainDiscardPile: display.trainDiscardPile,
    trainDiscardCount: display.trainDiscardPile.length,
    destinationDeck,
    destinationDeckCount: destinationDeck.length,
    drawsRemaining: 2,
    finalRoundTriggerPlayerId: null,
    finalTurnsRemaining: 0,
    longestPathPlayerIds: [],
    winners: []
  };
}

function validateKeepTickets(
  state: TicketToRideState,
  player: ITtrPlayer,
  ticketIds: readonly string[]
): string | null {
  if (state.phase === 'INITIAL_TICKETS') {
    if (!state.pendingPlayers.includes(player.id)) {
      return 'Player has already kept initial tickets';
    }
    if (ticketIds.length < INITIAL_TICKET_MIN_KEEP) {
      return `Must keep at least ${INITIAL_TICKET_MIN_KEEP} initial Destination Tickets`;
    }
  } else if (state.phase === 'MAIN_TURN' && state.turnSubPhase === 'DRAW_TICKETS') {
    if (state.activePlayerId !== player.id) return 'Not your turn';
    if (ticketIds.length < TURN_TICKET_MIN_KEEP) {
      return `Must keep at least ${TURN_TICKET_MIN_KEEP} Destination Ticket`;
    }
  } else {
    return 'Cannot keep Destination Tickets in current phase';
  }

  const pendingIds = new Set(player.pendingTickets.map(t => t.id));
  const seen = new Set<string>();
  for (const tid of ticketIds) {
    if (!pendingIds.has(tid)) return `Ticket ${tid} was not dealt to player`;
    if (seen.has(tid)) return `Duplicate ticket ${tid}`;
    seen.add(tid);
  }
  return null;
}

function validateDrawTrainCard(
  state: TicketToRideState,
  player: ITtrPlayer,
  source: 'DECK' | number
): string | null {
  if (state.phase !== 'MAIN_TURN') return 'Not in MAIN_TURN phase';
  if (state.activePlayerId !== player.id) return 'Not your turn';
  if (state.turnSubPhase !== 'TURN_START' && state.turnSubPhase !== 'DRAW_CARDS') {
    return 'Cannot draw Train Car cards in current sub-phase';
  }
  if (state.drawsRemaining <= 0) return 'No draws remaining';

  if (source === 'DECK') {
    if (state.trainDeck.length === 0 && state.trainDiscardPile.length === 0) {
      return 'No Train Car cards remaining in deck or discard pile';
    }
    return null;
  }

  if (!Number.isInteger(source) || source < 0 || source >= FACE_UP_SLOT_COUNT) {
    return 'Invalid face-up card slot';
  }
  const card = state.faceUpCards[source];
  if (!card) return 'Selected face-up slot is empty';
  if (state.drawsRemaining === 1 && card === 'LOCOMOTIVE') {
    return 'Cannot take a face-up Locomotive as your second card';
  }
  return null;
}

function applyKeepTickets(
  state: TicketToRideState,
  player: ITtrPlayer,
  ticketIds: readonly string[]
): Result<IStateTransition<TicketToRideState, TicketToRideEvent>, string> {
  const error = validateKeepTickets(state, player, ticketIds);
  if (error) return err(error);

  const keepSet = new Set(ticketIds);
  const kept = player.pendingTickets.filter(t => keepSet.has(t.id));
  const returned = player.pendingTickets.filter(t => !keepSet.has(t.id));

  const nextTickets = [...player.tickets, ...kept];
  const nextPlayers = updatePlayer(state.players, player.id, p => ({
    ...p,
    tickets: nextTickets,
    ticketCount: nextTickets.length,
    pendingTickets: [],
    pendingTicketCount: 0
  }));
  const nextDestinationDeck = [...state.destinationDeck, ...returned];

  if (state.phase === 'INITIAL_TICKETS') {
    const nextPending = state.pendingPlayers.filter(id => id !== player.id);
    const events: TicketToRideEvent[] = [
      { type: 'INITIAL_TICKETS_KEPT', playerId: player.id, keptCount: kept.length }
    ];

    if (nextPending.length === 0) {
      const firstPlayerId = nextPlayers[0]!.id;
      events.push({
        type: 'GAME_STARTED',
        firstPlayerId,
        playerCount: nextPlayers.length
      });
      return ok(
        {
          ...state,
          phase: 'MAIN_TURN',
          turnSubPhase: 'TURN_START',
          currentPlayerIndex: 0,
          activePlayerId: firstPlayerId,
          pendingPlayers: [],
          players: nextPlayers,
          destinationDeck: nextDestinationDeck,
          destinationDeckCount: nextDestinationDeck.length,
          drawsRemaining: 2
        },
        events
      );
    }

    return ok(
      {
        ...state,
        pendingPlayers: nextPending,
        players: nextPlayers,
        destinationDeck: nextDestinationDeck,
        destinationDeckCount: nextDestinationDeck.length
      },
      events
    );
  }

  const events: TicketToRideEvent[] = [
    { type: 'TICKETS_KEPT', playerId: player.id, keptCount: kept.length }
  ];
  const updatedState: TicketToRideState = {
    ...state,
    players: nextPlayers,
    destinationDeck: nextDestinationDeck,
    destinationDeckCount: nextDestinationDeck.length
  };
  return ok(advanceTurn(updatedState, player.id, events), events);
}

function applyDrawTrainCard(
  state: TicketToRideState,
  player: ITtrPlayer,
  source: 'DECK' | number,
  rng: IRandomProvider
): Result<IStateTransition<TicketToRideState, TicketToRideEvent>, string> {
  const error = validateDrawTrainCard(state, player, source);
  if (error) return err(error);

  const events: TicketToRideEvent[] = [];
  let drawnCard: TrainCardType;
  let faceUpCards = [...state.faceUpCards];
  let trainDeck = [...state.trainDeck];
  let trainDiscardPile = [...state.trainDiscardPile];
  let tookFaceUpLoco = false;

  if (source === 'DECK') {
    const drawn = drawFromTrainDeck(trainDeck, trainDiscardPile, rng, events);
    if (!drawn.card) return err('No Train Car cards remaining');
    drawnCard = drawn.card;
    trainDeck = drawn.deck;
    trainDiscardPile = drawn.discard;
    events.push({
      type: 'TRAIN_CARD_DRAWN',
      playerId: player.id,
      source: 'DECK',
      card: 'HIDDEN'
    });
  } else {
    drawnCard = faceUpCards[source]!;
    tookFaceUpLoco = drawnCard === 'LOCOMOTIVE';
    faceUpCards[source] = null;
    events.push({
      type: 'TRAIN_CARD_DRAWN',
      playerId: player.id,
      source,
      card: drawnCard
    });

    const refilled = refillFaceUpDisplay(faceUpCards, trainDeck, trainDiscardPile, rng, events);
    faceUpCards = refilled.faceUpCards;
    trainDeck = refilled.trainDeck;
    trainDiscardPile = refilled.trainDiscardPile;
  }

  const nextHand = addCardToHand(player.hand, drawnCard, 1);
  const nextPlayers = updatePlayer(state.players, player.id, p => ({
    ...p,
    hand: nextHand,
    handCount: countHandCards(nextHand)
  }));

  const nextBase: TicketToRideState = {
    ...state,
    players: nextPlayers,
    faceUpCards,
    trainDeck,
    trainDeckCount: trainDeck.length,
    trainDiscardPile,
    trainDiscardCount: trainDiscardPile.length
  };

  if (tookFaceUpLoco || state.drawsRemaining <= 1) {
    return ok(advanceTurn(nextBase, player.id, events), events);
  }

  // After 1st draw, verify a legal 2nd draw actually exists; if not, end turn cleanly.
  if (!canDrawSecondTrainCard(nextBase)) {
    return ok(advanceTurn(nextBase, player.id, events), events);
  }

  return ok(
    {
      ...nextBase,
      turnSubPhase: 'DRAW_CARDS',
      drawsRemaining: 1
    },
    events
  );
}

function applyClaimRoute(
  state: TicketToRideState,
  player: ITtrPlayer,
  routeId: string,
  cardColor: TrainColor,
  locomotives: number
): Result<IStateTransition<TicketToRideState, TicketToRideEvent>, string> {
  if (state.phase !== 'MAIN_TURN' || state.turnSubPhase !== 'TURN_START') {
    return err('Can only claim a route at the start of your turn');
  }
  if (state.activePlayerId !== player.id) return err('Not your turn');
  if (!isTrainColor(cardColor)) return err('Invalid train card color');

  const route = ROUTE_MAP[routeId];
  if (!route) return err(`Unknown route: ${routeId}`);

  if (!canClaimRoute(state, player, route, cardColor, locomotives)) {
    return err('Cannot claim this route with the selected cards or train stock');
  }

  const regularNeeded = route.length - locomotives;
  const nextHand: Record<TrainCardType, number> = {
    ...player.hand,
    [cardColor]: player.hand[cardColor] - regularNeeded,
    LOCOMOTIVE: player.hand.LOCOMOTIVE - locomotives
  };

  const discarded: TrainCardType[] = [];
  for (let i = 0; i < regularNeeded; i++) discarded.push(cardColor);
  for (let i = 0; i < locomotives; i++) discarded.push('LOCOMOTIVE');

  const points = ROUTE_SCORE_TABLE[route.length];
  const nextPlayers = updatePlayer(state.players, player.id, p => ({
    ...p,
    remainingTrains: p.remainingTrains - route.length,
    routeScore: p.routeScore + points,
    score: p.score + points,
    hand: nextHand,
    handCount: countHandCards(nextHand)
  }));

  const nextDiscard = [...state.trainDiscardPile, ...discarded];
  const events: TicketToRideEvent[] = [
    {
      type: 'ROUTE_CLAIMED',
      playerId: player.id,
      routeId: route.id,
      cityA: route.cityA,
      cityB: route.cityB,
      length: route.length,
      points,
      cardColor,
      locomotives
    }
  ];

  const updatedState: TicketToRideState = {
    ...state,
    players: nextPlayers,
    claimedRoutes: {
      ...state.claimedRoutes,
      [route.id]: player.id
    },
    trainDiscardPile: nextDiscard,
    trainDiscardCount: nextDiscard.length
  };

  return ok(advanceTurn(updatedState, player.id, events), events);
}

function applyDrawTickets(
  state: TicketToRideState,
  player: ITtrPlayer
): Result<IStateTransition<TicketToRideState, TicketToRideEvent>, string> {
  if (state.phase !== 'MAIN_TURN' || state.turnSubPhase !== 'TURN_START') {
    return err('Can only draw Destination Tickets at the start of your turn');
  }
  if (state.activePlayerId !== player.id) return err('Not your turn');
  if (state.destinationDeck.length === 0) return err('Destination Ticket deck is empty');

  const drawCount = Math.min(TURN_TICKET_DEAL_COUNT, state.destinationDeck.length);
  const dealt = state.destinationDeck.slice(0, drawCount);
  const nextDeck = state.destinationDeck.slice(drawCount);

  const nextPlayers = updatePlayer(state.players, player.id, p => ({
    ...p,
    pendingTickets: dealt,
    pendingTicketCount: dealt.length
  }));

  return ok(
    {
      ...state,
      turnSubPhase: 'DRAW_TICKETS',
      players: nextPlayers,
      destinationDeck: nextDeck,
      destinationDeckCount: nextDeck.length
    },
    [{ type: 'TICKETS_DRAWN', playerId: player.id, count: drawCount }]
  );
}

function applyPassTurn(
  state: TicketToRideState,
  player: ITtrPlayer
): Result<IStateTransition<TicketToRideState, TicketToRideEvent>, string> {
  if (state.phase !== 'MAIN_TURN' || state.turnSubPhase !== 'TURN_START') {
    return err('Can only pass at the start of your turn');
  }
  if (state.activePlayerId !== player.id) return err('Not your turn');
  if (
    canDrawTrainAtTurnStart(state) ||
    state.destinationDeck.length > 0 ||
    canPlayerClaimAnyRoute(state, player)
  ) {
    return err('Cannot pass turn while legal actions are available');
  }

  const events: TicketToRideEvent[] = [{ type: 'TURN_PASSED', playerId: player.id }];
  return ok(advanceTurn(state, player.id, events), events);
}

function applyForceTimeoutStep(
  state: TicketToRideState,
  player: ITtrPlayer,
  rng: IRandomProvider
): Result<IStateTransition<TicketToRideState, TicketToRideEvent>, string> {
  if (state.status !== 'IN_PROGRESS') return err('Game is not in progress');

  if (state.phase === 'INITIAL_TICKETS') {
    if (!state.pendingPlayers.includes(player.id)) {
      return err('Player is not pending in initial tickets');
    }
    const autoIds = player.pendingTickets.slice(0, INITIAL_TICKET_MIN_KEEP).map(t => t.id);
    const res = applyKeepTickets(state, player, autoIds);
    if (!res.success) return res;
    return ok(res.data.nextState, [
      { type: 'TURN_TIMED_OUT', playerId: player.id },
      ...res.data.events
    ]);
  }

  if (state.activePlayerId !== player.id) {
    return err('Only the active player can time out');
  }

  if (state.turnSubPhase === 'DRAW_TICKETS') {
    const autoIds = player.pendingTickets.slice(0, TURN_TICKET_MIN_KEEP).map(t => t.id);
    const res = applyKeepTickets(state, player, autoIds);
    if (!res.success) return res;
    return ok(res.data.nextState, [
      { type: 'TURN_TIMED_OUT', playerId: player.id },
      ...res.data.events
    ]);
  }

  if (state.turnSubPhase === 'DRAW_CARDS') {
    const source: 'DECK' | number =
      state.trainDeck.length > 0 || state.trainDiscardPile.length > 0
        ? 'DECK'
        : state.faceUpCards.findIndex(c => c !== null && c !== 'LOCOMOTIVE');
    if (source === -1) {
      const events: TicketToRideEvent[] = [{ type: 'TURN_TIMED_OUT', playerId: player.id }];
      return ok(advanceTurn(state, player.id, events), events);
    }
    const res = applyDrawTrainCard(state, player, source, rng);
    if (!res.success) return res;
    return ok(res.data.nextState, [
      { type: 'TURN_TIMED_OUT', playerId: player.id },
      ...res.data.events
    ]);
  }

  // TURN_START: draw blind card(s) or non-loco face-up or pass
  const events: TicketToRideEvent[] = [{ type: 'TURN_TIMED_OUT', playerId: player.id }];
  if (canDrawTrainAtTurnStart(state)) {
    return ok(advanceTurn(state, player.id, events), events);
  }
  return ok(advanceTurn(state, player.id, events), events);
}

export const TicketToRideEngine: IGameEngine<
  TicketToRideState,
  TicketToRideAction,
  TicketToRideEvent
> = {
  getInitialState(playerIds: PlayerId[], rng: IRandomProvider): TicketToRideState {
    return buildInitialState(playerIds, rng);
  },

  isValidAction(
    currentState: Readonly<TicketToRideState>,
    action: Readonly<TicketToRideAction>
  ): boolean {
    if (action.type === 'RESTART_GAME') {
      return currentState.players.some(p => p.id === action.playerId);
    }
    if (currentState.status !== 'IN_PROGRESS') return false;

    const player = getPlayer(currentState, action.playerId);
    if (!player) return false;

    switch (action.type) {
      case 'KEEP_TICKETS':
        return validateKeepTickets(currentState, player, action.ticketIds) === null;
      case 'DRAW_TRAIN_CARD':
        return validateDrawTrainCard(currentState, player, action.source) === null;
      case 'CLAIM_ROUTE': {
        if (currentState.phase !== 'MAIN_TURN' || currentState.turnSubPhase !== 'TURN_START') {
          return false;
        }
        if (currentState.activePlayerId !== player.id) return false;
        if (!isTrainColor(action.cardColor)) return false;
        const route = ROUTE_MAP[action.routeId];
        if (!route) return false;
        return canClaimRoute(currentState, player, route, action.cardColor, action.locomotives);
      }
      case 'DRAW_TICKETS':
        return (
          currentState.phase === 'MAIN_TURN' &&
          currentState.turnSubPhase === 'TURN_START' &&
          currentState.activePlayerId === player.id &&
          currentState.destinationDeck.length > 0
        );
      case 'PASS_TURN':
        return (
          currentState.phase === 'MAIN_TURN' &&
          currentState.turnSubPhase === 'TURN_START' &&
          currentState.activePlayerId === player.id &&
          !canDrawTrainAtTurnStart(currentState) &&
          currentState.destinationDeck.length === 0 &&
          !canPlayerClaimAnyRoute(currentState, player)
        );
      case 'FORCE_TIMEOUT_STEP':
        return currentState.phase === 'INITIAL_TICKETS'
          ? currentState.pendingPlayers.includes(player.id)
          : currentState.activePlayerId === player.id;
      default:
        return assertNever(action);
    }
  },

  reduce(
    currentState: Readonly<TicketToRideState>,
    action: Readonly<TicketToRideAction>,
    rng: IRandomProvider
  ): Result<IStateTransition<TicketToRideState, TicketToRideEvent>, string> {
    if (action.type === 'RESTART_GAME') {
      if (!currentState.players.some(p => p.id === action.playerId)) {
        return err('Only a seated player can restart the game');
      }
      const nextState = buildInitialState(
        currentState.players.map(p => p.id),
        rng
      );
      return ok(nextState, [{ type: 'GAME_RESTARTED' }]);
    }

    if (currentState.status !== 'IN_PROGRESS') {
      return err('Game is already finished');
    }

    const player = getPlayer(currentState, action.playerId);
    if (!player) return err(`Unknown player: ${action.playerId}`);

    switch (action.type) {
      case 'KEEP_TICKETS':
        return applyKeepTickets(currentState, player, action.ticketIds);
      case 'DRAW_TRAIN_CARD':
        return applyDrawTrainCard(currentState, player, action.source, rng);
      case 'CLAIM_ROUTE':
        return applyClaimRoute(
          currentState,
          player,
          action.routeId,
          action.cardColor,
          action.locomotives
        );
      case 'DRAW_TICKETS':
        return applyDrawTickets(currentState, player);
      case 'PASS_TURN':
        return applyPassTurn(currentState, player);
      case 'FORCE_TIMEOUT_STEP':
        return applyForceTimeoutStep(currentState, player, rng);
      default:
        return assertNever(action);
    }
  },

  getStateForPlayer(
    currentState: Readonly<TicketToRideState>,
    viewerId: PlayerId
  ): TicketToRideState {
    if (currentState.status === 'FINISHED') {
      return {
        ...currentState,
        trainDeck: [],
        trainDiscardPile: [],
        destinationDeck: []
      };
    }

    const emptyHand = createEmptyHand();
    return {
      ...currentState,
      trainDeck: [],
      trainDiscardPile: [],
      destinationDeck: [],
      players: currentState.players.map(p =>
        p.id === viewerId
          ? p
          : {
              ...p,
              hand: emptyHand,
              tickets: [],
              pendingTickets: []
            }
      )
    };
  }
};
