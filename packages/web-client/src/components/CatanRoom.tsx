import { useEffect, useRef, useState, useMemo } from 'react';
import {
  getRobberVictimIds,
  type ICatanEvent,
  type ICatanState,
  type ResourceType,
  type CatanPlayer,
  type TradeableResource,
} from '@packages/catan-engine';
import type { PlayerId } from '@packages/engine-core';
import { CatanTradeManager } from './CatanTradeManager';
import { CatanBoard } from './CatanBoard';
import { SoundEngine } from '../utils/SoundEngine';
import { Dice3D } from './Dice3D';
import { RulebookModal } from './RulebookModal';
import { CatanDiscardModal } from './CatanDiscardModal';
import { CatanRobberVictimModal } from './CatanRobberVictimModal';
import { CatanDevCardManager } from './CatanDevCardManager';
import { TurnTimer } from './TurnTimer';
import { RoomInvite } from './RoomInvite';
import { RoomShell } from './RoomShell';
import { useGameRoom, type RoomFrame, type RoomFrameContext } from '../hooks/useGameRoom';

interface Props {
  roomId: string;
  localPlayerIds: string[];
  sessionToken: string;
  spectatorId?: string | undefined;
  roomCode?: string | undefined;
  onLeave: () => void;
}

function activeTradeRecipientId(
  state: ICatanState | null,
  humanLocalIds: readonly string[],
  viewerId: string | null
): string | null {
  const recipient = state?.activeTrade?.toPlayerId;
  if (recipient && humanLocalIds.includes(recipient)) return recipient;
  if (viewerId && viewerId !== '__spectator__' && humanLocalIds.includes(viewerId)) return viewerId;
  return humanLocalIds[0] ?? null;
}

