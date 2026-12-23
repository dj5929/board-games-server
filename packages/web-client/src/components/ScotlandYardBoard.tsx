
import { memo, useLayoutEffect, useRef, useState } from 'react';
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch';
import type { ScotlandYardState, TransportType } from '@packages/scotland-yard-engine';
import { scotlandYardPositions, scotlandYardGraph } from '@packages/scotland-yard-engine';
import type { ScotlandYardMoveOption } from '../utils/scotlandYardMoves';

interface Props {
  state: ScotlandYardState | null;
  localPlayerIds: string[];
  hideMrX?: boolean | undefined;
  /** Legal destinations for the local active player; omitted/empty keeps the board read-only. */
  availableMoves?: readonly ScotlandYardMoveOption[];
  /** Called when the player picks a destination and transport (one click or via disambiguation). */
  onMove?: (targetNode: number, ticketType: TransportType) => void;
  /** Current player position, highlighted while picking a move. */
  originNode?: number | null;
  /** First leg destination of an in-progress double move, highlighted as the waypoint. */
  waypointNode?: number | null;
}

const TRANSPORT_TICKET_LABELS: Record<TransportType, string> = {
  taxi: 'Taxi',
  bus: 'Bus',
  underground: 'Underground',
  secret: 'Secret',
};

const VIEWPORT_WIDTH = 1600;
const VIEWPORT_HEIGHT = 1200;

function MrXShadow() {
  return (
    <g transform="translate(80, 1120)" style={{ opacity: 0.85 }}>
      <circle r="10" fill="#000000" stroke="#ffffff" strokeWidth="2" strokeDasharray="4 2" />
      <text x="18" y="4" fill="#cbd5e1" fontSize="18" fontWeight="bold" pointerEvents="none">
        Mr. X is on the move...
      </text>
    </g>
  );
}

const STATIC_EDGE_PATHS = (() => {
  const taxi: string[] = [];
  const bus: string[] = [];
  const underground: string[] = [];
  const secret: string[] = [];

  for (const [sourceId, node] of Object.entries(scotlandYardGraph)) {
    const s = Number(sourceId);
    const sPos = scotlandYardPositions[s];
    if (!sPos) continue;
    const appendEdges = (targets: readonly number[], bucket: string[]) => {
      for (const target of targets) {
        const tPos = scotlandYardPositions[target];
        if (!tPos || target < s) continue;
        bucket.push(`M${sPos.x},${sPos.y}L${tPos.x},${tPos.y}`);
      }
    };
    appendEdges(node.taxi, taxi);
    appendEdges(node.bus, bus);
    appendEdges(node.underground, underground);
    appendEdges(node.secret, secret);
  }

  return {
    taxi: taxi.join(''),
    bus: bus.join(''),
    underground: underground.join(''),
    secret: secret.join(''),
  };
})();

const StaticGraph = memo(function StaticGraph() {
  return (
    <>
      <path d={STATIC_EDGE_PATHS.taxi} fill="none" stroke="#eab308" strokeWidth="4" opacity="0.6" />
      <path d={STATIC_EDGE_PATHS.bus} fill="none" stroke="#14b8a6" strokeWidth="6" opacity="0.6" />
      <path d={STATIC_EDGE_PATHS.underground} fill="none" stroke="#ef4444" strokeWidth="8" opacity="0.6" />
      <path d={STATIC_EDGE_PATHS.secret} fill="none" stroke="#f8fafc" strokeWidth="4" strokeDasharray="8,8" opacity="0.6" />

      {Object.entries(scotlandYardPositions).map(([id, pos]) => {
        const nodeId = Number(id);
        return (
          <g key={`node-${nodeId}`} transform={`translate(${pos.x}, ${pos.y})`}>
            <circle r="14" fill="#1e293b" stroke="#64748b" strokeWidth="2" />
            <text y="5" textAnchor="middle" fill="#f8fafc" fontSize="14" fontFamily="sans-serif" fontWeight="bold" pointerEvents="none">
              {nodeId}
            </text>
          </g>
        );
      })}
    </>
  );
});

