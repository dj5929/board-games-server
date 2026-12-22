import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { AudioToggle } from './components/AudioToggle';
import { loadStoredSession, saveStoredSession, type GameConfig } from './utils/session';

const Lobby = lazy(() => import('./components/Lobby').then(m => ({ default: m.Lobby })));
const GameRoom = lazy(() => import('./components/GameRoom').then(m => ({ default: m.GameRoom })));
const CatanRoom = lazy(() => import('./components/CatanRoom').then(m => ({ default: m.CatanRoom })));
const ScotlandYardRoom = lazy(() => import('./components/ScotlandYardRoom').then(m => ({ default: m.ScotlandYardRoom })));
const NightOfTheNinjaRoom = lazy(() => import('./components/NightOfTheNinjaRoom').then(m => ({ default: m.NightOfTheNinjaRoom })));
const CluedoRoom = lazy(() => import('./components/CluedoRoom').then(m => ({ default: m.CluedoRoom })));
const TicketToRideRoom = lazy(() => import('./components/TicketToRideRoom').then(m => ({ default: m.TicketToRideRoom })));
const SplendorRoom = lazy(() => import('./components/SplendorRoom').then(m => ({ default: m.SplendorRoom })));

const SPECTATOR_PLAYER_IDS: string[] = [];

function LoadingFallback() {
  return (
    <div className="flex items-center justify-center h-64">
      <div className="text-gray-400 text-lg animate-pulse">Loading...</div>
    </div>
  );
}

function App() {
  const [gameConfig, setGameConfig] = useState<GameConfig | null>(() => loadStoredSession());

  useEffect(() => {
    saveStoredSession(gameConfig);
  }, [gameConfig]);

  const handleLeave = useCallback(() => {
    saveStoredSession(null);
    setGameConfig(null);
  }, []);

  const roomProps = gameConfig ? {
    roomId: gameConfig.roomId,
    localPlayerIds: gameConfig.localPlayerIds,
    sessionToken: gameConfig.sessionToken,
    spectatorId: gameConfig.spectatorId,
    roomCode: gameConfig.roomCode,
    onLeave: handleLeave
  } : null;

  return (
    <div className="min-h-screen bg-gray-900 text-white flex flex-col">
      <AudioToggle />
      <main className="flex-1 flex flex-col items-center justify-center p-2 sm:p-4 md:p-6">
        <Suspense fallback={<LoadingFallback />}>
          {!gameConfig || !roomProps ? (
            <Lobby
              onJoinRoom={(roomId, localPlayerIds, gameType, sessionToken, roomCode) => setGameConfig({ roomId, localPlayerIds, gameType, sessionToken, roomCode })}
              onSpectate={(roomId, gameType, spectatorId, token, roomCode) => setGameConfig({ roomId, localPlayerIds: SPECTATOR_PLAYER_IDS, gameType, sessionToken: token, spectatorId, roomCode })}
            />
          ) : (
            gameConfig.gameType === 'monopoly' ?
              <GameRoom {...roomProps} /> :
            gameConfig.gameType === 'catan' ?
              <CatanRoom {...roomProps} /> :
            gameConfig.gameType === 'scotland-yard' ?
              <ScotlandYardRoom {...roomProps} /> :
            gameConfig.gameType === 'cluedo' ?
              <CluedoRoom {...roomProps} /> :
            gameConfig.gameType === 'ticket-to-ride' ?
              <TicketToRideRoom {...roomProps} /> :
            gameConfig.gameType === 'splendor' ?
              <SplendorRoom {...roomProps} /> :
              <NightOfTheNinjaRoom {...roomProps} />
          )}
        </Suspense>
      </main>
    </div>
  );
}

export default App;
