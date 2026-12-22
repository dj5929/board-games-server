import { useEffect, useMemo, useRef, useState } from 'react';
import { playerId } from '@packages/engine-core';
import { clearStoredSession } from '../utils/session';
import {
  canAffordCard,
  GEM_COLORS,
  GEM_INFO,
  hasAnyLegalMainTurnMove,
  MAX_RESERVED_CARDS,
  TOKEN_TYPES,
  type CardTier,
  type GemColor,
  type SplendorEvent,
  type SplendorState,
  type TokenType,
} from '@packages/splendor-engine';
import { SplendorBoard } from './SplendorBoard';
import { GEM_CHIP_CLASSES } from '../utils/splendorStyles';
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

function formatTokensSummary(tokens: Readonly<Partial<Record<string, number>>>): string {
  return Object.entries(tokens)
    .filter(([, v]) => (v ?? 0) > 0)
    .map(([k, v]) => `${v} ${GEM_INFO[k as TokenType]?.label ?? k}`)
    .join(', ');
}

function formatEventMessage(ev: SplendorEvent): string {
  switch (ev.type) {
    case 'GAME_STARTED':
      return `Game started! ${ev.firstPlayerId} goes first.`;
    case 'TOKENS_TAKEN':
      return `${ev.playerId} took ${formatTokensSummary(ev.tokens)}.`;
    case 'CARD_RESERVED':
      return `${ev.playerId} reserved a Tier ${ev.tier} card (${ev.source === 'DECK' ? 'blind' : 'market'})${ev.gotGold ? ' + 1 Gold' : ''}.`;
    case 'CARD_BOUGHT':
      return `${ev.playerId} bought a Tier ${ev.tier} ${GEM_INFO[ev.bonus].label} card (+${ev.points} VP).`;
    case 'TOKENS_DISCARDED':
      return `${ev.playerId} discarded ${formatTokensSummary(ev.tokens)}.`;
    case 'NOBLE_VISITED':
      return `${ev.nobleName} visited ${ev.playerId} (+3 VP)!`;
    case 'TURN_PASSED':
      return `${ev.playerId} passed (no legal moves).`;
    case 'FINAL_ROUND_TRIGGERED':
      return `Final Round! ${ev.triggerPlayerId} reached ${ev.points} VP — finish the round evenly!`;
    case 'TURN_ENDED':
      return ev.nextPlayerId ? `${ev.playerId} ended turn → ${ev.nextPlayerId}.` : `${ev.playerId} ended turn.`;
    case 'TURN_TIMED_OUT':
      return `${ev.playerId} ran out of time.`;
    case 'GAME_OVER':
      return `Game over! Winner: ${ev.winners.join(', ')}.`;
    case 'GAME_RESTARTED':
      return 'New Splendor game started!';
  }
}