const PlayerTokens = memo(function PlayerTokens({ state, localPlayerIds, hideMrX }: { state: ScotlandYardState; localPlayerIds: string[]; hideMrX?: boolean | undefined }) {
  return (
    <>
      {state.players.map(player => {
        const isMrX = player.role === 'MR_X';
        const isRevealed = state.mrXRevealedTurns.includes(state.mrXLog.length);
        const isMrXActiveTurn = state.activePlayerId === player.id;

        let showToken = true;

        if (isMrX) {
          const isLocal = localPlayerIds.includes(player.id);
          const isHotSeat = localPlayerIds.length > 1;

          if (hideMrX) {
            showToken = false;
          } else if (isHotSeat) {
            showToken = isRevealed || isMrXActiveTurn || state.status === 'FINISHED';
          } else if (!isLocal) {
            showToken = isRevealed || state.status === 'FINISHED';
          }
        }

        if (!showToken) return <MrXShadow key={`shadow-${player.id}`} />;

        const pos = scotlandYardPositions[player.position];
        if (!pos) return null;

        const isActive = player.id === state.activePlayerId;
        const color = isMrX ? '#000000' : (player.id.charCodeAt(0) % 2 === 0 ? '#3b82f6' : '#ec4899');

        return (
          <g key={`player-${player.id}`} transform={`translate(${pos.x}, ${pos.y})`} style={{ transition: 'transform 0.5s ease-in-out' }}>
            {isActive && (
              <circle r="24" fill="transparent" stroke="#fbbf24" strokeWidth="4" className="animate-spin-slow" strokeDasharray="10 5" />
            )}
            <circle r="10" fill={color} stroke="#ffffff" strokeWidth="2" />
            {isMrX && <text y="4" textAnchor="middle" fill="white" fontSize="12" fontWeight="bold" pointerEvents="none">X</text>}
          </g>
        )
      })}
    </>
  );
});

