import type { CityId, ICity, IRoute, RouteColor, RouteLength } from './types';

function toSvgX(nx: number): number {
  return Math.round(nx * 1000);
}

function toSvgY(ny: number): number {
  return Math.round((1 - ny) * 660);
}

export const CITIES: readonly ICity[] = [
  { id: 'ATLANTA', name: 'Atlanta', x: toSvgX(0.7806), y: toSvgY(0.3669) },
  { id: 'BOSTON', name: 'Boston', x: toSvgX(0.9452), y: toSvgY(0.7936) },
  { id: 'CALGARY', name: 'Calgary', x: toSvgX(0.2347), y: toSvgY(0.8715) },
  { id: 'CHARLESTON', name: 'Charleston', x: toSvgX(0.8719), y: toSvgY(0.3564) },
  { id: 'CHICAGO', name: 'Chicago', x: toSvgX(0.6839), y: toSvgY(0.5964) },
  { id: 'DALLAS', name: 'Dallas', x: toSvgX(0.5545), y: toSvgY(0.221) },
  { id: 'DENVER', name: 'Denver', x: toSvgX(0.3903), y: toSvgY(0.4511) },
  { id: 'DULUTH', name: 'Duluth', x: toSvgX(0.5636), y: toSvgY(0.6858) },
  { id: 'EL_PASO', name: 'El Paso', x: toSvgX(0.3777), y: toSvgY(0.1854) },
  { id: 'HELENA', name: 'Helena', x: toSvgX(0.3327), y: toSvgY(0.6775) },
  { id: 'HOUSTON', name: 'Houston', x: toSvgX(0.5954), y: toSvgY(0.1629) },
  { id: 'KANSAS_CITY', name: 'Kansas City', x: toSvgX(0.5549), y: toSvgY(0.4772) },
  { id: 'LAS_VEGAS', name: 'Las Vegas', x: toSvgX(0.2075), y: toSvgY(0.3355) },
  { id: 'LITTLE_ROCK', name: 'Little Rock', x: toSvgX(0.6233), y: toSvgY(0.3444) },
  { id: 'LOS_ANGELES', name: 'Los Angeles', x: toSvgX(0.1447), y: toSvgY(0.2503) },
  { id: 'MIAMI', name: 'Miami', x: toSvgX(0.9037), y: toSvgY(0.1253) },
  { id: 'MONTREAL', name: 'Montréal', x: toSvgX(0.8754), y: toSvgY(0.8777) },
  { id: 'NASHVILLE', name: 'Nashville', x: toSvgX(0.731), y: toSvgY(0.4186) },
  { id: 'NEW_ORLEANS', name: 'New Orleans', x: toSvgX(0.686), y: toSvgY(0.1802) },
  { id: 'NEW_YORK', name: 'New York', x: toSvgX(0.8939), y: toSvgY(0.6837) },
  { id: 'OKLAHOMA_CITY', name: 'Oklahoma City', x: toSvgX(0.5354), y: toSvgY(0.3501) },
  { id: 'OMAHA', name: 'Omaha', x: toSvgX(0.5347), y: toSvgY(0.5515) },
  { id: 'PHOENIX', name: 'Phoenix', x: toSvgX(0.2616), y: toSvgY(0.2403) },
  { id: 'PITTSBURGH', name: 'Pittsburgh', x: toSvgX(0.8116), y: toSvgY(0.6179) },
  { id: 'PORTLAND', name: 'Portland', x: toSvgX(0.0823), y: toSvgY(0.6905) },
  { id: 'RALEIGH', name: 'Raleigh', x: toSvgX(0.8447), y: toSvgY(0.4521) },
  { id: 'SAINT_LOUIS', name: 'Saint Louis', x: toSvgX(0.6383), y: toSvgY(0.4746) },
  { id: 'SALT_LAKE_CITY', name: 'Salt Lake City', x: toSvgX(0.2626), y: toSvgY(0.4965) },
  { id: 'SAN_FRANCISCO', name: 'San Francisco', x: toSvgX(0.0684), y: toSvgY(0.4024) },
  { id: 'SANTA_FE', name: 'Santa Fe', x: toSvgX(0.383), y: toSvgY(0.3182) },
  { id: 'SAULT_ST_MARIE', name: 'Sault St. Marie', x: toSvgX(0.6885), y: toSvgY(0.7826) },
  { id: 'SEATTLE', name: 'Seattle', x: toSvgX(0.1036), y: toSvgY(0.7669) },
  { id: 'TORONTO', name: 'Toronto', x: toSvgX(0.7952), y: toSvgY(0.7517) },
  { id: 'VANCOUVER', name: 'Vancouver', x: toSvgX(0.1081), y: toSvgY(0.8458) },
  { id: 'WASHINGTON', name: 'Washington', x: toSvgX(0.9016), y: toSvgY(0.5509) },
  { id: 'WINNIPEG', name: 'Winnipeg', x: toSvgX(0.4534), y: toSvgY(0.8553) }
];

