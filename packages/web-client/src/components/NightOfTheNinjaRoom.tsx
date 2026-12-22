import { useEffect, useMemo, useRef, useState } from 'react';
import { playerId } from '@packages/engine-core';
import type {
  CardId,
  NightOfTheNinjaEvent,
  NightOfTheNinjaState,
  ResolveCardPayload,
} from '@packages/night-of-the-ninja-engine';
import { NightOfTheNinjaBoard } from './NightOfTheNinjaBoard';
import { HouseBadge, NinjaCardView } from './NightOfTheNinjaCards';
import { NightOfTheNinjaResolution } from './NightOfTheNinjaResolution';
import { RoomChat, type ChatMessage } from './RoomChat';
import { RoomInvite } from './RoomInvite';
import { RulebookModal } from './RulebookModal';
import { TurnTimer, type TurnTimerMeta } from './TurnTimer';
import { useToasts } from '../hooks/useToasts';
import { SoundEngine } from '../utils/SoundEngine';
import { clearStoredSession } from '../utils/session';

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

function formatEventMessage(ev: NightOfTheNinjaEvent): string {
  switch (ev.type) {
    case 'ROUND_STARTED':
      return `Round ${ev.roundNumber} started!`;
    case 'DRAFT_PASS_COMPLETED':
      return `Draft pass ${ev.passNumber} complete.`;
    case 'NIGHT_PHASE_STARTED':
      return `Night phase: ${ev.nightStep.replace(/_/g, ' ')}`;
    case 'CARDS_REVEALED':
      return `Revealed ${ev.plays.length} ${ev.nightStep.replace(/_/g, ' ')} card(s).`;
    case 'HOUSE_REVEALED':
      return `${ev.playerId} revealed ${ev.houseCard.house}${ev.houseCard.rank ? ` #${ev.houseCard.rank}` : ' (X)'}!`;
    case 'HOUSES_SWAPPED':
      return 'Two Houses were secretly swapped by Shapeshifter!';
    case 'HONOR_TOKEN_GAINED':
      return `${ev.playerId} gained an Honor token (${ev.reason}).`;
    case 'HONOR_TOKEN_STOLEN':
      return `${ev.thiefId} stole an Honor token from ${ev.victimId}!`;
    case 'HONOR_TOKENS_SWAPPED':
      return `${ev.playerAId} and ${ev.playerBId} swapped Honor tokens.`;
    case 'PLAYER_TARGETED':
      return `${ev.attackerId} targeted ${ev.targetId} with ${ev.cardName}!`;
    case 'REACT_PLAYED':
      return `${ev.playerId} reacted with ${ev.cardName}!`;
    case 'PLAYER_KILLED':
      return `${ev.playerId} was eliminated by ${ev.byPlayerId} (${ev.cardName})!`;
    case 'CARD_SKIPPED':
      return `${ev.ownerId}'s ${ev.cardName} skipped: ${ev.reason}.`;
    case 'ROUND_ENDED':
      return `Round ${ev.summary.roundNumber} ended — Winning House: ${ev.summary.winningHouse}.`;
    case 'TURN_TIMED_OUT':
      return `${ev.playerId} ran out of time — step auto-resolved.`;
    case 'GAME_RESTARTED':
      return 'Rematch started!';
    case 'GAME_OVER':
      return `Game Over! Winners: ${ev.winners.join(', ')}`;
  }
}

function sumKnownScore(tokens: readonly (number | null)[]): number {
  let total = 0;
  for (const t of tokens) {
    if (typeof t === 'number') total += t;
  }
  return total;
}

function phaseHeadline(state: NightOfTheNinjaState): string {
  switch (state.phase) {
    case 'DRAFT_PASS_1':
      return 'Draft Pass 1 — Pick 1 card to keep (pass 2 clockwise)';
    case 'DRAFT_PASS_2':
      return 'Draft Pass 2 — Pick 1 of the passed cards to keep (discard the last)';
    case 'NIGHT_DECLARE':
      return `Night Phase: ${state.nightStep.replace(/_/g, ' ')} — Declare cards to play`;
    case 'NIGHT_RESOLVE':
      return `Resolving ${state.currentResolution?.card.name ?? state.nightStep} (${state.activePlayerId})`;
    case 'REACT_WINDOW':
      return `Reaction Window — ${state.pendingReact?.targetId} is targeted by ${state.pendingReact?.attackCard.name}!`;
    case 'ROUND_SUMMARY':
      return `Round ${state.roundNumber} Summary — House Reveal`;
    case 'FINISHED':
      return 'Game Over';
  }
}

