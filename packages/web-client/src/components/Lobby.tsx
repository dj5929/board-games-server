import { useEffect, useMemo, useRef, useState } from 'react';
import { GAME_CONFIGS, type GameType } from '@packages/engine-core';
import { inviteLink, copyText } from '../utils/invite';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';
const ROOM_POLL_MS = 5000;

/** A single row of the server's public room browser (`GET /rooms`). */
export interface RoomSummary {
  roomId: string;
  roomCode: string;
  gameType: GameType;
  label: string;
  seats: number;
  capacity: number;
  connectedCount: number;
  availableSeats: number;
  status: 'LOBBY' | 'IN_PROGRESS' | 'FINISHED';
  isFull: boolean;
  isHotSeat: boolean;
  botCount: number;
  hasBots: boolean;
  spectatorCount: number;
}

const GAME_BADGE: Record<GameType, { bg: string; initial: string }> = {
  'monopoly': { bg: 'bg-blue-600', initial: 'M' },
  'catan': { bg: 'bg-orange-600', initial: 'C' },
  'scotland-yard': { bg: 'bg-green-700', initial: 'SY' },
  'night-of-the-ninja': { bg: 'bg-red-700', initial: 'NN' },
  'cluedo': { bg: 'bg-amber-700', initial: 'CL' },
  'ticket-to-ride': { bg: 'bg-emerald-700', initial: 'TR' },
  'splendor': { bg: 'bg-indigo-600', initial: 'SP' },
};

interface Props {
  onJoinRoom: (roomId: string, localPlayerIds: string[], gameType: GameType, sessionToken: string, roomCode?: string) => void;
  onSpectate: (roomId: string, gameType: GameType, spectatorId: string, token: string, roomCode?: string) => void;
}

