import type { HouseCard, NinjaCard, NinjaCategory } from '@packages/night-of-the-ninja-engine';

const CATEGORY_STYLE: Record<NinjaCategory, { border: string; bg: string; badge: string; label: string }> = {
  SPY: {
    border: 'border-cyan-500/60',
    bg: 'bg-cyan-950/50',
    badge: 'bg-cyan-700 text-cyan-100',
    label: 'Spy',
  },
  MYSTIC: {
    border: 'border-purple-500/60',
    bg: 'bg-purple-950/50',
    badge: 'bg-purple-700 text-purple-100',
    label: 'Mystic',
  },
  TRICKSTER: {
    border: 'border-amber-500/60',
    bg: 'bg-amber-950/50',
    badge: 'bg-amber-700 text-amber-100',
    label: 'Trickster',
  },
  BLIND_ASSASSIN: {
    border: 'border-red-500/60',
    bg: 'bg-red-950/50',
    badge: 'bg-red-700 text-red-100',
    label: 'Blind Assassin',
  },
  SHINOBI: {
    border: 'border-rose-500/60',
    bg: 'bg-rose-950/50',
    badge: 'bg-rose-700 text-rose-100',
    label: 'Shinobi',
  },
  REACT: {
    border: 'border-emerald-500/60',
    bg: 'bg-emerald-950/50',
    badge: 'bg-emerald-700 text-emerald-100',
    label: 'React',
  },
  REVEAL: {
    border: 'border-yellow-500/60',
    bg: 'bg-yellow-950/50',
    badge: 'bg-yellow-700 text-yellow-100',
    label: 'Reveal',
  },
};

/** Returns a concise player-facing summary of a Ninja card's effect. */
function describeNinjaCard(card: NinjaCard): string {
  switch (card.category) {
    case 'SPY':
      return "Secretly peek at 1 player's House card.";
    case 'MYSTIC':
      return "Peek at 1 player's House card and 1 Ninja card in their hand.";
    case 'BLIND_ASSASSIN':
      return 'Target 1 living player for assassination.';
    case 'SHINOBI':
      return "Peek at 1 living player's House card, then choose to assassinate or spare.";
    case 'TRICKSTER':
      switch (card.tricksterKind) {
        case 'SHAPESHIFTER':
          return 'Peek at 2 Houses and optionally swap them secretly.';
        case 'GRAVE_DIGGER':
          return 'Draw up to 2 discarded Ninja cards; keep or play 1.';
        case 'TROUBLEMAKER':
          return "Peek at 1 player's House and optionally reveal it publicly.";
        case 'SPIRIT_MERCHANT':
          return "Peek at 1 player's House or Honor token (may swap tokens).";
        case 'THIEF':
          return 'Reveal your House to steal 1 Honor token from a richer player.';
        case 'JUDGE':
          return 'Reveal your House and immediately eliminate 1 living player.';
        default:
          return 'Trickster ability.';
      }
    case 'REACT':
      return card.specialKind === 'MIRROR_MONK'
        ? 'When attacked, survive and kill the attacker instead.'
        : 'When attacked, accept elimination and draw a bonus Honor token.';
    case 'REVEAL':
      return 'Hold until House Reveal to force your House to win the round.';
  }
}

/** Visual badge for a House card (Lotus, Crane, or Ronin). */
export function HouseBadge({ house, subtle = false }: { house: HouseCard; subtle?: boolean }) {
  const palette =
    house.house === 'LOTUS'
      ? 'bg-emerald-900/70 text-emerald-200 border-emerald-500/60'
      : house.house === 'CRANE'
        ? 'bg-sky-900/70 text-sky-200 border-sky-500/60'
        : 'bg-fuchsia-900/70 text-fuchsia-200 border-fuchsia-500/60';

  const label = house.house === 'RONIN' ? 'RONIN (X)' : `${house.house} #${house.rank}`;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border font-bold tracking-wide ${
        subtle ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      } ${palette}`}
    >
      {label}
    </span>
  );
}

interface NinjaCardViewProps {
  card: NinjaCard;
  selected?: boolean;
  disabled?: boolean;
  badgeText?: string | undefined;
  onClick?: () => void;
}

/** Interactive card tile for a Ninja card in a player's hand or draft. */
export function NinjaCardView({ card, selected = false, disabled = false, badgeText, onClick }: NinjaCardViewProps) {
  const style = CATEGORY_STYLE[card.category];
  const interactive = Boolean(onClick) && !disabled;

  return (
    <button
      type="button"
      disabled={!interactive}
      onClick={onClick}
      aria-pressed={selected}
      className={`text-left rounded-xl border-2 p-3 transition-all flex flex-col gap-1.5 ${style.bg} ${
        selected
          ? 'border-yellow-400 ring-2 ring-yellow-400/40 scale-[1.02]'
          : style.border
      } ${
        interactive ? 'hover:brightness-125 cursor-pointer' : 'opacity-75 cursor-default'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className={`text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded ${style.badge}`}>
          {style.label}{card.initiative !== null ? ` · #${card.initiative}` : ''}
        </span>
        {badgeText && (
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-800 text-gray-300 border border-gray-600">
            {badgeText}
          </span>
        )}
      </div>
      <div className="font-bold text-sm text-white">{card.name}</div>
      <p className="text-xs text-gray-300 leading-snug">{describeNinjaCard(card)}</p>
    </button>
  );
}
