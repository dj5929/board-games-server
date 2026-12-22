import {
  scotlandYardGraph,
  type ScotlandYardPlayer,
  type ScotlandYardState,
  type TransportType,
} from '@packages/scotland-yard-engine';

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
 * Computes the legal destination stations and the transport tickets that can
 * reach each one from `fromNode`. Mirrors ScotlandYardEngine's move validation
 * so the board can highlight and disambiguate clickable stations without
 * guessing or leaking hidden information.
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

  const detectivePositions = state.players
    .filter(p => p.role === 'DETECTIVE')
    .map(p => p.position);

  const byTarget = new Map<number, TransportType[]>();

  const addOption = (targetNode: number, ticketType: TransportType) => {
    if (selectedTicket !== 'auto' && selectedTicket !== ticketType) return;
    if (ticketType === 'secret' && player.role !== 'MR_X') return;

    if (doubleMoveFirstLeg) {
      const needed =
        doubleMoveFirstLeg.ticketType === ticketType ? 2 : 1;
      if ((player.tickets[ticketType] ?? 0) < needed) return;
    } else if ((player.tickets[ticketType] ?? 0) <= 0) {
      return;
    }

    if (ticketType === 'secret') {
      const reachable =
        origin.taxi.includes(targetNode) ||
        origin.bus.includes(targetNode) ||
        origin.underground.includes(targetNode) ||
        origin.secret.includes(targetNode);
      if (!reachable) return;
    } else if (!origin[ticketType].includes(targetNode)) {
      return;
    }

    if (player.role === 'DETECTIVE' && detectivePositions.includes(targetNode)) {
      return;
    }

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
