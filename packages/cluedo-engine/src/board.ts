import { ROOM_NAMES, type BoardSpaceId, type RoomId, type SuspectId } from './cards';
import type { Coord, MoveDestination, TokenLocation } from './types';

export const BOARD_SIZE = 24;

export interface RoomBounds {
  readonly r0: number;
  readonly r1: number;
  readonly c0: number;
  readonly c1: number;
}

export interface RoomDefinition {
  readonly id: BoardSpaceId;
  readonly name: string;
  readonly bounds: RoomBounds;
  readonly doors: readonly Coord[];
  readonly passageTo: RoomId | null;
  readonly joiningDoorTo: RoomId | null;
  readonly color: string;
  readonly accent: string;
}

export const BOARD_ROOMS: readonly RoomDefinition[] = [
  {
    id: 'KITCHEN',
    name: ROOM_NAMES.KITCHEN,
    bounds: { r0: 0, r1: 5, c0: 0, c1: 6 },
    doors: [{ row: 6, col: 4 }],
    passageTo: 'GARAGE',
    joiningDoorTo: 'DINING_ROOM',
    color: '#92400e',
    accent: '#f59e0b'
  },
  {
    id: 'DINING_ROOM',
    name: ROOM_NAMES.DINING_ROOM,
    bounds: { r0: 0, r1: 5, c0: 7, c1: 14 },
    doors: [{ row: 6, col: 10 }, { row: 3, col: 15 }],
    passageTo: null,
    joiningDoorTo: 'KITCHEN',
    color: '#881337',
    accent: '#fb7185'
  },
  {
    id: 'LIVING_ROOM',
    name: ROOM_NAMES.LIVING_ROOM,
    bounds: { r0: 0, r1: 5, c0: 17, c1: 23 },
    doors: [{ row: 6, col: 19 }],
    passageTo: 'BEDROOM',
    joiningDoorTo: null,
    color: '#78350f',
    accent: '#d97706'
  },
  {
    id: 'BATHROOM',
    name: ROOM_NAMES.BATHROOM,
    bounds: { r0: 10, r1: 17, c0: 0, c1: 5 },
    doors: [{ row: 9, col: 3 }, { row: 13, col: 6 }],
    passageTo: null,
    joiningDoorTo: 'BEDROOM',
    color: '#0c4a6e',
    accent: '#38bdf8'
  },
  {
    id: 'BEDROOM',
    name: ROOM_NAMES.BEDROOM,
    bounds: { r0: 18, r1: 23, c0: 0, c1: 5 },
    doors: [{ row: 19, col: 6 }],
    passageTo: 'LIVING_ROOM',
    joiningDoorTo: 'BATHROOM',
    color: '#4c1d95',
    accent: '#a78bfa'
  },
  {
    id: 'GAME_ROOM',
    name: ROOM_NAMES.GAME_ROOM,
    bounds: { r0: 18, r1: 23, c0: 9, c1: 15 },
    doors: [{ row: 17, col: 10 }, { row: 17, col: 14 }],
    passageTo: null,
    joiningDoorTo: null,
    color: '#064e3b',
    accent: '#34d399'
  },
  {
    id: 'GARAGE',
    name: ROOM_NAMES.GARAGE,
    bounds: { r0: 18, r1: 23, c0: 17, c1: 23 },
    doors: [{ row: 17, col: 19 }, { row: 19, col: 16 }],
    passageTo: 'KITCHEN',
    joiningDoorTo: null,
    color: '#334155',
    accent: '#94a3b8'
  },
  {
    id: 'COURTYARD',
    name: ROOM_NAMES.COURTYARD,
    bounds: { r0: 8, r1: 12, c0: 18, c1: 23 },
    doors: [{ row: 7, col: 20 }, { row: 10, col: 17 }],
    passageTo: null,
    joiningDoorTo: null,
    color: '#14532d',
    accent: '#4ade80'
  },
  {
    id: 'STUDY',
    name: ROOM_NAMES.STUDY,
    bounds: { r0: 14, r1: 16, c0: 18, c1: 23 },
    doors: [{ row: 13, col: 20 }, { row: 15, col: 17 }],
    passageTo: null,
    joiningDoorTo: null,
    color: '#312e81',
    accent: '#818cf8'
  },
  {
    id: 'CENTER',
    name: ROOM_NAMES.CENTER,
    bounds: { r0: 9, r1: 14, c0: 9, c1: 14 },
    doors: [
      { row: 8, col: 11 },
      { row: 15, col: 11 },
      { row: 11, col: 8 },
      { row: 11, col: 15 }
    ],
    passageTo: null,
    joiningDoorTo: null,
    color: '#713f12',
    accent: '#facc15'
  }
];

export const ROOM_DEF_MAP: Readonly<Record<BoardSpaceId, RoomDefinition>> = Object.fromEntries(
  BOARD_ROOMS.map(room => [room.id, room])
) as Readonly<Record<BoardSpaceId, RoomDefinition>>;

