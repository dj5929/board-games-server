import { useEffect, useMemo, useRef, useState } from 'react';
import { playerId } from '@packages/engine-core';
import { clearStoredSession } from '../utils/session';
import {
  BOARD_ROOMS,
  CLUE_CARD_MAP,
  ROOM_IDS,
  ROOM_NAMES,
  SUSPECT_IDS,
  SUSPECT_INFO,
  WEAPON_IDS,
  WEAPON_INFO,
  buildOccupiedCorridorSet,
  getDirectPassageRooms,
  getReachableTargets,
  type BoardSpaceId,
  type ClueCardId,
  type CluedoEvent,
  type CluedoState,
  type MoveDestination,
  type RoomId,
  type SuspectId,
  type WeaponId
} from '@packages/cluedo-engine';
import { CluedoBoard } from './CluedoBoard';
import { CluedoNotepad } from './CluedoNotepad';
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

function formatEventMessage(ev: CluedoEvent): string {
  switch (ev.type) {
    case 'GAME_STARTED':
      return `Case opened! ${ev.firstPlayerId} goes first${ev.useRedBonusCards ? ' (Red Bonus cards active)' : ' (Classic mode)'}.`;
    case 'DICE_ROLLED':
      return `${ev.playerId} rolled ${ev.dice[0]} + ${ev.dice[1]} (${ev.dice[0] + ev.dice[1]}).`;
    case 'PLAYER_MOVED': {
      const dest =
        ev.destination.kind === 'CENTER'
          ? 'Clue Center'
          : ev.destination.kind === 'ROOM' || ev.destination.kind === 'PASSAGE'
            ? ROOM_NAMES[ev.destination.roomId]
            : ev.destination.kind === 'BONUS'
              ? 'a Red Bonus (?) space'
              : 'the Corridor';
      return `${ev.playerId} (${SUSPECT_INFO[ev.suspect].name}) moved to ${dest}.`;
    }
    case 'BONUS_CARD_DRAWN':
      return `${ev.playerId} drew Red Bonus: ${ev.card.title}!`;
    case 'SUGGESTION_MADE':
      return `${ev.playerId} asked: "${SUSPECT_INFO[ev.suspect].name}, ${WEAPON_INFO[ev.weapon].name}, in ${ROOM_NAMES[ev.room]}?"${ev.isBonusQuestion ? ' (Bonus Question)' : ''}`;
    case 'SUGGESTION_PASSED':
      return `${ev.playerId} cannot answer.`;
    case 'CARD_SHOWN':
      return `${ev.byPlayerId} secretly showed a card to ${ev.toPlayerId}.`;
    case 'SUGGESTION_UNANSWERED':
      return `No one could answer ${ev.playerId}'s question!`;
    case 'MYSTERY_CARD_PEEKED':
      return `${ev.playerId} secretly checked side card #${ev.slotIndex + 1}.`;
    case 'BONUS_CARD_PEEKED':
      return `${ev.playerId} took a Sneaky Peek at ${ev.targetPlayerId}'s hand!`;
    case 'ACCUSATION_RESULT':
      return ev.correct
        ? `${ev.playerId} solved the murder!`
        : `${ev.playerId} made a false accusation and is out of the race!`;
    case 'TURN_ENDED':
      return ev.nextPlayerId ? `${ev.playerId} ended turn → ${ev.nextPlayerId}.` : `${ev.playerId} ended turn.`;
    case 'TURN_TIMED_OUT':
      return `${ev.playerId} ran out of time.`;
    case 'GAME_RESTARTED':
      return 'New mystery dealt!';
    case 'GAME_OVER':
      return ev.unsolved
        ? 'Everyone guessed wrong — the murder remains unsolved!'
        : `Case closed! Winner: ${ev.winners.join(', ')}`;
  }
}

function getNeededHotSeatPlayer(
  state: CluedoState,
  humanLocalIds: readonly string[]
): string | null {
  if (state.phase === 'DISPROVE' || state.phase === 'REVEAL_CARD_PICK') {
    return state.activeResponderId && humanLocalIds.includes(state.activeResponderId)
      ? state.activeResponderId
      : null;
  }
  return state.activePlayerId && humanLocalIds.includes(state.activePlayerId)
    ? state.activePlayerId
    : null;
}

