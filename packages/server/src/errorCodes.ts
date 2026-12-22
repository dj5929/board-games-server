/**
 * Machine-readable error codes paired with human-readable `error` strings in
 * `ACTION_REJECTED` and `ERROR` WebSocket frames (Architecture Rule 25).
 * Clients should branch on `code`, never on localized/engine prose.
 */
export const ErrorCodes = {
  INVALID_ACTION: 'INVALID_ACTION',
  NOT_YOUR_TURN: 'NOT_YOUR_TURN',
  INVALID_SCHEMA: 'INVALID_SCHEMA',
  RATE_LIMITED: 'RATE_LIMITED',
  STALE_VERSION: 'STALE_VERSION',
  ROOM_FULL: 'ROOM_FULL',
  INVALID_PAYLOAD: 'INVALID_PAYLOAD',
  INVALID_MESSAGE: 'INVALID_MESSAGE',
  FORBIDDEN: 'FORBIDDEN',
  INVALID_VIEWER: 'INVALID_VIEWER',
  UNSUPPORTED_GAME: 'UNSUPPORTED_GAME',
  ORIGIN_NOT_ALLOWED: 'ORIGIN_NOT_ALLOWED',
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];
