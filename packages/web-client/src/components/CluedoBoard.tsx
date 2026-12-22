import { memo, useMemo } from 'react';
import {
  BOARD_ROOMS,
  BOARD_SIZE,
  BONUS_SPACES,
  ROOM_NAMES,
  SUSPECT_IDS,
  SUSPECT_INFO,
  WEAPON_IDS,
  WEAPON_INFO,
  coordKey,
  getRoomAtCoord,
  type BoardSpaceId,
  type CluedoState,
  type Coord,
  type MoveDestination,
  type ReachableTarget,
  type SuspectId,
  type WeaponId
} from '@packages/cluedo-engine';

interface Props {
  state: CluedoState;
  reachableTargets: readonly ReachableTarget[];
  canSelectMove: boolean;
  canSelectMoveAnywhere: boolean;
  onSelectMove: (destination: MoveDestination) => void;
  onSelectMoveAnywhere: (space: BoardSpaceId) => void;
}

const BONUS_SET = new Set(BONUS_SPACES.map(coordKey));
const DOOR_SET = new Set(
  BOARD_ROOMS.flatMap(r => r.doors.map(d => coordKey(d)))
);

export const CluedoBoard = memo(function CluedoBoard({
  state,
  reachableTargets,
  canSelectMove,
  canSelectMoveAnywhere,
  onSelectMove,
  onSelectMoveAnywhere
}: Props) {
  const reachableSpaceMap = useMemo(() => {
    const map = new Map<BoardSpaceId, ReachableTarget>();
    for (const t of reachableTargets) {
      if (t.destination.kind === 'ROOM') map.set(t.destination.roomId, t);
      if (t.destination.kind === 'CENTER') map.set('CENTER', t);
    }
    return map;
  }, [reachableTargets]);

  const reachableCoordMap = useMemo(() => {
    const map = new Map<string, ReachableTarget>();
    for (const t of reachableTargets) {
      if (t.destination.kind === 'BONUS' || t.destination.kind === 'CORRIDOR') {
        map.set(coordKey(t.destination.coord), t);
      }
    }
    return map;
  }, [reachableTargets]);

  const corridorSuspectMap = useMemo(() => {
    const map = new Map<string, SuspectId>();
    for (const s of SUSPECT_IDS) {
      const loc = state.suspectLocations[s];
      if (loc.room === null && loc.coord) {
        map.set(coordKey(loc.coord), s);
      }
    }
    return map;
  }, [state.suspectLocations]);

  const roomContents = useMemo(() => {
    const map = new Map<BoardSpaceId, { suspects: SuspectId[]; weapons: WeaponId[] }>();
    for (const r of BOARD_ROOMS) {
      map.set(r.id, { suspects: [], weapons: [] });
    }
    for (const s of SUSPECT_IDS) {
      const r = state.suspectLocations[s].room;
      if (r) map.get(r)?.suspects.push(s);
    }
    for (const w of WEAPON_IDS) {
      const r = state.weaponLocations[w];
      map.get(r)?.weapons.push(w);
    }
    return map;
  }, [state.suspectLocations, state.weaponLocations]);

  const corridorCells = useMemo(() => {
    const cells: Coord[] = [];
    for (let row = 0; row < BOARD_SIZE; row++) {
      for (let col = 0; col < BOARD_SIZE; col++) {
        const coord = { row, col };
        if (getRoomAtCoord(coord) === null) {
          cells.push(coord);
        }
      }
    }
    return cells;
  }, []);

  return (
    <div className="w-full max-w-[680px] aspect-square bg-stone-950 border-2 border-amber-800/60 rounded-2xl p-2 shadow-2xl select-none">
      <div
        className="relative w-full h-full grid gap-[1px] bg-stone-800/60 rounded-xl overflow-hidden"
        style={{
          gridTemplateColumns: `repeat(${BOARD_SIZE}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${BOARD_SIZE}, minmax(0, 1fr))`
        }}
      >
        {/* Walkable corridor squares */}
        {corridorCells.map((coord) => {
          const key = coordKey(coord);
          const isBonus = state.useRedBonusCards && BONUS_SET.has(key);
          const isDoor = DOOR_SET.has(key);
          const target = canSelectMove ? reachableCoordMap.get(key) : undefined;
          const occupant = corridorSuspectMap.get(key);

          return (
            <button
              key={key}
              type="button"
              disabled={!target}
              onClick={() => target && onSelectMove(target.destination)}
              aria-label={
                target
                  ? `Move to ${isBonus ? 'Bonus space ' : ''}row ${coord.row + 1} col ${coord.col + 1}`
                  : `Corridor ${coord.row + 1},${coord.col + 1}`
              }
              style={{
                gridRowStart: coord.row + 1,
                gridColumnStart: coord.col + 1
              }}
              className={`relative flex items-center justify-center text-[10px] font-bold transition-all ${
                target
                  ? target.destination.kind === 'BONUS'
                    ? 'bg-red-600/80 hover:bg-red-500 ring-2 ring-amber-300 cursor-pointer z-10 animate-pulse'
                    : 'bg-amber-400/40 hover:bg-amber-300/70 ring-1 ring-amber-300 cursor-pointer z-10'
                  : isBonus
                    ? 'bg-red-950/90 text-red-400'
                    : isDoor
                      ? 'bg-amber-950/60'
                      : 'bg-stone-700/80'
              }`}
            >
              {isBonus && !occupant && (
                <span className="text-[10px] font-black text-red-300 leading-none">?</span>
              )}
              {occupant && (
                <span
                  title={SUSPECT_INFO[occupant].name}
                  className="w-4/5 h-4/5 rounded-full border border-black/80 shadow flex items-center justify-center text-[8px] font-black"
                  style={{
                    backgroundColor: SUSPECT_INFO[occupant].color,
                    color: occupant === 'WHITE' || occupant === 'MUSTARD' ? '#111827' : '#ffffff'
                  }}
                >
                  {SUSPECT_INFO[occupant].short}
                </span>
              )}
            </button>
          );
        })}

        {/* Rooms & Center Accusation Room */}
        {BOARD_ROOMS.map((room) => {
          const moveTarget = canSelectMove ? reachableSpaceMap.get(room.id) : undefined;
          const canWarp = canSelectMoveAnywhere;
          const clickable = Boolean(moveTarget || canWarp);
          const contents = roomContents.get(room.id);
          const isCenter = room.id === 'CENTER';

          return (
            <button
              key={room.id}
              type="button"
              disabled={!clickable}
              onClick={() => {
                if (moveTarget) onSelectMove(moveTarget.destination);
                else if (canWarp) onSelectMoveAnywhere(room.id);
              }}
              aria-label={clickable ? `Enter ${room.name}` : room.name}
              style={{
                gridRowStart: room.bounds.r0 + 1,
                gridRowEnd: room.bounds.r1 + 2,
                gridColumnStart: room.bounds.c0 + 1,
                gridColumnEnd: room.bounds.c1 + 2,
                backgroundColor: room.color
              }}
              className={`relative flex flex-col justify-between p-1.5 text-left rounded-md border transition-all overflow-hidden ${
                clickable
                  ? 'border-amber-300 ring-2 ring-amber-300/90 hover:brightness-125 cursor-pointer z-20'
                  : isCenter
                    ? 'border-amber-400/70'
                    : 'border-white/15'
              }`}
            >
              <div className="flex items-start justify-between gap-1">
                <span className="text-[10px] sm:text-xs font-black uppercase tracking-wide text-white drop-shadow leading-tight">
                  {room.name}
                </span>
                {clickable && (
                  <span className="px-1 py-0.5 rounded bg-amber-300 text-stone-950 text-[8px] font-black uppercase">
                    {canWarp ? 'Warp' : `${moveTarget!.steps}`}
                  </span>
                )}
              </div>

              {/* Secret Passages & Joining Doors badges */}
              {(room.passageTo || room.joiningDoorTo) && (
                <div className="flex flex-wrap gap-0.5">
                  {room.passageTo && (
                    <span className="px-1 rounded bg-black/50 text-[8px] text-amber-200 font-semibold">
                      Passage → {ROOM_NAMES[room.passageTo]}
                    </span>
                  )}
                  {room.joiningDoorTo && (
                    <span className="px-1 rounded bg-black/40 text-[8px] text-sky-200 font-semibold">
                      Door ↔ {ROOM_NAMES[room.joiningDoorTo]}
                    </span>
                  )}
                </div>
              )}

              {/* Tokens inside room */}
              <div className="flex flex-wrap items-center gap-0.5 mt-auto">
                {contents?.suspects.map((s) => (
                  <span
                    key={s}
                    title={SUSPECT_INFO[s].name}
                    className="w-4 h-4 sm:w-5 sm:h-5 rounded-full border border-black/80 shadow flex items-center justify-center text-[7px] sm:text-[8px] font-black"
                    style={{
                      backgroundColor: SUSPECT_INFO[s].color,
                      color: s === 'WHITE' || s === 'MUSTARD' ? '#111827' : '#ffffff'
                    }}
                  >
                    {SUSPECT_INFO[s].short}
                  </span>
                ))}
                {contents?.weapons.map((w) => (
                  <span
                    key={w}
                    title={WEAPON_INFO[w].name}
                    className="px-1 rounded bg-black/55 text-[10px] leading-tight"
                  >
                    {WEAPON_INFO[w].icon}
                  </span>
                ))}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
});