export function Lobby({ onJoinRoom, onSpectate }: Props) {
  const [joinId, setJoinId] = useState('');
  const [spectateId, setSpectateId] = useState('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSpectating, setIsSpectating] = useState(false);
  const [mode, setMode] = useState<'local' | 'online'>('local');
  const [playerCount, setPlayerCount] = useState<number>(GAME_CONFIGS['monopoly'].minPlayers);
  const [gameType, setGameType] = useState<GameType>('monopoly');
  const [botCount, setBotCount] = useState<number>(0);
  const [isPublic, setIsPublic] = useState(true);
  const [roomFilter, setRoomFilter] = useState<'all' | GameType>('all');
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Live public-room directory. Polled so the Lobby reflects joiners leaving,
  // games starting, and newly created rooms without a separate push channel.
  // Re-runs whenever the game-type filter changes (server-side `?gameType=`).
  useEffect(() => {
    let cancelled = false;
    const query = roomFilter === 'all' ? '' : `?gameType=${roomFilter}`;
    const load = async () => {
      try {
        const res = await fetch(`${API_URL}/rooms${query}`);
        const data = await res.json();
        if (!cancelled && Array.isArray(data?.rooms)) setRooms(data.rooms as RoomSummary[]);
      } catch {
        // The server may be starting up; keep polling silently.
      }
    };
    load();
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      load();
    }, ROOM_POLL_MS);
    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        load();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    return () => {
      cancelled = true;
      clearInterval(interval);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [roomFilter]);

  const visibleRooms = useMemo(
    () => (roomFilter === 'all' ? rooms : rooms.filter(r => r.gameType === roomFilter)),
    [rooms, roomFilter]
  );

  // Invite deep links (`?join=<CODE>` / `?watch=<CODE>`) auto-join or auto-watch
  // the target room on load, then strip the query params so a refresh or bookmark
  // lands on a clean Lobby. Codes work even for rooms hidden from the public
  // browser — the shareable link is the door.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const joinCode = params.get('join');
    const watchCode = params.get('watch');
    if (joinCode) {
      requestJoin(joinCode.trim());
    } else if (watchCode) {
      requestSpectate(watchCode.trim());
    }
    if (joinCode || watchCode) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectGameType = (type: GameType) => {
    setGameType(type);
    const config = GAME_CONFIGS[type];
    const clamped = Math.min(Math.max(playerCount, config.minPlayers), config.maxPlayers);
    setPlayerCount(clamped);
    // The creator's first seat is always a human, so bots may never fill it.
    setBotCount((prev) => Math.min(prev, clamped - 1));
  };

  const requestJoin = async (targetId: string) => {
    setErrorMessage(null);
    setIsLoading(true);
    try {
      const res = await fetch(`${API_URL}/rooms/${encodeURIComponent(targetId)}/join`, { method: 'POST' });
      if (res.status === 404) throw new Error('Room not found');
      if (res.status === 400) throw new Error('Room is full');

      const data = await res.json();
      if (data.playerId) {
        onJoinRoom(data.roomId ?? targetId, [data.playerId], data.gameType || 'monopoly', data.sessionToken, data.roomCode);
      }
    } catch (e) {
      console.error(e);
      setErrorMessage(e instanceof Error ? e.message : 'Failed to join room');
    }
    setIsLoading(false);
  };

  const requestSpectate = async (targetId: string) => {
    setErrorMessage(null);
    setIsSpectating(true);
    try {
      const res = await fetch(`${API_URL}/rooms/${encodeURIComponent(targetId)}/spectate`, { method: 'POST' });
      if (res.status === 404) throw new Error('Room not found');

      const data = await res.json();
      if (data.spectatorId) {
        onSpectate(data.roomId, data.gameType || 'monopoly', data.spectatorId, data.token, data.roomCode);
      }
    } catch (e) {
      console.error(e);
      setErrorMessage(e instanceof Error ? e.message : 'Failed to watch room');
    }
    setIsSpectating(false);
  };

  const handleCreate = async () => {
    setErrorMessage(null);
    setIsLoading(true);
    try {
      // Bots always occupy the tail seats (pN, pN-1, ...); p1 stays human.
      const botIds = Array.from({ length: botCount }, (_, i) => `p${playerCount - botCount + 1 + i}`);
      const res = await fetch(`${API_URL}/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerCount, gameType, hotSeat: mode === 'local', bots: botIds, isPublic })
      });
      const data = await res.json();
      if (data.roomId) {
        const localPlayerIds = mode === 'local' ? data.playerIds : [data.playerIds[0]];
        onJoinRoom(data.roomId, localPlayerIds, data.gameType || gameType, data.sessionToken, data.roomCode);
      }
    } catch (e) {
      console.error(e);
      setErrorMessage('Failed to create room. Is the server running?');
    }
    setIsLoading(false);
  };

  const handleJoin = () => {
    if (joinId) requestJoin(joinId.trim());
  };

  const handleSpectate = () => {
    if (spectateId) requestSpectate(spectateId.trim());
  };

  const copyInvite = async (code: string) => {
    const ok = await copyText(inviteLink(code));
    if (!ok) return;
    setCopiedCode(code);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedCode(prev => (prev === code ? null : prev)), 1500);
  };

  return (
    <div className="w-full max-w-xl bg-gray-800 p-8 rounded-2xl shadow-xl border border-gray-700 flex flex-col gap-6">
      <h2 className="text-2xl font-bold text-center">Welcome to the Lobby</h2>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 bg-red-950/70 border border-red-700 text-red-200 px-4 py-2.5 rounded-xl text-sm"
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            aria-label="Dismiss error"
            className="text-red-300 hover:text-white font-bold leading-none"
          >
            &times;
          </button>
        </div>
      )}

      <div className="flex flex-col gap-3 p-4 bg-gray-900 rounded-xl border border-gray-700">
        <label className="text-sm font-semibold text-gray-400 uppercase tracking-wider">Game Mode</label>
        <div className="flex gap-2">
          <button
            onClick={() => setMode('online')}
            className={`flex-1 py-2 rounded-lg font-medium transition-colors ${mode === 'online' ? 'bg-blue-600 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`}
          >
            Online
          </button>
          <button
            onClick={() => setMode('local')}
            className={`flex-1 py-2 rounded-lg font-medium transition-colors ${mode === 'local' ? 'bg-green-600 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`}
          >
            Hot Seat (Local)
          </button>
        </div>
        <p className="text-xs text-gray-500">
          {mode === 'online' ? 'Connect from another machine to play together. You control the first seat.' : 'All players share this screen and take turns.'}
        </p>

        <label className="text-sm font-semibold text-gray-400 uppercase tracking-wider mt-2">Game</label>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <button
            onClick={() => selectGameType('monopoly')}
            aria-label="Select Monopoly"
            className={`py-2 px-2 rounded-lg font-medium text-sm transition-colors ${gameType === 'monopoly' ? 'bg-blue-600 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`}
          >
            Monopoly
          </button>
          <button
            onClick={() => selectGameType('catan')}
            aria-label="Select Catan"
            className={`py-2 px-2 rounded-lg font-medium text-sm transition-colors ${gameType === 'catan' ? 'bg-orange-600 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`}
          >
            Catan
          </button>
          <button
            onClick={() => selectGameType('scotland-yard')}
            aria-label="Select Scotland Yard"
            className={`py-2 px-2 rounded-lg font-medium text-sm transition-colors ${gameType === 'scotland-yard' ? 'bg-green-700 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`}
          >
            Scotland Yard
          </button>
          <button
            onClick={() => selectGameType('night-of-the-ninja')}
            aria-label="Select Night of the Ninja"
            className={`py-2 px-2 rounded-lg font-medium text-sm transition-colors ${gameType === 'night-of-the-ninja' ? 'bg-red-700 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`}
          >
            Night of the Ninja
          </button>
          <button
            onClick={() => selectGameType('cluedo')}
            aria-label="Select Cluedo"
            className={`py-2 px-2 rounded-lg font-medium text-sm transition-colors ${gameType === 'cluedo' ? 'bg-amber-700 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`}
          >
            Cluedo
          </button>
          <button
            onClick={() => selectGameType('ticket-to-ride')}
            aria-label="Select Ticket to Ride"
            className={`py-2 px-2 rounded-lg font-medium text-sm transition-colors ${gameType === 'ticket-to-ride' ? 'bg-emerald-700 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`}
          >
            Ticket to Ride
          </button>
          <button
            onClick={() => selectGameType('splendor')}
            aria-label="Select Splendor"
            className={`py-2 px-2 rounded-lg font-medium text-sm transition-colors ${gameType === 'splendor' ? 'bg-indigo-600 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`}
          >
            Splendor
          </button>
        </div>
        {(gameType === 'scotland-yard' || gameType === 'night-of-the-ninja' || gameType === 'cluedo' || gameType === 'ticket-to-ride' || gameType === 'splendor') && mode === 'local' && botCount < playerCount - 1 && (
          <p className="text-xs text-amber-400/90">
            Hot Seat uses a pass-the-device privacy screen between human turns, or fill remaining seats with Computer bots.
          </p>
        )}

        <label className="text-sm font-semibold text-gray-400 uppercase tracking-wider mt-2">Players</label>
        <select
          aria-label="Number of players"
          value={playerCount}
          onChange={e => {
            const next = Number(e.target.value);
            setPlayerCount(next);
            setBotCount(prev => Math.min(prev, next - 1));
          }}
          className="w-full bg-gray-800 border border-gray-600 rounded-lg p-2 text-white outline-none focus:border-blue-500"
        >
          {Array.from(
            { length: GAME_CONFIGS[gameType].maxPlayers - GAME_CONFIGS[gameType].minPlayers + 1 },
            (_, i) => GAME_CONFIGS[gameType].minPlayers + i
          ).map(count => (
            <option key={count} value={count}>{count} Players</option>
          ))}
        </select>

        <label className="text-sm font-semibold text-gray-400 uppercase tracking-wider mt-2">Computer Players (Bots)</label>
        <select
          aria-label="Computer players"
          value={botCount}
          onChange={e => setBotCount(Number(e.target.value))}
          className="w-full bg-gray-800 border border-gray-600 rounded-lg p-2 text-white outline-none focus:border-purple-500"
        >
          {Array.from({ length: playerCount }, (_, i) => i).map(bots => (
            <option key={bots} value={bots}>
              {bots === 0 ? 'None' : bots === 1 ? '1 Computer' : `${bots} Computers`}
            </option>
          ))}
        </select>
        <p className="text-xs text-gray-500">
          Computer players auto-fill from the last seat; the first seat always stays a human slot.
        </p>

        <label className="flex items-center gap-2 mt-3 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={isPublic}
            onChange={(e) => setIsPublic(e.target.checked)}
            className="w-4 h-4 accent-blue-600"
            aria-label="Public room"
          />
          <span className="text-sm text-gray-300">List this room in the public browser</span>
        </label>
      </div>

      <button
        onClick={handleCreate}
        disabled={isLoading}
        className="w-full bg-blue-600 hover:bg-blue-500 text-white font-semibold py-3 px-4 rounded-xl transition-all shadow hover:shadow-blue-500/25 active:scale-95 disabled:opacity-50"
      >
        {isLoading ? 'Creating...' : 'Create New Game'}
      </button>

      <div className="flex flex-col gap-3 p-4 bg-gray-900 rounded-xl border border-gray-700">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-gray-400 uppercase tracking-wider">Open Rooms</span>
          <span className="text-xs text-gray-500">{visibleRooms.length} live</span>
        </div>
        <div className="flex gap-1.5 flex-wrap" aria-label="Filter public rooms by game">
          {(['all', 'monopoly', 'catan', 'scotland-yard', 'night-of-the-ninja', 'cluedo', 'ticket-to-ride', 'splendor'] as const).map((type) => {
            const active = roomFilter === type;
            return (
              <button
                key={type}
                type="button"
                aria-pressed={active}
                aria-label={type === 'all' ? 'Show all rooms' : `Filter to ${GAME_CONFIGS[type].label} rooms`}
                onClick={() => setRoomFilter(type)}
                className={`px-2.5 py-1 rounded-full text-xs font-semibold transition-colors ${
                  active
                    ? type === 'all'
                      ? 'bg-gray-700 text-white'
                      : GAME_BADGE[type].bg
                    : 'bg-gray-800 text-gray-400 hover:bg-gray-700'
                }`}
              >
                {type === 'all' ? 'All' : GAME_CONFIGS[type].label}
              </button>
            );
          })}
        </div>
        {visibleRooms.length === 0 ? (
          <p className="text-xs text-gray-500">
            {roomFilter === 'all'
              ? 'No public rooms right now. Create one above to appear here.'
              : `No ${GAME_CONFIGS[roomFilter].label} rooms right now.`}
          </p>
        ) : (
          <ul className="flex flex-col gap-2 max-h-72 overflow-y-auto pr-1">
            {visibleRooms.map((room) => {
              const badge = GAME_BADGE[room.gameType] ?? GAME_BADGE.monopoly;
              const statusTone =
                room.status === 'LOBBY'
                  ? 'bg-blue-900/50 text-blue-400 border-blue-800'
                  : room.status === 'IN_PROGRESS'
                    ? 'bg-green-900/50 text-green-400 border-green-800'
                    : 'bg-gray-800 text-gray-500 border-gray-700';
              const statusLabel =
                room.status === 'LOBBY' ? 'Open' : room.status === 'IN_PROGRESS' ? 'Playing' : 'Ended';
              return (
                <li key={room.roomId} className="flex items-center gap-3 bg-gray-800 rounded-lg border border-gray-700 p-2.5">
                  <div className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center font-bold text-white text-xs ${badge.bg}`}>
                    {badge.initial}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-semibold">{room.label}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded border ${statusTone}`}>{statusLabel}</span>
                      {room.isHotSeat && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-green-900/50 text-green-400 border border-green-800">Hot Seat</span>
                      )}
                      {room.hasBots && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-900/50 text-purple-400 border border-purple-800">
                          {room.botCount} Bot{room.botCount === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500">
                      <span className="font-mono">{room.roomId}</span>
                      {` · ${room.connectedCount}/${room.seats} seats taken · ${room.availableSeats} open${room.spectatorCount > 0 ? ` · ${room.spectatorCount} watching` : ''}`}
                    </p>
                  </div>
                  <div className="flex flex-col gap-1.5 shrink-0">
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => requestJoin(room.roomId)}
                        disabled={room.availableSeats === 0 || isLoading}
                        className={`flex-1 px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                          room.availableSeats === 0
                            ? 'bg-gray-700 text-gray-500 cursor-not-allowed'
                            : 'bg-purple-600 hover:bg-purple-500 text-white'
                        }`}
                      >
                        {room.availableSeats === 0 ? 'Full' : 'Join'}
                      </button>
                      <button
                        onClick={() => requestSpectate(room.roomId)}
                        disabled={isSpectating}
                        className="flex-1 px-3 py-1 rounded-lg text-xs font-semibold text-teal-300 bg-teal-900/40 hover:bg-teal-800/60 border border-teal-800 transition-colors"
                      >
                        Watch
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyInvite(room.roomCode)}
                      aria-label={`Copy invite link for room ${room.roomCode}`}
                      className="text-[10px] px-2 py-0.5 rounded bg-cyan-900/50 text-cyan-300 border border-cyan-800 hover:bg-cyan-800/60 transition-colors"
                    >
                      {copiedCode === room.roomCode ? 'Copied!' : `Invite ${room.roomCode}`}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="relative flex items-center py-2">
        <div className="flex-grow border-t border-gray-600"></div>
        <span className="flex-shrink-0 mx-4 text-gray-400 text-sm">or join a room</span>
        <div className="flex-grow border-t border-gray-600"></div>
      </div>

      <div className="flex gap-2">
        <input
          type="text"
          placeholder="Room ID or Code"
          value={joinId}
          onChange={(e) => setJoinId(e.target.value)}
          className="flex-1 bg-gray-900 border border-gray-600 rounded-xl px-4 py-2 focus:outline-none focus:border-blue-500 transition-colors"
        />
        <button
          onClick={handleJoin}
          disabled={!joinId || isLoading}
          className="bg-purple-600 hover:bg-purple-500 text-white font-semibold py-2 px-6 rounded-xl transition-all shadow hover:shadow-purple-500/25 active:scale-95 disabled:opacity-50"
        >
          Join
        </button>
      </div>

      <div className="flex flex-col gap-2 p-4 bg-gray-900 rounded-xl border border-gray-700">
        <p className="text-sm text-gray-400">
          Or watch a game as a <span className="text-teal-400 font-semibold">spectator</span> — no seat required.
        </p>
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="Room ID or Code to watch"
            value={spectateId}
            onChange={(e) => setSpectateId(e.target.value)}
            className="flex-1 bg-gray-800 border border-gray-600 rounded-xl px-4 py-2 focus:outline-none focus:border-teal-500 transition-colors"
          />
          <button
            onClick={handleSpectate}
            disabled={!spectateId || isSpectating}
            className="bg-teal-600 hover:bg-teal-500 text-white font-semibold py-2 px-6 rounded-xl transition-all shadow hover:shadow-teal-500/25 active:scale-95 disabled:opacity-50"
          >
            {isSpectating ? 'Connecting...' : 'Spectate'}
          </button>
        </div>
      </div>
    </div>
  );
}
