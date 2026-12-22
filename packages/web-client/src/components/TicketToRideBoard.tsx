import React, { useMemo } from 'react';
import type { PlayerId } from '@packages/engine-core';
import {
  CITIES,
  CITY_MAP,
  ROUTES,
  TRAIN_COLOR_INFO,
  type CityId,
  type IRoute,
  type ITtrPlayer,
  type PlayerTrainColor
} from '@packages/ticket-to-ride-engine';

const PLAYER_HEX: Readonly<Record<PlayerTrainColor, { readonly fill: string; readonly stroke: string }>> = {
  BLUE: { fill: '#2563eb', stroke: '#93c5fd' },
  RED: { fill: '#dc2626', stroke: '#fca5a5' },
  GREEN: { fill: '#16a34a', stroke: '#86efac' },
  YELLOW: { fill: '#eab308', stroke: '#fef08a' },
  BLACK: { fill: '#1e293b', stroke: '#cbd5e1' }
};

interface Props {
  players: readonly ITtrPlayer[];
  claimedRoutes: Readonly<Record<string, PlayerId>>;
  canInteract: boolean;
  selectedRouteId: string | null;
  claimableRouteIds: ReadonlySet<string>;
  highlightedCities: ReadonlySet<CityId>;
  onSelectRoute: (route: IRoute) => void;
}

interface RouteGeometry {
  readonly route: IRoute;
  readonly segments: ReadonlyArray<{
    readonly x: number;
    readonly y: number;
    readonly angleDeg: number;
    readonly segLen: number;
  }>;
  readonly hitX1: number;
  readonly hitY1: number;
  readonly hitX2: number;
  readonly hitY2: number;
}

const ROUTE_GEOMETRIES: readonly RouteGeometry[] = (() => {
  return ROUTES.map(route => {
    const a = CITY_MAP[route.cityA];
    const b = CITY_MAP[route.cityB];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;

    // Perpendicular offset for parallel double-routes
    let offset = 0;
    if (route.doublePartnerId) {
      offset = route.id.endsWith('__1') ? -6.5 : 6.5;
    }
    const nx = -uy * offset;
    const ny = ux * offset;

    const pad = 16;
    const usable = Math.max(12, dist - pad * 2);
    const gap = 3;
    const segLen = Math.max(6, (usable - gap * (route.length - 1)) / route.length);
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

    const segments: Array<{ x: number; y: number; angleDeg: number; segLen: number }> = [];
    for (let i = 0; i < route.length; i++) {
      const centerAlong = pad + segLen / 2 + i * (segLen + gap);
      segments.push({
        x: a.x + ux * centerAlong + nx,
        y: a.y + uy * centerAlong + ny,
        angleDeg,
        segLen
      });
    }

    return {
      route,
      segments,
      hitX1: a.x + ux * pad + nx,
      hitY1: a.y + uy * pad + ny,
      hitX2: b.x - ux * pad + nx,
      hitY2: b.y - uy * pad + ny
    };
  });
})();

// Stylized North America coastline outline for visual context in 1000x660 SVG space
const CONTINENT_PATH =
  'M 65 85 L 155 62 L 460 55 L 690 95 L 895 55 L 972 135 L 925 225 L 920 355 L 885 450 L 925 585 L 880 605 L 840 495 L 710 555 L 620 565 L 555 580 L 420 560 L 340 545 L 220 515 L 115 495 L 52 395 L 55 245 Z';