export const ScotlandYardBoard = memo(function ScotlandYardBoard({
  state,
  localPlayerIds,
  hideMrX,
  availableMoves = [],
  onMove,
  originNode = null,
  waypointNode = null,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [fitScale, setFitScale] = useState(0.5);
  const [ready, setReady] = useState(false);
  const [disambiguation, setDisambiguation] = useState<ScotlandYardMoveOption | null>(null);

  // Identity check against the current option list drops stale pickers when
  // the server state invalidates the target without an extra effect render.
  const activeDisambiguation =
    disambiguation !== null && availableMoves.includes(disambiguation)
      ? disambiguation
      : null;

  const handleTargetClick = (option: ScotlandYardMoveOption) => {
    if (!onMove) return;
    if (option.ticketTypes.length === 1) {
      onMove(option.targetNode, option.ticketTypes[0]!);
      return;
    }
    setDisambiguation(option);
  };

  const handleChooseTransport = (targetNode: number, ticketType: TransportType) => {
    onMove?.(targetNode, ticketType);
    setDisambiguation(null);
  };

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateFit = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const scale = Math.min(rect.width / VIEWPORT_WIDTH, rect.height / VIEWPORT_HEIGHT);
        const capped = Math.max(0.1, Math.min(scale, 1.2));
        setFitScale(capped);
        setReady(true);
      }
    };

    updateFit();
    const ro = new ResizeObserver(updateFit);
    ro.observe(el);
    window.addEventListener('resize', updateFit);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateFit);
    };
  }, []);

  return (
    <div ref={containerRef} className="w-full h-full bg-gray-900 rounded-2xl overflow-hidden border border-gray-700 shadow-2xl relative">
      {ready && (
      <TransformWrapper
        initialScale={fitScale}
        initialPositionX={0}
        initialPositionY={0}
        minScale={0.1}
        maxScale={3}
        centerOnInit
        limitToBounds={false}
        wheel={{ step: 0.005 }}
        pinch={{ step: 0.005 }}
      >
        {({ zoomIn, zoomOut, resetTransform }) => (
          <>
            <div className="absolute top-4 left-4 z-10 flex gap-2">
              <button className="bg-gray-800 text-white p-2 rounded shadow hover:bg-gray-700 border border-gray-600" onClick={() => zoomIn()}>+</button>
              <button className="bg-gray-800 text-white p-2 rounded shadow hover:bg-gray-700 border border-gray-600" onClick={() => zoomOut()}>-</button>
              <button className="bg-gray-800 text-white p-2 rounded shadow hover:bg-gray-700 border border-gray-600" onClick={() => resetTransform()}>Reset</button>
            </div>
            
            <TransformComponent wrapperClass="w-full h-full cursor-grab active:cursor-grabbing">
              <svg 
                viewBox={`0 0 ${VIEWPORT_WIDTH} ${VIEWPORT_HEIGHT}`} 
                style={{ width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT, backgroundColor: '#0f172a' }}
              >
                <StaticGraph />
                {state && <PlayerTokens state={state} localPlayerIds={localPlayerIds} hideMrX={hideMrX} />}
                {originNode !== null && scotlandYardPositions[originNode] && (
                  <g transform={`translate(${scotlandYardPositions[originNode]!.x}, ${scotlandYardPositions[originNode]!.y})`} pointerEvents="none">
                    <circle r="19" fill="none" stroke="#38bdf8" strokeWidth="3" strokeDasharray="4 4" />
                  </g>
                )}
                {waypointNode !== null && scotlandYardPositions[waypointNode] && (
                  <g transform={`translate(${scotlandYardPositions[waypointNode]!.x}, ${scotlandYardPositions[waypointNode]!.y})`} pointerEvents="none">
                    <circle r="23" fill="none" stroke="#a855f7" strokeWidth="4" strokeDasharray="7 4" />
                  </g>
                )}
                {onMove &&
                  availableMoves.map(option => {
                    const pos = scotlandYardPositions[option.targetNode];
                    if (!pos) return null;
                    const isDisambiguating = activeDisambiguation?.targetNode === option.targetNode;
                    const ticketText = option.ticketTypes
                      .map(t => TRANSPORT_TICKET_LABELS[t])
                      .join(', ');
                    const activate = () => handleTargetClick(option);
                    return (
                      <g
                        key={`move-target-${option.targetNode}`}
                        transform={`translate(${pos.x}, ${pos.y})`}
                        role="button"
                        tabIndex={0}
                        aria-label={`Move to station ${option.targetNode} by ${ticketText}`}
                        className="cursor-pointer focus:outline-none"
                        onClick={activate}
                        onKeyDown={e => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            activate();
                          }
                        }}
                      >
                        <circle r="22" fill="transparent" />
                        <circle
                          r="18"
                          fill="none"
                          stroke={isDisambiguating ? '#fbbf24' : '#22c55e'}
                          strokeWidth="4"
                          strokeDasharray="6 3"
                          pointerEvents="none"
                        />
                      </g>
                    );
                  })}
              </svg>
            </TransformComponent>
            {activeDisambiguation && onMove && (
              <div
                role="dialog"
                aria-label={`Choose transport to station ${activeDisambiguation.targetNode}`}
                className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 bg-gray-900/95 backdrop-blur border border-emerald-500/60 rounded-xl p-3 shadow-2xl flex flex-col gap-2 min-w-[260px]"
              >
                <div className="text-xs font-bold uppercase tracking-wider text-gray-300">
                  Station {activeDisambiguation.targetNode}: choose transport
                </div>
                <div className="flex flex-wrap gap-2">
                  {activeDisambiguation.ticketTypes.map(ticketType => (
                    <button
                      key={ticketType}
                      type="button"
                      onClick={() =>
                        handleChooseTransport(activeDisambiguation.targetNode, ticketType)
                      }
                      aria-label={`Move to station ${activeDisambiguation.targetNode} by ${ticketType}`}
                      className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-bold"
                    >
                      {TRANSPORT_TICKET_LABELS[ticketType]}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setDisambiguation(null)}
                    className="px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-200 text-sm"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </TransformWrapper>
      )}
    </div>
  );
});
