import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clearStoredSession } from '../utils/session';
import { useToasts } from './useToasts';
import type { ChatMessage } from '../components/RoomChat';
import type { RoomEventLogEntry } from '../components/RoomShell';
import type { TurnTimerMeta } from '../components/TurnTimer';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';
export const ROOM_WS_BASE_URL = API_URL.replace(/^http/, 'ws');

/** Bounded exponential-backoff reconnect policy for unexpected socket drops. */
export const MAX_RECONNECT_ATTEMPTS = 5;
export const RECONNECT_BASE_DELAY_MS = 500;
export const MAX_RECONNECT_DELAY_MS = 8000;
const MAX_EVENT_LOG_ENTRIES = 60;

export type RoomConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed';

export function buildRoomWsUrl(options: {
  roomId: string;
  localPlayerIds: readonly string[];
  sessionToken: string;
  spectatorId?: string | undefined;
}): string {
  const query = options.spectatorId
    ? `spectatorId=${encodeURIComponent(options.spectatorId)}&token=${encodeURIComponent(options.sessionToken)}`
    : `playerId=${encodeURIComponent(options.localPlayerIds[0] ?? '')}&token=${encodeURIComponent(options.sessionToken)}`;
  return `${ROOM_WS_BASE_URL}/rooms/${options.roomId}/ws?${query}`;
}

export function reconnectDelayForAttempt(attempt: number): number {
  return Math.min(RECONNECT_BASE_DELAY_MS * 2 ** Math.max(0, attempt), MAX_RECONNECT_DELAY_MS);
}

