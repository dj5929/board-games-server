import React from 'react';
import {
  canAffordCard,
  canTakeTokens,
  GEM_COLORS,
  GEM_INFO,
  TOKEN_TYPES,
  type CardTier,
  type GemColor,
  type IDevelopmentCard,
  type INobleTile,
  type ISplendorPlayer,
  type SplendorPhase,
  type TokenMap,
} from '@packages/splendor-engine';
import { GEM_CHIP_CLASSES } from '../utils/splendorStyles';

const TIER_HEADER_CLASSES: Readonly<Record<CardTier, string>> = {
  3: 'from-blue-900/80 to-indigo-900/80 border-blue-700/70',
  2: 'from-amber-900/70 to-yellow-900/70 border-amber-700/70',
  1: 'from-emerald-900/70 to-teal-900/70 border-emerald-700/70',
};

const TIER_ROMAN: Readonly<Record<CardTier, string>> = {
  3: 'III',
  2: 'II',
  1: 'I',
};

interface Props {
  bank: TokenMap;
  market: Readonly<Record<CardTier, readonly (IDevelopmentCard | null)[]>>;
  deckCounts: Readonly<Record<CardTier, number>>;
  nobles: readonly INobleTile[];
  eligibleNobleIds: readonly string[];
  phase: SplendorPhase;
  viewerPlayer: ISplendorPlayer | null;
  canActMainTurn: boolean;
  canSelectNoble: boolean;
  canReserve: boolean;
  selectedTokens: Readonly<Partial<Record<GemColor, number>>>;
  onToggleGemToken: (color: GemColor, amount: 1 | 2) => void;
  onConfirmTakeTokens: () => void;
  onClearSelectedTokens: () => void;
  onBuyMarketCard: (tier: CardTier, slotIndex: number) => void;
  onReserveMarketCard: (tier: CardTier, slotIndex: number) => void;
  onReserveDeckCard: (tier: CardTier) => void;
  onSelectNoble: (nobleId: string) => void;
}