export const TicketToRideBoard = React.memo(function TicketToRideBoard({
  players,
  claimedRoutes,
  canInteract,
  selectedRouteId,
  claimableRouteIds,
  highlightedCities,
  onSelectRoute
}: Props) {
  const playerColorMap = useMemo(() => {
    const map = new Map<PlayerId, PlayerTrainColor>();
    for (const p of players) {
      map.set(p.id, p.color);
    }
    return map;
  }, [players]);

  const twoOrThreePlayers = players.length <= 3;

  return (
    <div className="w-full bg-slate-950 rounded-2xl border border-slate-700/80 shadow-2xl overflow-hidden">
      <svg
        viewBox="0 0 1000 660"
        className="w-full h-auto select-none block"
        role="img"
        aria-label="Ticket to Ride North America Map"
      >
        <defs>
          <radialGradient id="ttr-bg" cx="50%" cy="45%" r="65%">
            <stop offset="0%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#0b1220" />
          </radialGradient>
        </defs>

        <rect width="1000" height="660" fill="url(#ttr-bg)" />

        {/* Subtle latitude/longitude grid */}
        <g stroke="#334155" strokeWidth="0.6" strokeOpacity="0.35">
          {[120, 240, 360, 480, 600].map(y => (
            <line key={`h-${y}`} x1="0" y1={y} x2="1000" y2={y} />
          ))}
          {[160, 320, 480, 640, 800].map(x => (
            <line key={`v-${x}`} x1={x} y1="0" x2={x} y2="660" />
          ))}
        </g>

        {/* Stylized North America continent backdrop */}
        <path
          d={CONTINENT_PATH}
          fill="#172235"
          stroke="#334155"
          strokeWidth="2"
          strokeLinejoin="round"
        />

        {/* Routes */}
        <g>
          {ROUTE_GEOMETRIES.map(({ route, segments, hitX1, hitY1, hitX2, hitY2 }) => {
            const ownerId = claimedRoutes[route.id];
            const partnerOwner = route.doublePartnerId ? claimedRoutes[route.doublePartnerId] : undefined;
            const isClosedPartner = !ownerId && Boolean(partnerOwner) && twoOrThreePlayers;
            const isSelected = selectedRouteId === route.id;
            const isClaimable = canInteract && claimableRouteIds.has(route.id);

            const cityAName = CITY_MAP[route.cityA].name;
            const cityBName = CITY_MAP[route.cityB].name;
            const routeInfo = TRAIN_COLOR_INFO[route.color];

            let segFill = routeInfo.hex;
            let segStroke = '#0f172a';
            let segOpacity = isClosedPartner ? 0.22 : ownerId ? 1 : 0.78;

            if (ownerId) {
              const pColor = playerColorMap.get(ownerId) ?? 'BLUE';
              segFill = PLAYER_HEX[pColor].fill;
              segStroke = PLAYER_HEX[pColor].stroke;
            }

            const clickable = canInteract && !ownerId && !isClosedPartner;

            return (
              <g
                key={route.id}
                role="button"
                tabIndex={clickable ? 0 : -1}
                aria-label={`${cityAName} to ${cityBName} (${route.length} ${route.color.toLowerCase()})`}
                aria-disabled={!clickable}
                onClick={() => {
                  if (clickable) onSelectRoute(route);
                }}
                onKeyDown={e => {
                  if (clickable && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    onSelectRoute(route);
                  }
                }}
                style={{ cursor: clickable ? 'pointer' : 'default' }}
              >
                {/* Invisible wider hit line for easy clicking */}
                <line
                  x1={hitX1}
                  y1={hitY1}
                  x2={hitX2}
                  y2={hitY2}
                  stroke="transparent"
                  strokeWidth="15"
                />

                {/* Highlight halo for selected or claimable routes */}
                {(isSelected || isClaimable) && (
                  <line
                    x1={hitX1}
                    y1={hitY1}
                    x2={hitX2}
                    y2={hitY2}
                    stroke={isSelected ? '#facc15' : '#34d399'}
                    strokeWidth={isSelected ? 11 : 9}
                    strokeOpacity={isSelected ? 0.75 : 0.35}
                    strokeLinecap="round"
                  />
                )}

                {segments.map((seg, idx) => (
                  <rect
                    key={idx}
                    x={-seg.segLen / 2}
                    y={ownerId ? -4.2 : -3.4}
                    width={seg.segLen}
                    height={ownerId ? 8.4 : 6.8}
                    rx={1.8}
                    fill={segFill}
                    fillOpacity={segOpacity}
                    stroke={isSelected ? '#fef08a' : segStroke}
                    strokeWidth={ownerId ? 1.5 : 1.1}
                    strokeDasharray={isClosedPartner ? '3,2' : undefined}
                    transform={`translate(${seg.x}, ${seg.y}) rotate(${seg.angleDeg})`}
                  />
                ))}
              </g>
            );
          })}
        </g>

        {/* Cities */}
        <g>
          {CITIES.map(city => {
            const isHighlighted = highlightedCities.has(city.id);
            const labelAbove = city.y < 85 || city.id === 'BOSTON' || city.id === 'DULUTH' || city.id === 'OMAHA';
            return (
              <g key={city.id} transform={`translate(${city.x}, ${city.y})`} className="pointer-events-none">
                {isHighlighted && (
                  <circle r="13" fill="none" stroke="#facc15" strokeWidth="2.5" strokeOpacity="0.9" />
                )}
                <circle
                  r={isHighlighted ? 6.5 : 5}
                  fill={isHighlighted ? '#fde047' : '#f8fafc'}
                  stroke="#0f172a"
                  strokeWidth="2"
                />
                <text
                  x={0}
                  y={labelAbove ? -10 : 15}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="700"
                  fill={isHighlighted ? '#fef08a' : '#e2e8f0'}
                  stroke="#020617"
                  strokeWidth="2.8"
                  paintOrder="stroke"
                >
                  {city.name}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
});