function eventLogId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random()}`;
}

/** Wire frame received from the room WebSocket. Game-specific payloads are
 *  narrowed by each room container after checking the frame type. */
export interface RoomFrame {
  type: string;
  state?: unknown;
  events?: unknown;
  timer?: TurnTimerMeta | undefined;
  spectatorCount?: number;
  botSeats?: string[];
  viewerPlayerId?: string | null;
  error?: string;
  code?: string;
  messages?: ChatMessage[];
  message?: ChatMessage;
  [key: string]: unknown;
}

export interface RoomFrameContext {
  addToast: (msg: string) => void;
  appendEventLog: (msg: string) => void;
  clearEventLog: () => void;
}

export interface UseGameRoomOptions {
  roomId: string;
  localPlayerIds: string[];
  sessionToken: string;
  spectatorId?: string | undefined;
  /** Called for every frame not owned by the shared chat/metadata layer. */
  onMessage: (frame: RoomFrame, context: RoomFrameContext) => void;
  /** Called after a dropped socket reconnects; clear transient local action locks here. */
  onReconnect?: (() => void) | undefined;
  /** Terminal message shown when the connection cannot be recovered. */
  disconnectMessage?: string | undefined;
}

/**
 * Shared room connection lifecycle (Architecture Rules 13 & 27):
 * - opens the authenticated room WebSocket
 * - owns shared toasts, event log, chat history, turn timer and spectator metadata
 * - auto-reconnects unexpected drops with bounded exponential backoff, keeping
 *   the current board mounted behind a non-destructive "Reconnecting..." banner
 * - never retries auth failures (`1008`) or normal/superseded-tab closes (`1000`/`1001`)
 * - on reconnect the server's fresh `STATE_UPDATE` replaces local state wholesale
 */
export function useGameRoom({
  roomId,
  localPlayerIds,
  sessionToken,
  spectatorId,
  onMessage,
  onReconnect,
  disconnectMessage = 'Connection lost to game room.',
}: UseGameRoomOptions) {
  const [turnTimer, setTurnTimer] = useState<TurnTimerMeta | undefined>(undefined);
  const [spectatorCount, setSpectatorCount] = useState(0);
  const [botSeats, setBotSeats] = useState<string[]>([]);
  const [serverViewerId, setServerViewerId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [showChat, setShowChat] = useState(false);
  const [eventLog, setEventLog] = useState<RoomEventLogEntry[]>([]);
  const [showEventLog, setShowEventLog] = useState(false);
  const { toasts, addToast } = useToasts();

  const wsRef = useRef<WebSocket | null>(null);
  const onMessageRef = useRef(onMessage);
  const onReconnectRef = useRef(onReconnect);
  const disconnectMessageRef = useRef(disconnectMessage);

  const appendEventLog = useCallback((msg: string) => {
    setEventLog(prev => [
      ...prev.slice(-(MAX_EVENT_LOG_ENTRIES - 1)),
      {
        id: eventLogId(),
        time: new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        msg,
      },
    ]);
  }, []);
  const clearEventLog = useCallback(() => setEventLog([]), []);
  const frameContextRef = useRef<RoomFrameContext>({ addToast, appendEventLog, clearEventLog });

  useEffect(() => {
    onMessageRef.current = onMessage;
    onReconnectRef.current = onReconnect;
    disconnectMessageRef.current = disconnectMessage;
    frameContextRef.current = { addToast, appendEventLog, clearEventLog };
  });

  const localPlayerIdsKey = localPlayerIds.join(',');
  const stableLocalPlayerIds = useMemo(
    () => (localPlayerIdsKey ? localPlayerIdsKey.split(',') : []),
    [localPlayerIdsKey]
  );
  const connectionKey = `${roomId}:${spectatorId ?? ''}:${sessionToken}:${localPlayerIdsKey}`;

  const [connectionState, setConnectionState] = useState<{
    key: string;
    status: RoomConnectionStatus;
    error: string | null;
  }>({ key: connectionKey, status: 'connecting', error: null });
  const status: RoomConnectionStatus =
    connectionState.key === connectionKey ? connectionState.status : 'connecting';
  const connectionError =
    connectionState.key === connectionKey ? connectionState.error : null;

  useEffect(() => {
    let isActive = true;
    let currentWs: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;
    let hasOpened = false;
    const effectKey = connectionKey;

    const updateConnection = (nextStatus: RoomConnectionStatus, nextError: string | null) => {
      if (!isActive) return;
      setConnectionState(prev =>
        prev.key === effectKey && prev.status === nextStatus && prev.error === nextError
          ? prev
          : { key: effectKey, status: nextStatus, error: nextError }
      );
    };

    const url = buildRoomWsUrl({
      roomId,
      localPlayerIds: stableLocalPlayerIds,
      sessionToken,
      spectatorId,
    });

    const connect = () => {
      if (!isActive) return;
      const ws = new WebSocket(url);
      currentWs = ws;
      wsRef.current = ws;

      ws.onopen = () => {
        if (!isActive || ws !== currentWs) return;
        const wasReconnect = hasOpened || attempts > 0;
        attempts = 0;
        hasOpened = true;
        updateConnection('connected', null);
        if (wasReconnect) {
          onReconnectRef.current?.();
        }
      };

      ws.onmessage = (event) => {
        if (!isActive || ws !== currentWs) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (!parsed || typeof parsed !== 'object') return;
        const frame = parsed as RoomFrame;
        if (typeof frame.type !== 'string') return;
        if (frame.type === 'STATE_UPDATE') {
          setTurnTimer(frame.timer);
          setSpectatorCount(frame.spectatorCount ?? 0);
          if (Array.isArray(frame.botSeats)) setBotSeats(frame.botSeats);
          if (typeof frame.viewerPlayerId === 'string') setServerViewerId(frame.viewerPlayerId);
          updateConnection('connected', null);
          onMessageRef.current(frame, frameContextRef.current);
        } else if (frame.type === 'CHAT_HISTORY') {
          setChatMessages(Array.isArray(frame.messages) ? frame.messages : []);
        } else if (frame.type === 'CHAT_MESSAGE') {
          const chatMessage = frame.message;
          if (chatMessage) {
            setChatMessages(prev => [...prev, chatMessage]);
          }
        } else {
          onMessageRef.current(frame, frameContextRef.current);
        }
      };

      ws.onclose = (ev?: { code?: number }) => {
        if (!isActive || ws !== currentWs) return;
        const code = ev?.code;

        // 1008: auth/session failure - clear the stored session and stop.
        if (code === 1008) {
          clearStoredSession();
          updateConnection('closed', disconnectMessageRef.current);
          return;
        }
        // 1000/1001: intentional server close or a newer tab superseding this
        // socket. Never retry, otherwise two tabs can fight forever.
        if (code === 1000 || code === 1001) {
          updateConnection('closed', disconnectMessageRef.current);
          return;
        }

        // Unexpected drop (typically 1006): keep the last authoritative view
        // mounted and reconnect with bounded exponential backoff.
        if (attempts >= MAX_RECONNECT_ATTEMPTS) {
          updateConnection('closed', disconnectMessageRef.current);
          return;
        }
        const delay = reconnectDelayForAttempt(attempts);
        attempts += 1;
        updateConnection('reconnecting', null);
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          connect();
        }, delay);
      };
    };

    connect();

    return () => {
      isActive = false;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (currentWs) {
        currentWs.onopen = null;
        currentWs.onmessage = null;
        currentWs.onclose = null;
        currentWs.close();
      }
      if (wsRef.current === currentWs) {
        wsRef.current = null;
      }
    };
  }, [connectionKey, roomId, sessionToken, spectatorId, stableLocalPlayerIds]);

  const dispatch = useCallback((action: unknown): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(action));
      return true;
    }
    return false;
  }, []);

  const sendAction = dispatch;
  const sendChat = useCallback((text: string) => {
    dispatch({ type: 'CHAT', text });
  }, [dispatch]);

  return {
    wsRef,
    status,
    connected: status === 'connected',
    reconnecting: status === 'reconnecting',
    connectionError,
    toasts,
    addToast,
    eventLog,
    setEventLog,
    showEventLog,
    setShowEventLog,
    appendEventLog,
    clearEventLog,
    dispatch,
    sendAction,
    sendChat,
    chatMessages,
    setChatMessages,
    showChat,
    setShowChat,
    turnTimer,
    spectatorCount,
    botSeats,
    serverViewerId,
    stableLocalPlayerIds,
  };
}
