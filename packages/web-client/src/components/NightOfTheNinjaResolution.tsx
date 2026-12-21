import { useState } from 'react';
import type {
  NightOfTheNinjaPlayer,
  NightOfTheNinjaState,
  ResolveCardPayload,
  ResolutionSubStep,
} from '@packages/night-of-the-ninja-engine';
import { HouseBadge, NinjaCardView } from './NightOfTheNinjaCards';

interface Props {
  state: NightOfTheNinjaState;
  sub: ResolutionSubStep;
  myPlayer: NightOfTheNinjaPlayer | undefined;
  onResolve: (payload: ResolveCardPayload) => void;
}

/**
 * Interactive prompt for every `ResolutionSubStep` during `NIGHT_RESOLVE`.
 * Keyed by resolution identity in the parent so local selection state resets
 * cleanly between sequential card resolutions.
 */
export function NightOfTheNinjaResolution({ state, sub, myPlayer, onResolve }: Props) {
  const actorId = sub.actorId;
  const knowledge = state.privateKnowledge[actorId];
  const others = state.players.filter(p => p.id !== actorId);

  const [targetId, setTargetId] = useState<string>('');
  const [targetBId, setTargetBId] = useState<string>('');
  const [cardIndex, setCardIndex] = useState<number>(0);
  const [merchantMode, setMerchantMode] = useState<'HOUSE' | 'HONOR_TOKEN'>('HOUSE');
  const [tokenIndex, setTokenIndex] = useState<number>(0);
  const [actorTokenIndex, setActorTokenIndex] = useState<number>(0);

  if (sub.kind === 'SELECT_TARGET') {
    const requiresAlive =
      sub.card.category === 'BLIND_ASSASSIN' ||
      sub.card.category === 'SHINOBI' ||
      sub.card.tricksterKind === 'JUDGE';
    const candidates = others.filter(p => !requiresAlive || p.isAlive);

    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-200">
          Choose a {requiresAlive ? 'living ' : ''}target for <strong>{sub.card.name}</strong>:
        </p>
        <div className="flex flex-wrap gap-2">
          {candidates.map(p => (
            <button
              key={p.id}
              type="button"
              onClick={() => onResolve({ subType: 'SELECT_TARGET', targetId: p.id })}
              className="px-3 py-2 rounded-lg bg-red-700 hover:bg-red-600 text-white text-sm font-bold transition-colors"
            >
              {p.id}{!p.isAlive ? ' (Eliminated)' : ''}
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (sub.kind === 'MYSTIC_PICK') {
    const chosenTarget = others.find(p => p.id === targetId);
    const maxIndex = Math.max(0, (chosenTarget?.handCount ?? 1) - 1);
    const clampedIdx = Math.min(cardIndex, maxIndex);

    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-200">
          Choose a player to peek at their House and one Ninja card in hand:
        </p>
        <div className="flex flex-wrap gap-2">
          {others.map(p => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setTargetId(p.id);
                setCardIndex(0);
              }}
              className={`px-3 py-1.5 rounded-lg text-sm font-bold border transition-colors ${
                targetId === p.id
                  ? 'bg-purple-600 border-purple-300 text-white'
                  : 'bg-gray-800 border-gray-600 text-gray-200 hover:bg-gray-700'
              }`}
            >
              {p.id} ({p.handCount} cards)
            </button>
          ))}
        </div>
        {chosenTarget && chosenTarget.handCount > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-gray-400">Card slot:</span>
            {Array.from({ length: chosenTarget.handCount }, (_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setCardIndex(idx)}
                className={`px-2.5 py-1 rounded text-xs font-semibold border ${
                  clampedIdx === idx
                    ? 'bg-purple-600 border-purple-300 text-white'
                    : 'bg-gray-800 border-gray-600 text-gray-300'
                }`}
              >
                Card #{idx + 1}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          disabled={!chosenTarget}
          onClick={() =>
            chosenTarget &&
            onResolve(
              chosenTarget.handCount > 0
                ? { subType: 'MYSTIC_PICK', targetId: chosenTarget.id, cardIndex: clampedIdx }
                : { subType: 'MYSTIC_PICK', targetId: chosenTarget.id }
            )
          }
          className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white font-bold text-sm"
        >
          Confirm Mystic Peek
        </button>
      </div>
    );
  }

  if (sub.kind === 'SHAPESHIFTER_PICK') {
    const canSubmit = Boolean(targetId && targetBId && targetId !== targetBId);
    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-200">
          Pick two different players to peek at their Houses (you may include yourself):
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-gray-400 mb-1">Player A</label>
            <select
              aria-label="Shapeshifter Player A"
              value={targetId}
              onChange={e => setTargetId(e.target.value)}
              className="w-full bg-gray-800 border border-gray-600 rounded-lg p-2 text-sm text-white"
            >
              <option value="">Select player...</option>
              {state.players.map(p => (
                <option key={p.id} value={p.id} disabled={p.id === targetBId}>
                  {p.id}{p.id === actorId ? ' (You)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1">Player B</label>
            <select
              aria-label="Shapeshifter Player B"
              value={targetBId}
              onChange={e => setTargetBId(e.target.value)}
              className="w-full bg-gray-800 border border-gray-600 rounded-lg p-2 text-sm text-white"
            >
              <option value="">Select player...</option>
              {state.players.map(p => (
                <option key={p.id} value={p.id} disabled={p.id === targetId}>
                  {p.id}{p.id === actorId ? ' (You)' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
        <button
          type="button"
          disabled={!canSubmit}
          onClick={() =>
            canSubmit &&
            onResolve({
              subType: 'SHAPESHIFTER_PICK',
              targetAId: targetId as typeof actorId,
              targetBId: targetBId as typeof actorId,
            })
          }
          className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white font-bold text-sm"
        >
          Peek Both Houses
        </button>
      </div>
    );
  }

  if (sub.kind === 'SHAPESHIFTER_DECIDE') {
    const houseA = knowledge?.knownHouses[sub.targetAId];
    const houseB = knowledge?.knownHouses[sub.targetBId];
    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-200">You peeked at both Houses. Swap them secretly?</p>
        <div className="flex flex-wrap gap-3">
          <div className="bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 flex items-center gap-2">
            <span className="text-xs text-gray-400">{sub.targetAId}:</span>
            {houseA ? <HouseBadge house={houseA} subtle /> : <span className="text-xs text-gray-500">Unknown</span>}
          </div>
          <div className="bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 flex items-center gap-2">
            <span className="text-xs text-gray-400">{sub.targetBId}:</span>
            {houseB ? <HouseBadge house={houseB} subtle /> : <span className="text-xs text-gray-500">Unknown</span>}
          </div>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onResolve({ subType: 'SHAPESHIFTER_DECIDE', swap: true })}
            className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-sm"
          >
            Swap Their Houses
          </button>
          <button
            type="button"
            onClick={() => onResolve({ subType: 'SHAPESHIFTER_DECIDE', swap: false })}
            className="px-4 py-2 rounded-lg bg-gray-700 hover:bg-gray-600 text-white font-bold text-sm"
          >
            Keep As Is
          </button>
        </div>
      </div>
    );
  }

  if (sub.kind === 'GRAVE_DIGGER_PICK') {
    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-200">
          Choose 1 discarded Ninja card to keep in hand or play immediately:
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {sub.options.map(card => {
            const canPlayNow = card.category !== 'REACT' && card.category !== 'REVEAL';
            return (
              <div key={card.id} className="bg-gray-800/80 border border-gray-700 rounded-xl p-3 flex flex-col gap-2">
                <NinjaCardView card={card} />
                <div className="flex gap-2 mt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onResolve({ subType: 'GRAVE_DIGGER_PICK', cardId: card.id, playImmediately: false })
                    }
                    className="flex-1 px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-white text-xs font-bold"
                  >
                    Keep in Hand
                  </button>
                  <button
                    type="button"
                    disabled={!canPlayNow}
                    onClick={() =>
                      onResolve({ subType: 'GRAVE_DIGGER_PICK', cardId: card.id, playImmediately: true })
                    }
                    className="flex-1 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-xs font-bold"
                  >
                    Play Now
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (sub.kind === 'TROUBLEMAKER_DECIDE') {
    const house = knowledge?.knownHouses[sub.targetId];
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm text-gray-200">
          <span><strong>{sub.targetId}</strong>&apos;s House:</span>
          {house ? <HouseBadge house={house} /> : <span className="text-gray-400">Unknown</span>}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onResolve({ subType: 'TROUBLEMAKER_DECIDE', reveal: true })}
            className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-sm"
          >
            Force Public Reveal
          </button>
          <button
            type="button"
            onClick={() => onResolve({ subType: 'TROUBLEMAKER_DECIDE', reveal: false })}
            className="px-4 py-2 rounded-lg bg-gray-700 hover:bg-gray-600 text-white font-bold text-sm"
          >
            Keep Secret
          </button>
        </div>
      </div>
    );
  }

  if (sub.kind === 'SPIRIT_MERCHANT_PICK') {
    const chosenTarget = others.find(p => p.id === targetId);
    const hasTokens = (chosenTarget?.honorTokenCount ?? 0) > 0;
    const effectiveMode = merchantMode === 'HONOR_TOKEN' && !hasTokens ? 'HOUSE' : merchantMode;
    const clampedIdx = Math.min(tokenIndex, Math.max(0, (chosenTarget?.honorTokenCount ?? 1) - 1));

    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-200">
          Choose a target and peek at either their House card or one of their Honor tokens:
        </p>
        <div className="flex flex-wrap gap-2">
          {others.map(p => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setTargetId(p.id);
                setTokenIndex(0);
              }}
              className={`px-3 py-1.5 rounded-lg text-sm font-bold border ${
                targetId === p.id
                  ? 'bg-amber-600 border-amber-300 text-white'
                  : 'bg-gray-800 border-gray-600 text-gray-200 hover:bg-gray-700'
              }`}
            >
              {p.id} ({p.honorTokenCount} tokens)
            </button>
          ))}
        </div>
        {chosenTarget && (
          <div className="flex flex-wrap gap-2 items-center">
            <button
              type="button"
              onClick={() => setMerchantMode('HOUSE')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                effectiveMode === 'HOUSE'
                  ? 'bg-blue-600 border-blue-300 text-white'
                  : 'bg-gray-800 border-gray-600 text-gray-300'
              }`}
            >
              Peek House
            </button>
            <button
              type="button"
              disabled={!hasTokens}
              onClick={() => setMerchantMode('HONOR_TOKEN')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border disabled:opacity-40 ${
                effectiveMode === 'HONOR_TOKEN'
                  ? 'bg-yellow-600 border-yellow-300 text-white'
                  : 'bg-gray-800 border-gray-600 text-gray-300'
              }`}
            >
              Peek Honor Token
            </button>
            {effectiveMode === 'HONOR_TOKEN' && hasTokens && (
              <div className="flex gap-1.5 items-center ml-2">
                {Array.from({ length: chosenTarget.honorTokenCount }, (_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setTokenIndex(idx)}
                    className={`px-2 py-1 rounded text-xs font-bold border ${
                      clampedIdx === idx
                        ? 'bg-yellow-600 border-yellow-300 text-white'
                        : 'bg-gray-800 border-gray-600 text-gray-300'
                    }`}
                  >
                    Token #{idx + 1}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <button
          type="button"
          disabled={!chosenTarget}
          onClick={() =>
            chosenTarget &&
            onResolve(
              effectiveMode === 'HONOR_TOKEN'
                ? { subType: 'SPIRIT_MERCHANT_PICK', targetId: chosenTarget.id, mode: 'HONOR_TOKEN', tokenIndex: clampedIdx }
                : { subType: 'SPIRIT_MERCHANT_PICK', targetId: chosenTarget.id, mode: 'HOUSE' }
            )
          }
          className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white font-bold text-sm"
        >
          Confirm Peek
        </button>
      </div>
    );
  }

  if (sub.kind === 'SPIRIT_MERCHANT_DECIDE') {
    const peeked = knowledge?.knownHonorTokens[sub.targetId]?.find(
      r => r.tokenIndex === sub.targetTokenIndex
    );
    const myTokens = myPlayer?.honorTokens ?? [];
    const clampedMine = Math.min(actorTokenIndex, Math.max(0, myTokens.length - 1));

    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-200">
          <strong>{sub.targetId}</strong>&apos;s Token #{sub.targetTokenIndex + 1} is worth{' '}
          <strong className="text-yellow-300">{peeked ? `${peeked.value} pts` : '?'}</strong>.
        </p>
        {myTokens.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-gray-400">Your token to trade:</span>
            {myTokens.map((val, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setActorTokenIndex(idx)}
                className={`px-2.5 py-1 rounded text-xs font-bold border ${
                  clampedMine === idx
                    ? 'bg-yellow-600 border-yellow-300 text-white'
                    : 'bg-gray-800 border-gray-600 text-gray-300'
                }`}
              >
                #{idx + 1} ({val ?? '?'} pts)
              </button>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          {myTokens.length > 0 && (
            <button
              type="button"
              onClick={() =>
                onResolve({ subType: 'SPIRIT_MERCHANT_DECIDE', swap: true, actorTokenIndex: clampedMine })
              }
              className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-sm"
            >
              Swap Tokens
            </button>
          )}
          <button
            type="button"
            onClick={() => onResolve({ subType: 'SPIRIT_MERCHANT_DECIDE', swap: false })}
            className="px-4 py-2 rounded-lg bg-gray-700 hover:bg-gray-600 text-white font-bold text-sm"
          >
            Decline Swap
          </button>
        </div>
      </div>
    );
  }

  if (sub.kind === 'THIEF_STEAL') {
    const myCount = myPlayer?.honorTokenCount ?? 0;
    const victims = others.filter(p => p.honorTokenCount > myCount);
    const chosenVictim = victims.find(p => p.id === targetId);
    const clampedIdx = Math.min(tokenIndex, Math.max(0, (chosenVictim?.honorTokenCount ?? 1) - 1));

    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-200">
          Steal 1 Honor token from a player with more tokens than you ({myCount}):
        </p>
        <div className="flex flex-wrap gap-2">
          {victims.map(p => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setTargetId(p.id);
                setTokenIndex(0);
              }}
              className={`px-3 py-1.5 rounded-lg text-sm font-bold border ${
                targetId === p.id
                  ? 'bg-amber-600 border-amber-300 text-white'
                  : 'bg-gray-800 border-gray-600 text-gray-200 hover:bg-gray-700'
              }`}
            >
              {p.id} ({p.honorTokenCount} tokens)
            </button>
          ))}
        </div>
        {chosenVictim && (
          <div className="flex flex-wrap gap-1.5 items-center">
            <span className="text-xs text-gray-400">Token slot:</span>
            {Array.from({ length: chosenVictim.honorTokenCount }, (_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setTokenIndex(idx)}
                className={`px-2.5 py-1 rounded text-xs font-bold border ${
                  clampedIdx === idx
                    ? 'bg-yellow-600 border-yellow-300 text-white'
                    : 'bg-gray-800 border-gray-600 text-gray-300'
                }`}
              >
                Token #{idx + 1}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          disabled={!chosenVictim}
          onClick={() =>
            chosenVictim &&
            onResolve({ subType: 'THIEF_STEAL', targetId: chosenVictim.id, tokenIndex: clampedIdx })
          }
          className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white font-bold text-sm"
        >
          Steal Honor Token
        </button>
      </div>
    );
  }

  // SHINOBI_DECIDE
  const shinobiTargetHouse = knowledge?.knownHouses[sub.targetId];
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-sm text-gray-200">
        <span><strong>{sub.targetId}</strong>&apos;s House:</span>
        {shinobiTargetHouse ? (
          <HouseBadge house={shinobiTargetHouse} />
        ) : (
          <span className="text-gray-400">Unknown</span>
        )}
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onResolve({ subType: 'SHINOBI_DECIDE', kill: true })}
          className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-600 text-white font-bold text-sm"
        >
          Assassinate {sub.targetId}
        </button>
        <button
          type="button"
          onClick={() => onResolve({ subType: 'SHINOBI_DECIDE', kill: false })}
          className="px-4 py-2 rounded-lg bg-gray-700 hover:bg-gray-600 text-white font-bold text-sm"
        >
          Spare {sub.targetId}
        </button>
      </div>
    </div>
  );
}