export const SplendorBoard = React.memo(function SplendorBoard({
  bank,
  market,
  deckCounts,
  nobles,
  eligibleNobleIds,
  phase,
  viewerPlayer,
  canActMainTurn,
  canSelectNoble,
  canReserve,
  selectedTokens,
  onToggleGemToken,
  onConfirmTakeTokens,
  onClearSelectedTokens,
  onBuyMarketCard,
  onReserveMarketCard,
  onReserveDeckCard,
  onSelectNoble,
}: Props) {
  const canSubmitTokens = canActMainTurn && canTakeTokens(bank, selectedTokens);
  const selectedTotal = GEM_COLORS.reduce((s, c) => s + (selectedTokens[c] ?? 0), 0);

  return (
    <div className="flex flex-col gap-4 bg-gray-900/75 border border-gray-700/80 rounded-2xl p-4 shadow-xl">
      {/* Nobles Row */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-amber-300/90 mr-1">
          Nobles (+3 VP)
        </span>
        {nobles.length === 0 ? (
          <span className="text-xs text-gray-500">All nobles claimed</span>
        ) : (
          nobles.map(noble => {
            const isEligible = canSelectNoble && phase === 'SELECT_NOBLE' && eligibleNobleIds.includes(noble.id);
            return (
              <button
                key={noble.id}
                type="button"
                disabled={!isEligible}
                onClick={() => isEligible && onSelectNoble(noble.id)}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-left transition-all ${
                  isEligible
                    ? 'bg-amber-900/60 border-amber-400 ring-2 ring-amber-400/70 cursor-pointer hover:bg-amber-800/70 animate-pulse'
                    : 'bg-gray-800/90 border-gray-700 cursor-default'
                }`}
              >
                <div className="flex flex-col">
                  <span className="text-xs font-bold text-amber-200 leading-tight">{noble.name}</span>
                  <div className="flex gap-1 mt-1">
                    {GEM_COLORS.map(c => {
                      const req = noble.cost[c] ?? 0;
                      if (req === 0) return null;
                      return (
                        <span
                          key={c}
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${GEM_CHIP_CLASSES[c]}`}
                          title={`${req} ${GEM_INFO[c].label} cards`}
                        >
                          {req}{GEM_INFO[c].short}
                        </span>
                      );
                    })}
                  </div>
                </div>
                <span className="text-sm font-black text-amber-300 ml-1">3</span>
              </button>
            );
          })
        )}
      </div>

      {/* Gem Bank */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-gray-800/80 border border-gray-700 rounded-xl p-3">
        <div className="flex flex-wrap items-center gap-2">
          {TOKEN_TYPES.map(token => {
            const count = bank[token];
            if (token === 'GOLD') {
              return (
                <div
                  key={token}
                  className="flex flex-col items-center px-3 py-1.5 rounded-xl border border-amber-500/50 bg-amber-950/30"
                  title="Gold Wild Tokens (gained by reserving a card)"
                >
                  <span className={`w-7 h-7 rounded-full border-2 flex items-center justify-center text-xs font-black ${GEM_CHIP_CLASSES.GOLD}`}>
                    {count}
                  </span>
                  <span className="text-[10px] font-semibold text-amber-300 mt-1">Gold</span>
                </div>
              );
            }
            const picked = selectedTokens[token] ?? 0;
            const canPickOne = canActMainTurn && count > 0;
            const canPickTwo = canActMainTurn && canTakeTokens(bank, { [token]: 2 });
            return (
              <div key={token} className="flex flex-col items-center gap-1">
                <button
                  type="button"
                  disabled={!canPickOne}
                  onClick={() => onToggleGemToken(token, 1)}
                  aria-label={`Select ${GEM_INFO[token].label} gem (${count} left)`}
                  className={`relative flex flex-col items-center px-3 py-1.5 rounded-xl border transition-all ${
                    picked > 0
                      ? 'border-cyan-400 bg-cyan-950/50 ring-2 ring-cyan-400/60'
                      : canPickOne
                        ? 'border-gray-600 bg-gray-900/70 hover:border-gray-400'
                        : 'border-gray-800 bg-gray-900/40 opacity-50 cursor-not-allowed'
                  }`}
                >
                  <span className={`w-7 h-7 rounded-full border-2 flex items-center justify-center text-xs font-black ${GEM_CHIP_CLASSES[token]}`}>
                    {count}
                  </span>
                  <span className="text-[10px] font-semibold text-gray-200 mt-1">
                    {GEM_INFO[token].label}
                  </span>
                  {picked > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 bg-cyan-500 text-slate-950 text-[10px] font-black px-1.5 rounded-full">
                      +{picked}
                    </span>
                  )}
                </button>
                {canPickTwo && (
                  <button
                    type="button"
                    onClick={() => onToggleGemToken(token, 2)}
                    aria-label={`Take 2 ${GEM_INFO[token].label}`}
                    className={`text-[10px] px-2 py-0.5 rounded border font-semibold ${
                      picked === 2
                        ? 'bg-cyan-600 text-white border-cyan-400'
                        : 'bg-gray-800 text-gray-300 border-gray-600 hover:bg-gray-700'
                    }`}
                  >
                    +2
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {selectedTotal > 0 && (
            <button
              type="button"
              onClick={onClearSelectedTokens}
              className="px-2.5 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-xs font-semibold text-gray-200"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            disabled={!canSubmitTokens}
            onClick={onConfirmTakeTokens}
            className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:bg-gray-700 disabled:text-gray-500 text-xs font-bold text-white transition-colors"
          >
            Take Gems
          </button>
        </div>
      </div>

      {/* 3 Tiers of Development Cards */}
      <div className="flex flex-col gap-3">
        {([3, 2, 1] as const).map(tier => {
          const row = market[tier];
          const remaining = deckCounts[tier];
          return (
            <div key={tier} className="grid grid-cols-5 gap-2 sm:gap-3 items-stretch">
              {/* Deck Pile */}
              <div
                className={`rounded-xl border bg-gradient-to-br p-2.5 flex flex-col justify-between items-center text-center ${TIER_HEADER_CLASSES[tier]}`}
              >
                <span className="text-xs font-black tracking-widest text-white/90">
                  TIER {TIER_ROMAN[tier]}
                </span>
                <span className="text-lg font-black text-white">{remaining}</span>
                <button
                  type="button"
                  disabled={!canReserve || remaining === 0}
                  onClick={() => onReserveDeckCard(tier)}
                  className="w-full py-1 px-1.5 rounded-lg bg-black/40 hover:bg-black/60 disabled:opacity-40 text-[10px] font-semibold text-amber-200 border border-amber-400/30"
                >
                  Reserve Blind
                </button>
              </div>

              {/* 4 Face-up Market Slots */}
              {row.map((card, slotIdx) => {
                if (!card) {
                  return (
                    <div
                      key={`empty-${tier}-${slotIdx}`}
                      className="rounded-xl border border-dashed border-gray-700 bg-gray-900/30 flex items-center justify-center text-xs text-gray-600 min-h-[116px]"
                    >
                      Empty
                    </div>
                  );
                }

                const affordable = canActMainTurn && viewerPlayer ? canAffordCard(viewerPlayer, card) : false;

                return (
                  <div
                    key={card.id}
                    className={`rounded-xl border p-2.5 flex flex-col justify-between min-h-[116px] transition-all ${
                      affordable
                        ? 'bg-gray-800 border-emerald-400 ring-1 ring-emerald-400/60 shadow-lg shadow-emerald-950/30'
                        : 'bg-gray-800/90 border-gray-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-lg font-black text-white leading-none">
                        {card.points > 0 ? card.points : ''}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${GEM_CHIP_CLASSES[card.bonus]}`}
                        title={`Bonus: ${GEM_INFO[card.bonus].label}`}
                      >
                        {GEM_INFO[card.bonus].short}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1 my-2">
                      {GEM_COLORS.map(c => {
                        const cost = card.cost[c] ?? 0;
                        if (cost === 0) return null;
                        return (
                          <span
                            key={c}
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${GEM_CHIP_CLASSES[c]}`}
                          >
                            {cost}{GEM_INFO[c].short}
                          </span>
                        );
                      })}
                    </div>

                    <div className="flex gap-1">
                      <button
                        type="button"
                        disabled={!affordable}
                        onClick={() => onBuyMarketCard(tier, slotIdx)}
                        aria-label={`Buy ${card.id}`}
                        className="flex-1 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-gray-700 disabled:text-gray-500 text-[10px] font-bold text-white"
                      >
                        Buy
                      </button>
                      <button
                        type="button"
                        disabled={!canReserve}
                        onClick={() => onReserveMarketCard(tier, slotIdx)}
                        aria-label={`Reserve ${card.id}`}
                        className="px-2 py-1 rounded-lg bg-amber-700/80 hover:bg-amber-600 disabled:bg-gray-700 disabled:text-gray-500 text-[10px] font-bold text-white"
                      >
                        Res
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
});
