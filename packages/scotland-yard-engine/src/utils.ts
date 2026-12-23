import { scotlandYardGraph } from './board';
import type { ScotlandYardPlayer, ScotlandYardState, TransportType } from './types';

export const TRANSPORT_TICKET_ORDER: readonly TransportType[] = [
  'taxi',
  'bus',
  'underground',
  'secret',
];

export interface ScotlandYardMoveOption {
  targetNode: number;
  ticketTypes: TransportType[];
}

export interface ReachableMoveOptionsInput {
  state: Readonly<ScotlandYardState>;
  player: ScotlandYardPlayer;
  fromNode: number;
  selectedTicket?: TransportType | 'auto';
  /**
   * When set, options are for the second leg of a DOUBLE_MOVE whose first leg
   * used `ticketType`. The engine validates the second leg against the original
   * ticket inventory (two of the same ticket are required when both legs match).
   */
  doubleMoveFirstLeg?: { targetNode: number; ticketType: TransportType } | null;
}

/**
 * Shared single-move legality predicate used by both the reducer and client
 * affordance helpers.
 */
export function isValidSingleMove(
  state: Readonly<ScotlandYardState>,
  player: ScotlandYardPlayer,
  targetNode: number,
  ticketType: TransportType,
  currentPosition: number
): boolean {
  if (!TRANSPORT_TICKET_ORDER.includes(ticketType)) return false;
  const node = scotlandYardGraph[currentPosition];
  if (!node) return false;

  let validDestinations = node[ticketType] || [];
  // Secret tickets can be used for any transport (including secret/boat).
  if (ticketType === 'secret') {
    validDestinations = [
      ...node.taxi,
      ...node.bus,
      ...node.underground,
      ...node.secret,
    ];
  }
  if (!validDestinations.includes(targetNode)) return false;

  // Detectives cannot move to a space occupied by another detective.
  if (player.role === 'DETECTIVE') {
    const isOccupiedByDetective = state.players.some(
      p => p.role === 'DETECTIVE' && p.position === targetNode
    );
    if (isOccupiedByDetective) return false;
  }
  return true;
}

/**
 * Computes the legal destination stations and the transport tickets that can
 * reach each one from `fromNode`, using the same predicate as the engine.
 */
export function getReachableMoveOptions({
  state,
  player,
  fromNode,
  selectedTicket = 'auto',
  doubleMoveFirstLeg = null,
}: ReachableMoveOptionsInput): ScotlandYardMoveOption[] {
  if (state.status !== 'IN_PROGRESS') return [];
  const origin = scotlandYardGraph[fromNode];
  if (!origin) return [];

  const byTarget = new Map<number, TransportType[]>();

  const addOption = (targetNode: number, ticketType: TransportType) => {
    if (selectedTicket !== 'auto' && selectedTicket !== ticketType) return;
    if (ticketType === 'secret' && player.role !== 'MR_X') return;

    if (doubleMoveFirstLeg) {
      const needed = doubleMoveFirstLeg.ticketType === ticketType ? 2 : 1;
      if ((player.tickets[ticketType] ?? 0) < needed) return;
    } else if ((player.tickets[ticketType] ?? 0) <= 0) {
      return;
    }

    if (!isValidSingleMove(state, player, targetNode, ticketType, fromNode)) return;

    const existing = byTarget.get(targetNode);
    if (existing) {
      if (!existing.includes(ticketType)) existing.push(ticketType);
    } else {
      byTarget.set(targetNode, [ticketType]);
    }
  };

  for (const ticketType of TRANSPORT_TICKET_ORDER) {
    if (selectedTicket !== 'auto' && selectedTicket !== ticketType) continue;
    if (ticketType === 'secret') {
      const secretTargets = new Set([
        ...origin.taxi,
        ...origin.bus,
        ...origin.underground,
        ...origin.secret,
      ]);
      for (const targetNode of secretTargets) addOption(targetNode, ticketType);
    } else {
      for (const targetNode of origin[ticketType]) addOption(targetNode, ticketType);
    }
  }

  return [...byTarget.entries()]
    .sort(([a], [b]) => a - b)
    .map(([targetNode, ticketTypes]) => ({
      targetNode,
      ticketTypes: TRANSPORT_TICKET_ORDER.filter(t => ticketTypes.includes(t)),
    }));
}

export function deduceTicketForMove(
  state: Readonly<ScotlandYardState>,
  player: ScotlandYardPlayer,
  currentPosition: number,
  targetNode: number
): TransportType | null {
  const nodeObj = scotlandYardGraph[currentPosition];
  if (!nodeObj) {
    return null; // Invalid current position
  }

  // Detectives cannot move to a node occupied by another detective
  if (player.role === 'DETECTIVE') {
    const isOccupied = state.players.some(p => p.role === 'DETECTIVE' && p.position === targetNode);
    if (isOccupied) {
      return null;
    }
  }

  // Auto-deduce ticket type based on availability and connections
  if (nodeObj.taxi.includes(targetNode) && player.tickets.taxi > 0) return 'taxi';
  if (nodeObj.bus.includes(targetNode) && player.tickets.bus > 0) return 'bus';
  if (nodeObj.underground.includes(targetNode) && player.tickets.underground > 0) return 'underground';
  
  if (player.role === 'MR_X' && player.tickets.secret > 0) {
    const isReachable = nodeObj.taxi.includes(targetNode) || 
                        nodeObj.bus.includes(targetNode) || 
                        nodeObj.underground.includes(targetNode) || 
                        nodeObj.secret.includes(targetNode);
    if (isReachable) return 'secret';
  }

  return null;
}
