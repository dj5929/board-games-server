import { useEffect, useMemo, useState, useRef } from 'react';
import type { ScotlandYardState, TransportType, PlayerRole } from '@packages/scotland-yard-engine';
import { deduceTicketForMove } from '@packages/scotland-yard-engine';
import { ScotlandYardBoard } from './ScotlandYardBoard';
import { SoundEngine } from '../utils/SoundEngine';
import { TurnTimer, type TurnTimerMeta } from './TurnTimer';
import { RoomChat, type ChatMessage } from './RoomChat';
import { RoomInvite } from './RoomInvite';
import { useToasts } from '../hooks/useToasts';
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

export function ScotlandYardRoom({ roomId, localPlayerIds, sessionToken, spectatorId, roomCode, onLeave }: Props) {
  const [state, setState] = useState<ScotlandYardState | null>(null);
  const [error, setError] = useState('');
  const [nodeInput, setNodeInput] = useState('');
  const [pendingDoubleMove, setPendingDoubleMove] = useState<{ targetNode: number, ticketType: TransportType } | null>(null);
  const [isDoubleMoveActive, setIsDoubleMoveActive] = useState(false);
  const [selectedTicket, setSelectedTicket] = useState<TransportType | 'auto'>('auto');
  const [gameOver, setGameOver] = useState<{ winner: PlayerRole; reason: string } | null>(null);
  const [turnTimer, setTurnTimer] = useState<TurnTimerMeta | undefined>(undefined);
  const [spectatorCount, setSpectatorCount] = useState(0);
  const [skipNotice, setSkipNotice] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [showChat, setShowChat] = useState(false);
  const [botSeats, setBotSeats] = useState<string[]>([]);
  const [serverViewerId, setServerViewerId] = useState<string | null>(null);
  const [mrXTurnRevealed, setMrXTurnRevealed] = useState(false);
  const { toasts, addToast } = useToasts();
  const isSpectator = !!spectatorId;
  const wsRef = useRef<WebSocket | null>(null);
  const turnKeyRef = useRef('');
  const localPlayerIdsKey = localPlayerIds.join(',');
  const stableLocalPlayerIds = useMemo(
    () => (localPlayerIdsKey ? localPlayerIdsKey.split(',') : []),
    [localPlayerIdsKey]
  );

  useEffect(() => {
    let isActive = true;
    const primaryPlayerId = stableLocalPlayerIds[0];
    const ws = new WebSocket(
      isSpectator
        ? `${WS_URL}/rooms/${roomId}/ws?spectatorId=${spectatorId}&token=${sessionToken}`
        : `${WS_URL}/rooms/${roomId}/ws?playerId=${primaryPlayerId}&token=${sessionToken}`
    );
    wsRef.current = ws;

    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.type === 'STATE_UPDATE') {
        if (isActive) {
          const nextState = data.state as ScotlandYardState;
          const nextTurnKey = `${nextState.currentTurn}:${nextState.activePlayerId}`;
          if (turnKeyRef.current !== nextTurnKey) {
            turnKeyRef.current = nextTurnKey;
            setMrXTurnRevealed(false);
          }
          if (Array.isArray(data.botSeats)) setBotSeats(data.botSeats);
          if (typeof data.viewerPlayerId === 'string') setServerViewerId(data.viewerPlayerId);
          setTurnTimer(data.timer);
          setSpectatorCount(data.spectatorCount ?? 0);
          setState(nextState);
        }
      } else if (data.type === 'ACTION_REJECTED') {
        addToast(`Action rejected: ${data.error ?? 'Invalid action'}`);
      } else if (data.type === 'EVENTS') {
        // Handle events like GAME_OVER, PLAYER_MOVED, etc.
        for (const ev of data.events) {
          if (ev.type === 'PLAYER_MOVED') {
             SoundEngine.playTransitSound(ev.payload.ticketType);
          } else if (ev.type === 'TURN_SKIPPED') {
             setSkipNotice(`${ev.payload.playerId} ran out of time. Turn passed to ${ev.payload.nextPlayerId}.`);
             window.setTimeout(() => setSkipNotice(''), 4000);
} else if (ev.type === 'GAME_OVER') {
          setGameOver({ winner: ev.payload.winner, reason: ev.payload.reason });
          if (ev.payload.winner === 'DETECTIVE') {
             SoundEngine.playSiren();
          } else {
             SoundEngine.playVictorySound();
          }
       } else if (ev.type === 'GAME_RESTARTED') {
          setGameOver(null);
          setPendingDoubleMove(null);
          setIsDoubleMoveActive(false);
          setNodeInput('');
          setSelectedTicket('auto');
          setSkipNotice('');
       }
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

  const humanLocalIds = useMemo(
    () => stableLocalPlayerIds.filter(id => !botSeats.includes(id)),
    [stableLocalPlayerIds, botSeats]
  );
  const isHotSeatMultiHuman = !isSpectator && humanLocalIds.length > 1;
  const mrXPlayer = state?.players.find(p => p.role === 'MR_X');
  const isMrXTurn = Boolean(
    state && mrXPlayer && state.activePlayerId === mrXPlayer.id && humanLocalIds.includes(mrXPlayer.id)
  );
  const showMrXCurtain = Boolean(
    state &&
    state.status === 'IN_PROGRESS' &&
    isHotSeatMultiHuman &&
    isMrXTurn &&
    !mrXTurnRevealed
  );

  // Synchronize HOTSEAT_VIEWER so Mr. X's true position is only projected when Mr. X reveals their turn.
  useEffect(() => {
    if (!isHotSeatMultiHuman || !state || state.status !== 'IN_PROGRESS' || !mrXPlayer) return;
    const detectiveSeat = humanLocalIds.find(id => id !== mrXPlayer.id) ?? null;
    const desiredViewer = isMrXTurn && mrXTurnRevealed ? mrXPlayer.id : detectiveSeat;
    if (desiredViewer && serverViewerId !== desiredViewer && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'HOTSEAT_VIEWER', playerId: desiredViewer }));
    }
  }, [isHotSeatMultiHuman, state, mrXPlayer, humanLocalIds, isMrXTurn, mrXTurnRevealed, serverViewerId]);

  const dispatch = (action: any) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(action));
    }
  };

  const handleMoveClick = (node: number, ticketType: TransportType) => {
     if (!state) return;
     // If we are in the middle of a double move
     if (pendingDoubleMove) {
       dispatch({
         type: 'DOUBLE_MOVE',
         playerId: state.activePlayerId,
         payload: {
           move1: pendingDoubleMove,
           move2: { targetNode: node, ticketType }
         }
       });
       setPendingDoubleMove(null);
       setIsDoubleMoveActive(false);
     } else if (isDoubleMoveActive) {
       // Started double move, this is move 1. 
       setPendingDoubleMove({ targetNode: node, ticketType });
     } else {
       dispatch({
         type: 'MOVE',
         playerId: state.activePlayerId,
         payload: { targetNode: node, ticketType }
       });
     }
  };

  const handleNodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!state) return;
    const activePlayer = state.players.find(p => p.id === state.activePlayerId);
    const isLocalActive = activePlayer && localPlayerIds.includes(activePlayer.id);
    if (!activePlayer || !isLocalActive) return;

    const targetNode = parseInt(nodeInput, 10);
    if (isNaN(targetNode)) {
      addToast('Invalid node number');
      return;
    }

    const currentNode = pendingDoubleMove ? pendingDoubleMove.targetNode : activePlayer.position;
    
    let ticketToUse: TransportType | null = null;
    if (selectedTicket !== 'auto') {
      ticketToUse = selectedTicket;
    } else {
      ticketToUse = deduceTicketForMove(state, activePlayer, currentNode, targetNode);
    }

    if (!ticketToUse) {
      addToast(`Invalid move: Cannot reach node ${targetNode} with the selected ticket, node is occupied, or insufficient tickets.`);
      return;
    }

    handleMoveClick(targetNode, ticketToUse);
    setNodeInput('');
    setSelectedTicket('auto');
  };

  const toggleDoubleMove = () => {
    setIsDoubleMoveActive(!isDoubleMoveActive);
    setPendingDoubleMove(null);
  };

  const handleSendChat = (text: string) => {
    wsRef.current?.send(JSON.stringify({ type: 'CHAT', text }));
  };

  const handleRematch = () => {
    dispatch({ type: 'RESTART_GAME', playerId: localPlayerIds[0] });
  };

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 text-center">
        <h2 className="text-2xl text-red-500 font-bold">{error}</h2>
        <button onClick={onLeave} className="bg-gray-700 hover:bg-gray-600 px-4 py-2 rounded">Back to Lobby</button>
      </div>
    );
  }

  const toastOverlay = (
    <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:bottom-6 sm:right-6 max-w-sm flex flex-col gap-2 z-50 pointer-events-none">
      {toasts.map(t => (
        <div key={t.id} className="bg-gray-800 text-white border border-gray-600 px-4 py-3 rounded-xl shadow-2xl animate-fade-in-up break-words">
          {t.msg}
        </div>
      ))}
    </div>
  );

  if (!state) {
    return (
      <>
        <div className="text-xl text-gray-400 animate-pulse">Loading Scotland Yard...</div>
        {toastOverlay}
      </>
    );
  }

  const activePlayer = state.players.find(p => p.id === state.activePlayerId);
  const isLocalActive = activePlayer && localPlayerIds.includes(activePlayer.id);
  const effectiveGameOver = gameOver ?? (
    state.status === 'FINISHED' && state.winner
      ? { winner: state.winner, reason: state.winner === 'MR_X' ? 'Mr. X wins!' : 'Detectives win!' }
      : null
  );

  return (
    <>
      <div className="w-full max-w-[95vw] lg:h-[calc(100dvh-1.5rem)] flex flex-col lg:flex-row gap-4 lg:overflow-hidden relative">
      {/* Sidebar: Turn info & Tickets */}
      <div className="w-full lg:w-96 lg:min-w-96 shrink-0 bg-gray-800 rounded-2xl p-4 flex flex-col shadow-xl border border-gray-700 overflow-y-auto">
         <div className="flex items-center justify-between mb-2 border-b border-gray-700 pb-2">
           {roomCode && <RoomInvite roomCode={roomCode} />}
           <h2 className="text-xl font-bold">Turn {state.currentTurn}</h2>
           <TurnTimer timer={turnTimer} isMyTurn={!!isLocalActive} />
         </div>
         {isSpectator && (
           <div className="mb-3 text-xs bg-teal-900/50 text-teal-400 py-1 px-2 rounded font-semibold text-center border border-teal-800">
             You are watching as a spectator
           </div>
         )}
         {spectatorCount > 0 && (
           <div className="mb-3 text-xs text-teal-300 bg-teal-900/30 py-1 px-2 rounded font-semibold text-center border border-teal-900">
             {spectatorCount} {spectatorCount === 1 ? 'spectator' : 'spectators'} watching
           </div>
         )}
         {skipNotice && (
           <div className="mb-3 text-sm text-red-300 bg-red-900/30 border border-red-800 rounded-lg px-3 py-2">
             {skipNotice}
           </div>
         )}
         <div className="mb-4">
           <span className="text-sm text-gray-400">Current Player:</span>
           <div className={`text-lg font-bold ${activePlayer?.role === 'MR_X' ? 'text-gray-200' : 'text-blue-400'}`}>
             {activePlayer?.role === 'MR_X' ? 'Mr. X' : `Detective (${activePlayer?.id})`}
           </div>
           {isLocalActive && (
             <div className="mt-1 text-xs bg-green-900/50 text-green-400 py-1 px-2 rounded font-semibold text-center border border-green-800">
               It's your turn!
             </div>
           )}
         </div>

         {/* Mr. X Travel Log */}
         <div className="mb-4 bg-gray-900 p-3 rounded-xl border border-gray-700">
           <div className="font-semibold text-sm border-b border-gray-700 pb-1 mb-2 text-gray-300">Mr. X Travel Log</div>
           <div className="flex flex-wrap gap-1">
             {state.mrXLog.map((ticket, idx) => (
               <div key={idx} className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold border border-gray-700 ${
                 ticket === 'taxi' ? 'bg-yellow-500 text-black' :
                 ticket === 'bus' ? 'bg-teal-500 text-white' :
                 ticket === 'underground' ? 'bg-red-500 text-white' :
                 'bg-black text-white border-gray-500' // secret
               }`}>
                 {idx + 1}
               </div>
             ))}
             {state.mrXLog.length === 0 && <span className="text-xs text-gray-500">No moves yet</span>}
           </div>
         </div>

         {/* Local Player Ticket Inventory */}
         {localPlayerIds.map(localId => {
            const p = state.players.find(player => player.id === localId);
            if (!p) return null;
            return (
              <div key={localId} className="flex flex-col gap-2 bg-gray-900 p-3 rounded-xl border border-gray-700 mb-4">
                <div className="font-semibold text-sm border-b border-gray-700 pb-1 mb-1">
                   Your Tickets ({p.role})
                </div>
                
                <div className="flex justify-between items-center bg-gray-800 p-1.5 rounded text-sm">
                   <span className="text-yellow-500 font-bold">Taxi</span>
                   <span className="bg-gray-700 px-2 rounded-full">{p.tickets.taxi}</span>
                </div>
                <div className="flex justify-between items-center bg-gray-800 p-1.5 rounded text-sm">
                   <span className="text-teal-500 font-bold">Bus</span>
                   <span className="bg-gray-700 px-2 rounded-full">{p.tickets.bus}</span>
                </div>
                <div className="flex justify-between items-center bg-gray-800 p-1.5 rounded text-sm">
                   <span className="text-red-500 font-bold">Underground</span>
                   <span className="bg-gray-700 px-2 rounded-full">{p.tickets.underground}</span>
                </div>
                
                {p.role === 'MR_X' && (
                  <>
                    <div className="flex justify-between items-center bg-gray-800 p-1.5 rounded text-sm mt-2">
                       <span className="text-gray-300 font-bold tracking-widest">SECRET</span>
                       <span className="bg-gray-700 px-2 rounded-full">{p.tickets.secret}</span>
                    </div>
                    <div className="flex justify-between items-center bg-gray-800 p-1.5 rounded text-sm">
                       <span className="text-purple-400 font-bold tracking-widest">2x MOVE</span>
                       <span className="bg-gray-700 px-2 rounded-full">{p.tickets.double}</span>
                    </div>
                  </>
                )}
              </div>
            );
         })}

         {/* Action Controls */}
         <div className="flex-1 mt-4">
            <h3 className="font-bold text-sm mb-2 text-gray-400 uppercase">Enter Destination Node</h3>
            
            {activePlayer?.role === 'MR_X' && (
              <div className="mb-2">
                <select 
                  value={selectedTicket} 
                  onChange={(e) => setSelectedTicket(e.target.value as TransportType | 'auto')}
                  className="w-full bg-gray-900 border border-gray-700 rounded p-1.5 text-sm text-white focus:outline-none focus:border-blue-500"
                  disabled={!isLocalActive || showMrXCurtain}
                >
                  <option value="auto">Auto-deduce Ticket</option>
                  <option value="taxi">Taxi</option>
                  <option value="bus">Bus</option>
                  <option value="underground">Underground</option>
                  <option value="secret">Secret</option>
                </select>
              </div>
            )}

            <form onSubmit={handleNodeSubmit} className="flex gap-2">
              <input
                type={activePlayer?.role === 'MR_X' ? 'password' : 'number'}
                value={nodeInput}
                onChange={(e) => setNodeInput(e.target.value)}
                className="w-full bg-gray-900 border border-gray-700 rounded p-2 text-white"
                placeholder={activePlayer?.role === 'MR_X' ? 'Hidden (Mr. X)' : 'Node #'}
                disabled={!isLocalActive || showMrXCurtain}
                autoComplete="off"
                inputMode="numeric"
              />
              <button
                type="submit"
                disabled={!isLocalActive || showMrXCurtain || !nodeInput}
                className="bg-blue-600 hover:bg-blue-500 text-white font-bold py-2 px-4 rounded disabled:opacity-50"
              >
                Move
              </button>
            </form>
            
            {activePlayer?.role === 'MR_X' && (activePlayer?.tickets.double ?? 0) > 0 && (
               <button
                 disabled={!isLocalActive || showMrXCurtain}
                 onClick={toggleDoubleMove}
                 className={`
                   mt-4 w-full py-2 rounded font-bold uppercase tracking-wider text-sm border-2 transition-all
                   ${isDoubleMoveActive ? 'border-white text-white bg-purple-700' : 'border-purple-800 text-purple-300 bg-purple-900/50 hover:bg-purple-800'}
                 `}
               >
                  {isDoubleMoveActive ? 'Cancel Double Move' : 'Use Double Move'}
               </button>
            )}

            {isDoubleMoveActive && !pendingDoubleMove && (
              <div className="mt-4 p-2 bg-purple-900/50 border border-purple-500 rounded text-sm text-purple-200">
                Double Move active: Enter destination for Move 1.
              </div>
            )}
            
            {pendingDoubleMove && (
              <div className="mt-4 p-2 bg-purple-900/50 border border-purple-500 rounded text-sm text-purple-200">
                Move 1 submitted. Enter destination for Move 2.
              </div>
            )}
         </div>

         <div className="mt-auto pt-4 border-t border-gray-700 flex flex-col gap-2">
           <button
             onClick={() => setShowChat(!showChat)}
             className="w-full bg-emerald-600 hover:bg-emerald-500 text-white py-2 rounded font-semibold border border-emerald-700"
           >
             {showChat ? 'Hide Chat' : 'Chat'}
           </button>
           <button onClick={onLeave} className="w-full bg-red-900/50 hover:bg-red-800 text-red-200 py-2 rounded font-semibold border border-red-800">
             Leave Game
           </button>
         </div>
      </div>

      {/* Main Board Area */}
      <div className="flex-1 flex flex-col relative">
         <ScotlandYardBoard 
            state={state} 
            localPlayerIds={localPlayerIds}
            hideMrX={showMrXCurtain}
         />
         {showMrXCurtain && (
           <div className="absolute inset-0 z-30 bg-gray-950/95 backdrop-blur-md rounded-2xl border-2 border-amber-500/70 flex flex-col items-center justify-center p-8 text-center gap-4">
             <div className="text-xs uppercase tracking-widest text-amber-400 font-bold">
               Pass the Device — Secret Mr. X Turn
             </div>
             <h2 className="text-2xl font-black text-white">
               Hand device to Mr. X ({mrXPlayer?.id})
             </h2>
             <p className="text-sm text-gray-400 max-w-md">
               Detectives should look away before revealing Mr. X’s current station and move controls.
             </p>
             <button
               type="button"
               onClick={() => setMrXTurnRevealed(true)}
               className="px-6 py-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold shadow-lg"
             >
               Reveal Mr. X’s Position &amp; Controls
             </button>
           </div>
         )}
      </div>
      </div>

      {showChat && (
        <RoomChat
          messages={chatMessages}
          onSend={handleSendChat}
          onClose={() => setShowChat(false)}
          localSenderId={isSpectator ? spectatorId : localPlayerIds[0]}
          localSenderRole={isSpectator ? 'spectator' : 'player'}
        />
      )}

      {effectiveGameOver && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-gray-900 border-2 border-yellow-500 p-6 md:p-12 rounded-3xl shadow-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto text-center">
            <h1 className="text-4xl md:text-5xl font-black uppercase tracking-widest mb-4 text-yellow-400">
              Game Over
            </h1>
            <p className="text-2xl font-bold mb-2">
              {effectiveGameOver.winner === 'MR_X' ? 'Mr. X Wins!' : 'Detectives Win!'}
            </p>
            <p className="text-gray-400 mb-8">{effectiveGameOver.reason}</p>
            {!isSpectator && (
              <button
                onClick={handleRematch}
                className="px-8 py-4 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-xl font-bold text-xl w-full mb-3"
              >
                Play Again
              </button>
            )}
            <button
              onClick={onLeave}
              className="px-8 py-4 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white rounded-xl font-bold text-xl w-full"
            >
              Return to Lobby
            </button>
          </div>
        </div>
      )}
      {toastOverlay}
    </>
  );
}