export const BONUS_SPACES: readonly Coord[] = [
  { row: 6, col: 7 },
  { row: 6, col: 16 },
  { row: 3, col: 16 },
  { row: 8, col: 3 },
  { row: 10, col: 16 },
  { row: 13, col: 19 },
  { row: 16, col: 7 },
  { row: 16, col: 15 },
  { row: 20, col: 7 },
  { row: 20, col: 16 }
];

export function coordKey(c: Coord): string {
  return `${c.row},${c.col}`;
}

export function sameCoord(a: Coord | null | undefined, b: Coord | null | undefined): boolean {
  return !!a && !!b && a.row === b.row && a.col === b.col;
}

const BONUS_SPACE_KEYS = new Set(BONUS_SPACES.map(coordKey));

// Precompute cell -> room lookup & doorway -> rooms lookup for O(1) BFS checks.
const CELL_ROOM_GRID: (BoardSpaceId | null)[][] = Array.from({ length: BOARD_SIZE }, () =>
  Array.from({ length: BOARD_SIZE }, () => null)
);

const DOOR_ADJACENT_ROOMS = new Map<string, BoardSpaceId[]>();

for (const room of BOARD_ROOMS) {
  for (let r = room.bounds.r0; r <= room.bounds.r1; r++) {
    const rowArr = CELL_ROOM_GRID[r];
    if (!rowArr) continue;
    for (let c = room.bounds.c0; c <= room.bounds.c1; c++) {
      rowArr[c] = room.id;
    }
  }
  for (const door of room.doors) {
    const key = coordKey(door);
    const list = DOOR_ADJACENT_ROOMS.get(key) ?? [];
    list.push(room.id);
    DOOR_ADJACENT_ROOMS.set(key, list);
  }
}

export function getRoomAtCoord(coord: Coord): BoardSpaceId | null {
  if (coord.row < 0 || coord.row >= BOARD_SIZE || coord.col < 0 || coord.col >= BOARD_SIZE) {
    return null;
  }
  return CELL_ROOM_GRID[coord.row]?.[coord.col] ?? null;
}

export function isWalkableCorridor(coord: Coord): boolean {
  if (coord.row < 0 || coord.row >= BOARD_SIZE || coord.col < 0 || coord.col >= BOARD_SIZE) {
    return false;
  }
  return getRoomAtCoord(coord) === null;
}

export function isBonusSpace(coord: Coord): boolean {
  return BONUS_SPACE_KEYS.has(coordKey(coord));
}

/** Returns directly reachable rooms from `roomId` via Secret Passage or Joining Door. */
export function getDirectPassageRooms(roomId: BoardSpaceId | null): RoomId[] {
  if (!roomId || roomId === 'CENTER') return [];
  const def = ROOM_DEF_MAP[roomId];
  const targets: RoomId[] = [];
  if (def.passageTo) targets.push(def.passageTo);
  if (def.joiningDoorTo && def.joiningDoorTo !== def.passageTo) targets.push(def.joiningDoorTo);
  return targets;
}

export function buildOccupiedCorridorSet(
  suspectLocations: Readonly<Record<SuspectId, TokenLocation>>,
  excludeSuspect?: SuspectId
): Set<string> {
  const occupied = new Set<string>();
  for (const [suspect, loc] of Object.entries(suspectLocations) as Array<[SuspectId, TokenLocation]>) {
    if (suspect === excludeSuspect) continue;
    if (loc.room === null && loc.coord) {
      occupied.add(coordKey(loc.coord));
    }
  }
  return occupied;
}

const ORTHOGONAL_DELTAS: readonly Coord[] = [
  { row: -1, col: 0 },
  { row: 1, col: 0 },
  { row: 0, col: -1 },
  { row: 0, col: 1 }
];

export interface ReachableTarget {
  readonly destination: MoveDestination;
  readonly steps: number;
}

/**
 * Computes all legal move destinations within `maxSteps` orthogonal steps.
 * Entering any room (other than `location.room`), entering `CENTER`, or stopping
 * on a Red Bonus `?` space ends movement early (exact roll not required).
 * Normal corridor stops require using the full `maxSteps`.
 */