export function CluedoRoom({
  roomId,
  localPlayerIds,
  sessionToken,
  spectatorId,
  roomCode,
  onLeave
}: Props) {
  const [state, setState] = useState<CluedoState | null>(null);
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

  // Suggestion / Accusation / Bonus form state
  const [selSuspect, setSelSuspect] = useState<SuspectId>('SCARLET');
  const [selWeapon, setSelWeapon] = useState<WeaponId>('ROPE');
  const [selRoom, setSelRoom] = useState<RoomId>('KITCHEN');
  const [showAccusePanel, setShowAccusePanel] = useState(false);
  const [peekTargetId, setPeekTargetId] = useState<string>('');
  const [peekCardIndex, setPeekCardIndex] = useState<number>(0);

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

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'STATE_UPDATE') {
          const nextState = msg.state as CluedoState;
          const nextKey = `${nextState.phase}:${nextState.turnNumber}:${nextState.activePlayerId ?? ''}:${nextState.activeResponderId ?? ''}`;
          if (stepKeyRef.current !== nextKey) {
            stepKeyRef.current = nextKey;
            setShowAccusePanel(false);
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
          for (const ev of msg.events as CluedoEvent[]) {
            const text = formatEventMessage(ev);
            nextEntries.push({ id: `${Date.now()}-${Math.random()}`, time: timeStr, msg: text });
            if (ev.type === 'DICE_ROLLED') SoundEngine.playDiceRoll();
            if (ev.type === 'GAME_OVER') {
              if (!ev.unsolved) SoundEngine.playVictorySound();
              addToast(text);
            } else if (ev.type === 'ACCUSATION_RESULT' && !ev.correct) {
              addToast(text);
            } else if (ev.type === 'BONUS_CARD_DRAWN' || ev.type === 'SUGGESTION_MADE') {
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

  // Request HOTSEAT_VIEWER switch when revealing a seat in multi-human hot-seat.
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
    viewerId &&
    state.status === 'IN_PROGRESS' &&
    (state.phase === 'DISPROVE' || state.phase === 'REVEAL_CARD_PICK'
      ? state.activeResponderId === viewerId
      : state.activePlayerId === viewerId)
  );

  const canSelectMove = Boolean(state && state.phase === 'MOVE' && isActingPlayer);
  const canSelectMoveAnywhere = Boolean(state && state.phase === 'BONUS_MOVE_ANYWHERE' && isActingPlayer);

  const reachableTargets = useMemo(() => {
    if (!state || !canSelectMove || !state.activePlayerId) return [];
    const actor = state.players.find(p => p.id === state.activePlayerId);
    if (!actor) return [];
    const loc = state.suspectLocations[actor.suspect];
    const occupied = buildOccupiedCorridorSet(state.suspectLocations, actor.suspect);
    return getReachableTargets(
      loc,
      state.remainingSteps,
      occupied,
      state.useRedBonusCards,
      state.lastBonusCoord
    );
  }, [state, canSelectMove]);

  if (!state) {
    if (error) {
      return (
        <div className="flex flex-col items-center justify-center gap-4 py-16 text-center px-4">
          <h2 className="text-xl text-red-400 font-bold">{error}</h2>
          <button onClick={onLeave} className="px-4 py-2 rounded-lg bg-gray-800 text-gray-200 hover:bg-gray-700 text-sm font-semibold">
            Back to Lobby
          </button>
        </div>
      );
    }
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-16">
        <div className="text-amber-300 text-lg font-bold animate-pulse">Entering Tudor Mansion...</div>
        <button onClick={onLeave} className="px-4 py-2 rounded-lg bg-gray-800 text-gray-300 hover:bg-gray-700 text-sm">
          Back to Lobby
        </button>
      </div>
    );
  }

  const activePlayer = state.activePlayerId
    ? state.players.find(p => p.id === state.activePlayerId) ?? null
    : null;
  const activeLocation = activePlayer ? state.suspectLocations[activePlayer.suspect] : null;
  const directPassages = activeLocation?.room ? getDirectPassageRooms(activeLocation.room) : [];
  const otherCardHolders = viewerPlayer
    ? state.players.filter(p => p.id !== viewerPlayer.id && p.handCount > 0)
    : [];

  const needsPrivacyCurtain =
    isHotSeatMultiHuman &&
    state.status === 'IN_PROGRESS' &&
    neededHotSeatPlayer !== null &&
    revealedSeat !== neededHotSeatPlayer;

  const canRestart = !isSpectator && stableLocalPlayerIds.length > 0;
  const viewerKnowledge = viewerId ? state.privateKnowledge[viewerId] : undefined;

  return (
    <div className="w-full max-w-7xl mx-auto flex flex-col gap-4">
      {/* Toasts */}
      {toasts.length > 0 && (
        <div className="fixed top-4 left-4 right-4 sm:left-auto sm:right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
          {toasts.map(t => (
            <div
              key={t.id}
              className="px-4 py-2.5 rounded-xl shadow-lg text-sm font-medium border bg-gray-900/95 border-amber-700/60 text-amber-100 break-words"
            >
              {t.msg}
            </div>
          ))}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-gray-800/80 border border-gray-700 rounded-2xl px-4 py-3">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="px-2.5 py-1 rounded-lg bg-amber-700 text-white font-black text-sm tracking-wide">
            CLUEDO
          </span>
          <span className="text-sm text-gray-300 font-semibold">
            Turn {state.turnNumber} · {state.phase.replace(/_/g, ' ')}
          </span>
          <TurnTimer timer={turnTimer} isMyTurn={isActingPlayer} />
          {spectatorCount > 0 && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-gray-700 text-gray-300">
              {spectatorCount} watching
            </span>
          )}
          {isSpectator && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-purple-900/70 text-purple-200 border border-purple-700">
              Spectator View
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {roomCode && <RoomInvite roomCode={roomCode} />}
          <button
            type="button"
            onClick={() => setShowRules(true)}
            className="px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-xs font-semibold text-gray-200"
          >
            Rules
          </button>
          <button
            type="button"
            onClick={() => setShowEventLog(v => !v)}
            className="px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-xs font-semibold text-gray-200"
          >
            Log ({eventLog.length})
          </button>
          <button
            type="button"
            onClick={() => setShowChat(v => !v)}
            className="px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-xs font-semibold text-gray-200"
          >
            Chat ({chatMessages.length})
          </button>
          <button
            type="button"
            onClick={onLeave}
            className="px-3 py-1.5 rounded-lg bg-red-900/70 hover:bg-red-800 text-xs font-semibold text-red-100"
          >
            Leave
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="bg-red-950/80 border border-red-700 text-red-200 px-4 py-2 rounded-xl text-sm flex justify-between items-center">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="text-red-300 hover:text-white font-bold ml-3">&times;</button>
        </div>
      )}

      {/* Hot-seat privacy curtain */}
      {needsPrivacyCurtain && neededHotSeatPlayer && (
        <div className="bg-gray-900/95 border-2 border-amber-500/70 rounded-2xl p-8 text-center flex flex-col items-center gap-4 shadow-2xl">
          <div className="text-xs uppercase tracking-widest text-amber-400 font-bold">
            Pass the Device — Secret Detective View
          </div>
          <h2 className="text-2xl font-black text-white">
            Hand device to {neededHotSeatPlayer} (
            {SUSPECT_INFO[state.players.find(p => p.id === neededHotSeatPlayer)!.suspect].name})
          </h2>
          <p className="text-sm text-gray-400 max-w-md">
            Your Clue cards and Detective Notepad stay hidden until you confirm.
          </p>
          <button
            type="button"
            onClick={() => setRevealedSeat(neededHotSeatPlayer)}
            className="px-6 py-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold shadow-lg"
          >
            Reveal {neededHotSeatPlayer}’s Hand &amp; Controls
          </button>
        </div>
      )}

      {/* Main 3-column layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left column: Suspects / Players & Controls */}
        <div className="lg:col-span-3 flex flex-col gap-3">
          {/* Players List */}
          <div className="bg-gray-800/90 border border-gray-700 rounded-xl p-3 flex flex-col gap-2">
            <h3 className="text-xs font-black uppercase tracking-wider text-gray-400">Detectives</h3>
            {state.players.map((p) => {
              const info = SUSPECT_INFO[p.suspect];
              const isActive = state.activePlayerId === p.id;
              const isResponder = state.activeResponderId === p.id;
              const loc = state.suspectLocations[p.suspect];
              const locLabel = loc.room ? ROOM_NAMES[loc.room] : 'Corridor';
              return (
                <div
                  key={p.id}
                  className={`flex items-center justify-between px-2.5 py-2 rounded-lg border text-xs ${
                    isResponder
                      ? 'bg-purple-950/60 border-purple-500'
                      : isActive
                        ? 'bg-amber-950/50 border-amber-500'
                        : 'bg-gray-900/70 border-gray-800'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-5 h-5 rounded-full border border-black shrink-0 flex items-center justify-center text-[9px] font-black"
                      style={{
                        backgroundColor: info.color,
                        color: p.suspect === 'WHITE' || p.suspect === 'MUSTARD' ? '#111827' : '#ffffff'
                      }}
                    >
                      {info.short}
                    </span>
                    <div className="truncate">
                      <div className={`font-bold ${p.eliminated ? 'line-through text-gray-500' : 'text-white'}`}>
                        {p.id} {botSeats.includes(p.id) ? '(Bot)' : ''}
                      </div>
                      <div className="text-[10px] text-gray-400 truncate">
                        {info.name} · {locLabel}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0 ml-1">
                    <div className="text-[10px] text-gray-300 font-semibold">{p.handCount} cards</div>
                    {isResponder && <div className="text-[9px] text-purple-300 font-bold">ANSWERING</div>}
                    {!isResponder && isActive && <div className="text-[9px] text-amber-300 font-bold">TURN</div>}
                    {p.eliminated && <div className="text-[9px] text-red-400 font-bold">OUT</div>}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Action Panel */}
          {!needsPrivacyCurtain && state.status === 'IN_PROGRESS' && (
            <div className="bg-gray-800/90 border border-gray-700 rounded-xl p-3 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-wider text-amber-300">
                  {isActingPlayer ? 'Your Move' : `Waiting for ${state.activeResponderId ?? state.activePlayerId}`}
                </h3>
                {state.lastDiceRoll && (
                  <span className="px-2 py-0.5 rounded bg-gray-900 border border-amber-600/50 text-amber-200 text-xs font-bold">
                    🎲 {state.lastDiceRoll[0]} + {state.lastDiceRoll[1]}
                  </span>
                )}
              </div>

              {state.lastDrawnBonusCard && (
                <div className="p-2 rounded-lg bg-red-950/70 border border-red-700/70 text-xs text-red-100">
                  <div className="font-bold text-red-300">Red Bonus: {state.lastDrawnBonusCard.title}</div>
                  <div className="text-[11px] text-red-200/90">{state.lastDrawnBonusCard.description}</div>
                </div>
              )}

              {state.pendingSuggestion && (
                <div className="p-2 rounded-lg bg-gray-900 border border-gray-700 text-xs text-gray-200">
                  <span className="font-bold text-amber-300">{state.pendingSuggestion.suggesterId}</span> asked:{' '}
                  {SUSPECT_INFO[state.pendingSuggestion.suspect].name},{' '}
                  {WEAPON_INFO[state.pendingSuggestion.weapon].name},{' '}
                  {ROOM_NAMES[state.pendingSuggestion.room]}.
                </div>
              )}

              {isActingPlayer && viewerPlayer && (
                <div className="flex flex-col gap-2">
                  {state.phase === 'TURN_START' && (
                    <>
                      <button
                        type="button"
                        onClick={() => sendAction({ type: 'ROLL_DICE', playerId: viewerPlayer.id })}
                        className="w-full py-2.5 px-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-sm shadow"
                      >
                        Roll Dice
                      </button>

                      {directPassages.map(targetRoom => (
                        <button
                          key={targetRoom}
                          type="button"
                          onClick={() => sendAction({ type: 'USE_PASSAGE', playerId: viewerPlayer.id, targetRoom })}
                          className="w-full py-2 px-3 rounded-xl bg-indigo-700 hover:bg-indigo-600 text-white font-semibold text-xs"
                        >
                          Use Passage / Door → {ROOM_NAMES[targetRoom]}
                        </button>
                      ))}

                      {viewerPlayer.movedBySuggestion && activeLocation?.room && activeLocation.room !== 'CENTER' && (
                        <button
                          type="button"
                          onClick={() => sendAction({ type: 'STAY_AND_SUGGEST', playerId: viewerPlayer.id })}
                          className="w-full py-2 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white font-semibold text-xs"
                        >
                          Stay in {ROOM_NAMES[activeLocation.room]} &amp; Ask Question
                        </button>
                      )}

                      {activeLocation?.room === 'CENTER' && (
                        <button
                          type="button"
                          onClick={() => setShowAccusePanel(v => !v)}
                          className="w-full py-2 px-3 rounded-xl bg-red-700 hover:bg-red-600 text-white font-bold text-xs"
                        >
                          {showAccusePanel ? 'Hide Accusation Form' : 'Make Accusation'}
                        </button>
                      )}
                    </>
                  )}

                  {state.phase === 'MOVE' && (
                    <>
                      <p className="text-xs text-amber-200">
                        Click a highlighted room, Center, Bonus (<strong>?</strong>), or corridor square on the board ({state.remainingSteps} steps).
                      </p>
                      {reachableTargets.length === 0 && (
                        <button
                          type="button"
                          onClick={() => sendAction({ type: 'END_TURN', playerId: viewerPlayer.id })}
                          className="w-full py-2 px-3 rounded-xl bg-gray-700 hover:bg-gray-600 text-white font-bold text-xs"
                        >
                          No Legal Moves — End Turn
                        </button>
                      )}
                    </>
                  )}

                  {state.phase === 'SUGGEST' && (
                    <div className="flex flex-col gap-2">
                      <div className="text-xs font-semibold text-amber-200">
                        {state.bonusQuestionActive
                          ? 'Bonus Question: Choose Suspect, Weapon, and any Room'
                          : `Ask a Clue Question in ${ROOM_NAMES[activeLocation?.room ?? 'KITCHEN']}`}
                      </div>
                      <select
                        aria-label="Suspect"
                        value={selSuspect}
                        onChange={e => setSelSuspect(e.target.value as SuspectId)}
                        className="bg-gray-900 border border-gray-600 rounded-lg p-1.5 text-xs text-white"
                      >
                        {SUSPECT_IDS.map(s => (
                          <option key={s} value={s}>{SUSPECT_INFO[s].name}</option>
                        ))}
                      </select>
                      <select
                        aria-label="Weapon"
                        value={selWeapon}
                        onChange={e => setSelWeapon(e.target.value as WeaponId)}
                        className="bg-gray-900 border border-gray-600 rounded-lg p-1.5 text-xs text-white"
                      >
                        {WEAPON_IDS.map(w => (
                          <option key={w} value={w}>{WEAPON_INFO[w].name}</option>
                        ))}
                      </select>
                      {state.bonusQuestionActive && (
                        <select
                          aria-label="Room"
                          value={selRoom}
                          onChange={e => setSelRoom(e.target.value as RoomId)}
                          className="bg-gray-900 border border-gray-600 rounded-lg p-1.5 text-xs text-white"
                        >
                          {ROOM_IDS.map(r => (
                            <option key={r} value={r}>{ROOM_NAMES[r]}</option>
                          ))}
                        </select>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const targetRoom = state.bonusQuestionActive
                            ? selRoom
                            : ((activeLocation?.room && activeLocation.room !== 'CENTER' ? activeLocation.room : 'KITCHEN') as RoomId);
                          sendAction({
                            type: 'MAKE_SUGGESTION',
                            playerId: viewerPlayer.id,
                            suspect: selSuspect,
                            weapon: selWeapon,
                            room: targetRoom
                          });
                        }}
                        className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs"
                      >
                        Ask Clue Question
                      </button>
                    </div>
                  )}

                  {(state.phase === 'DISPROVE' || state.phase === 'REVEAL_CARD_PICK') && (
                    <div className="flex flex-col gap-1.5">
                      <div className="text-xs font-semibold text-purple-200">
                        {state.phase === 'DISPROVE'
                          ? 'Choose 1 matching card to show secretly:'
                          : 'Choose 1 card from your hand to reveal:'}
                      </div>
                      {viewerPlayer.hand
                        .filter(cardId => {
                          if (state.phase === 'REVEAL_CARD_PICK') return true;
                          const sug = state.pendingSuggestion;
                          return sug && (cardId === sug.suspect || cardId === sug.weapon || cardId === sug.room);
                        })
                        .map(cardId => (
                          <button
                            key={cardId}
                            type="button"
                            onClick={() => sendAction({ type: 'SHOW_CARD', playerId: viewerPlayer.id, cardId })}
                            className="w-full py-2 px-3 rounded-lg bg-purple-700 hover:bg-purple-600 text-white font-semibold text-xs text-left"
                          >
                            Show {CLUE_CARD_MAP[cardId].name}
                          </button>
                        ))}
                    </div>
                  )}

                  {state.phase === 'TWO_PLAYER_PEEK' && (
                    <div className="flex flex-col gap-2">
                      <div className="text-xs text-amber-200">
                        Nobody could answer! Secretly peek at 1 of the 4 facedown side cards:
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {[0, 1, 2, 3].map(slot => (
                          <button
                            key={slot}
                            type="button"
                            onClick={() => sendAction({ type: 'PEEK_MYSTERY_CARD', playerId: viewerPlayer.id, slotIndex: slot })}
                            className="py-2 px-3 rounded-lg bg-amber-700 hover:bg-amber-600 text-white font-bold text-xs"
                          >
                            Peek Card #{slot + 1}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {state.phase === 'BONUS_MOVE_ANYWHERE' && (
                    <div className="flex flex-col gap-2">
                      <div className="text-xs text-amber-200">
                        Move Anywhere: Click any room or Clue Center on the board, or select below:
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {BOARD_ROOMS.map(r => (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => sendAction({ type: 'RESOLVE_BONUS_MOVE_ANYWHERE', playerId: viewerPlayer.id, targetSpace: r.id })}
                            className="py-1.5 px-2 rounded bg-gray-700 hover:bg-amber-600 text-white text-[11px] font-semibold"
                          >
                            {r.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {state.phase === 'BONUS_REVEAL_TARGET' && (
                    <div className="flex flex-col gap-1.5">
                      <div className="text-xs text-amber-200">Choose a player to reveal 1 card to you:</div>
                      {otherCardHolders.map(target => (
                        <button
                          key={target.id}
                          type="button"
                          onClick={() => sendAction({ type: 'RESOLVE_BONUS_TARGET', playerId: viewerPlayer.id, targetPlayerId: target.id })}
                          className="py-1.5 px-3 rounded-lg bg-red-700 hover:bg-red-600 text-white text-xs font-semibold"
                        >
                          Target {target.id} ({target.handCount} cards)
                        </button>
                      ))}
                    </div>
                  )}

                  {state.phase === 'BONUS_PEEK' && otherCardHolders.length > 0 && (
                    <div className="flex flex-col gap-2">
                      <div className="text-xs text-amber-200">Take a Sneaky Peek at an opponent’s card:</div>
                      <select
                        aria-label="Target player"
                        value={peekTargetId || otherCardHolders[0]!.id}
                        onChange={e => {
                          setPeekTargetId(e.target.value);
                          setPeekCardIndex(0);
                        }}
                        className="bg-gray-900 border border-gray-600 rounded-lg p-1.5 text-xs text-white"
                      >
                        {otherCardHolders.map(p => (
                          <option key={p.id} value={p.id}>{p.id} ({p.handCount} cards)</option>
                        ))}
                      </select>
                      {(() => {
                        const target = otherCardHolders.find(p => p.id === (peekTargetId || otherCardHolders[0]!.id)) ?? otherCardHolders[0]!;
                        return (
                          <div className="flex flex-wrap gap-1.5">
                            {Array.from({ length: target.handCount }, (_, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => sendAction({
                                  type: 'RESOLVE_BONUS_PEEK',
                                  playerId: viewerPlayer.id,
                                  targetPlayerId: target.id,
                                  cardIndex: idx
                                })}
                                className={`px-2.5 py-1 rounded text-xs font-bold ${
                                  peekCardIndex === idx ? 'bg-amber-600 text-white' : 'bg-gray-700 hover:bg-amber-600 text-gray-200'
                                }`}
                              >
                                Card #{idx + 1}
                              </button>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {(state.phase === 'CENTER_DECISION' || (state.phase === 'TURN_START' && showAccusePanel)) && (
                    <div className="flex flex-col gap-2 p-2.5 rounded-xl bg-red-950/50 border border-red-700/70">
                      <div className="text-xs font-bold text-red-200">Final Accusation (Warning: wrong guess eliminates you!)</div>
                      <select
                        aria-label="Accuse Suspect"
                        value={selSuspect}
                        onChange={e => setSelSuspect(e.target.value as SuspectId)}
                        className="bg-gray-900 border border-gray-600 rounded-lg p-1.5 text-xs text-white"
                      >
                        {SUSPECT_IDS.map(s => (
                          <option key={s} value={s}>{SUSPECT_INFO[s].name}</option>
                        ))}
                      </select>
                      <select
                        aria-label="Accuse Weapon"
                        value={selWeapon}
                        onChange={e => setSelWeapon(e.target.value as WeaponId)}
                        className="bg-gray-900 border border-gray-600 rounded-lg p-1.5 text-xs text-white"
                      >
                        {WEAPON_IDS.map(w => (
                          <option key={w} value={w}>{WEAPON_INFO[w].name}</option>
                        ))}
                      </select>
                      <select
                        aria-label="Accuse Room"
                        value={selRoom}
                        onChange={e => setSelRoom(e.target.value as RoomId)}
                        className="bg-gray-900 border border-gray-600 rounded-lg p-1.5 text-xs text-white"
                      >
                        {ROOM_IDS.map(r => (
                          <option key={r} value={r}>{ROOM_NAMES[r]}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => sendAction({
                          type: 'MAKE_ACCUSATION',
                          playerId: viewerPlayer.id,
                          suspect: selSuspect,
                          weapon: selWeapon,
                          room: selRoom
                        })}
                        className="w-full py-2 px-3 rounded-xl bg-red-600 hover:bg-red-500 text-white font-black text-xs"
                      >
                        Submit Final Accusation
                      </button>
                      {state.phase === 'CENTER_DECISION' && (
                        <button
                          type="button"
                          onClick={() => sendAction({ type: 'END_TURN', playerId: viewerPlayer.id })}
                          className="w-full py-1.5 px-3 rounded-xl bg-gray-700 hover:bg-gray-600 text-gray-200 font-semibold text-xs"
                        >
                          Skip Accusation &amp; End Turn
                        </button>
                      )}
                    </div>
                  )}

                  {state.phase === 'TURN_END' && (
                    <button
                      type="button"
                      onClick={() => sendAction({ type: 'END_TURN', playerId: viewerPlayer.id })}
                      className="w-full py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm"
                    >
                      {state.extraTurnPending ? 'Take Extra Turn' : 'End Turn'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Secret Hand & Table Cards */}
          {!needsPrivacyCurtain && viewerPlayer && (
            <div className="bg-gray-800/90 border border-gray-700 rounded-xl p-3 flex flex-col gap-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-gray-400">
                Your Clue Cards ({viewerPlayer.id})
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {viewerPlayer.hand.map((cardId: ClueCardId) => (
                  <span
                    key={cardId}
                    className="px-2 py-1 rounded-lg bg-gray-900 border border-amber-700/50 text-xs font-semibold text-amber-100"
                  >
                    {CLUE_CARD_MAP[cardId].name}
                  </span>
                ))}
              </div>
              {state.faceupLeftoverCards.length > 0 && (
                <div className="pt-2 border-t border-gray-700">
                  <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1">
                    Faceup Table Cards
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {state.faceupLeftoverCards.map(c => (
                      <span key={c} className="px-2 py-0.5 rounded bg-gray-900 text-[11px] text-gray-300">
                        {CLUE_CARD_MAP[c].name}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Center column: Mansion Board */}
        <div className="lg:col-span-6 flex flex-col items-center">
          <CluedoBoard
            state={state}
            reachableTargets={reachableTargets}
            canSelectMove={canSelectMove && !needsPrivacyCurtain}
            canSelectMoveAnywhere={canSelectMoveAnywhere && !needsPrivacyCurtain}
            onSelectMove={(destination: MoveDestination) => {
              if (viewerPlayer) sendAction({ type: 'MOVE', playerId: viewerPlayer.id, destination });
            }}
            onSelectMoveAnywhere={(targetSpace: BoardSpaceId) => {
              if (viewerPlayer) sendAction({ type: 'RESOLVE_BONUS_MOVE_ANYWHERE', playerId: viewerPlayer.id, targetSpace });
            }}
          />
        </div>

        {/* Right column: Detective Notepad */}
        <div className="lg:col-span-3">
          {!needsPrivacyCurtain && (
            <CluedoNotepad
              ownHand={viewerPlayer?.hand ?? []}
              faceupLeftoverCards={state.faceupLeftoverCards}
              knowledge={viewerKnowledge}
            />
          )}
        </div>
      </div>

      {/* Game Over / Rematch Overlay */}
      {state.status === 'FINISHED' && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-40 flex items-center justify-center p-4">
          <div className="bg-gray-900 border-2 border-amber-500 rounded-2xl p-6 max-w-md w-full max-h-[90dvh] overflow-y-auto text-center flex flex-col gap-4 shadow-2xl">
            <h2 className="text-2xl font-black text-amber-300 uppercase tracking-wider">
              {state.unsolved ? 'Murder Unsolved' : 'Case Solved!'}
            </h2>
            <p className="text-sm text-gray-200">
              {state.unsolved
                ? 'Every detective made an incorrect accusation.'
                : `Winner: ${state.winners.join(', ')}`}
            </p>
            {state.caseFile && (
              <div className="bg-gray-800 border border-amber-700/60 rounded-xl p-4 text-sm space-y-1">
                <div className="text-xs uppercase tracking-widest text-amber-400 font-bold mb-2">
                  The Murder Envelope
                </div>
                <div className="text-white font-bold">Suspect: {SUSPECT_INFO[state.caseFile.suspect].name}</div>
                <div className="text-white font-bold">Weapon: {WEAPON_INFO[state.caseFile.weapon].name}</div>
                <div className="text-white font-bold">Room: {ROOM_NAMES[state.caseFile.room]}</div>
              </div>
            )}
            {canRestart && (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => sendAction({
                    type: 'RESTART_GAME',
                    playerId: viewerPlayer?.id ?? stableLocalPlayerIds[0]
                  })}
                  className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold"
                >
                  Play Again
                </button>
                {state.players.length >= 3 && (
                  <button
                    type="button"
                    onClick={() => sendAction({
                      type: 'RESTART_GAME',
                      playerId: viewerPlayer?.id ?? stableLocalPlayerIds[0],
                      useRedBonusCards: !state.useRedBonusCards
                    })}
                    className="w-full py-2 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-200 text-xs font-semibold"
                  >
                    Play Again ({state.useRedBonusCards ? 'Classic Mode — No Bonus Cards' : 'With Red Bonus Cards'})
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={onLeave}
              className="text-xs text-gray-400 hover:text-white underline"
            >
              Return to Lobby
            </button>
          </div>
        </div>
      )}

      {/* Event Log Modal/Drawer */}
      {showEventLog && (
        <div className="bg-gray-800/95 border border-gray-700 rounded-xl p-4 max-h-60 overflow-y-auto">
          <div className="flex justify-between items-center mb-2">
            <h3 className="text-xs font-black uppercase tracking-wider text-gray-400">Investigation Log</h3>
            <button type="button" onClick={() => setShowEventLog(false)} className="text-gray-400 hover:text-white">&times;</button>
          </div>
          <div className="space-y-1 text-xs text-gray-300">
            {eventLog.length === 0 ? (
              <div className="text-gray-500">No events yet.</div>
            ) : (
              eventLog.map(entry => (
                <div key={entry.id}>
                  <span className="text-gray-500 font-mono mr-2">{entry.time}</span>
                  <span>{entry.msg}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Room Chat */}
      {showChat && (
        <RoomChat
          messages={chatMessages}
          onSend={sendChat}
          onClose={() => setShowChat(false)}
          localSenderId={spectatorId || viewerPlayer?.id || stableLocalPlayerIds[0] || ''}
          localSenderRole={isSpectator ? 'spectator' : 'player'}
        />
      )}

      {/* Rules Modal */}
      {showRules && <RulebookModal game="CLUEDO" onClose={() => setShowRules(false)} />}
    </div>
  );
}