export const CITY_MAP: Readonly<Record<CityId, ICity>> = Object.fromEntries(
  CITIES.map(c => [c.id, c])
) as Readonly<Record<CityId, ICity>>;

type RawRouteDef = readonly [CityId, CityId, RouteLength, RouteColor];

const RAW_ROUTES: readonly RawRouteDef[] = [
  ['VANCOUVER', 'CALGARY', 3, 'GRAY'],
  ['VANCOUVER', 'SEATTLE', 1, 'GRAY'],
  ['VANCOUVER', 'SEATTLE', 1, 'GRAY'],
  ['SEATTLE', 'CALGARY', 4, 'GRAY'],
  ['SEATTLE', 'HELENA', 6, 'YELLOW'],
  ['SEATTLE', 'PORTLAND', 1, 'GRAY'],
  ['SEATTLE', 'PORTLAND', 1, 'GRAY'],
  ['PORTLAND', 'SALT_LAKE_CITY', 6, 'BLUE'],
  ['PORTLAND', 'SAN_FRANCISCO', 5, 'GREEN'],
  ['PORTLAND', 'SAN_FRANCISCO', 5, 'PURPLE'],
  ['SAN_FRANCISCO', 'SALT_LAKE_CITY', 5, 'ORANGE'],
  ['SAN_FRANCISCO', 'SALT_LAKE_CITY', 5, 'WHITE'],
  ['SAN_FRANCISCO', 'LOS_ANGELES', 3, 'YELLOW'],
  ['SAN_FRANCISCO', 'LOS_ANGELES', 3, 'PURPLE'],
  ['LOS_ANGELES', 'LAS_VEGAS', 2, 'GRAY'],
  ['LOS_ANGELES', 'PHOENIX', 3, 'GRAY'],
  ['LOS_ANGELES', 'EL_PASO', 6, 'BLACK'],
  ['CALGARY', 'WINNIPEG', 6, 'WHITE'],
  ['CALGARY', 'HELENA', 4, 'GRAY'],
  ['HELENA', 'WINNIPEG', 4, 'BLUE'],
  ['HELENA', 'SALT_LAKE_CITY', 3, 'PURPLE'],
  ['HELENA', 'DENVER', 4, 'GREEN'],
  ['HELENA', 'DULUTH', 6, 'ORANGE'],
  ['HELENA', 'OMAHA', 5, 'RED'],
  ['SALT_LAKE_CITY', 'DENVER', 3, 'RED'],
  ['SALT_LAKE_CITY', 'DENVER', 3, 'YELLOW'],
  ['LAS_VEGAS', 'SALT_LAKE_CITY', 3, 'ORANGE'],
  ['PHOENIX', 'DENVER', 5, 'WHITE'],
  ['PHOENIX', 'SANTA_FE', 3, 'GRAY'],
  ['PHOENIX', 'EL_PASO', 3, 'GRAY'],
  ['WINNIPEG', 'SAULT_ST_MARIE', 6, 'GRAY'],
  ['WINNIPEG', 'DULUTH', 4, 'BLACK'],
  ['DULUTH', 'SAULT_ST_MARIE', 3, 'GRAY'],
  ['DULUTH', 'TORONTO', 6, 'PURPLE'],
  ['DULUTH', 'CHICAGO', 3, 'RED'],
  ['DULUTH', 'OMAHA', 2, 'GRAY'],
  ['DULUTH', 'OMAHA', 2, 'GRAY'],
  ['OMAHA', 'CHICAGO', 4, 'BLUE'],
  ['OMAHA', 'KANSAS_CITY', 1, 'GRAY'],
  ['OMAHA', 'KANSAS_CITY', 1, 'GRAY'],
  ['KANSAS_CITY', 'SAINT_LOUIS', 2, 'BLUE'],
  ['KANSAS_CITY', 'SAINT_LOUIS', 2, 'PURPLE'],
  ['KANSAS_CITY', 'OKLAHOMA_CITY', 2, 'GRAY'],
  ['KANSAS_CITY', 'OKLAHOMA_CITY', 2, 'GRAY'],
  ['OKLAHOMA_CITY', 'LITTLE_ROCK', 2, 'GRAY'],
  ['OKLAHOMA_CITY', 'DALLAS', 2, 'GRAY'],
  ['OKLAHOMA_CITY', 'DALLAS', 2, 'GRAY'],
  ['DALLAS', 'LITTLE_ROCK', 2, 'GRAY'],
  ['DALLAS', 'HOUSTON', 1, 'GRAY'],
  ['DALLAS', 'HOUSTON', 1, 'GRAY'],
  ['HOUSTON', 'NEW_ORLEANS', 2, 'GRAY'],
  ['EL_PASO', 'HOUSTON', 6, 'GREEN'],
  ['EL_PASO', 'DALLAS', 4, 'RED'],
  ['EL_PASO', 'OKLAHOMA_CITY', 5, 'YELLOW'],
  ['EL_PASO', 'SANTA_FE', 2, 'GRAY'],
  ['SANTA_FE', 'OKLAHOMA_CITY', 3, 'BLUE'],
  ['OKLAHOMA_CITY', 'DENVER', 4, 'RED'],
  ['SANTA_FE', 'DENVER', 2, 'GRAY'],
  ['DENVER', 'KANSAS_CITY', 4, 'BLACK'],
  ['DENVER', 'KANSAS_CITY', 4, 'ORANGE'],
  ['DENVER', 'OMAHA', 4, 'PURPLE'],
  ['NEW_ORLEANS', 'MIAMI', 6, 'RED'],
  ['NEW_ORLEANS', 'ATLANTA', 4, 'ORANGE'],
  ['NEW_ORLEANS', 'ATLANTA', 4, 'YELLOW'],
  ['NEW_ORLEANS', 'LITTLE_ROCK', 3, 'GREEN'],
  ['LITTLE_ROCK', 'NASHVILLE', 3, 'WHITE'],
  ['LITTLE_ROCK', 'SAINT_LOUIS', 2, 'GRAY'],
  ['SAINT_LOUIS', 'NASHVILLE', 2, 'GRAY'],
  ['SAINT_LOUIS', 'PITTSBURGH', 5, 'GREEN'],
  ['SAINT_LOUIS', 'CHICAGO', 2, 'GREEN'],
  ['SAINT_LOUIS', 'CHICAGO', 2, 'WHITE'],
  ['CHICAGO', 'PITTSBURGH', 3, 'BLACK'],
  ['CHICAGO', 'PITTSBURGH', 3, 'ORANGE'],
  ['CHICAGO', 'TORONTO', 4, 'WHITE'],
  ['SAULT_ST_MARIE', 'MONTREAL', 5, 'BLACK'],
  ['TORONTO', 'MONTREAL', 3, 'GRAY'],
  ['SAULT_ST_MARIE', 'TORONTO', 2, 'GRAY'],
  ['TORONTO', 'PITTSBURGH', 2, 'GRAY'],
  ['PITTSBURGH', 'NEW_YORK', 2, 'WHITE'],
  ['PITTSBURGH', 'NEW_YORK', 2, 'GREEN'],
  ['PITTSBURGH', 'WASHINGTON', 2, 'GRAY'],
  ['PITTSBURGH', 'RALEIGH', 2, 'GRAY'],
  ['NASHVILLE', 'RALEIGH', 3, 'BLACK'],
  ['NASHVILLE', 'ATLANTA', 1, 'GRAY'],
  ['NASHVILLE', 'PITTSBURGH', 4, 'YELLOW'],
  ['ATLANTA', 'MIAMI', 5, 'BLUE'],
  ['ATLANTA', 'CHARLESTON', 2, 'GRAY'],
  ['ATLANTA', 'RALEIGH', 2, 'GRAY'],
  ['ATLANTA', 'RALEIGH', 2, 'GRAY'],
  ['CHARLESTON', 'MIAMI', 4, 'PURPLE'],
  ['RALEIGH', 'CHARLESTON', 2, 'GRAY'],
  ['RALEIGH', 'WASHINGTON', 2, 'GRAY'],
  ['RALEIGH', 'WASHINGTON', 2, 'GRAY'],
  ['WASHINGTON', 'NEW_YORK', 2, 'ORANGE'],
  ['WASHINGTON', 'NEW_YORK', 2, 'BLACK'],
  ['NEW_YORK', 'BOSTON', 2, 'YELLOW'],
  ['NEW_YORK', 'BOSTON', 2, 'RED'],
  ['NEW_YORK', 'MONTREAL', 3, 'BLUE'],
  ['BOSTON', 'MONTREAL', 2, 'GRAY'],
  ['BOSTON', 'MONTREAL', 2, 'GRAY']
];

