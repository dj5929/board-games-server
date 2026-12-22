import type { PlayerId } from '@packages/engine-core';
import { ROUTE_MAP } from './map';
import type { CityId, IRoute } from './types';

/** Return all routes claimed by `playerId`. */
export function getPlayerRoutes(
  claimedRoutes: Readonly<Record<string, PlayerId>>,
  playerId: PlayerId
): IRoute[] {
  const routes: IRoute[] = [];
  for (const [routeId, owner] of Object.entries(claimedRoutes)) {
    if (owner === playerId) {
      const route = ROUTE_MAP[routeId];
      if (route) routes.push(route);
    }
  }
  return routes;
}

/** Check whether `cityA` and `cityB` are connected in the given route subset (BFS). */
export function areCitiesConnected(routes: readonly IRoute[], cityA: CityId, cityB: CityId): boolean {
  if (cityA === cityB) return true;
  if (routes.length === 0) return false;

  const adj = new Map<CityId, CityId[]>();
  for (const r of routes) {
    let listA = adj.get(r.cityA);
    if (!listA) {
      listA = [];
      adj.set(r.cityA, listA);
    }
    listA.push(r.cityB);

    let listB = adj.get(r.cityB);
    if (!listB) {
      listB = [];
      adj.set(r.cityB, listB);
    }
    listB.push(r.cityA);
  }

  const visited = new Set<CityId>([cityA]);
  const queue: CityId[] = [cityA];
  let head = 0;

  while (head < queue.length) {
    const curr = queue[head++]!;
    const neighbors = adj.get(curr);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (next === cityB) return true;
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

/**
 * Compute the Longest Continuous Path length (in total train cars, NOT route count)
 * for a player's claimed routes. Loops and revisiting cities are permitted,
 * provided no claimed route edge is traversed more than once.
 */
export function computeLongestContinuousPath(routes: readonly IRoute[]): number {
  if (routes.length === 0) return 0;

  interface Edge {
    readonly index: number;
    readonly to: CityId;
    readonly weight: number;
  }

  const adj = new Map<CityId, Edge[]>();
  for (let i = 0; i < routes.length; i++) {
    const r = routes[i]!;
    let listA = adj.get(r.cityA);
    if (!listA) {
      listA = [];
      adj.set(r.cityA, listA);
    }
    listA.push({ index: i, to: r.cityB, weight: r.length });

    let listB = adj.get(r.cityB);
    if (!listB) {
      listB = [];
      adj.set(r.cityB, listB);
    }
    listB.push({ index: i, to: r.cityA, weight: r.length });
  }

  const used = new Uint8Array(routes.length);
  let best = 0;

  function dfs(city: CityId, currentLen: number): void {
    if (currentLen > best) best = currentLen;
    const edges = adj.get(city);
    if (!edges) return;
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i]!;
      if (used[edge.index] === 0) {
        used[edge.index] = 1;
        dfs(edge.to, currentLen + edge.weight);
        used[edge.index] = 0;
      }
    }
  }

  for (const startCity of adj.keys()) {
    dfs(startCity, 0);
  }

  return best;
}