function getNeededHotSeatPlayer(
  state: NightOfTheNinjaState,
  humanLocalIds: readonly string[]
): string | null {
  if (state.phase === 'DRAFT_PASS_1' || state.phase === 'DRAFT_PASS_2' || state.phase === 'NIGHT_DECLARE') {
    return humanLocalIds.find(id => state.pendingPlayers.includes(playerId(id))) ?? null;
  }
  if (state.phase === 'NIGHT_RESOLVE' || state.phase === 'REACT_WINDOW') {
    return state.activePlayerId && humanLocalIds.includes(state.activePlayerId)
      ? state.activePlayerId
      : null;
  }
  return null;
}

export function NightOfTheNinjaRoom({
  roomId,
  localPlayerIds,
  sessionToken,
  spectatorId,
  roomCode,
  onLeave,
}: Props) {
  const [state, setState] = useState<NightOfTheNinjaState | null>(null);
  const [error, setError] = useState('');
  const [selectedDraftCard, setSelectedDraftCard] = useState<CardId | null>(null);
  const [selectedDeclareIds, setSelectedDeclareIds] = useState<CardId[]>([]);
  const [hideSecretHouse, setHideSecretHouse] = useState(false);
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
  const { toasts, addToast } = useToasts();
  const isSpectator = Boolean(spectatorId);
  const wsRef = useRef<WebSocket | null>(null);
  const botSeatsRef = useRef<string[]>([]);
  const stepKeyRef = useRef<string>('');
  const localPlayerIdsKey = localPlayerIds.join(',');
  const stableLocalPlayerIds = useMemo(
    () => (localPlayerIdsKey ? localPlayerIdsKey.split(',') : []),
    [localPlayerIdsKey]
  );

  const reversedEventLog = useMemo(() => [...eventLog].reverse(), [eventLog]);
  const humanLocalIds = useMemo(
    () => localPlayerIds.filter(id => !botSeats.includes(id)),
    [localPlayerIds, botSeats]
  );
  const isMultiHumanHotSeat = !isSpectator && humanLocalIds.length > 1;
  const neededHumanId = useMemo(() => {
    if (!state || !isMultiHumanHotSeat) return null;
    return getNeededHotSeatPlayer(state, humanLocalIds);
  }, [state, isMultiHumanHotSeat, humanLocalIds]);

  const isPublicPhase = state?.phase === 'ROUND_SUMMARY' || state?.phase === 'FINISHED';
  const isRevealedForNeeded =
    !isMultiHumanHotSeat ||
    Boolean(
      neededHumanId &&
      revealedSeat === neededHumanId &&
      (!serverViewerId || serverViewerId === neededHumanId)
    );

  useEffect(() => {
    if (!isMultiHumanHotSeat || !state || isPublicPhase) return;
    if (!isRevealedForNeeded && serverViewerId && serverViewerId !== '__spectator__') {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'HOTSEAT_VIEWER', playerId: '__spectator__' }));
      }
    }
  }, [isMultiHumanHotSeat, state, isPublicPhase, isRevealedForNeeded, serverViewerId]);

  useEffect(() => {
    let isActive = true;
    const primaryPlayerId = stableLocalPlayerIds[0];
    const ws = new WebSocket(
      isSpectator
        ? `${WS_URL}/rooms/${roomId}/ws?spectatorId=${spectatorId}&token=${sessionToken}`
        : `${WS_URL}/rooms/${roomId}/ws?playerId=${primaryPlayerId}&token=${sessionToken}`
    );
    wsRef.current = ws;

    ws.onmessage = event => {
      const data = JSON.parse(event.data);
      if (data.type === 'STATE_UPDATE') {
        if (!isActive) return;
        setTurnTimer(data.timer);
        setSpectatorCount(data.spectatorCount ?? 0);
        const nextBots: string[] = Array.isArray(data.botSeats) ? data.botSeats : botSeatsRef.current;
        if (Array.isArray(data.botSeats)) {
          botSeatsRef.current = data.botSeats;
          setBotSeats(data.botSeats);
        }
        if (typeof data.viewerPlayerId === 'string') {
          setServerViewerId(data.viewerPlayerId);
        }
        const nextState = data.state as NightOfTheNinjaState;
        const nextHumans = stableLocalPlayerIds.filter(id => !nextBots.includes(id));
        if (!isSpectator && nextHumans.length > 1) {
          const nextNeeded = getNeededHotSeatPlayer(nextState, nextHumans);
          setRevealedSeat(prev => (prev && prev === nextNeeded ? prev : null));
        }
        const nextStepKey = `${nextState.roundNumber}:${nextState.phase}:${nextState.nightStep}:${typeof data.viewerPlayerId === 'string' ? data.viewerPlayerId : ''}`;
        if (stepKeyRef.current !== nextStepKey) {
          stepKeyRef.current = nextStepKey;
          setSelectedDraftCard(null);
          setSelectedDeclareIds([]);
        }
        setState(nextState);
      } else if (data.type === 'ACTION_REJECTED') {
        addToast(`Action rejected: ${data.error ?? 'Invalid action'}`);
      } else if (data.type === 'ERROR') {
        setError(data.error);
        addToast(`Error: ${data.error}`);
      } else if (data.type === 'EVENTS') {
        for (const ev of data.events as NightOfTheNinjaEvent[]) {
          if (ev.type === 'PLAYER_KILLED') {
            SoundEngine.playNinjaStrike();
          } else if (ev.type === 'GAME_OVER') {
            SoundEngine.playVictorySound();
          } else if (
            ev.type === 'HONOR_TOKEN_GAINED' ||
            ev.type === 'HONOR_TOKEN_STOLEN' ||
            ev.type === 'HONOR_TOKENS_SWAPPED'
          ) {
            SoundEngine.playCashRegister();
          } else if (
            ev.type === 'ROUND_STARTED' ||
            ev.type === 'NIGHT_PHASE_STARTED' ||
            ev.type === 'REACT_PLAYED'
          ) {
            SoundEngine.playTurnChime();
          }

          if (ev.type === 'GAME_RESTARTED') {
            setEventLog([]);
            setSelectedDraftCard(null);
            setSelectedDeclareIds([]);
          }

          const msg = formatEventMessage(ev);
          addToast(msg);
          setEventLog(prev => [
            ...prev,
            {
              id: crypto.randomUUID(),
              time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
              msg,
            },
          ]);
        }
      } else if (data.type === 'CHAT_HISTORY') {
        setChatMessages(Array.isArray(data.messages) ? data.messages : []);
      } else if (data.type === 'CHAT_MESSAGE') {
        setChatMessages(prev => [...prev, data.message]);
      }
    };

    ws.onclose = (ev) => {
      if (ev?.code === 1008) clearStoredSession();
      if (isActive) setError('Connection lost to game room.');
    };

    return () => {
      isActive = false;
      ws.close();
    };
  }, [roomId, stableLocalPlayerIds, isSpectator, spectatorId, sessionToken, addToast]);

  const dispatch = (action: unknown) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(action));
    }
  };

  const handleSendChat = (text: string) => {
    wsRef.current?.send(JSON.stringify({ type: 'CHAT', text }));
  };

  const toastOverlay = (
    <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:bottom-6 sm:right-6 max-w-sm flex flex-col gap-2 z-50 pointer-events-none">
      {toasts.map(t => (
        <div key={t.id} className="bg-gray-800 text-white border border-gray-600 px-4 py-3 rounded-xl shadow-2xl animate-fade-in-up break-words">
          {t.msg}
        </div>
      ))}
    </div>
  );

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 text-center">
        <h2 className="text-2xl text-red-500 font-bold">{error}</h2>
        <button onClick={onLeave} className="bg-gray-700 hover:bg-gray-600 px-4 py-2 rounded">
          Back to Lobby
        </button>
      </div>
    );
  }

  if (!state) {
    return (
      <>
        <div className="text-xl text-gray-400 animate-pulse">Loading Night of the Ninja...</div>
        {toastOverlay}
      </>
    );
  }

  const showHandoffCurtain = isMultiHumanHotSeat && !isPublicPhase && !isRevealedForNeeded;

  const activeLocalSeatId = isSpectator
    ? undefined
    : !isMultiHumanHotSeat
      ? (humanLocalIds[0] ?? localPlayerIds[0])
      : isPublicPhase
        ? humanLocalIds[0]
        : isRevealedForNeeded && neededHumanId
          ? neededHumanId
          : undefined;

  const myPlayerId = activeLocalSeatId ? playerId(activeLocalSeatId) : undefined;
  const sidebarPlayerId = isMultiHumanHotSeat && isPublicPhase ? undefined : myPlayerId;
  const myPlayer = myPlayerId ? state.players.find(p => p.id === myPlayerId) : undefined;
  const sidebarPlayer = sidebarPlayerId ? state.players.find(p => p.id === sidebarPlayerId) : undefined;
  const myKnowledge = sidebarPlayerId ? state.privateKnowledge[sidebarPlayerId] : undefined;

  const isMyPendingAction = Boolean(myPlayerId && state.pendingPlayers.includes(myPlayerId));
  const isMyActiveResolve = Boolean(myPlayerId && state.activePlayerId === myPlayerId);
  const canConfirmNextRound = isMultiHumanHotSeat
    ? humanLocalIds.some(id => state.pendingPlayers.includes(playerId(id)))
    : isMyPendingAction;
  const isMyTurn =
    state.phase === 'DRAFT_PASS_1' || state.phase === 'DRAFT_PASS_2' || state.phase === 'NIGHT_DECLARE'
      ? isMyPendingAction
      : state.phase === 'NIGHT_RESOLVE' || state.phase === 'REACT_WINDOW'
        ? isMyActiveResolve
        : state.phase === 'ROUND_SUMMARY' && !isSpectator && canConfirmNextRound;

  const myScore = myPlayer ? sumKnownScore(myPlayer.honorTokens) : 0;

  // Compute selectable cards in current phase for myPlayer
  const draftOptions =
    myPlayer && state.phase === 'DRAFT_PASS_1'
      ? myPlayer.hand
      : myPlayer && state.phase === 'DRAFT_PASS_2'
        ? myPlayer.hand.slice(1)
        : [];
  const matchingDeclareIds = new Set(
    myPlayer ? myPlayer.hand.filter(c => c.category === state.nightStep).map(c => c.id) : []
  );
  const reactCards = myPlayer ? myPlayer.hand.filter(c => c.category === 'REACT') : [];

  const toggleDeclareCard = (id: CardId) => {
    setSelectedDeclareIds(prev => (prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id]));
  };

  const handleConfirmDraft = () => {
    if (!myPlayerId || !selectedDraftCard) return;
    dispatch({ type: 'DRAFT_PICK', playerId: myPlayerId, cardId: selectedDraftCard });
    setSelectedDraftCard(null);
  };

  const handleDeclareCards = (cardIds: readonly CardId[]) => {
    if (!myPlayerId) return;
    dispatch({ type: 'DECLARE_NIGHT_CARDS', playerId: myPlayerId, cardIds });
    setSelectedDeclareIds([]);
  };

  const handleResolveAction = (payload: ResolveCardPayload) => {
    if (!myPlayerId) return;
    dispatch({ type: 'RESOLVE_CARD_ACTION', playerId: myPlayerId, payload });
  };

  const handlePlayReact = (cardId: CardId) => {
    if (!myPlayerId) return;
    dispatch({ type: 'PLAY_REACT', playerId: myPlayerId, cardId });
  };

  const handlePassReact = () => {
    if (!myPlayerId) return;
    dispatch({ type: 'PASS_REACT', playerId: myPlayerId });
  };

  const handleNextRound = () => {
    if (isMultiHumanHotSeat) {
      for (const id of humanLocalIds) {
        const pid = playerId(id);
        if (state.pendingPlayers.includes(pid)) {
          dispatch({ type: 'NEXT_ROUND', playerId: pid });
        }
      }
      return;
    }
    if (!myPlayerId) return;
    dispatch({ type: 'NEXT_ROUND', playerId: myPlayerId });
  };

  const handleRematch = () => {
    if (!myPlayerId) return;
    dispatch({ type: 'RESTART_GAME', playerId: myPlayerId });
  };

  const handleRevealHotSeat = () => {
    if (!neededHumanId) return;
    setRevealedSeat(neededHumanId);
    dispatch({ type: 'HOTSEAT_VIEWER', playerId: neededHumanId });
  };

  const handleHideHotSeat = () => {
    setRevealedSeat(null);
    dispatch({ type: 'HOTSEAT_VIEWER', playerId: '__spectator__' });
  };

  const resolutionKey = state.currentResolution
    ? `${state.currentResolution.kind}-${state.currentResolution.actorId}-${state.currentResolution.card.id}`
    : 'none';

  return (
    <>
      <div className="w-full max-w-7xl flex flex-col gap-4 relative">
        {/* Top Bar */}
        <div className="bg-gray-800 border border-gray-700 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-xl">
          <div className="flex items-center gap-3 flex-wrap">
            {roomCode && <RoomInvite roomCode={roomCode} />}
            <div>
              <div className="text-xs uppercase tracking-wider text-red-400 font-bold">
                Night of the Ninja · Round {state.roundNumber}
              </div>
              <h1 className="text-lg font-bold text-white">{phaseHeadline(state)}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <TurnTimer timer={turnTimer} isMyTurn={isMyTurn} />
            {isSpectator && (
              <span className="text-xs bg-teal-900/50 text-teal-300 px-2.5 py-1 rounded-lg border border-teal-800 font-semibold">
                Spectator
              </span>
            )}
            {spectatorCount > 0 && (
              <span className="text-xs bg-teal-900/30 text-teal-300 px-2.5 py-1 rounded-lg border border-teal-900 font-semibold">
                {spectatorCount} watching
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowRules(true)}
              className="px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-sm font-semibold text-white"
            >
              Rules
            </button>
            <button
              type="button"
              onClick={() => setShowEventLog(prev => !prev)}
              className="px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-sm font-semibold text-white"
            >
              {showEventLog ? 'Hide Log' : 'Event Log'}
            </button>
            <button
              type="button"
              onClick={() => setShowChat(prev => !prev)}
              className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-sm font-semibold text-white"
            >
              {showChat ? 'Hide Chat' : 'Chat'}
            </button>
            <button
              type="button"
              onClick={onLeave}
              className="px-3 py-1.5 rounded-lg bg-red-900/60 hover:bg-red-800 text-sm font-semibold text-red-200 border border-red-800"
            >
              Leave
            </button>
          </div>
        </div>

        {/* Main Content: Board + Private Player Panel */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-8">
            <NightOfTheNinjaBoard state={state} myPlayerId={sidebarPlayerId} myKnowledge={myKnowledge}>
              {/* Multi-Human Hot-Seat Privacy Curtain */}
              {showHandoffCurtain ? (
                neededHumanId ? (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-4 py-2">
                    <div>
                      <div className="text-xs uppercase tracking-wider text-amber-400 font-bold">
                        Pass-the-Device Privacy Handoff
                      </div>
                      <p className="text-base font-bold text-white mt-0.5">
                        Pass the device to <span className="text-amber-300">{neededHumanId}</span>
                      </p>
                      <p className="text-xs text-gray-400 mt-1">
                        Make sure other players aren&apos;t looking before revealing your secret House and hand.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleRevealHotSeat}
                      className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-sm shrink-0 shadow-lg"
                    >
                      I am {neededHumanId} — Reveal Hand
                    </button>
                  </div>
                ) : (
                  <p className="text-sm text-gray-300">
                    Waiting for computer players to finish this step...
                  </p>
                )
              ) : (
                <>
              {/* Phase-Specific Controls HUD */}
              {(state.phase === 'DRAFT_PASS_1' || state.phase === 'DRAFT_PASS_2') && (
                <div className="space-y-3">
                  {isSpectator ? (
                    <p className="text-sm text-gray-300">
                      Players are drafting cards ({state.pendingPlayers.length} remaining)...
                    </p>
                  ) : isMyPendingAction ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm text-gray-200">
                          {state.phase === 'DRAFT_PASS_1'
                            ? 'Select 1 card from your 3 cards to keep, then confirm:'
                            : 'Select 1 of the 2 passed cards to keep (the other is discarded):'}
                        </p>
                        <button
                          type="button"
                          disabled={!selectedDraftCard}
                          onClick={handleConfirmDraft}
                          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-bold text-sm"
                        >
                          Confirm Draft Pick
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {myPlayer?.hand.map((card, idx) => {
                          const isPass1Kept = state.phase === 'DRAFT_PASS_2' && idx === 0;
                          const selectable = draftOptions.some(c => c.id === card.id);
                          return (
                            <NinjaCardView
                              key={card.id}
                              card={card}
                              selected={selectedDraftCard === card.id}
                              disabled={!selectable}
                              badgeText={isPass1Kept ? 'Kept (Pass 1)' : undefined}
                              onClick={() => selectable && setSelectedDraftCard(card.id)}
                            />
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    <p className="text-sm text-emerald-300">
                      Draft pick locked in! Waiting for {state.pendingPlayers.join(', ')}.
                    </p>
                  )}
                </div>
              )}

              {state.phase === 'NIGHT_DECLARE' && (
                <div className="space-y-3">
                  {isSpectator ? (
                    <p className="text-sm text-gray-300">
                      Players are declaring {state.nightStep.replace(/_/g, ' ')} cards ({state.pendingPlayers.length} remaining)...
                    </p>
                  ) : myPlayer && !myPlayer.isAlive ? (
                    <p className="text-sm text-red-300">
                      You were eliminated this round. Waiting for surviving players...
                    </p>
                  ) : isMyPendingAction ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm text-gray-200">
                          Select any <strong>{state.nightStep.replace(/_/g, ' ')}</strong> cards from your hand to play, or pass:
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => handleDeclareCards([])}
                            className="px-3 py-2 rounded-lg bg-gray-700 hover:bg-gray-600 text-white font-bold text-sm"
                          >
                            Pass (Play None)
                          </button>
                          <button
                            type="button"
                            disabled={selectedDeclareIds.length === 0}
                            onClick={() => handleDeclareCards(selectedDeclareIds)}
                            className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 text-white font-bold text-sm"
                          >
                            Declare Selected ({selectedDeclareIds.length})
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {myPlayer?.hand.map(card => {
                          const canDeclare = matchingDeclareIds.has(card.id);
                          return (
                            <NinjaCardView
                              key={card.id}
                              card={card}
                              selected={selectedDeclareIds.includes(card.id)}
                              disabled={!canDeclare}
                              badgeText={canDeclare ? 'Playable Now' : undefined}
                              onClick={() => canDeclare && toggleDeclareCard(card.id)}
                            />
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    <p className="text-sm text-emerald-300">
                      Declaration locked in! Waiting for {state.pendingPlayers.join(', ')}.
                    </p>
                  )}
                </div>
              )}

              {state.phase === 'NIGHT_RESOLVE' && state.currentResolution && (
                isMyActiveResolve ? (
                  <NightOfTheNinjaResolution
                    key={resolutionKey}
                    state={state}
                    sub={state.currentResolution}
                    myPlayer={myPlayer}
                    onResolve={handleResolveAction}
                  />
                ) : (
                  <p className="text-sm text-gray-300">
                    Waiting for <strong>{state.activePlayerId}</strong> to resolve{' '}
                    <strong>{state.currentResolution.card.name}</strong>...
                  </p>
                )
              )}

              {state.phase === 'REACT_WINDOW' && state.pendingReact && (
                isMyActiveResolve ? (
                  <div className="space-y-3">
                    <p className="text-sm text-red-200">
                      <strong>{state.pendingReact.attackerId}</strong> is attacking you with{' '}
                      <strong>{state.pendingReact.attackCard.name}</strong>! Play a React card or accept elimination:
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {reactCards.map(card => (
                        <button
                          key={card.id}
                          type="button"
                          onClick={() => handlePlayReact(card.id)}
                          className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm"
                        >
                          Play {card.name}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={handlePassReact}
                        className="px-4 py-2 rounded-lg bg-red-800 hover:bg-red-700 text-white font-bold text-sm"
                      >
                        Accept Fate (Pass)
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-gray-300">
                    <strong>{state.pendingReact.attackerId}</strong> targeted{' '}
                    <strong>{state.pendingReact.targetId}</strong> with{' '}
                    <strong>{state.pendingReact.attackCard.name}</strong>. Waiting for reaction...
                  </p>
                )
              )}

              {state.phase === 'ROUND_SUMMARY' && state.lastRoundSummary && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-yellow-300">
                        Round {state.lastRoundSummary.roundNumber} Results
                      </h3>
                      <p className="text-sm text-gray-200">
                        Winning House: <strong>{state.lastRoundSummary.winningHouse}</strong>
                        {state.lastRoundSummary.mastermindWinnerId &&
                          ` (Mastermind by ${state.lastRoundSummary.mastermindWinnerId})`}
                        {state.lastRoundSummary.roninSurvived && ' · Ronin survived!'}
                      </p>
                      <p className="text-xs text-gray-400 mt-1">
                        Honor awarded to:{' '}
                        {state.lastRoundSummary.rewardedPlayerIds.length > 0
                          ? state.lastRoundSummary.rewardedPlayerIds.join(', ')
                          : 'None'}
                      </p>
                    </div>
                    {!isSpectator && (
                      canConfirmNextRound ? (
                        <button
                          type="button"
                          onClick={handleNextRound}
                          className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm"
                        >
                          Start Next Round
                        </button>
                      ) : (
                        <span className="text-sm text-emerald-300 font-semibold">
                          Ready! Waiting for {state.pendingPlayers.join(', ')}...
                        </span>
                      )
                    )}
                  </div>
                </div>
              )}
                </>
              )}
            </NightOfTheNinjaBoard>
          </div>

          {/* Right Sidebar: Private Identity, Hand & Intel */}
          <div className="lg:col-span-4 flex flex-col gap-4">
            {sidebarPlayer ? (
              <div className="bg-gray-800 border border-gray-700 rounded-2xl p-4 flex flex-col gap-4 shadow-xl">
                <div className="flex items-center justify-between border-b border-gray-700 pb-2 gap-2">
                  <h2 className="font-bold text-base text-white">Your Secret Identity ({sidebarPlayer.id})</h2>
                  <div className="flex items-center gap-1.5">
                    {isMultiHumanHotSeat && !isPublicPhase && (
                      <button
                        type="button"
                        onClick={handleHideHotSeat}
                        className="text-xs px-2 py-1 rounded bg-amber-900/60 hover:bg-amber-800 text-amber-200 border border-amber-700"
                      >
                        Lock Hand
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setHideSecretHouse(prev => !prev)}
                      className="text-xs px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 text-gray-200"
                    >
                      {hideSecretHouse ? 'Show House' : 'Hide House'}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between bg-gray-900 rounded-xl p-3 border border-gray-700">
                  <span className="text-xs text-gray-400 uppercase tracking-wider">House Card</span>
                  {hideSecretHouse ? (
                    <span className="text-xs text-gray-400 italic">Hidden (click Show)</span>
                  ) : sidebarPlayer.houseCard ? (
                    <HouseBadge house={sidebarPlayer.houseCard} />
                  ) : (
                    <span className="text-xs text-amber-300 font-semibold">Swapped — Unknown!</span>
                  )}
                </div>

                <div className="bg-gray-900 rounded-xl p-3 border border-gray-700">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs text-gray-400 uppercase tracking-wider">Your Honor Tokens</span>
                    <span className="text-sm font-bold text-yellow-300">{myScore} / 10 pts</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {sidebarPlayer.honorTokens.length === 0 ? (
                      <span className="text-xs text-gray-500">No Honor tokens yet.</span>
                    ) : (
                      sidebarPlayer.honorTokens.map((val, idx) => (
                        <span
                          key={idx}
                          className="px-2.5 py-1 rounded-full bg-yellow-900/60 text-yellow-200 border border-yellow-600/60 text-xs font-bold"
                        >
                          {val ?? '?'} pts
                        </span>
                      ))
                    )}
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
                    Your Hand ({sidebarPlayer.hand.length})
                  </h3>
                  {sidebarPlayer.hand.length === 0 ? (
                    <p className="text-xs text-gray-500">No cards in hand.</p>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {sidebarPlayer.hand.map(card => (
                        <NinjaCardView key={card.id} card={card} />
                      ))}
                    </div>
                  )}
                </div>

                {myKnowledge &&
                  (Object.keys(myKnowledge.knownHouses).length > 0 ||
                    Object.values(myKnowledge.knownNinjaCards).some(recs => recs.length > 0) ||
                    Object.values(myKnowledge.knownHonorTokens).some(recs => recs.length > 0)) && (
                    <div className="bg-gray-900 rounded-xl p-3 border border-gray-700 space-y-2">
                      <h3 className="text-xs font-semibold text-purple-300 uppercase tracking-wider">
                        Private Intel
                      </h3>
                      {Object.entries(myKnowledge.knownHouses).map(([pid, house]) => (
                        <div key={`kh-${pid}`} className="flex items-center justify-between text-xs">
                          <span className="text-gray-300">{pid} House:</span>
                          <HouseBadge house={house} subtle />
                        </div>
                      ))}
                      {Object.entries(myKnowledge.knownNinjaCards).map(([pid, recs]) =>
                        recs.map(rec => (
                          <div key={`kn-${pid}-${rec.cardIndex}`} className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-gray-300">
                              {pid} Card #{rec.cardIndex + 1}:
                            </span>
                            <span className="font-semibold text-purple-200">
                              {rec.card.name} ({rec.card.category.replace(/_/g, ' ')})
                            </span>
                          </div>
                        ))
                      )}
                      {Object.entries(myKnowledge.knownHonorTokens).map(([pid, recs]) =>
                        recs.map(rec => (
                          <div key={`kt-${pid}-${rec.tokenIndex}`} className="text-xs text-yellow-300">
                            {pid} Token #{rec.tokenIndex + 1}: <strong>{rec.value} pts</strong>
                          </div>
                        ))
                      )}
                    </div>
                  )}
              </div>
            ) : isMultiHumanHotSeat ? (
              <div className="bg-gray-800 border border-gray-700 rounded-2xl p-4 text-sm text-gray-300">
                {isPublicPhase
                  ? 'Round reveal in progress — secret hands stay hidden in Hot Seat mode.'
                  : 'Pass-the-device Hot Seat: secret hands and Houses are hidden until the active player reveals their screen.'}
              </div>
            ) : (
              <div className="bg-gray-800 border border-gray-700 rounded-2xl p-4 text-sm text-gray-300">
                Spectating live match. Secret hands and hidden Houses are masked until revealed.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Event Log Drawer */}
      {showEventLog && (
        <div className="fixed top-20 left-4 md:left-8 w-[calc(100vw-2rem)] sm:w-80 max-h-96 bg-gray-900/95 backdrop-blur border border-gray-600 rounded-xl shadow-2xl z-40 flex flex-col overflow-hidden">
          <div className="bg-gray-800 p-3 border-b border-gray-700 flex justify-between items-center">
            <h3 className="font-bold text-gray-200">Event Log</h3>
            <button onClick={() => setShowEventLog(false)} className="text-gray-400 hover:text-white text-xl leading-none">
              &times;
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs">
            {reversedEventLog.length === 0 ? (
              <p className="text-gray-500 text-center py-4">No events yet.</p>
            ) : (
              reversedEventLog.map(entry => (
                <div key={entry.id} className="border-b border-gray-800 pb-1.5 text-gray-200">
                  <span className="text-gray-500 mr-1.5">[{entry.time}]</span>
                  {entry.msg}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {showChat && (
        <RoomChat
          messages={chatMessages}
          onSend={handleSendChat}
          onClose={() => setShowChat(false)}
          localSenderId={isSpectator ? spectatorId : myPlayerId}
          localSenderRole={isSpectator ? 'spectator' : 'player'}
        />
      )}

      {showRules && <RulebookModal game="NIGHT_OF_THE_NINJA" onClose={() => setShowRules(false)} />}

      {state.status === 'FINISHED' && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-gray-900 border-2 border-yellow-500 p-6 md:p-8 rounded-3xl shadow-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto text-center space-y-4">
            <h2 className="text-4xl font-black uppercase tracking-widest text-yellow-400">Game Over</h2>
            <p className="text-xl font-bold text-white">
              {state.winners.length === 1
                ? `${state.winners[0]} Wins!`
                : `Tie Winners: ${state.winners.join(', ')}!`}
            </p>
            <div className="bg-gray-800/80 border border-gray-700 rounded-xl p-4 space-y-2 text-sm text-left">
              {state.players.map(p => (
                <div key={p.id} className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-white">{p.id}</span>
                    {p.houseCard && <HouseBadge house={p.houseCard} subtle />}
                  </div>
                  <span className="font-bold text-yellow-300">{sumKnownScore(p.honorTokens)} pts</span>
                </div>
              ))}
            </div>
            <div className="flex flex-col gap-3 pt-2">
              {!isSpectator && (
                <button
                  type="button"
                  onClick={handleRematch}
                  className="px-6 py-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-xl font-bold text-lg"
                >
                  Play Again
                </button>
              )}
              <button
                type="button"
                onClick={onLeave}
                className="px-6 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white rounded-xl font-bold text-lg"
              >
                Return to Lobby
              </button>
            </div>
          </div>
        </div>
      )}

      {toastOverlay}
    </>
  );
}
