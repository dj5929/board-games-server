import { memo, type ReactNode } from 'react';
import {
  NIGHT_OF_THE_NINJA_CONFIG,
  NIGHT_PHASE_ORDER,
  type NightOfTheNinjaPlayer,
  type NightOfTheNinjaState,
  type NightPhaseName,
  type PlayerPrivateKnowledge,
} from '@packages/night-of-the-ninja-engine';
import { HouseBadge } from './NightOfTheNinjaCards';

const PHASE_LABELS: Record<NightPhaseName, string> = {
  SPY: 'Spy',
  MYSTIC: 'Mystic',
  TRICKSTER: 'Trickster',
  BLIND_ASSASSIN: 'Blind Assassin',
  SHINOBI: 'Shinobi',
};

interface Props {
  state: NightOfTheNinjaState;
  myPlayerId: string | undefined;
  myKnowledge: PlayerPrivateKnowledge | undefined;
  children?: ReactNode;
}

function sumVisibleTokens(tokens: readonly (number | null)[]): number {
  let total = 0;
  for (const t of tokens) {
    if (typeof t === 'number') total += t;
  }
  return total;
}

function PlayerSeatCard({
  player,
  isMe,
  isActive,
  isPending,
  isReactTarget,
  isFinished,
  knowledge,
}: {
  player: NightOfTheNinjaPlayer;
  isMe: boolean;
  isActive: boolean;
  isPending: boolean;
  isReactTarget: boolean;
  isFinished: boolean;
  knowledge: PlayerPrivateKnowledge | undefined;
}) {
  const peekedCards = knowledge?.knownNinjaCards[player.id] ?? [];
  const peekedTokens = knowledge?.knownHonorTokens[player.id] ?? [];
  const peekedTokenMap = new Map(peekedTokens.map(r => [r.tokenIndex, r.value]));

  const visibleScore = isMe || isFinished ? sumVisibleTokens(player.honorTokens) : null;

  const borderClass = isReactTarget
    ? 'border-red-500 ring-2 ring-red-500/40'
    : isActive
      ? 'border-yellow-400 ring-2 ring-yellow-400/30'
      : isMe
        ? 'border-blue-500/70'
        : 'border-gray-700';

  return (
    <div
      className={`rounded-xl border p-3 bg-gray-900/90 flex flex-col gap-2 transition-all ${borderClass} ${
        !player.isAlive ? 'opacity-65' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className={`font-bold text-sm ${!player.isAlive ? 'line-through text-gray-400' : 'text-white'}`}>
            {player.id}
          </span>
          {isMe && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-900/70 text-blue-300 border border-blue-700 font-semibold">
              You
            </span>
          )}
          {!player.isAlive && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-950 text-red-300 border border-red-800 font-semibold">
              Eliminated
            </span>
          )}
        </div>
        {isReactTarget ? (
          <span className="text-[10px] px-2 py-0.5 rounded bg-red-700 text-white font-bold">Targeted</span>
        ) : isActive ? (
          <span className="text-[10px] px-2 py-0.5 rounded bg-yellow-600 text-white font-bold">Acting</span>
        ) : isPending ? (
          <span className="text-[10px] px-2 py-0.5 rounded bg-gray-800 text-amber-300 border border-amber-700/60">
            Choosing
          </span>
        ) : null}
      </div>

      {/* House Status */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-gray-400">House:</span>
        {player.houseCard ? (
          <div className="flex items-center gap-1">
            <HouseBadge house={player.houseCard} subtle />
            <span className="text-[10px] text-gray-400">
              {player.houseRevealed ? 'Public' : isMe ? 'Secret' : 'Peeked'}
            </span>
          </div>
        ) : isMe && !player.knowsOwnHouse ? (
          <span className="text-[11px] px-2 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-700">
            Swapped (Unknown)
          </span>
        ) : (
          <span className="text-[11px] px-2 py-0.5 rounded bg-gray-800 text-gray-400 border border-gray-700">
            Hidden
          </span>
        )}
      </div>

      {/* Honor Tokens */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-gray-400">
          Honor ({player.honorTokenCount}){visibleScore !== null ? ` · ${visibleScore} pts` : ''}:
        </span>
        <div className="flex flex-wrap gap-1 justify-end">
          {player.honorTokenCount === 0 ? (
            <span className="text-gray-600">0</span>
          ) : (
            player.honorTokens.map((val, idx) => {
              const knownVal = typeof val === 'number' ? val : peekedTokenMap.get(idx);
              return (
                <span
                  key={idx}
                  title={knownVal !== undefined ? `${knownVal} Honor points` : 'Hidden Honor token'}
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold border ${
                    knownVal !== undefined
                      ? 'bg-yellow-900/70 text-yellow-200 border-yellow-500/60'
                      : 'bg-gray-800 text-gray-400 border-gray-600'
                  }`}
                >
                  {knownVal !== undefined ? knownVal : '?'}
                </span>
              );
            })
          )}
        </div>
      </div>

      {/* Hand count & peeked cards */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-gray-400">Hand:</span>
        <span className="text-gray-200 font-medium">{player.handCount} cards</span>
      </div>

      {peekedCards.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {peekedCards.map(rec => (
            <span
              key={rec.cardIndex}
              className="text-[10px] px-1.5 py-0.5 rounded bg-purple-950 text-purple-200 border border-purple-700"
            >
              Peek #{rec.cardIndex + 1}: {rec.card.name}
            </span>
          ))}
        </div>
      )}

      {/* Revealed Ninja cards */}
      {player.revealedCards.length > 0 && (
        <div className="flex flex-wrap gap-1 pt-1 border-t border-gray-800">
          {player.revealedCards.map((c, idx) => (
            <span
              key={`${c.id}-${idx}`}
              className="text-[10px] px-1.5 py-0.5 rounded bg-gray-800 text-gray-200 border border-gray-600"
            >
              {c.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Presentational board for Night of the Ninja: phase stepper, player circle,
 * shared table counters, and injected HUD controls via `children`.
 */
export const NightOfTheNinjaBoard = memo(function NightOfTheNinjaBoard({
  state,
  myPlayerId,
  myKnowledge,
  children,
}: Props) {
  const isNightPhase = state.phase === 'NIGHT_DECLARE' || state.phase === 'NIGHT_RESOLVE' || state.phase === 'REACT_WINDOW';
  const isFinished = state.status === 'FINISHED';

  return (
    <div className="flex flex-col gap-4 w-full">
      {/* Night Phase Stepper & Table Counters */}
      <div className="bg-gray-800/90 border border-gray-700 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Night phase order">
          {NIGHT_PHASE_ORDER.map((step, idx) => {
            const active = isNightPhase && state.nightStep === step;
            return (
              <span
                key={step}
                className={`text-xs px-2.5 py-1 rounded-full font-semibold border transition-colors ${
                  active
                    ? 'bg-red-700 text-white border-red-400'
                    : 'bg-gray-900 text-gray-400 border-gray-700'
                }`}
              >
                {idx + 1}. {PHASE_LABELS[step]}
              </span>
            );
          })}
        </div>

        <div className="flex items-center gap-3 text-xs text-gray-300">
          <span className="bg-gray-900 border border-gray-700 px-2.5 py-1 rounded-lg">
            Discard: <strong>{state.discardCount}</strong>
          </span>
          <span className="bg-gray-900 border border-gray-700 px-2.5 py-1 rounded-lg">
            Honor Pool: <strong>{state.honorTokenPoolCount}</strong>
          </span>
          <span className="bg-gray-900 border border-gray-700 px-2.5 py-1 rounded-lg">
            Goal: <strong>{NIGHT_OF_THE_NINJA_CONFIG.targetHonorPoints} pts</strong>
          </span>
        </div>
      </div>

      {/* Central Action HUD */}
      {children && (
        <div className="bg-gray-800 border border-gray-600 rounded-2xl p-4 shadow-xl">
          {children}
        </div>
      )}

      {/* Resolution Queue Preview */}
      {state.resolutionQueue.length > 0 && (
        <div className="bg-gray-900/70 border border-gray-700 rounded-xl px-3 py-2 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-gray-400 font-semibold uppercase tracking-wider">Up Next:</span>
          {state.resolutionQueue.map((play, idx) => (
            <span key={`${play.ownerId}-${play.card.id}-${idx}`} className="px-2 py-0.5 rounded bg-gray-800 text-gray-200 border border-gray-700">
              {play.ownerId}: {play.card.name}
            </span>
          ))}
        </div>
      )}

      {/* Players Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
        {state.players.map(player => (
          <PlayerSeatCard
            key={player.id}
            player={player}
            isMe={player.id === myPlayerId}
            isActive={state.activePlayerId === player.id}
            isPending={state.pendingPlayers.includes(player.id)}
            isReactTarget={state.pendingReact?.targetId === player.id}
            isFinished={isFinished}
            knowledge={myKnowledge}
          />
        ))}
      </div>
    </div>
  );
});
