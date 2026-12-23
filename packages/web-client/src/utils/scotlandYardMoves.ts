// Reachable-move affordance logic lives in the engine so the client never
// duplicates rule validation. Re-exported here for existing imports.
export {
  getReachableMoveOptions,
  TRANSPORT_TICKET_ORDER,
  type ReachableMoveOptionsInput,
  type ScotlandYardMoveOption,
} from '@packages/scotland-yard-engine';
