import { useEffect, useMemo, useRef, useState } from 'react';
import { playerId } from '@packages/engine-core';
import { clearStoredSession } from '../utils/session';
import {
  areCitiesConnected,
  canClaimRoute,
  CITY_MAP,
  getPlayerRoutes,
  ROUTE_SCORE_TABLE,
  ROUTES,
  TRAIN_CARD_TYPES,
  TRAIN_COLOR_INFO,
  TRAIN_COLORS,
  type CityId,
  type IRoute,
  type TicketToRideEvent,
  type TicketToRideState,
  type TrainCardType,
  type TrainColor
} from '@packages/ticket-to-ride-engine';
import { TicketToRideBoard } from './TicketToRideBoard';
import { RoomChat, type ChatMessage } from './RoomChat';
import { RoomInvite } from './RoomInvite';
import { RulebookModal } from './RulebookModal';
import { TurnTimer, type TurnTimerMeta } from './TurnTimer';
import { useToasts } from '../hooks/useToasts';
import { SoundEngine } from '../utils/SoundEngine';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';
const WS_URL = API_URL.replace(/^http/, 'ws');

interface Props {
  roomId: string;
  localPlayerIds: string[];
  sessionToken: string;
  spectatorId?: string;
  roomCode?: string;
  onLeave: () => void;
}

interface EventLogEntry {
  id: string;
  time: string;
  msg: string;
}

const PLAYER_BADGE: Record<string, string> = {
  BLUE: 'bg-blue-600 text-white',
  RED: 'bg-red-600 text-white',
  GREEN: 'bg-green-600 text-white',
  YELLOW: 'bg-yellow-500 text-slate-950',
  BLACK: 'bg-slate-700 text-white border border-slate-500'
};

function formatEventMessage(ev: TicketToRideEvent): string {
  switch (ev.type) {
    case 'GAME_STARTED':
      return `All aboard! ${ev.firstPlayerId} goes first.`;
    case 'INITIAL_TICKETS_KEPT':
      return `${ev.playerId} kept ${ev.keptCount} starting Destination Tickets.`;
    case 'TRAIN_CARD_DRAWN':
      return ev.source === 'DECK'
        ? `${ev.playerId} drew a blind Train Car card from the deck.`
        : `${ev.playerId} took a face-up ${ev.card} card.`;
    case 'FACE_UP_WIPED':
      return '3 Locomotives appeared face-up — all 5 Train Car cards wiped & replaced!';
    case 'TRAIN_DECK_RESHUFFLED':
      return `Train Car discard pile reshuffled (${ev.count} cards).`;
    case 'ROUTE_CLAIMED':
      return `${ev.playerId} claimed ${CITY_MAP[ev.cityA].name} – ${CITY_MAP[ev.cityB].name} (${ev.length}) for +${ev.points} pts!`;
    case 'TICKETS_DRAWN':
      return `${ev.playerId} drew ${ev.count} Destination Tickets.`;
    case 'TICKETS_KEPT':
      return `${ev.playerId} kept ${ev.keptCount} Destination Ticket(s).`;
    case 'TURN_PASSED':
      return `${ev.playerId} had no legal actions and passed.`;
    case 'FINAL_ROUND_TRIGGERED':
      return `Final Round! ${ev.triggerPlayerId} is down to ${ev.remainingTrains} trains — everyone gets 1 final turn!`;
    case 'TURN_ENDED':
      return ev.nextPlayerId ? `${ev.playerId} ended turn → ${ev.nextPlayerId}.` : `${ev.playerId} ended turn.`;
    case 'TURN_TIMED_OUT':
      return `${ev.playerId} ran out of time.`;
    case 'GAME_OVER':
      return `Game over! Winner: ${ev.winners.join(', ')} (Longest path: ${ev.longestPathLength}).`;
    case 'GAME_RESTARTED':
      return 'New Ticket to Ride game started!';
  }
}