export function SplendorRoom({
  roomId,
  localPlayerIds,
  sessionToken,
  spectatorId,
  roomCode,
  onLeave,
}: Props) {
  const [state, setState] = useState<SplendorState | null>(null);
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

  const [selectedTokens, setSelectedTokens] = useState<Partial<Record<GemColor, number>>>({});
  const [discardSelection, setDiscardSelection] = useState<Partial<Record<TokenType, number>>>({});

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
          const nextState = msg.state as SplendorState;
          const nextKey = `${nextState.phase}:${nextState.turnNumber}:${nextState.activePlayerId ?? ''}`;
          if (stepKeyRef.current !== nextKey) {
            stepKeyRef.current = nextKey;
            setSelectedTokens({});
            setDiscardSelection({});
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
          for (const ev of msg.events as SplendorEvent[]) {
            const text = formatEventMessage(ev);
            nextEntries.push({ id: `${Date.now()}-${Math.random()}`, time: timeStr, msg: text });
            if (ev.type === 'GAME_OVER') {
              SoundEngine.playVictorySound();
              addToast(text);
            } else if (ev.type === 'NOBLE_VISITED' || ev.type === 'FINAL_ROUND_TRIGGERED') {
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

    ws.onclose = ev => {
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
  const neededHotSeatPlayer =
    state && state.status === 'IN_PROGRESS' && state.activePlayerId && humanLocalIds.includes(state.activePlayerId)
      ? state.activePlayerId
      : null;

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

  const viewerPlayer =
    state && viewerId ? state.players.find(p => p.id === playerId(viewerId)) ?? null : null;

  const isActingPlayer = Boolean(
    state &&
      viewerPlayer &&
      !isSpectator &&
      state.status === 'IN_PROGRESS' &&
      state.activePlayerId === viewerPlayer.id
  );

  const handleToggleGemToken = (color: GemColor, amount: 1 | 2) => {
    setSelectedTokens(prev => {
      const current = prev[color] ?? 0;
      if (amount === 2) {
        return current === 2 ? {} : { [color]: 2 };
      }
      // Single-token toggle: clear any previous 2-same pick
      const hasDouble = GEM_COLORS.some(c => (prev[c] ?? 0) === 2);
      const base: Partial<Record<GemColor, number>> = hasDouble ? {} : { ...prev };
      if ((base[color] ?? 0) === 1) {
        delete base[color];
        return base;
      }
      const count = GEM_COLORS.filter(c => (base[c] ?? 0) > 0).length;
      if (count >= 3) return base;
      base[color] = 1;
      return base;
    });
  };

  const handleConfirmTakeTokens = () => {
    if (!viewerPlayer) return;
    sendAction({ type: 'TAKE_TOKENS', playerId: viewerPlayer.id, tokens: selectedTokens });
    setSelectedTokens({});
  };

  const handleBuyMarketCard = (tier: CardTier, slotIndex: number) => {
    if (!viewerPlayer) return;
    sendAction({
      type: 'BUY_CARD',
      playerId: viewerPlayer.id,
      target: { source: 'MARKET', tier, slotIndex },
    });
  };

  const handleReserveMarketCard = (tier: CardTier, slotIndex: number) => {
    if (!viewerPlayer) return;
    sendAction({
      type: 'RESERVE_CARD',
      playerId: viewerPlayer.id,
      target: { source: 'MARKET', tier, slotIndex },
    });
  };

  const handleReserveDeckCard = (tier: CardTier) => {
    if (!viewerPlayer) return;
    sendAction({
      type: 'RESERVE_CARD',
      playerId: viewerPlayer.id,
      target: { source: 'DECK', tier },
    });
  };

  const handleBuyReservedCard = (cardId: string) => {
    if (!viewerPlayer) return;
    sendAction({
      type: 'BUY_CARD',
      playerId: viewerPlayer.id,
      target: { source: 'RESERVED', cardId },
    });
  };

  const handleSelectNoble = (nobleId: string) => {
    if (!viewerPlayer) return;
    sendAction({ type: 'SELECT_NOBLE', playerId: viewerPlayer.id, nobleId });
  };

  const adjustDiscard = (token: TokenType, delta: number) => {
    if (!viewerPlayer) return;
    setDiscardSelection(prev => {
      const nextVal = Math.max(0, Math.min(viewerPlayer.tokens[token], (prev[token] ?? 0) + delta));
      return { ...prev, [token]: nextVal };
    });
  };

  const discardSum = TOKEN_TYPES.reduce((s, t) => s + (discardSelection[t] ?? 0), 0);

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
        <div className="animate-pulse text-lg">Connecting to Splendor...</div>
        <button onClick={onLeave} className="text-sm text-gray-400 underline">Back to Lobby</button>
      </div>
    );
  }

  const canActMainTurn = isActingPlayer && state.phase === 'MAIN_TURN';
  const canReserve =
    canActMainTurn && Boolean(viewerPlayer && viewerPlayer.reserved.length < MAX_RESERVED_CARDS);
  const canPass =
    canActMainTurn && Boolean(viewerPlayer && !hasAnyLegalMainTurnMove(state, viewerPlayer));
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
          <h1 className="text-xl font-black tracking-wider text-indigo-400">SPLENDOR</h1>
          <span className="text-xs px-2.5 py-1 rounded-full bg-gray-900 border border-gray-700 text-gray-300">
            Turn #{state.turnNumber} · {state.status === 'FINISHED' ? 'Final Scores' : state.activePlayerId}
          </span>
          {state.finalRoundTriggered && state.status === 'IN_PROGRESS' && (
            <span className="text-xs px-2.5 py-1 rounded-full bg-red-600/90 text-white font-bold animate-pulse">
              FINAL ROUND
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
          <button onClick={() => setError('')} className="text-red-200 hover:text-white font-bold">✕</button>
        </div>
      )}

      {/* Toasts */}
      <div className="fixed bottom-4 right-4 z-40 flex flex-col gap-2 pointer-events-none">
        {toasts.map(t => (
          <div key={t.id} className="bg-gray-900/95 border border-indigo-500/60 text-white px-4 py-2.5 rounded-xl shadow-xl text-sm">
            {t.msg}
          </div>
        ))}
      </div>

      {/* Hot-seat privacy curtain */}
      {showHotSeatCurtain && (
        <div className="bg-gray-800 border border-indigo-500/50 rounded-2xl p-6 text-center flex flex-col items-center gap-3 shadow-xl">
          <p className="text-lg font-bold text-indigo-300">
            Pass device to {neededHotSeatPlayer}
          </p>
          <p className="text-xs text-gray-400">
            Hidden blind-reserved cards are masked until the active player reveals their seat.
          </p>
          <button
            onClick={() => setRevealedSeat(neededHotSeatPlayer)}
            className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-sm"
          >
            Reveal {neededHotSeatPlayer}&apos;s Hand
          </button>
        </div>
      )}

      {/* Discard Tokens Prompt */}
      {isActingPlayer && state.phase === 'DISCARD_TOKENS' && viewerPlayer && (
        <div className="bg-amber-950/60 border border-amber-500/70 rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-amber-200">
              Hand limit exceeded (10 max): Discard {state.discardRequired} token{state.discardRequired === 1 ? '' : 's'} ({discardSum}/{state.discardRequired} selected)
            </span>
            <button
              type="button"
              disabled={discardSum !== state.discardRequired}
              onClick={() => {
                sendAction({ type: 'DISCARD_TOKENS', playerId: viewerPlayer.id, tokens: discardSelection });
                setDiscardSelection({});
              }}
              className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:bg-gray-700 disabled:text-gray-500 text-xs font-bold text-white"
            >
              Confirm Discard
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {TOKEN_TYPES.map(t => {
              const held = viewerPlayer.tokens[t];
              if (held === 0) return null;
              const dropped = discardSelection[t] ?? 0;
              return (
                <div key={t} className="flex items-center gap-1.5 bg-gray-900/80 border border-gray-700 rounded-xl px-2.5 py-1.5">
                  <span className={`text-xs font-bold px-2 py-0.5 rounded border ${GEM_CHIP_CLASSES[t]}`}>
                    {GEM_INFO[t].label} ({held})
                  </span>
                  <button
                    type="button"
                    onClick={() => adjustDiscard(t, -1)}
                    className="w-6 h-6 rounded bg-gray-700 hover:bg-gray-600 text-xs font-bold"
                  >
                    -
                  </button>
                  <span className="text-xs font-black w-4 text-center">{dropped}</span>
                  <button
                    type="button"
                    onClick={() => adjustDiscard(t, 1)}
                    className="w-6 h-6 rounded bg-gray-700 hover:bg-gray-600 text-xs font-bold"
                  >
                    +
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Select Noble Prompt */}
      {isActingPlayer && state.phase === 'SELECT_NOBLE' && (
        <div className="bg-amber-900/40 border border-amber-400 rounded-2xl px-4 py-3 text-sm font-bold text-amber-200">
          Multiple Nobles qualify to visit you! Click one of the highlighted Nobles below to claim +3 VP.
        </div>
      )}

      {canPass && viewerPlayer && (
        <div className="bg-gray-800 border border-gray-600 rounded-xl p-3 flex items-center justify-between">
          <span className="text-xs text-gray-300">No legal token, reserve, or buy moves available.</span>
          <button
            type="button"
            onClick={() => sendAction({ type: 'PASS_TURN', playerId: viewerPlayer.id })}
            className="px-4 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-xs font-bold text-white"
          >
            Pass Turn
          </button>
        </div>
      )}

      {/* Main Content */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-8">
          <SplendorBoard
            bank={state.bank}
            market={state.market}
            deckCounts={state.deckCounts}
            nobles={state.nobles}
            eligibleNobleIds={state.eligibleNobleIds}
            phase={state.phase}
            viewerPlayer={viewerPlayer}
            canActMainTurn={canActMainTurn}
            canSelectNoble={isActingPlayer && state.phase === 'SELECT_NOBLE'}
            canReserve={canReserve}
            selectedTokens={selectedTokens}
            onToggleGemToken={handleToggleGemToken}
            onConfirmTakeTokens={handleConfirmTakeTokens}
            onClearSelectedTokens={() => setSelectedTokens({})}
            onBuyMarketCard={handleBuyMarketCard}
            onReserveMarketCard={handleReserveMarketCard}
            onReserveDeckCard={handleReserveDeckCard}
            onSelectNoble={handleSelectNoble}
          />
        </div>

        {/* Players & Reserved Hand */}
        <aside className="lg:col-span-4 flex flex-col gap-3">
          {state.players.map(p => {
            const isActive = state.activePlayerId === p.id && state.status === 'IN_PROGRESS';
            const isViewer = viewerPlayer?.id === p.id;
            const isBot = botSeats.includes(p.id);
            return (
              <div
                key={p.id}
                className={`rounded-2xl border p-3.5 transition-all ${
                  isActive
                    ? 'bg-gray-800 border-indigo-400 ring-1 ring-indigo-400/60'
                    : 'bg-gray-800/75 border-gray-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-white">{p.id}</span>
                    {isViewer && <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-900/70 text-indigo-200 border border-indigo-700">You</span>}
                    {isBot && <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-900/70 text-purple-200 border border-purple-700">Bot</span>}
                    {isActive && <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-900/70 text-emerald-200 border border-emerald-700">Turn</span>}
                  </div>
                  <div className="text-right">
                    <span className="text-base font-black text-amber-300">{p.points} VP</span>
                    <span className="text-[10px] text-gray-400 ml-2">{p.cards.length} cards</span>
                  </div>
                </div>

                {/* Gem Tokens + Card Bonuses */}
                <div className="grid grid-cols-6 gap-1 text-center">
                  {TOKEN_TYPES.map(t => {
                    const tok = p.tokens[t];
                    const bonus = t === 'GOLD' ? null : p.bonuses[t];
                    return (
                      <div key={t} className="flex flex-col items-center bg-gray-900/70 rounded-lg py-1 px-0.5 border border-gray-700/70">
                        <span className={`text-[10px] font-black px-1.5 rounded border ${GEM_CHIP_CLASSES[t]}`}>
                          {GEM_INFO[t].short}
                        </span>
                        <span className="text-xs font-bold text-white mt-0.5">{tok}</span>
                        <span className="text-[10px] text-emerald-300">
                          {bonus !== null ? `+${bonus}` : '—'}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between text-[11px] text-gray-400 mt-1.5">
                  <span>Tokens: {p.tokenCount}/10</span>
                  <span>Nobles: {p.nobles.length}</span>
                  <span>Reserved: {p.reservedCount}/3</span>
                </div>

                {/* Reserved Cards */}
                {p.reserved.length > 0 && (
                  <div className="mt-2.5 pt-2 border-t border-gray-700/70 flex flex-col gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                      Reserved Cards
                    </span>
                    <div className="flex flex-col gap-1.5">
                      {p.reserved.map((res, idx) => {
                        if (!res.card) {
                          return (
                            <div
                              key={`blind-${idx}`}
                              className="px-2.5 py-1.5 rounded-lg bg-gray-900/80 border border-gray-700 text-xs text-gray-400"
                            >
                              Hidden Tier {res.tier} Card (Blind Reserve)
                            </div>
                          );
                        }
                        const card = res.card;
                        const canBuyReserved = isViewer && canActMainTurn && canAffordCard(p, card);
                        return (
                          <div
                            key={card.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-gray-900/80 border border-gray-700"
                          >
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${GEM_CHIP_CLASSES[card.bonus]}`}>
                                {GEM_INFO[card.bonus].short}
                              </span>
                              {card.points > 0 && (
                                <span className="text-xs font-black text-amber-300">{card.points}VP</span>
                              )}
                              <div className="flex gap-1">
                                {GEM_COLORS.map(c => {
                                  const cost = card.cost[c] ?? 0;
                                  if (cost === 0) return null;
                                  return (
                                    <span key={c} className={`text-[9px] font-bold px-1 rounded border ${GEM_CHIP_CLASSES[c]}`}>
                                      {cost}{GEM_INFO[c].short}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                            {isViewer && (
                              <button
                                type="button"
                                disabled={!canBuyReserved}
                                onClick={() => handleBuyReservedCard(card.id)}
                                className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:bg-gray-700 disabled:text-gray-500 text-[10px] font-bold text-white"
                              >
                                Buy
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </aside>
      </div>

      {/* Finished Victory Modal */}
      {state.status === 'FINISHED' && (
        <div className="bg-gray-800 border-2 border-amber-400 rounded-2xl p-6 text-center shadow-2xl flex flex-col items-center gap-4">
          <h2 className="text-2xl font-black text-amber-300">
            Winner{state.winners.length > 1 ? 's' : ''}: {state.winners.join(', ')}
          </h2>
          <div className="flex flex-wrap justify-center gap-3">
            {[...state.players]
              .sort((a, b) => b.points - a.points || a.cards.length - b.cards.length)
              .map(p => (
                <div key={p.id} className="bg-gray-900 border border-gray-700 rounded-xl px-4 py-2 text-sm">
                  <span className="font-bold text-white">{p.id}</span>: {p.points} VP ({p.cards.length} cards, {p.nobles.length} nobles)
                </div>
              ))}
          </div>
          {!isSpectator && (
            <button
              type="button"
              onClick={() => sendAction({ type: 'RESTART_GAME', playerId: stableLocalPlayerIds[0] || state.players[0]!.id })}
              className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-sm"
            >
              Play Again
            </button>
          )}
        </div>
      )}

      {/* Event Log Drawer */}
      {showEventLog && (
        <div className="bg-gray-800 border border-gray-700 rounded-2xl p-4 max-h-60 overflow-y-auto">
          <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-2">Event Log</h3>
          {eventLog.length === 0 ? (
            <p className="text-xs text-gray-500">No events yet.</p>
          ) : (
            <ul className="space-y-1 text-xs text-gray-300">
              {eventLog.map(entry => (
                <li key={entry.id}>
                  <span className="text-gray-500 font-mono mr-2">{entry.time}</span>
                  {entry.msg}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {showChat && (
        <RoomChat
          messages={chatMessages}
          onSend={sendChat}
          localSenderId={spectatorId ?? viewerId ?? stableLocalPlayerIds[0]}
          localSenderRole={isSpectator ? 'spectator' : 'player'}
          onClose={() => setShowChat(false)}
        />
      )}

      {showRules && <RulebookModal game="SPLENDOR" onClose={() => setShowRules(false)} />}
    </div>
  );
}