function buildRoutes(): readonly IRoute[] {
  const pairCounts = new Map<string, number>();
  for (const [a, b] of RAW_ROUTES) {
    const key = a < b ? `${a}__${b}` : `${b}__${a}`;
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
  }

  const seenIndex = new Map<string, number>();
  const draft: Array<{
    id: string;
    cityA: CityId;
    cityB: CityId;
    length: RouteLength;
    color: RouteColor;
    pairKey: string;
    isDouble: boolean;
  }> = [];

  for (const [cityA, cityB, length, color] of RAW_ROUTES) {
    const pairKey = cityA < cityB ? `${cityA}__${cityB}` : `${cityB}__${cityA}`;
    const total = pairCounts.get(pairKey) ?? 1;
    const idx = (seenIndex.get(pairKey) ?? 0) + 1;
    seenIndex.set(pairKey, idx);
    const id = total > 1 ? `${pairKey}__${idx}` : pairKey;
    draft.push({ id, cityA, cityB, length, color, pairKey, isDouble: total > 1 });
  }

  const byPair = new Map<string, string[]>();
  for (const r of draft) {
    const list = byPair.get(r.pairKey) ?? [];
    list.push(r.id);
    byPair.set(r.pairKey, list);
  }

  return draft.map(r => {
    const siblings = byPair.get(r.pairKey) ?? [];
    const partner = r.isDouble ? siblings.find(s => s !== r.id) ?? null : null;
    return {
      id: r.id,
      cityA: r.cityA,
      cityB: r.cityB,
      length: r.length,
      color: r.color,
      doublePartnerId: partner
    };
  });
}

export const ROUTES: readonly IRoute[] = buildRoutes();

export const ROUTE_MAP: Readonly<Record<string, IRoute>> = Object.fromEntries(
  ROUTES.map(r => [r.id, r])
);

export const CITY_IDS: readonly CityId[] = CITIES.map(c => c.id);
export const ROUTE_IDS: readonly string[] = ROUTES.map(r => r.id);