function getNeededHotSeatPlayer(
  state: TicketToRideState,
  humanLocalIds: readonly string[]
): string | null {
  if (state.status !== 'IN_PROGRESS') return null;
  if (state.phase === 'INITIAL_TICKETS') {
    return state.pendingPlayers.find(id => humanLocalIds.includes(id)) ?? null;
  }
  if (state.activePlayerId && humanLocalIds.includes(state.activePlayerId)) {
    return state.activePlayerId;
  }
  return null;
}

export function TicketToRideRoom({
  roomId,
  localPlayerIds,
  sessionToken,
  spectatorId,
  roomCode,
  onLeave
}: Props) {
  const [state, setState] = useState<TicketToRideState | null>(null);
  const [error, setError] = useState('');
  const [eventLog, setEventLog] = useState<EventLogEntry[]>([]);
  const [showEventLog, setShowEventLog] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [showChat, setShowChat] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [turnTimer, setTurnTimer] = useState<TurnTimerMeta | undefined>(undefined);
  const [spectatorCount, setSpectatorCount] = useState(0);
  const [botSeats, setBotSeats] = useState<string[]>([]);
  const [serverViewerId, setServerViewerId] = useState<string | null>(null);
  const [revealedSeat, setRevealedSeat] = useState<string | null>(null);

  const [selectedTicketIds, setSelectedTicketIds] = useState<string[]>([]);
  const [selectedRoute, setSelectedRoute] = useState<IRoute | null>(null);
  const [claimColor, setClaimColor] = useState<TrainColor>('BLUE');
  const [claimLocos, setClaimLocos] = useState<number>(0);
  const [hoveredTicketId, setHoveredTicketId] = useState<string | null>(null);

  const { toasts, addToast } = useToasts();
  const isSpectator = Boolean(spectatorId);
  const wsRef = useRef<WebSocket | null>(null);
  const stepKeyRef = useRef('');
  const localPlayerIdsKey = localPlayerIds.join(',');
  const stableLocalPlayerIds = useMemo(
    () => (localPlayerIdsKey ? localPlayerIdsKey.split(',') : []),
    [localPlayerIdsKey]
  );

  useEffect(() => {
    let isActive = true;
    const query = spectatorId
      ? `spectatorId=${encodeURIComponent(spectatorId)}&token=${encodeURIComponent(sessionToken)}`
      : `playerId=${encodeURIComponent(stableLocalPlayerIds[0] || '')}&token=${encodeURIComponent(sessionToken)}`;
    const ws = new WebSocket(`${WS_URL}/rooms/${roomId}/ws?${query}`);
    wsRef.current = ws;

    ws.onmessage = event => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'STATE_UPDATE') {
          const nextState = msg.state as TicketToRideState;
          const nextKey = `${nextState.phase}:${nextState.turnSubPhase}:${nextState.turnNumber}:${nextState.activePlayerId ?? ''}:${nextState.pendingPlayers.join(',')}`;
          if (stepKeyRef.current !== nextKey) {
            stepKeyRef.current = nextKey;
            setSelectedRoute(null);
            setSelectedTicketIds([]);
            setRevealedSeat(null);
          }
          setState(nextState);
          if (msg.timer) setTurnTimer(msg.timer);
          if (typeof msg.spectatorCount === 'number') setSpectatorCount(msg.spectatorCount);
          if (Array.isArray(msg.botSeats)) setBotSeats(msg.botSeats);
          if (typeof msg.viewerPlayerId === 'string') setServerViewerId(msg.viewerPlayerId);
          setError('');
        } else if (msg.type === 'EVENTS' && Array.isArray(msg.events)) {
          const timeStr = new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
          const nextEntries: EventLogEntry[] = [];
          for (const ev of msg.events as TicketToRideEvent[]) {
            const text = formatEventMessage(ev);
            nextEntries.push({ id: `${Date.now()}-${Math.random()}`, time: timeStr, msg: text });
            if (ev.type === 'GAME_OVER') {
              SoundEngine.playVictorySound();
              addToast(text);
            } else if (ev.type === 'FINAL_ROUND_TRIGGERED' || ev.type === 'FACE_UP_WIPED' || ev.type === 'ROUTE_CLAIMED') {
              addToast(text);
            }
          }
          setEventLog(prev => [...nextEntries.reverse(), ...prev].slice(0, 60));
        } else if (msg.type === 'CHAT_HISTORY' && Array.isArray(msg.messages)) {
          setChatMessages(msg.messages);
        } else if (msg.type === 'CHAT_MESSAGE' && msg.message) {
          setChatMessages(prev => [...prev, msg.message]);
        } else if (msg.type === 'ACTION_REJECTED' || msg.type === 'ERROR') {
          setError(msg.error || 'Action rejected');
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = (ev) => {
      if (ev?.code === 1008) clearStoredSession();
      if (isActive) setError('Connection lost to game room.');
    };

    return () => {
      isActive = false;
      ws.close();
      wsRef.current = null;
    };
  }, [roomId, sessionToken, spectatorId, stableLocalPlayerIds, addToast]);

  const humanLocalIds = useMemo(
    () => stableLocalPlayerIds.filter(id => !botSeats.includes(id)),
    [stableLocalPlayerIds, botSeats]
  );
  const isHotSeatMultiHuman = !isSpectator && humanLocalIds.length > 1;
  const neededHotSeatPlayer = state ? getNeededHotSeatPlayer(state, humanLocalIds) : null;

  useEffect(() => {
    if (!isHotSeatMultiHuman || !revealedSeat) return;
    if (serverViewerId === revealedSeat) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'HOTSEAT_VIEWER', playerId: revealedSeat }));
    }
  }, [isHotSeatMultiHuman, revealedSeat, serverViewerId]);

  const sendAction = (action: Record<string, unknown>) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(action));
    }
  };

  const sendChat = (text: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'CHAT', text }));
    }
  };

  const viewerId = isSpectator
    ? '__spectator__'
    : isHotSeatMultiHuman
      ? (revealedSeat && serverViewerId === revealedSeat ? revealedSeat : null)
      : (humanLocalIds[0] ?? stableLocalPlayerIds[0] ?? null);

  const viewerPlayer = state && viewerId
    ? state.players.find(p => p.id === playerId(viewerId)) ?? null
    : null;

  const isActingPlayer = Boolean(
    state &&
      viewerPlayer &&
      !isSpectator &&
      state.status === 'IN_PROGRESS' &&
      (state.phase === 'INITIAL_TICKETS'
        ? state.pendingPlayers.includes(viewerPlayer.id)
        : state.activePlayerId === viewerPlayer.id)
  );

  // Pre-select default cardColor + minimal locomotives when clicking a route
  const handleSelectRoute = (route: IRoute) => {
    if (!state || !viewerPlayer || !isActingPlayer || state.phase !== 'MAIN_TURN' || state.turnSubPhase !== 'TURN_START') {
      return;
    }
    setSelectedRoute(route);
    if (route.color !== 'GRAY') {
      setClaimColor(route.color);
      setClaimLocos(Math.max(0, route.length - viewerPlayer.hand[route.color]));
    } else {
      let bestColor: TrainColor = 'BLUE';
      let minLocos = Infinity;
      for (const c of TRAIN_COLORS) {
        const locosNeeded = Math.max(0, route.length - viewerPlayer.hand[c]);
        if (canClaimRoute(state, viewerPlayer, route, c, locosNeeded) && locosNeeded < minLocos) {
          minLocos = locosNeeded;
          bestColor = c;
        }
      }
      setClaimColor(bestColor);
      setClaimLocos(Number.isFinite(minLocos) ? minLocos : 0);
    }
  };

  const claimableRouteIds = useMemo(() => {
    const set = new Set<string>();
    if (!state || !viewerPlayer || !isActingPlayer || state.phase !== 'MAIN_TURN' || state.turnSubPhase !== 'TURN_START') {
      return set;
    }
    for (const route of ROUTES) {
      if (route.color !== 'GRAY') {
        const needed = Math.max(0, route.length - viewerPlayer.hand[route.color]);
        if (canClaimRoute(state, viewerPlayer, route, route.color, needed)) {
          set.add(route.id);
        }
      } else {
        for (const c of TRAIN_COLORS) {
          const needed = Math.max(0, route.length - viewerPlayer.hand[c]);
          if (canClaimRoute(state, viewerPlayer, route, c, needed)) {
            set.add(route.id);
            break;
          }
        }
      }
    }
    return set;
  }, [state, viewerPlayer, isActingPlayer]);

  const viewerOwnedRoutes = useMemo(() => {
    if (!state || !viewerPlayer) return [];
    return getPlayerRoutes(state.claimedRoutes, viewerPlayer.id);
  }, [state, viewerPlayer]);

  const highlightedCities = useMemo(() => {
    const set = new Set<CityId>();
    if (!viewerPlayer || !hoveredTicketId) return set;
    const ticket =
      viewerPlayer.tickets.find(t => t.id === hoveredTicketId) ??
      viewerPlayer.pendingTickets.find(t => t.id === hoveredTicketId);
    if (ticket) {
      set.add(ticket.cityA);
      set.add(ticket.cityB);
    }
    return set;
  }, [viewerPlayer, hoveredTicketId]);

  if (!state) {
    if (error) {
      return (
        <div className="flex flex-col items-center justify-center p-8 text-center gap-3">
          <h2 className="text-xl text-red-400 font-bold">{error}</h2>
          <button onClick={onLeave} className="px-4 py-2 rounded-lg bg-gray-800 text-gray-200 hover:bg-gray-700 text-sm font-semibold">
            Back to Lobby
          </button>
        </div>
      );
    }
    return (
      <div className="flex flex-col items-center justify-center p-8 text-gray-300 gap-3">
        <div className="animate-pulse text-lg">Connecting to Ticket to Ride...</div>
        <button onClick={onLeave} className="text-sm text-gray-400 underline">Back to Lobby</button>
      </div>
    );
  }

  const minTicketsRequired = state.phase === 'INITIAL_TICKETS' ? 2 : 1;
  const showTicketPicker =
    isActingPlayer &&
    viewerPlayer &&
    viewerPlayer.pendingTickets.length > 0 &&
    (state.phase === 'INITIAL_TICKETS' ||
      (state.phase === 'MAIN_TURN' && state.turnSubPhase === 'DRAW_TICKETS'));

  const canDrawTrainOrTicket =
    isActingPlayer &&
    state.phase === 'MAIN_TURN' &&
    (state.turnSubPhase === 'TURN_START' || state.turnSubPhase === 'DRAW_CARDS');

  const canDrawTicketsAction =
    isActingPlayer &&
    state.phase === 'MAIN_TURN' &&
    state.turnSubPhase === 'TURN_START' &&
    state.destinationDeckCount > 0;

  const showHotSeatCurtain =
    isHotSeatMultiHuman &&
    state.status === 'IN_PROGRESS' &&
    neededHotSeatPlayer &&
    revealedSeat !== neededHotSeatPlayer;

  return (
    <div className="w-full max-w-7xl mx-auto flex flex-col gap-4">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 bg-gray-800/90 border border-gray-700 rounded-2xl px-4 py-3 shadow-lg">
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="text-xl font-black tracking-wider text-emerald-400">TICKET TO RIDE</h1>
          <span className="text-xs px-2.5 py-1 rounded-full bg-gray-900 border border-gray-700 text-gray-300">
            Turn #{state.turnNumber} · {state.phase === 'INITIAL_TICKETS' ? 'Starting Tickets' : state.phase === 'FINISHED' ? 'Final Scores' : state.activePlayerId}
          </span>
          {state.finalRoundTriggerPlayerId && state.status === 'IN_PROGRESS' && (
            <span className="text-xs px-2.5 py-1 rounded-full bg-red-600/90 text-white font-bold animate-pulse">
              FINAL ROUND ({state.finalTurnsRemaining} turn{state.finalTurnsRemaining === 1 ? '' : 's'} left)
            </span>
          )}
          {isSpectator && (
            <span className="text-xs px-2 py-1 rounded bg-purple-900/60 text-purple-200 border border-purple-700">
              Spectator
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <TurnTimer timer={turnTimer} isMyTurn={isActingPlayer} />
          {spectatorCount > 0 && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-gray-700 text-gray-300">
              {spectatorCount} watching
            </span>
          )}
          {roomCode && <RoomInvite roomCode={roomCode} />}
          <button
            onClick={() => setShowRules(true)}
            className="px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-xs font-semibold text-white"
          >
            Rules
          </button>
          <button
            onClick={() => setShowEventLog(v => !v)}
            className="px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-xs font-semibold text-white"
          >
            Log ({eventLog.length})
          </button>
          <button
            onClick={() => setShowChat(v => !v)}
            className="px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-xs font-semibold text-white"
          >
            Chat ({chatMessages.length})
          </button>
          <button
            onClick={onLeave}
            className="px-3 py-1.5 rounded-lg bg-red-700/80 hover:bg-red-600 text-xs font-semibold text-white"
          >
            Leave
          </button>
        </div>
      </header>

      {error && (
        <div role="alert" className="bg-red-900/70 border border-red-600 text-red-100 px-4 py-2 rounded-xl text-sm flex justify-between items-center">
          <span>{error}</span>
          <button onClick={() => setError('')} className="text-xs underline ml-4">Dismiss</button>
        </div>
      )}

      {/* Toasts */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-4 z-40 flex flex-col gap-2 max-w-sm pointer-events-none">
          {toasts.map(t => (
            <div key={t.id} className="bg-gray-900/95 border border-emerald-500/60 text-emerald-100 px-3 py-2 rounded-xl shadow-xl text-xs break-words">
              {t.msg}
            </div>
          ))}
        </div>
      )}

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Board + Face-up Train Car Market */}
        <div className="lg:col-span-8 flex flex-col gap-3">
          <TicketToRideBoard
            players={state.players}
            claimedRoutes={state.claimedRoutes}
            canInteract={Boolean(
              isActingPlayer &&
                !showHotSeatCurtain &&
                state.phase === 'MAIN_TURN' &&
                state.turnSubPhase === 'TURN_START'
            )}
            selectedRouteId={selectedRoute?.id ?? null}
            claimableRouteIds={claimableRouteIds}
            highlightedCities={highlightedCities}
            onSelectRoute={handleSelectRoute}
          />

          {/* Card Market */}
          <div className="bg-gray-800/90 border border-gray-700 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold uppercase tracking-wider text-gray-400 mr-1">
                Face-Up Cards:
              </span>
              {state.faceUpCards.map((card, idx) => {
                const info = card ? TRAIN_COLOR_INFO[card] : null;
                const disabled =
                  !canDrawTrainOrTicket ||
                  Boolean(showHotSeatCurtain) ||
                  !card ||
                  (state.drawsRemaining === 1 && card === 'LOCOMOTIVE');
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={disabled}
                    aria-label={card ? `Take face-up ${card} slot ${idx + 1}` : `Empty slot ${idx + 1}`}
                    onClick={() =>
                      viewerPlayer &&
                      sendAction({ type: 'DRAW_TRAIN_CARD', playerId: viewerPlayer.id, source: idx })
                    }
                    style={info ? { backgroundColor: info.hex, color: info.textHex } : undefined}
                    className={`px-3 py-2 rounded-xl text-xs font-bold shadow border transition-transform ${
                      disabled
                        ? 'opacity-50 cursor-not-allowed border-gray-700'
                        : 'hover:scale-105 border-white/40 cursor-pointer'
                    } ${!card ? 'bg-gray-900 text-gray-500' : ''}`}
                  >
                    {card ? (card === 'LOCOMOTIVE' ? 'LOCO ★' : card) : 'Empty'}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={
                  !canDrawTrainOrTicket ||
                  Boolean(showHotSeatCurtain) ||
                  state.trainDeckCount + state.trainDiscardCount === 0
                }
                onClick={() =>
                  viewerPlayer &&
                  sendAction({ type: 'DRAW_TRAIN_CARD', playerId: viewerPlayer.id, source: 'DECK' })
                }
                className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-bold text-white"
              >
                Draw Deck ({state.trainDeckCount})
              </button>

              <button
                type="button"
                disabled={!canDrawTicketsAction || Boolean(showHotSeatCurtain)}
                onClick={() =>
                  viewerPlayer && sendAction({ type: 'DRAW_TICKETS', playerId: viewerPlayer.id })
                }
                className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-bold text-white"
              >
                Draw Tickets ({state.destinationDeckCount})
              </button>
            </div>
          </div>
        </div>

        {/* Right: Players, Action Panel, Hand & Destination Tickets */}
        <div className="lg:col-span-4 flex flex-col gap-3">
          {/* Players / Scoreboard */}
          <div className="bg-gray-800/90 border border-gray-700 rounded-2xl p-3 flex flex-col gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-gray-400">Players</h2>
            {state.players.map(p => {
              const isTurn =
                state.phase === 'INITIAL_TICKETS'
                  ? state.pendingPlayers.includes(p.id)
                  : state.activePlayerId === p.id;
              return (
                <div
                  key={p.id}
                  className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs ${
                    isTurn ? 'bg-gray-900 border-emerald-500' : 'bg-gray-900/50 border-gray-700/70'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded font-bold ${PLAYER_BADGE[p.color] ?? ''}`}>
                      {p.id}
                    </span>
                    {botSeats.includes(p.id) && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-900/60 text-purple-200">
                        BOT
                      </span>
                    )}
                    {isTurn && <span className="text-emerald-400 font-semibold">● Turn</span>}
                  </div>
                  <div className="flex items-center gap-3 text-gray-300">
                    <span><strong>{p.score}</strong> pts</span>
                    <span>🚆 {p.remainingTrains}</span>
                    <span>🃏 {p.handCount}</span>
                    <span>🎫 {p.ticketCount}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Hot-seat Privacy Curtain */}
          {showHotSeatCurtain && neededHotSeatPlayer && (
            <div className="bg-amber-950/80 border border-amber-600 rounded-2xl p-4 flex flex-col items-center gap-3 text-center">
              <div className="text-sm font-bold text-amber-200">
                Pass the Device to {neededHotSeatPlayer}
              </div>
              <p className="text-xs text-amber-300/90">
                Your Train Car hand and Destination Tickets are hidden until you reveal your turn.
              </p>
              <button
                type="button"
                onClick={() => setRevealedSeat(neededHotSeatPlayer)}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm"
              >
                Reveal {neededHotSeatPlayer}’s Hand
              </button>
            </div>
          )}

          {/* Destination Ticket Picker (INITIAL_TICKETS or DRAW_TICKETS) */}
          {showTicketPicker && viewerPlayer && !showHotSeatCurtain && (
            <div className="bg-emerald-950/70 border border-emerald-500 rounded-2xl p-3 flex flex-col gap-2">
              <div className="text-sm font-bold text-emerald-200">
                Choose Destination Tickets (Keep at least {minTicketsRequired})
              </div>
              <div className="flex flex-col gap-1.5">
                {viewerPlayer.pendingTickets.map(ticket => {
                  const checked = selectedTicketIds.includes(ticket.id);
                  return (
                    <label
                      key={ticket.id}
                      onMouseEnter={() => setHoveredTicketId(ticket.id)}
                      onMouseLeave={() => setHoveredTicketId(null)}
                      className={`flex items-center justify-between px-3 py-2 rounded-xl border cursor-pointer text-xs ${
                        checked
                          ? 'bg-emerald-900/70 border-emerald-400 text-white'
                          : 'bg-gray-900/70 border-gray-700 text-gray-300'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedTicketIds(prev =>
                              prev.includes(ticket.id)
                                ? prev.filter(id => id !== ticket.id)
                                : [...prev, ticket.id]
                            )
                          }
                        />
                        <span>
                          {CITY_MAP[ticket.cityA].name} → {CITY_MAP[ticket.cityB].name}
                        </span>
                      </span>
                      <span className="font-bold text-amber-300">{ticket.points} pts</span>
                    </label>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={selectedTicketIds.length < minTicketsRequired}
                onClick={() =>
                  sendAction({
                    type: 'KEEP_TICKETS',
                    playerId: viewerPlayer.id,
                    ticketIds: selectedTicketIds
                  })
                }
                className="mt-1 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-xs"
              >
                Keep Selected ({selectedTicketIds.length})
              </button>
            </div>
          )}

          {/* Claim Selected Route Panel */}
          {selectedRoute && viewerPlayer && isActingPlayer && !showHotSeatCurtain && (
            <div className="bg-gray-800 border border-yellow-500/80 rounded-2xl p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-yellow-300">
                  Claim {CITY_MAP[selectedRoute.cityA].name} – {CITY_MAP[selectedRoute.cityB].name}
                </span>
                <button
                  onClick={() => setSelectedRoute(null)}
                  className="text-xs text-gray-400 hover:text-white"
                >
                  Cancel
                </button>
              </div>
              <div className="text-xs text-gray-300">
                Length: <strong>{selectedRoute.length}</strong> ({ROUTE_SCORE_TABLE[selectedRoute.length]} pts) · Track Color: <strong>{selectedRoute.color}</strong>
              </div>

              {selectedRoute.color === 'GRAY' && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-gray-400">Card Color:</span>
                  <select
                    aria-label="Route card color"
                    value={claimColor}
                    onChange={e => {
                      const nextColor = e.target.value as TrainColor;
                      setClaimColor(nextColor);
                      setClaimLocos(Math.max(0, selectedRoute.length - viewerPlayer.hand[nextColor]));
                    }}
                    className="bg-gray-900 border border-gray-600 rounded px-2 py-1 text-white"
                  >
                    {TRAIN_COLORS.map(c => (
                      <option key={c} value={c}>
                        {c} ({viewerPlayer.hand[c]})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex items-center gap-2 text-xs">
                <span className="text-gray-400">Locomotives (Wild):</span>
                <input
                  type="number"
                  aria-label="Locomotives to use"
                  min={0}
                  max={Math.min(selectedRoute.length, viewerPlayer.hand.LOCOMOTIVE)}
                  value={claimLocos}
                  onChange={e => setClaimLocos(Math.max(0, Math.min(selectedRoute.length, Number(e.target.value) || 0)))}
                  className="w-16 bg-gray-900 border border-gray-600 rounded px-2 py-1 text-white"
                />
                <span className="text-gray-400">
                  + {Math.max(0, selectedRoute.length - claimLocos)} {claimColor}
                </span>
              </div>

              <button
                type="button"
                disabled={!canClaimRoute(state, viewerPlayer, selectedRoute, claimColor, claimLocos)}
                onClick={() =>
                  sendAction({
                    type: 'CLAIM_ROUTE',
                    playerId: viewerPlayer.id,
                    routeId: selectedRoute.id,
                    cardColor: claimColor,
                    locomotives: claimLocos
                  })
                }
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-xs"
              >
                Confirm Claim Route
              </button>
            </div>
          )}

          {/* Turn Guidance */}
          {isActingPlayer && state.phase === 'MAIN_TURN' && state.turnSubPhase === 'DRAW_CARDS' && !showHotSeatCurtain && (
            <div className="bg-indigo-950/70 border border-indigo-500 rounded-xl px-3 py-2 text-xs text-indigo-200">
              Draw 1 more Train Car card (face-up non-Locomotive or blind from Deck).
            </div>
          )}

          {/* Viewer Hand & Tickets */}
          {viewerPlayer && !isSpectator && !showHotSeatCurtain && (
            <>
              <div className="bg-gray-800/90 border border-gray-700 rounded-2xl p-3 flex flex-col gap-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-gray-400">
                  Your Train Cards ({viewerPlayer.id})
                </h2>
                <div className="flex flex-wrap gap-1.5">
                  {TRAIN_CARD_TYPES.map((type: TrainCardType) => {
                    const count = viewerPlayer.hand[type];
                    const info = TRAIN_COLOR_INFO[type];
                    return (
                      <div
                        key={type}
                        style={{ backgroundColor: info.hex, color: info.textHex }}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 border border-white/20 ${
                          count === 0 ? 'opacity-35' : ''
                        }`}
                      >
                        <span>{type === 'LOCOMOTIVE' ? 'LOCO' : type}</span>
                        <span className="px-1.5 py-0.2 rounded bg-black/25">{count}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="bg-gray-800/90 border border-gray-700 rounded-2xl p-3 flex flex-col gap-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-gray-400">
                  Your Destination Tickets ({viewerPlayer.tickets.length})
                </h2>
                {viewerPlayer.tickets.length === 0 ? (
                  <div className="text-xs text-gray-500">None kept yet.</div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {viewerPlayer.tickets.map(ticket => {
                      const done = areCitiesConnected(viewerOwnedRoutes, ticket.cityA, ticket.cityB);
                      return (
                        <div
                          key={ticket.id}
                          onMouseEnter={() => setHoveredTicketId(ticket.id)}
                          onMouseLeave={() => setHoveredTicketId(null)}
                          className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl border text-xs ${
                            done
                              ? 'bg-emerald-950/60 border-emerald-600 text-emerald-100'
                              : 'bg-gray-900/60 border-gray-700 text-gray-200'
                          }`}
                        >
                          <span>
                            {done ? '✓ ' : ''}
                            {CITY_MAP[ticket.cityA].name} → {CITY_MAP[ticket.cityB].name}
                          </span>
                          <span className="font-bold text-amber-300">{ticket.points} pts</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Finished Overlay */}
      {state.status === 'FINISHED' && (
        <div className="bg-gray-800 border-2 border-emerald-500 rounded-2xl p-5 flex flex-col gap-3 shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-2xl font-black text-emerald-400">Final Standings</h2>
              <p className="text-sm text-gray-300">
                Winner{state.winners.length > 1 ? 's' : ''}: <strong>{state.winners.join(', ')}</strong>
              </p>
            </div>
            {!isSpectator && stableLocalPlayerIds[0] && (
              <button
                type="button"
                onClick={() =>
                  sendAction({ type: 'RESTART_GAME', playerId: stableLocalPlayerIds[0] })
                }
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm"
              >
                Play Again
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-gray-700 text-gray-400">
                  <th className="py-2 pr-3">Player</th>
                  <th className="py-2 pr-3">Routes</th>
                  <th className="py-2 pr-3">Tickets</th>
                  <th className="py-2 pr-3">Longest Path</th>
                  <th className="py-2">Total</th>
                </tr>
              </thead>
              <tbody>
                {[...state.players]
                  .sort((a, b) => b.score - a.score)
                  .map(p => (
                    <tr key={p.id} className="border-b border-gray-700/50">
                      <td className="py-2 pr-3 font-bold">
                        {p.id} {state.winners.includes(p.id) ? '🏆' : ''}
                      </td>
                      <td className="py-2 pr-3">+{p.routeScore}</td>
                      <td className="py-2 pr-3">
                        {p.ticketScore >= 0 ? `+${p.ticketScore}` : p.ticketScore} ({p.completedTicketCount}/{p.tickets.length})
                      </td>
                      <td className="py-2 pr-3">
                        {p.longestPathLength} cars {p.hasLongestPath ? '(+10)' : ''}
                      </td>
                      <td className="py-2 font-black text-emerald-300">{p.score}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Event Log Drawer */}
      {showEventLog && (
        <div className="bg-gray-800 border border-gray-700 rounded-2xl p-3 max-h-48 overflow-y-auto text-xs space-y-1">
          {eventLog.length === 0 ? (
            <div className="text-gray-500">No events yet.</div>
          ) : (
            eventLog.map(entry => (
              <div key={entry.id} className="text-gray-300">
                <span className="text-gray-500 mr-2">[{entry.time}]</span>
                {entry.msg}
              </div>
            ))
          )}
        </div>
      )}

      {showChat && (
        <RoomChat
          messages={chatMessages}
          onSend={sendChat}
          onClose={() => setShowChat(false)}
          localSenderId={spectatorId || viewerPlayer?.id || stableLocalPlayerIds[0] || ''}
          localSenderRole={isSpectator ? 'spectator' : 'player'}
        />
      )}

      {showRules && <RulebookModal game="TICKET_TO_RIDE" onClose={() => setShowRules(false)} />}
    </div>
  );
}
