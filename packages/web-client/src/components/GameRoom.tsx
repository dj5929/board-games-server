import { useEffect, useState, useMemo } from 'react';
import type { IMonopolyState, MonopolyEvent, MonopolyJailCause } from '@packages/monopoly-engine';
import {
  BOARD_SPACES,
  CHANCE_CARDS,
  COMMUNITY_CHEST_CARDS,
  canBuyPropertyOnCurrentSpace,
} from '@packages/monopoly-engine';
import { MonopolyBoard } from './MonopolyBoard';
import { PropertyManager } from './PropertyManager';
import { TradeManager } from './TradeManager';
import { TradeNotification } from './TradeNotification';
import { SoundEngine } from '../utils/SoundEngine';
import { Dice3D } from './Dice3D';
import { RulebookModal } from './RulebookModal';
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

function formatJailCause(cause: MonopolyJailCause): string {
  switch (cause) {
    case 'THREE_DOUBLES':
      return 'Speeding (3 Doubles)';
    case 'GO_TO_JAIL_SPACE':
      return 'Landed on Go To Jail';
    case 'CARD':
      return 'Chance/Chest Card';
  }
}

export function GameRoom({ roomId, localPlayerIds, sessionToken, spectatorId, roomCode, onLeave }: Props) {
  const [state, setState] = useState<IMonopolyState | null>(null);
  const [error, setError] = useState('');
  const [selectedPropertyId, setSelectedPropertyId] = useState<string | null>(null);
  const [drawnCard, setDrawnCard] = useState<{ deck: 'CHANCE' | 'CHEST', text: string } | null>(null);
  const [showRestartConfirm, setShowRestartConfirm] = useState(false);
  const [showTradeManager, setShowTradeManager] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [diceRoll, setDiceRoll] = useState<{dice1: number, dice2: number} | null>(null);
  const isSpectator = !!spectatorId;

  function handleFrame(data: RoomFrame, ctx: RoomFrameContext) {
    if (data.type === 'STATE_UPDATE') {
      setState(data.state as IMonopolyState);
    } else if (data.type === 'EVENTS') {
      ((data.events ?? []) as MonopolyEvent[]).forEach(ev => {
        let msg = '';
        if (ev.type === 'TURN_TIMED_OUT') {
          msg = `${ev.playerId} ran out of time. Turn passed to ${ev.nextPlayerId}.`;
          SoundEngine.playTurnChime();
        } else if (ev.type === 'PROPERTY_BOUGHT') {
          const space = BOARD_SPACES.find(s => s.id === ev.propertyId);
          msg = `${ev.playerId} bought ${space?.name} for $${ev.price}`;
          SoundEngine.playCashRegister();
        } else if (ev.type === 'RENT_PAID') {
          msg = `${ev.fromPlayerId} paid $${ev.amount} rent to ${ev.toPlayerId}`;
          SoundEngine.playCashRegister();
        } else if (ev.type === 'PASSED_GO') {
          msg = `${ev.playerId} passed GO and collected $${ev.amount}!`;
          SoundEngine.playCashRegister();
        } else if (ev.type === 'TAX_PAID') {
          const taxSpace = BOARD_SPACES.find(s => s.id === ev.propertyId);
          msg = `${ev.playerId} paid $${ev.amount} for ${taxSpace?.name ?? ev.propertyId}.`;
          SoundEngine.playCashRegister();
        } else if (ev.type === 'WENT_TO_JAIL') {
          msg = `${ev.playerId} went to Jail! (${formatJailCause(ev.cause)})`;
          SoundEngine.playJailBars();
        } else if (ev.type === 'GAME_RESTARTED') {
          msg = `The game was restarted.`;
          setSelectedPropertyId(null);
          ctx.clearEventLog();
          setShowTradeManager(false);
          setShowRestartConfirm(false);
          setDrawnCard(null);
        } else if (ev.type === 'DICE_ROLLED') {
          const space = BOARD_SPACES[ev.position];
          msg = `${ev.playerId} rolled a ${ev.dice1 + ev.dice2} and landed on ${space?.name}.`;
          SoundEngine.playDiceRoll();
          setDiceRoll({ dice1: ev.dice1, dice2: ev.dice2 });
        } else if (ev.type === 'CARD_DRAWN') {
          const cardDeck = ev.deck === 'CHANCE' ? CHANCE_CARDS : COMMUNITY_CHEST_CARDS;
          const cardText = cardDeck.find(c => c.id === ev.cardId)?.text ?? ev.cardId;
          msg = `${ev.playerId} drew a ${ev.deck === 'CHANCE' ? 'Chance' : 'Community Chest'} card: "${cardText}"`;
          if (stableLocalPlayerIds.includes(ev.playerId)) {
            setDrawnCard({ deck: ev.deck, text: cardText });
          }
        } else if (ev.type === 'JAIL_CARD_USED') {
          msg = `${ev.playerId} used a Get Out of Jail Free card!`;
        }
        if (msg) {
          ctx.addToast(msg);
          ctx.appendEventLog(msg);
        }
      });
    } else if (data.type === 'ACTION_REJECTED') {
      ctx.addToast(`Action rejected: ${data.error}`);
    } else if (data.type === 'ERROR') {
      setError(data.error ?? 'Connection error');
    }
  }

  const {
    reconnecting,
    connectionError,
    toasts,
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
    stableLocalPlayerIds,
  } = useGameRoom({
    roomId,
    localPlayerIds,
    sessionToken,
    spectatorId,
    disconnectMessage: 'Connection closed',
    onMessage: handleFrame,
    onReconnect: () => {
      setSelectedPropertyId(null);
      setDrawnCard(null);
      setShowTradeManager(false);
      setShowRestartConfirm(false);
      setDiceRoll(null);
      setError('');
    },
  });

  const currentTurnPlayerId = state?.players[state.currentPlayerIndex]?.id;
  useEffect(() => {
    if (currentTurnPlayerId && localPlayerIds.includes(currentTurnPlayerId)) {
      SoundEngine.playTurnChime();
    }
  }, [currentTurnPlayerId, localPlayerIds]);

  // Use the active player's ID for all dispatched actions when it's our turn
  const activePlayerId = state?.players[state.currentPlayerIndex]?.id ?? '';

  // Derived data memoized so renders don't re-scan ownership / re-find spaces.
  // Active player's owned property cards:
  const ownership = state?.ownership;
  const myPropertyList = useMemo(() => {
    if (!ownership) return [];
    return Object.entries(ownership)
      .filter(([, ownerId]) => ownerId === activePlayerId)
      .map(([propId]) => ({ propId, name: BOARD_SPACES.find(s => s.id === propId)?.name }));
  }, [ownership, activePlayerId]);

  const handleRollDice = () => {
    sendAction({ type: 'ROLL_DICE', playerId: activePlayerId });
  };

  const handleEndTurn = () => {
    sendAction({ type: 'END_TURN', playerId: activePlayerId });
  };

  const handleBuyProperty = () => {
    sendAction({ type: 'BUY_PROPERTY', playerId: activePlayerId });
  };

  const handlePayJailFine = () => {
    sendAction({ type: 'PAY_JAIL_FINE', playerId: activePlayerId });
  };

  const handleUseJailCard = () => {
    sendAction({ type: 'USE_JAIL_CARD', playerId: activePlayerId });
  };

  const handlePropertyAction = (actionType: string, propertyId: string) => {
    sendAction({ type: actionType, playerId: activePlayerId, propertyId });
  };

  const handleRestartGame = () => {
    sendAction({ type: 'RESTART_GAME', playerId: localPlayerIds[0] });
    setShowRestartConfirm(false);
  };

  const handlePayDebt = () => {
    sendAction({ type: 'PAY_DEBT', playerId: activePlayerId });
  };

  const handleDeclareBankruptcy = () => {
    sendAction({ type: 'DECLARE_BANKRUPTCY', playerId: activePlayerId });
  };

  const handleProposeTrade = (trade: { toPlayerId: string; offeredProperties: string[]; requestedProperties: string[]; offeredMoney: number; requestedMoney: number }) => {
    sendAction({ type: 'PROPOSE_TRADE', playerId: activePlayerId, ...trade });
    setShowTradeManager(false);
  };

  const handleAcceptTrade = () => {
    if (state?.activeTrade) {
      sendAction({ type: 'ACCEPT_TRADE', playerId: state.activeTrade.toPlayerId });
    }
  };

  const handleRejectTrade = () => {
    if (state?.activeTrade) {
      sendAction({ type: 'REJECT_TRADE', playerId: state.activeTrade.toPlayerId });
    }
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
    return <div className="text-xl animate-pulse text-blue-400">Connecting to room...</div>;
  }

  const isMyTurn = localPlayerIds.includes(activePlayerId);
  const activePlayer = state.players[state.currentPlayerIndex];
  if (!activePlayer) {
    return <div className="text-xl text-red-400">Invalid game state: active player missing.</div>;
  }
  const activePlayerSpace = BOARD_SPACES[activePlayer.position];
  
  let canBuy = false;
  let currentSpace = null;
  if (isMyTurn) {
    currentSpace = activePlayerSpace ?? null;
    canBuy = canBuyPropertyOnCurrentSpace(state, activePlayerId);
  }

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
        localSenderId={isSpectator ? spectatorId : localPlayerIds[0]}
        localSenderRole={isSpectator ? 'spectator' : 'player'}
      >
      {showRules && (
        <RulebookModal game="MONOPOLY" onClose={() => setShowRules(false)} />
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
          <h2 className="text-xl font-bold break-all">Room: <span className="text-blue-400 font-mono">{roomId}</span></h2>
          {isSpectator ? (
            <p className="text-gray-400 text-sm">You are watching this game as a <span className="text-teal-400 font-mono">spectator</span></p>
          ) : (
            <p className="text-gray-400 text-sm">You are playing as <span className="text-blue-400 font-mono">{localPlayerIds.join(', ')}</span></p>
          )}
          {spectatorCount > 0 && (
            <p className="text-teal-400 text-xs mt-0.5">{spectatorCount} {spectatorCount === 1 ? 'spectator' : 'spectators'} watching</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2 md:gap-4 items-center">
          {roomCode && <RoomInvite roomCode={roomCode} />}
          <TurnTimer timer={turnTimer} isMyTurn={isMyTurn} />
          <button onClick={() => setShowRules(true)} className="bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 md:px-4 md:py-2 rounded-lg transition-colors text-sm font-bold shadow-md">
            Rules
          </button>
          <button onClick={() => setShowEventLog(!showEventLog)} className="bg-blue-600 hover:bg-blue-500 text-white px-3 py-1.5 md:px-4 md:py-2 rounded-lg transition-colors text-sm font-bold shadow-md">
            {showEventLog ? 'Hide Events' : 'Event Log'}
          </button>
          <button onClick={() => setShowChat(!showChat)} className="bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 md:px-4 md:py-2 rounded-lg transition-colors text-sm font-bold shadow-md">
            {showChat ? 'Hide Chat' : 'Chat'}
          </button>
          {!isSpectator && (
            <button onClick={() => setShowRestartConfirm(true)} className="bg-red-600 hover:bg-red-500 text-white px-3 py-1.5 md:px-4 md:py-2 rounded-lg transition-colors text-sm font-bold shadow-md">
              Restart
            </button>
          )}
          <button onClick={onLeave} className="text-gray-400 hover:text-white transition-colors underline text-sm ml-2">Leave</button>
        </div>
      </div>

      {showRestartConfirm && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center">
          <div className="bg-gray-800 border border-gray-700 p-6 rounded-2xl shadow-2xl max-w-sm w-full mx-4 animate-fade-in-up">
            <h3 className="text-xl font-bold mb-2">Restart Game?</h3>
            <p className="text-gray-400 mb-6">Are you sure you want to restart the game? All progress will be lost and the board will be reset.</p>
            <div className="flex justify-end gap-3">
              <button 
                onClick={() => setShowRestartConfirm(false)}
                className="px-4 py-2 rounded-lg text-gray-300 hover:bg-gray-700 transition-colors"
              >
                Cancel
              </button>
              <button 
                onClick={handleRestartGame}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white rounded-lg font-bold shadow-md transition-colors"
              >
                Yes, Restart
              </button>
            </div>
          </div>
        </div>
      )}

      {state.status === 'FINISHED' && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-gray-900 border-2 border-yellow-500 p-6 md:p-12 rounded-3xl shadow-[0_0_50px_rgba(234,179,8,0.3)] max-w-lg w-full max-h-[90dvh] overflow-y-auto animate-fade-in-up text-center">
            <h1 className="text-5xl md:text-7xl font-black text-transparent bg-clip-text bg-gradient-to-br from-yellow-300 via-yellow-500 to-yellow-700 mb-4 uppercase tracking-widest">
              Game Over
            </h1>
            <p className="text-gray-300 text-lg md:text-xl mb-8">
              The game has ended! Only one active player remains.
            </p>
            <div className="flex flex-col gap-4">
              <button 
                onClick={onLeave}
                className="px-8 py-4 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white rounded-xl font-bold shadow-lg transition-transform transform hover:scale-105 active:scale-95 text-xl w-full"
              >
                Return to Home Screen
              </button>
              {!isSpectator && (
                <button 
                  onClick={handleRestartGame}
                  className="px-8 py-3 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-xl font-bold transition-colors w-full"
                >
                  Play Again
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {showTradeManager && (
        <TradeManager 
          state={state} 
          activePlayerId={activePlayerId} 
          onProposeTrade={handleProposeTrade} 
          onCancel={() => setShowTradeManager(false)} 
        />
      )}

      {state.activeTrade && localPlayerIds.includes(state.activeTrade.toPlayerId) && (
        <TradeNotification 
          state={state} 
          onAccept={handleAcceptTrade} 
          onReject={handleRejectTrade} 
        />
      )}

      {drawnCard && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className={`border-4 p-8 rounded-2xl shadow-2xl max-w-sm w-full mx-4 animate-fade-in-up flex flex-col items-center text-center ${
            drawnCard.deck === 'CHANCE' ? 'bg-orange-100 border-orange-500' : 'bg-yellow-100 border-yellow-500'
          }`}>
            <h3 className={`text-3xl font-black mb-6 uppercase tracking-widest ${
              drawnCard.deck === 'CHANCE' ? 'text-orange-600' : 'text-yellow-600'
            }`}>
              {drawnCard.deck === 'CHANCE' ? 'Chance' : 'Community Chest'}
            </h3>
            <p className="text-gray-800 text-lg md:text-xl font-medium mb-8 leading-relaxed">
              {drawnCard.text}
            </p>
            <button 
              onClick={() => setDrawnCard(null)}
              className="px-8 py-3 bg-gray-800 hover:bg-gray-700 text-white rounded-xl font-bold shadow-md transition-colors"
            >
              OK
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-6 items-center w-full">
        <div className="w-full flex justify-center">
          <MonopolyBoard state={state} playerId={activePlayerId}>
            <div className="flex flex-col items-center justify-center w-full h-full p-2 md:p-4 text-center overflow-hidden">
              <div className="mb-4 md:mb-8">
                <h3 className="text-2xl md:text-4xl font-black text-gray-800 mb-1 md:mb-2 uppercase tracking-widest">
                  {activePlayer.id}'s Turn
                </h3>
                <div className="flex flex-col items-center gap-3 mb-2 md:mb-4">
                  <div className="text-xl md:text-3xl font-bold text-green-600 bg-green-100 inline-block px-4 py-1 rounded-full border-2 border-green-300 shadow-sm">
                    ${activePlayer.money}
                  </div>
                  {activePlayer.debt && (
                    <div className="text-sm md:text-lg font-bold text-red-600 bg-red-100 inline-block px-4 py-1 rounded-full border-2 border-red-300 shadow-xl ring-4 ring-red-500 animate-pulse">
                      🚨 Debt: ${activePlayer.debt.amount} to {activePlayer.debt.to} 🚨
                    </div>
                  )}
                </div>
                <div className="text-gray-600 text-sm md:text-lg">
                  On <span className="font-bold text-gray-900">{activePlayerSpace?.name}</span>
                </div>
                
                {/* Active Player Properties */}
                <div className="mt-4 max-w-sm mx-auto">
                   <div className="flex flex-wrap justify-center gap-1.5">
                     {myPropertyList.map(({ propId, name }) => {
                       const isSelected = selectedPropertyId === propId;
                       return (
                         <button 
                           key={propId} 
                           onClick={() => setSelectedPropertyId(isSelected ? null : propId)}
                           className={`text-[10px] md:text-xs border px-2 py-0.5 rounded shadow-sm transition-colors cursor-pointer ${
                             isSelected 
                               ? 'bg-purple-600 border-purple-400 text-white' 
                               : 'bg-purple-900/60 border-purple-500/40 text-purple-100 hover:bg-purple-800'
                           }`}
                         >
                           {name}
                         </button>
                       );
                     })}
                   </div>
                   {selectedPropertyId && (
                     <div className="flex justify-center w-full">
                       <PropertyManager 
                         propertyId={selectedPropertyId}
                         state={state}
                         activePlayerId={activePlayerId}
                         isMyTurn={isMyTurn}
                         onAction={handlePropertyAction}
                         onClose={() => setSelectedPropertyId(null)}
                       />
                     </div>
                   )}
                </div>
              </div>

                <div className="flex flex-col gap-3 w-full max-w-xs md:max-w-sm">
                  {isMyTurn && canBuy && currentSpace && (
                    <button 
                      onClick={handleBuyProperty} 
                      className="w-full bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-400 hover:to-emerald-500 text-white font-extrabold py-3 md:py-4 px-4 md:px-6 rounded-xl transition-all shadow-lg hover:shadow-green-500/25 active:scale-95 border border-green-400/50 text-sm md:text-base"
                    >
                      Buy {currentSpace.name} (${currentSpace.price})
                    </button>
                  )}

                  {isMyTurn && activePlayer.inJail && !activePlayer.hasRolled && activePlayer.money >= 50 && (
                    <button 
                      onClick={handlePayJailFine} 
                      className="w-full bg-gradient-to-r from-red-600 to-orange-600 hover:from-red-500 hover:to-orange-500 text-white font-extrabold py-2 md:py-3 px-4 rounded-xl transition-all shadow-lg hover:shadow-red-500/25 active:scale-95 border border-red-400/50 text-sm md:text-base"
                    >
                      Pay $50 Fine
                    </button>
                  )}

                  {isMyTurn && activePlayer.inJail && !activePlayer.hasRolled && activePlayer.getOutOfJailFreeCards.length > 0 && (
                    <button 
                      onClick={handleUseJailCard} 
                      className="w-full bg-gradient-to-r from-yellow-500 to-amber-600 hover:from-yellow-400 hover:to-amber-500 text-white font-extrabold py-2 md:py-3 px-4 rounded-xl transition-all shadow-lg hover:shadow-yellow-500/25 active:scale-95 border border-yellow-400/50 text-sm md:text-base"
                    >
                      Use Get Out of Jail Free Card
                    </button>
                  )}

                  {isMyTurn && (
                    <button 
                      onClick={() => setShowTradeManager(true)}
                      className="w-full bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white font-extrabold py-2 md:py-3 px-4 rounded-xl transition-all shadow-lg hover:shadow-purple-500/25 active:scale-95 border border-purple-400/50 text-sm md:text-base mb-3"
                    >
                      Propose Trade
                    </button>
                  )}
                  
                  {isMyTurn && activePlayer.debt && (
                    <div className="flex gap-3 w-full mb-3">
                      <button 
                        onClick={handlePayDebt}
                        disabled={activePlayer.money < activePlayer.debt.amount}
                        className="flex-1 bg-green-600 hover:bg-green-500 text-white font-bold py-2 md:py-3 px-4 rounded-xl transition-all shadow-md disabled:opacity-30 disabled:cursor-not-allowed"
                      >
                        Pay Debt (${activePlayer.debt.amount})
                      </button>
                      <button 
                        onClick={handleDeclareBankruptcy}
                        className="flex-1 bg-red-600 hover:bg-red-500 text-white font-bold py-2 md:py-3 px-4 rounded-xl transition-all shadow-md"
                      >
                        Bankrupt
                      </button>
                    </div>
                  )}

                  <div className="flex gap-3 w-full">
                  <button 
                    onClick={handleRollDice} 
                    disabled={!isMyTurn || activePlayer.hasRolled}
                    className="flex-1 bg-blue-600 hover:bg-blue-500 text-white font-bold py-2 md:py-3 px-4 rounded-xl transition-all shadow-md hover:shadow-blue-500/25 disabled:opacity-30 disabled:cursor-not-allowed active:scale-95 text-sm md:text-base"
                  >
                    Roll Dice
                  </button>
                  <button 
                    onClick={handleEndTurn} 
                    disabled={!isMyTurn || !activePlayer.hasRolled}
                    className="flex-1 bg-gray-600 hover:bg-gray-500 text-white font-bold py-2 md:py-3 px-4 rounded-xl transition-all shadow-md hover:shadow-gray-500/25 disabled:opacity-30 disabled:cursor-not-allowed active:scale-95 text-sm md:text-base"
                  >
                    End Turn
                  </button>
                </div>
              </div>
            </div>
          </MonopolyBoard>
        </div>
      </div>
      </RoomShell>
    </div>
  );
}
