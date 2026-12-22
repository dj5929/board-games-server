import { useMemo, useState } from 'react';
import {
  ROOM_IDS,
  ROOM_NAMES,
  SUSPECT_IDS,
  SUSPECT_INFO,
  WEAPON_IDS,
  WEAPON_INFO,
  type ClueCardId,
  type CluedoPrivateKnowledge
} from '@packages/cluedo-engine';

type MarkState = '' | 'X' | '?' | 'OK';

interface Props {
  ownHand: readonly ClueCardId[];
  faceupLeftoverCards: readonly ClueCardId[];
  knowledge: CluedoPrivateKnowledge | undefined;
}

const NEXT_MARK: Record<MarkState, MarkState> = {
  '': 'X',
  X: '?',
  '?': 'OK',
  OK: ''
};

export function CluedoNotepad({ ownHand, faceupLeftoverCards, knowledge }: Props) {
  const [notes, setNotes] = useState<Partial<Record<ClueCardId, MarkState>>>({});

  const autoKnown = useMemo(() => {
    const map = new Map<ClueCardId, string>();
    for (const c of ownHand) map.set(c, 'Hand');
    for (const c of faceupLeftoverCards) map.set(c, 'Table');
    for (const seen of knowledge?.seenCards ?? []) {
      if (!map.has(seen.cardId)) {
        map.set(
          seen.cardId,
          seen.source === 'MYSTERY_SIDE'
            ? `Side #${(seen.slotIndex ?? 0) + 1}`
            : seen.fromPlayerId ?? 'Seen'
        );
      }
    }
    return map;
  }, [ownHand, faceupLeftoverCards, knowledge]);

  const toggleNote = (cardId: ClueCardId) => {
    setNotes(prev => {
      const current = prev[cardId] ?? '';
      return { ...prev, [cardId]: NEXT_MARK[current] };
    });
  };

  const renderSection = (
    title: string,
    items: readonly { id: ClueCardId; label: string }[]
  ) => (
    <div className="mb-3">
      <div className="text-[11px] font-bold uppercase tracking-wider text-amber-400 mb-1 border-b border-gray-700 pb-0.5">
        {title}
      </div>
      <div className="space-y-0.5">
        {items.map(({ id, label }) => {
          const autoTag = autoKnown.get(id);
          const manual = notes[id] ?? '';
          const crossed = Boolean(autoTag) || manual === 'X';
          return (
            <button
              key={id}
              type="button"
              onClick={() => toggleNote(id)}
              aria-label={`Notepad ${label}`}
              className={`w-full flex items-center justify-between px-2 py-1 rounded text-xs transition-colors ${
                crossed
                  ? 'bg-gray-900/60 text-gray-500 line-through'
                  : manual === 'OK'
                    ? 'bg-emerald-950/60 text-emerald-300 font-semibold'
                    : manual === '?'
                      ? 'bg-amber-950/50 text-amber-200'
                      : 'bg-gray-900/90 text-gray-200 hover:bg-gray-800'
              }`}
            >
              <span className="truncate">{label}</span>
              <span className="ml-2 flex items-center gap-1 shrink-0 no-underline">
                {autoTag && (
                  <span className="px-1.5 py-0.2 rounded bg-gray-800 text-[10px] text-gray-300">
                    {autoTag}
                  </span>
                )}
                <span className="w-5 text-center font-mono font-bold text-[11px]">
                  {autoTag ? '✕' : manual || '·'}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="bg-gray-800/90 border border-gray-700 rounded-xl p-3">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-black uppercase tracking-wider text-amber-300">
          Detective Notepad
        </h3>
        <span className="text-[10px] text-gray-400">Click row: · → ✕ → ? → ✓</span>
      </div>
      {renderSection(
        'Suspects',
        SUSPECT_IDS.map(id => ({ id, label: SUSPECT_INFO[id].name }))
      )}
      {renderSection(
        'Weapons',
        WEAPON_IDS.map(id => ({ id, label: `${WEAPON_INFO[id].icon} ${WEAPON_INFO[id].name}` }))
      )}
      {renderSection(
        'Rooms',
        ROOM_IDS.map(id => ({ id, label: ROOM_NAMES[id] }))
      )}
    </div>
  );
}