export function getReachableTargets(
  location: TokenLocation,
  maxSteps: number,
  occupiedCorridorKeys: ReadonlySet<string>,
  useRedBonusCards: boolean,
  excludeBonusCoord: Coord | null = null
): ReachableTarget[] {
  if (maxSteps <= 0) return [];

  const visitedDist = new Map<string, number>();
  const queue: Array<{ coord: Coord; dist: number }> = [];
  const results: ReachableTarget[] = [];
  const recordedSpaces = new Set<BoardSpaceId>();
  const recordedBonusKeys = new Set<string>();
  const recordedCorridorKeys = new Set<string>();

  if (location.room !== null) {
    const startDef = ROOM_DEF_MAP[location.room];
    for (const door of startDef.doors) {
      const key = coordKey(door);
      if (occupiedCorridorKeys.has(key)) continue;
      if (!visitedDist.has(key)) {
        visitedDist.set(key, 1);
        queue.push({ coord: door, dist: 1 });
      }
    }
  } else if (location.coord) {
    visitedDist.set(coordKey(location.coord), 0);
    queue.push({ coord: location.coord, dist: 0 });
  }

  let head = 0;
  while (head < queue.length) {
    const current = queue[head++]!;
    const { coord, dist } = current;

    if (dist > 0) {
      const key = coordKey(coord);

      // Can enter an adjacent room (cost +1 step) if dist + 1 <= maxSteps.
      if (dist + 1 <= maxSteps) {
        const adjRooms = DOOR_ADJACENT_ROOMS.get(key);
        if (adjRooms) {
          for (const targetSpace of adjRooms) {
            if (targetSpace === location.room || recordedSpaces.has(targetSpace)) continue;
            recordedSpaces.add(targetSpace);
            if (targetSpace === 'CENTER') {
              results.push({ destination: { kind: 'CENTER' }, steps: dist + 1 });
            } else {
              results.push({ destination: { kind: 'ROOM', roomId: targetSpace }, steps: dist + 1 });
            }
          }
        }
      }

      // Can stop early on any Red Bonus `?` space (when enabled), except the one just triggered on ADD_SIX.
      if (
        useRedBonusCards &&
        isBonusSpace(coord) &&
        !sameCoord(coord, excludeBonusCoord) &&
        !recordedBonusKeys.has(key)
      ) {
        recordedBonusKeys.add(key);
        results.push({ destination: { kind: 'BONUS', coord }, steps: dist });
      }

      // Normal corridor stop requires exact roll (and isn't a bonus space when bonus cards are enabled,
      // though if bonus cards are disabled a `?` space acts as a normal corridor square).
      if (dist === maxSteps && !(useRedBonusCards && isBonusSpace(coord) && !sameCoord(coord, excludeBonusCoord))) {
        if (!recordedCorridorKeys.has(key)) {
          recordedCorridorKeys.add(key);
          results.push({ destination: { kind: 'CORRIDOR', coord }, steps: dist });
        }
      }
    }

    if (dist >= maxSteps) continue;

    for (const delta of ORTHOGONAL_DELTAS) {
      const next: Coord = { row: coord.row + delta.row, col: coord.col + delta.col };
      if (!isWalkableCorridor(next)) continue;
      const nextKey = coordKey(next);
      if (occupiedCorridorKeys.has(nextKey)) continue;
      if (!visitedDist.has(nextKey)) {
        visitedDist.set(nextKey, dist + 1);
        queue.push({ coord: next, dist: dist + 1 });
      }
    }
  }

  return results;
}

/**
 * Unbounded BFS distance from `location` to each room/CENTER (used by AI to pick
 * movement destinations toward uneliminated rooms or Center).
 */
export function getDistancesToSpaces(
  location: TokenLocation,
  occupiedCorridorKeys: ReadonlySet<string>
): Readonly<Record<BoardSpaceId, number>> {
  const distances: Partial<Record<BoardSpaceId, number>> = {};
  const visited = new Set<string>();
  const queue: Array<{ coord: Coord; dist: number }> = [];

  if (location.room !== null) {
    distances[location.room] = 0;
    for (const door of ROOM_DEF_MAP[location.room].doors) {
      const key = coordKey(door);
      if (occupiedCorridorKeys.has(key)) continue;
      if (!visited.has(key)) {
        visited.add(key);
        queue.push({ coord: door, dist: 1 });
      }
    }
  } else if (location.coord) {
    visited.add(coordKey(location.coord));
    queue.push({ coord: location.coord, dist: 0 });
  }

  let head = 0;
  while (head < queue.length) {
    const { coord, dist } = queue[head++]!;
    const key = coordKey(coord);
    const adjRooms = DOOR_ADJACENT_ROOMS.get(key);
    if (adjRooms) {
      for (const space of adjRooms) {
        if (distances[space] === undefined) {
          distances[space] = dist + 1;
        }
      }
    }
    for (const delta of ORTHOGONAL_DELTAS) {
      const next: Coord = { row: coord.row + delta.row, col: coord.col + delta.col };
      if (!isWalkableCorridor(next)) continue;
      const nextKey = coordKey(next);
      if (occupiedCorridorKeys.has(nextKey)) continue;
      if (!visited.has(nextKey)) {
        visited.add(nextKey);
        queue.push({ coord: next, dist: dist + 1 });
      }
    }
  }

  return distances as Readonly<Record<BoardSpaceId, number>>;
}