export function CatanRoom({ roomId, localPlayerIds, sessionToken, spectatorId, roomCode, onLeave }: Props) {
  const [state, setState] = useState<ICatanState | null>(null);
  const [error, setError] = useState('');
  const [diceRoll, setDiceRoll] = useState<{dice1: number, dice2: number} | null>(null);
  const [buildMode, setBuildMode] = useState<'SETTLEMENT' | 'ROAD' | 'CITY' | null>(null);
  const [showTradeManager, setShowTradeManager] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [showDevCardManager, setShowDevCardManager] = useState(false);
  const [robberHexId, setRobberHexId] = useState<string | null>(null);
  const [isPlayingKnight, setIsPlayingKnight] = useState(false);
  const [isPlayingRoadBuilding, setIsPlayingRoadBuilding] = useState(false);
  const [roadBuildingEdges, setRoadBuildingEdges] = useState<string[]>([]);
  const [revealedSeat, setRevealedSeat] = useState<string | null>(null);
  const stepKeyRef = useRef('');
  const isSpectator = !!spectatorId;

  function handleFrame(data: RoomFrame, ctx: RoomFrameContext) {
    if (data.type === 'STATE_UPDATE') {
      const nextState = data.state as ICatanState;
      const pendingKey = Object.entries(nextState.pendingDiscards ?? {})
        .filter(([, count]) => count > 0)
        .map(([id]) => id)
        .join(',');
      const nextStepKey = `${nextState.activePlayerId ?? ''}:${nextState.turnPhase}:${nextState.placementStep}:${pendingKey}:${nextState.winner ?? ''}`;
      if (stepKeyRef.current !== nextStepKey) {
        stepKeyRef.current = nextStepKey;
        setRevealedSeat(null);
      }
      setState(nextState);
      setBuildMode(null); // Reset build mode on state update
    } else if (data.type === 'EVENTS') {
      ((data.events ?? []) as ICatanEvent[]).forEach(ev => {
        let msg = '';
        if (ev.type === 'DICE_ROLLED') {
          msg = `Dice rolled: ${ev.total} (${ev.dice1} + ${ev.dice2})`;
          SoundEngine.playDiceRoll();
          setDiceRoll({ dice1: ev.dice1, dice2: ev.dice2 });
        } else if (ev.type === 'TURN_ENDED') {
          msg = `Turn ended. Next player: ${ev.nextPlayerId}`;
        } else if (ev.type === 'TURN_TIMED_OUT') {
          msg = `${ev.playerId} ran out of time. Turn passed to ${ev.nextPlayerId}.`;
        } else if (ev.type === 'SETTLEMENT_BUILT') {
          msg = `Settlement built by ${ev.playerId}`;
        } else if (ev.type === 'ROAD_BUILT') {
          msg = `Road built by ${ev.playerId}`;
        } else if (ev.type === 'CITY_UPGRADED') {
          msg = `City upgraded by ${ev.playerId}`;
        } else if (ev.type === 'RESOURCES_RECEIVED') {
          msg = `${ev.playerId} received resources: ${Object.entries(ev.resources).filter(([, v]) => v > 0).map(([k,v]) => `${v} ${k}`).join(', ')}`;
        } else if (ev.type === 'BANK_TRADE') {
          msg = `${ev.playerId} traded ${ev.cost} ${ev.offerResource} for ${ev.amount} ${ev.requestResource} with Bank.`;
        } else if (ev.type === 'TRADE_PROPOSED') {
          msg = `${ev.trade.fromPlayerId} proposed a trade to ${ev.trade.toPlayerId}.`;
          if (stableLocalPlayerIds.includes(ev.trade.toPlayerId) || stableLocalPlayerIds.includes(ev.trade.fromPlayerId)) {
            setShowTradeManager(true);
          }
        } else if (ev.type === 'TRADE_ACCEPTED') {
          msg = `Trade accepted!`;
          setShowTradeManager(false);
        } else if (ev.type === 'TRADE_REJECTED') {
          msg = `Trade rejected.`;
          setShowTradeManager(false);
        } else if (ev.type === 'TRADE_CANCELLED') {
          msg = `Trade cancelled.`;
          setShowTradeManager(false);
        } else if (ev.type === 'GAME_OVER') {
          msg = `${ev.winnerId} has won the game!`;
          SoundEngine.playVictorySound();
        } else if (ev.type === 'GAME_RESTARTED') {
          msg = 'Rematch started! Board reset.';
          ctx.clearEventLog();
          setBuildMode(null);
          setIsPlayingKnight(false);
          setIsPlayingRoadBuilding(false);
          setRoadBuildingEdges([]);
          setRobberHexId(null);
          setShowTradeManager(false);
          setShowDevCardManager(false);
          setDiceRoll(null);
        } else if (ev.type === 'LONGEST_ROAD_AWARDED') {
          msg = `${ev.playerId} now has the Longest Road (${ev.length} roads)!`;
        } else if (ev.type === 'LARGEST_ARMY_AWARDED') {
          msg = `${ev.playerId} now has the Largest Army (${ev.size} knights)!`;
        } else if (ev.type === 'RESOURCES_DISCARDED') {
          msg = `${ev.playerId} discarded ${ev.amount} resources.`;
        } else if (ev.type === 'ROBBER_MOVED') {
          msg = `${ev.playerId} moved the Robber!`;
        } else if (ev.type === 'STOLEN_RESOURCE') {
          msg = `${ev.thiefId} stole a resource from ${ev.victimId}.`;
        } else if (ev.type === 'DEV_CARD_BOUGHT') {
          msg = `${ev.playerId} bought a Development Card.`;
        } else if (ev.type === 'DEV_CARD_PLAYED') {
          msg = `${ev.playerId} played a ${ev.cardType.replace(/_/g, ' ')} card.`;
        }

        if (['SETTLEMENT_BUILT', 'ROAD_BUILT', 'CITY_UPGRADED'].includes(ev.type)) {
          SoundEngine.playCatanBuild();
        }

        if (msg) {
          ctx.addToast(msg);
          ctx.appendEventLog(msg);
        }
      });
    } else if (data.type === 'ACTION_REJECTED') {
      ctx.addToast(`Action rejected: ${data.error}`);
      setBuildMode(null);
    } else if (data.type === 'ERROR') {
      setError(data.error ?? 'Connection error');
      ctx.addToast(`Error: ${data.error}`);
      setBuildMode(null);
    }
  }

  const {
    reconnecting,
    connectionError,
    toasts,
    addToast,
    eventLog,
    showEventLog,
    setShowEventLog,
    dispatch: sendAction,
    sendChat,
    chatMessages,
    showChat,
    setShowChat,
    turnTimer,
    spectatorCount,
    botSeats,
    serverViewerId,
    stableLocalPlayerIds,
  } = useGameRoom({
    roomId,
    localPlayerIds,
    sessionToken,
    spectatorId,
    disconnectMessage: 'Connection closed',
    onMessage: handleFrame,
    onReconnect: () => {
      setBuildMode(null);
      setIsPlayingKnight(false);
      setIsPlayingRoadBuilding(false);
      setRoadBuildingEdges([]);
      setRobberHexId(null);
      setShowTradeManager(false);
      setShowDevCardManager(false);
      setDiceRoll(null);
      setRevealedSeat(null);
      setError('');
    },
  });

  const humanLocalIds = useMemo(
    () => stableLocalPlayerIds.filter(id => !botSeats.includes(id)),
    [stableLocalPlayerIds, botSeats]
  );
  const isHotSeatMultiHuman = !isSpectator && humanLocalIds.length > 1;

  const pendingDiscarderId = state?.turnPhase === 'DISCARD_PHASE'
    ? humanLocalIds.find(id => (state.pendingDiscards[id as PlayerId] ?? 0) > 0)
    : undefined;
  const neededHotSeatPlayer = state && state.status === 'IN_PROGRESS'
    ? (state.turnPhase === 'DISCARD_PHASE'
        ? pendingDiscarderId ?? null
        : (state.activePlayerId && humanLocalIds.includes(state.activePlayerId) ? state.activePlayerId : null))
    : null;

  // Request HOTSEAT_VIEWER switch when revealing a seat in multi-human hot-seat.
  useEffect(() => {
    if (!isHotSeatMultiHuman || !revealedSeat) return;
    if (serverViewerId === revealedSeat) return;
    sendAction({ type: 'HOTSEAT_VIEWER', playerId: revealedSeat });
  }, [isHotSeatMultiHuman, revealedSeat, serverViewerId, sendAction]);

  const viewerId = isSpectator
    ? '__spectator__'
    : isHotSeatMultiHuman
      ? (revealedSeat && serverViewerId === revealedSeat ? revealedSeat : null)
      : (humanLocalIds[0] ?? stableLocalPlayerIds[0] ?? null);

  const viewerPlayer = state && viewerId && viewerId !== '__spectator__'
    ? state.players.find(p => p.id === viewerId) ?? null
    : null;

  const activePlayerId = state?.activePlayerId || '';
  const isMyTurn = Boolean(viewerId && viewerId !== '__spectator__' && activePlayerId === viewerId);

  // Victims for the Robber Victim Modal - recomputed only when the target hex or
  // the board changes, not on every unrelated render.
  const robberVictims = useMemo<CatanPlayer[]>(() => {
    if (!robberHexId || !state) return [];
    const victimIds = new Set<string>(getRobberVictimIds(state, robberHexId, activePlayerId));
    return state.players.filter(p => victimIds.has(p.id));
  }, [robberHexId, state, activePlayerId]);

  const isPlacementPhase = state?.turnPhase === 'INITIAL_PLACEMENT_1' || state?.turnPhase === 'INITIAL_PLACEMENT_2';
  const placementBuildMode = isPlacementPhase
    ? (state?.placementStep === 'SETTLEMENT' ? 'SETTLEMENT' : 'ROAD')
    : buildMode;

  const handleRollDice = () => {
    sendAction({ type: 'ROLL_DICE', playerId: activePlayerId });
  };

  const handleEndTurn = () => {
    sendAction({ type: 'END_TURN', playerId: activePlayerId });
  };

  const handleVertexClick = (vertexId: string) => {
    if (!isMyTurn) return;
    if (isPlacementPhase) {
      sendAction({ type: 'PLACE_INITIAL_SETTLEMENT', playerId: activePlayerId, vertexId });
      return;
    }
    if (buildMode === 'SETTLEMENT') {
      sendAction({ type: 'BUILD_SETTLEMENT', playerId: activePlayerId, vertexId });
    } else if (buildMode === 'CITY') {
      sendAction({ type: 'UPGRADE_CITY', playerId: activePlayerId, vertexId });
    }
  };

  const handleEdgeClick = (edgeId: string) => {
    if (!isMyTurn) return;
    if (isPlacementPhase) {
      sendAction({ type: 'PLACE_INITIAL_ROAD', playerId: activePlayerId, edgeId });
      return;
    }
    if (isPlayingRoadBuilding) {
      const newEdges = [...roadBuildingEdges, edgeId];
      if (newEdges.length === 2) {
        sendAction({ type: 'PLAY_ROAD_BUILDING', playerId: activePlayerId, edgeId1: newEdges[0], edgeId2: newEdges[1] });
        setIsPlayingRoadBuilding(false);
        setRoadBuildingEdges([]);
      } else {
        setRoadBuildingEdges(newEdges);
        addToast("Select one more road to build.");
      }
      return;
    }
    if (buildMode === 'ROAD') {
      sendAction({ type: 'BUILD_ROAD', playerId: activePlayerId, edgeId });
    }
  };

  const handleHexClick = (hexId: string) => {
    if (!isMyTurn || !state) return;
    if (state.turnPhase !== 'ROBBER_PLACEMENT' && !isPlayingKnight) return;
    const hex = state.board.hexes.find(h => h.id === hexId);
    if (!hex || hex.hasRobber) return;
    setRobberHexId(hexId);
  };

  const handleMoveRobberOrKnight = (targetPlayerId?: string) => {
    if (!robberHexId) return;
    if (isPlayingKnight) {
      sendAction({ type: 'PLAY_KNIGHT', playerId: activePlayerId, hexId: robberHexId, targetPlayerId });
      setIsPlayingKnight(false);
    } else {
      sendAction({ type: 'MOVE_ROBBER', playerId: activePlayerId, hexId: robberHexId, targetPlayerId });
    }
    setRobberHexId(null);
  };

  const cancelRobberOrKnight = () => {
    setRobberHexId(null);
    if (isPlayingKnight) setIsPlayingKnight(false);
  };

  const discardingPlayerId = state?.turnPhase === 'DISCARD_PHASE'
    ? (pendingDiscarderId as PlayerId | undefined)
    : undefined;

  const handleDiscard = (resources: Record<Exclude<ResourceType, 'DESERT'>, number>) => {
    if (!discardingPlayerId) return;
    sendAction({ type: 'DISCARD_RESOURCES', playerId: discardingPlayerId, resources });
  };

  const handleBuyDevCard = () => {
    sendAction({ type: 'BUY_DEV_CARD', playerId: activePlayerId });
  };

  const handlePlayYearOfPlenty = (res1: TradeableResource, res2: TradeableResource) => {
    sendAction({ type: 'PLAY_YEAR_OF_PLENTY', playerId: activePlayerId, resource1: res1, resource2: res2 });
  };

  const handlePlayMonopoly = (res: TradeableResource) => {
    sendAction({ type: 'PLAY_MONOPOLY', playerId: activePlayerId, resource: res });
  };

  const handleTradeBank = (offerResource: ResourceType, requestResource: ResourceType, amount: number) => {
    sendAction({ type: 'TRADE_BANK', playerId: activePlayerId, offerResource, requestResource, amount });
  };

  const handleProposeTrade = (
    toPlayerId: PlayerId,
    offer: Record<TradeableResource, number>,
    request: Record<TradeableResource, number>
  ) => {
    sendAction({ type: 'PROPOSE_TRADE', playerId: activePlayerId, toPlayerId, offer, request });
  };

  const tradeResponderId = activeTradeRecipientId(state, humanLocalIds, viewerId);

  const handleAcceptTrade = () => {
    if (!tradeResponderId) return;
    sendAction({ type: 'ACCEPT_TRADE', playerId: tradeResponderId });
  };

  const handleRejectTrade = () => {
    if (!tradeResponderId) return;
    sendAction({ type: 'REJECT_TRADE', playerId: tradeResponderId });
  };

  const handleCancelTrade = () => {
    sendAction({ type: 'CANCEL_TRADE', playerId: activePlayerId });
  };

  const handleRematch = () => {
    sendAction({ type: 'RESTART_GAME', playerId: viewerId ?? humanLocalIds[0] ?? localPlayerIds[0] });
  };

  if (error || connectionError) {
    return (
      <div className="text-center">
        <p className="text-red-400 mb-4">{error || connectionError}</p>
        <button onClick={onLeave} className="bg-gray-700 hover:bg-gray-600 px-4 py-2 rounded-lg transition-colors">Return to Lobby</button>
      </div>
    );
  }

  if (!state) {
    return <div className="text-xl animate-pulse text-orange-400">Loading Catan Board...</div>;
  }

  const activePlayer = state.players.find(p => p.id === activePlayerId);
  const me = viewerPlayer;

  // Check if I need to discard
  const discardingPlayer = discardingPlayerId ? state.players.find(p => p.id === discardingPlayerId) : undefined;
  const myPendingDiscards = discardingPlayerId
    ? (state.pendingDiscards[discardingPlayerId] || 0)
    : 0;
  const showHotSeatCurtain =
    isHotSeatMultiHuman &&
    state.status === 'IN_PROGRESS' &&
    neededHotSeatPlayer !== null &&
    revealedSeat !== neededHotSeatPlayer;

  return (
    <div className="w-full max-w-7xl mx-auto flex flex-col gap-6 relative p-2 md:p-4">
      <RoomShell
        reconnecting={reconnecting}
        toasts={toasts}
        eventLog={eventLog}
        showEventLog={showEventLog}
        onCloseEventLog={() => setShowEventLog(false)}
        showChat={showChat}
        chatMessages={chatMessages}
        onSendChat={sendChat}
        onCloseChat={() => setShowChat(false)}
        localSenderId={isSpectator ? spectatorId : viewerId ?? stableLocalPlayerIds[0]}
        localSenderRole={isSpectator ? 'spectator' : 'player'}
        toastTone="orange"
      >
      {showHotSeatCurtain && neededHotSeatPlayer && (
        <div className="bg-gray-900/95 border-2 border-orange-500/70 rounded-2xl p-8 text-center flex flex-col items-center gap-4 shadow-2xl">
          <div className="text-xs uppercase tracking-widest text-orange-400 font-bold">
            Pass the Device - Private Catan View
          </div>
          <h2 className="text-2xl font-black text-white">
            Hand device to {neededHotSeatPlayer}
          </h2>
          <p className="text-sm text-gray-400 max-w-md">
            Resource cards and development cards stay hidden until {neededHotSeatPlayer} confirms.
          </p>
          <button
            type="button"
            onClick={() => setRevealedSeat(neededHotSeatPlayer)}
            className="px-6 py-3 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold shadow-lg"
          >
            Reveal {neededHotSeatPlayer}&apos;s Hand &amp; Controls
          </button>
        </div>
      )}

      {!showHotSeatCurtain && (
      <>
      {myPendingDiscards > 0 && discardingPlayer && viewerId === discardingPlayerId && (
        <CatanDiscardModal 
          requiredAmount={myPendingDiscards} 
          resources={discardingPlayer.resources} 
          onSubmit={handleDiscard} 
        />
      )}

      {robberHexId && (
        <CatanRobberVictimModal 
          victims={robberVictims} 
          onSelect={(victimId) => handleMoveRobberOrKnight(victimId)} 
          onCancel={cancelRobberOrKnight} 
        />
      )}
      
      {showDevCardManager && state && me && (
        <CatanDevCardManager 
          state={state}
          playerId={me.id}
          onBuyCard={handleBuyDevCard}
          onPlayKnight={() => { setIsPlayingKnight(true); addToast("Select a hex to move the robber to."); }}
          onPlayYearOfPlenty={handlePlayYearOfPlenty}
          onPlayMonopoly={handlePlayMonopoly}
          onPlayRoadBuilding={() => { setIsPlayingRoadBuilding(true); addToast("Select 2 edges to build roads."); }}
          onClose={() => setShowDevCardManager(false)}
        />
      )}

      {showRules && (
        <RulebookModal game="CATAN" onClose={() => setShowRules(false)} />
      )}
      {showTradeManager && viewerId && (
        <CatanTradeManager 
          state={state} 
          playerId={viewerId} 
          onTradeBank={handleTradeBank}
          onProposeTrade={handleProposeTrade}
          onAcceptTrade={handleAcceptTrade}
          onRejectTrade={handleRejectTrade}
          onCancelTrade={handleCancelTrade}
          onClose={() => setShowTradeManager(false)}
        />
      )}
      
      {diceRoll && (
        <Dice3D 
          dice1={diceRoll.dice1} 
          dice2={diceRoll.dice2} 
          onAnimationEnd={() => setDiceRoll(null)}
        />
      )}

      <div className="flex flex-wrap justify-between items-center gap-3 bg-gray-800 p-4 rounded-2xl border border-gray-700 shadow-lg">
        <div>
          <h2 className="text-xl font-bold break-all">Catan Room: <span className="text-orange-400 font-mono">{roomId}</span></h2>
          {isSpectator ? (
            <p className="text-gray-400 text-sm">You are watching this game as a <span className="text-teal-400 font-mono">spectator</span></p>
          ) : (
            <p className="text-gray-400 text-sm">You are playing as <span className="text-orange-400 font-mono">{localPlayerIds.join(', ')}</span></p>
          )}
          {spectatorCount > 0 && (
            <p className="text-teal-400 text-xs mt-0.5">{spectatorCount} {spectatorCount === 1 ? 'spectator' : 'spectators'} watching</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2 md:gap-4 items-center">
          {roomCode && <RoomInvite roomCode={roomCode} />}
          <TurnTimer timer={turnTimer} isMyTurn={isMyTurn} />
          <button onClick={() => setShowRules(true)} className="bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2 rounded-lg transition-colors text-sm font-bold shadow-md">
            Rules
          </button>
          <button onClick={() => setShowEventLog(!showEventLog)} className="bg-orange-600 hover:bg-orange-500 text-white px-4 py-2 rounded-lg transition-colors text-sm font-bold shadow-md">
            {showEventLog ? 'Hide Events' : 'Event Log'}
          </button>
          <button onClick={() => setShowChat(!showChat)} className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-lg transition-colors text-sm font-bold shadow-md">
            {showChat ? 'Hide Chat' : 'Chat'}
          </button>
          <button onClick={onLeave} className="text-gray-400 hover:text-white transition-colors underline text-sm ml-2">Leave</button>
        </div>
      </div>

      <CatanBoard state={state} playerId={activePlayerId} buildMode={placementBuildMode} onVertexClick={handleVertexClick} onEdgeClick={handleEdgeClick} onHexClick={handleHexClick}>
        <div className="bg-gray-800 rounded-2xl p-6 border border-gray-700 shadow-xl flex flex-col gap-6">
          <div className="text-center">
            <h3 className="text-2xl font-black text-white uppercase tracking-widest mb-2" style={{ color: activePlayer?.color }}>
              {activePlayer?.id}'s Turn
            </h3>
            <p className="text-gray-400">Phase: <span className="font-bold text-orange-400">{state.turnPhase}</span></p>
          </div>

          {isPlacementPhase && (
            <div className="bg-orange-900/40 border border-orange-500/40 rounded-xl p-4 text-center">
              <p className="text-orange-200 font-bold mb-1">Initial Placement</p>
              <p className="text-gray-300 text-sm">
                {state.placementStep === 'SETTLEMENT'
                  ? `${isMyTurn ? 'Click a vertex to place your settlement.' : `Waiting for ${activePlayerId} to place a settlement.`}`
                  : `${isMyTurn ? 'Click an edge connected to your settlement to place a road.' : `Waiting for ${activePlayerId} to place a road.`}`}
              </p>
            </div>
          )}

          {me && (
            <div className="grid grid-cols-2 gap-3 bg-gray-900 p-4 rounded-xl border border-gray-800">
               <div className="flex justify-between"><span className="text-gray-400">Wood:</span><span className="font-bold">{me.resources.WOOD}</span></div>
               <div className="flex justify-between"><span className="text-gray-400">Brick:</span><span className="font-bold">{me.resources.BRICK}</span></div>
               <div className="flex justify-between"><span className="text-gray-400">Sheep:</span><span className="font-bold">{me.resources.SHEEP}</span></div>
               <div className="flex justify-between"><span className="text-gray-400">Wheat:</span><span className="font-bold">{me.resources.WHEAT}</span></div>
               <div className="flex justify-between"><span className="text-gray-400">Ore:</span><span className="font-bold">{me.resources.ORE}</span></div>
               <div className="flex justify-between text-yellow-400"><span className="text-yellow-600">VP:</span><span className="font-bold">{me.victoryPoints}</span></div>
            </div>
          )}

          {(state.longestRoadOwner === me?.id || state.largestArmyOwner === me?.id) && (
            <div className="flex flex-col gap-2 -mt-3 mb-1">
              {state.longestRoadOwner === me?.id && (
                <div className="px-3 py-1 bg-amber-900/50 text-amber-200 text-xs font-bold rounded-lg border border-amber-600 shadow-inner flex justify-between animate-fade-in">
                  <span>🏆 Longest Road</span>
                  <span>{state.longestRoadLength} roads</span>
                </div>
              )}
              {state.largestArmyOwner === me?.id && (
                <div className="px-3 py-1 bg-rose-900/50 text-rose-200 text-xs font-bold rounded-lg border border-rose-600 shadow-inner flex justify-between animate-fade-in">
                  <span>⚔️ Largest Army</span>
                  <span>{state.largestArmySize} knights</span>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-col gap-3">
            {isMyTurn && !isPlacementPhase && (
              <>
                <div className="text-xs text-gray-400 uppercase tracking-widest mt-2">Build Actions</div>
                <button 
                  onClick={() => setBuildMode(buildMode === 'SETTLEMENT' ? null : 'SETTLEMENT')}
                  className={`w-full font-bold py-2 px-4 rounded-xl transition-all shadow-md text-sm border-2 ${buildMode === 'SETTLEMENT' ? 'bg-orange-600 border-orange-400 text-white' : 'bg-gray-700 border-transparent hover:bg-gray-600 text-gray-200'}`}
                >
                  Build Settlement
                </button>
                <button 
                  onClick={() => setBuildMode(buildMode === 'CITY' ? null : 'CITY')}
                  className={`w-full font-bold py-2 px-4 rounded-xl transition-all shadow-md text-sm border-2 ${buildMode === 'CITY' ? 'bg-orange-600 border-orange-400 text-white' : 'bg-gray-700 border-transparent hover:bg-gray-600 text-gray-200'}`}
                >
                  Upgrade City
                </button>
                <button 
                  onClick={() => setBuildMode(buildMode === 'ROAD' ? null : 'ROAD')}
                  className={`w-full font-bold py-2 px-4 rounded-xl transition-all shadow-md text-sm border-2 ${buildMode === 'ROAD' ? 'bg-orange-600 border-orange-400 text-white' : 'bg-gray-700 border-transparent hover:bg-gray-600 text-gray-200'}`}
                >
                  Build Road
                </button>
                <button 
                  onClick={() => setShowTradeManager(true)}
                  className={`w-full font-bold py-2 px-4 rounded-xl transition-all shadow-md text-sm border-2 bg-blue-600 border-blue-400 text-white hover:bg-blue-500`}
                >
                  Trade Resources
                </button>
                <button 
                  onClick={() => setShowDevCardManager(true)}
                  className={`w-full font-bold py-2 px-4 rounded-xl transition-all shadow-md text-sm border-2 bg-purple-600 border-purple-400 text-white hover:bg-purple-500`}
                >
                  Development Cards
                </button>
              </>
            )}

            <div className="text-xs text-gray-400 uppercase tracking-widest mt-4">Turn Actions</div>
            {isPlacementPhase && (
              <p className="text-gray-500 text-sm text-center py-2">
                No dice rolls during initial placement. Place all settlements and roads first.
              </p>
            )}
            {isPlayingRoadBuilding && (
               <div className="flex flex-col gap-2 mb-2">
                 <button 
                   onClick={() => {
                     if (roadBuildingEdges.length === 1) {
                       sendAction({ type: 'PLAY_ROAD_BUILDING', playerId: activePlayerId, edgeId1: roadBuildingEdges[0] });
                     }
                     setIsPlayingRoadBuilding(false);
                     setRoadBuildingEdges([]);
                   }}
                   className="w-full font-bold py-2 px-4 rounded-xl transition-all shadow-md text-sm border-2 bg-red-600 border-red-400 text-white hover:bg-red-500"
                 >
                   {roadBuildingEdges.length === 1 ? 'Finish (Build 1 Road)' : 'Cancel Road Building'}
                 </button>
               </div>
             )}
            {!isPlacementPhase && (
              <>
                <button 
                  onClick={handleRollDice} 
                  disabled={!isMyTurn}
                  className="w-full bg-gradient-to-r from-orange-600 to-red-600 hover:from-orange-500 hover:to-red-500 text-white font-bold py-3 px-4 rounded-xl transition-all shadow-md disabled:opacity-30 disabled:cursor-not-allowed active:scale-95"
                >
                  Roll Dice
                </button>
                <button 
                  onClick={handleEndTurn} 
                  disabled={!isMyTurn}
                  className="w-full bg-gray-700 hover:bg-gray-600 text-white font-bold py-3 px-4 rounded-xl transition-all shadow-md disabled:opacity-30 disabled:cursor-not-allowed active:scale-95"
                >
                  End Turn
                </button>
              </>
            )}
          </div>
        </div>
      </CatanBoard>

      {state.winner && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-gray-900 border-2 border-yellow-500 rounded-3xl p-6 md:p-8 max-w-lg w-full max-h-[90dvh] overflow-y-auto text-center shadow-[0_0_50px_rgba(234,179,8,0.3)]">
            <h2 className="text-4xl md:text-5xl font-black text-transparent bg-clip-text bg-gradient-to-br from-yellow-300 to-yellow-600 mb-4 animate-pulse">
              VICTORY!
            </h2>
            <p className="text-xl md:text-2xl text-white mb-8">
              <span className="font-bold" style={{ color: state.players.find(p => p.id === state.winner)?.color }}>
                {state.winner}
              </span> has won the game with 10 Victory Points!
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              {!isSpectator && (
                <button
                  onClick={handleRematch}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-3 px-8 rounded-xl shadow-lg transition-transform hover:scale-105 active:scale-95"
                >
                  Play Again
                </button>
              )}
              <button 
                onClick={onLeave} 
                className="bg-yellow-600 hover:bg-yellow-500 text-white font-bold py-3 px-8 rounded-xl shadow-lg transition-transform hover:scale-105 active:scale-95"
              >
                Return to Lobby
              </button>
            </div>
          </div>
        </div>
      )}
      </>
      )}
      </RoomShell>
    </div>
  );
}
