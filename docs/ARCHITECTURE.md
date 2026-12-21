# 📐 Architecture Deep-Dive

> **Audience:** Developers working on this repository. Companion docs: [README.md](../README.md) · [TESTING.md](./TESTING.md) · [FIXES.md](../FIXES.md) · [COVERAGE.md](../COVERAGE.md) · [PROJECT_TRACKER.md](../PROJECT_TRACKER.md).

---

## 1. Big Picture

The platform is a **TypeScript npm-workspaces monorepo** enforcing strict separation between pure game rules and I/O (`.agents/rules/architecture.md`):

> **Game rules live in pure, immutable, deterministic state machines. Randomness is injected via `IRandomProvider`; WebSocket, Redis, AI, and React layers sit cleanly on top.**

```
┌──────────────────────────────────────────────────────────────────────┐
│  React Web Client (packages/web-client)                              │
│  - Code-split Lobby, GameRoom, CatanRoom, ScotlandYardRoom,          │
│    NightOfTheNinjaRoom                                               │
│  - RoomChat, RoomInvite (?join=/?watch=), TurnTimer, SoundEngine     │
├──────────────────────────────────────────────────────────────────────┤
│  Fastify + WebSocket Server (packages/server) + AI (packages/ai)     │
│  - HTTP room API, public directory, short codes, WS auth & rate limit│
│  - BotController 1s sweep, AFK TurnTimer, Redis Store & PubSub       │
├──────────────────────────────────────────────────────────────────────┤
│  Pure Game Engines (engine-core, monopoly, catan, scotland-yard,     │
│                     night-of-the-ninja)                              │
│  - reduce(state, action, rng) -> { nextState, events }               │
│  - isValidAction() gate & getStateForPlayer() hidden projections     │
└──────────────────────────────────────────────────────────────────────┘
```

### Action Lifecycle
1. Client sends an action (or `CHAT` frame) over its authenticated WebSocket (`?playerId=` or `?spectatorId=` + `token=`).
2. Server WS handler checks the per-socket token bucket. Chat lines bypass the action schema and relay via `Room.broadcastChat`. Game actions are validated against `actionSchemaByGame[room.gameType]` and have `action.playerId` forced to the authenticated socket identity (except hot-seat room owners dispatching for any local seat).
3. `Room.dispatch()` runs `engine.isValidAction()`, then `engine.reduce(state, action, rng)`.
4. On failure, `ACTION_REJECTED` (`{ type, error }`) is sent back to the acting connection (or hot-seat owner).
5. On success, `Room` updates `state`, resets `turnStartedAt`, coalesces a Redis snapshot via `saveState()`, sends per-player `STATE_UPDATE` (`getStateForPlayer` projection + `timer` + `spectatorCount`) and `EVENTS` locally, and publishes to Redis Pub/Sub for remote instances.

---

## 2. Repository Layout

```text
packages/
├── engine-core/                  # Shared IGameEngine/IGameState contracts, RNG, GAME_CONFIGS
├── monopoly-engine/              # Monopoly pure rules engine (2–8 players)
├── catan-engine/                 # Catan pure rules engine (3–4 players)
├── scotland-yard-engine/         # Scotland Yard pure rules engine & 199-node graph (3–6 players)
├── night-of-the-ninja-engine/    # Night of the Ninja pure rules engine & 33-card deck (4–11 players)
├── ai/                           # Bot strategies (MonopolyBot, CatanBot, ScotlandYardBot, NightOfTheNinjaBot)
├── server/                       # Fastify + WS server, Room, RoomManager, RedisStore, PubSubManager, BotController
└── web-client/                   # React 19 + Vite 8 + Tailwind 4 frontend
ui-tests/                   # Puppeteer Chrome E2E browser scripts
scripts/                    # QA tooling: qa-mutation.mjs, qa-live-redis.mjs
docs/TESTING.md             # Testing & QA guide (layers, inventory, defects, metrics, tools)
.github/workflows/          # ci.yml (CI checks) & deploy.yml (VPS deploy)
docker-compose.yml          # redis + server + nginx client
vitest.config.mts           # Root Vitest workspace config
```

---

## 3. `engine-core` Contract

- **Branded IDs (`types.ts`):** `PlayerId` and `PropertyId` nominal brand types (`playerId()`, `propertyId()`).
- **Transitions:** `Result<IStateTransition<S, E>, string>` (`{ nextState, events }` on success, error string on failure).
- **RNG Injection:** `IRandomProvider { next(): number }` — engines never call `Math.random()`.
- **`IGameEngine<S, A, E>`:**
  - `getInitialState(playerIds, rng)` — validates player count against `GAME_CONFIGS` and returns fresh state.
  - `reduce(state, action, rng)` — pure immutable reducer.
  - `isValidAction(state, action)` — fast-fail validation gate.
  - `getStateForPlayer?(state, playerId)` — optional per-player hidden-information projection.
- **Game Configs (`gameConfig.ts`):** `monopoly` (2–8), `catan` (3–4), `scotland-yard` (3–6), `night-of-the-ninja` (4–11), with `isGameType()` runtime guard.

---

## 4. The Four Engines & AI (`@packages/ai`)

- **Monopoly (`@packages/monopoly-engine`):** Starts in `LOBBY`, moves to `IN_PROGRESS` on first valid action (`LOW-9`). Uses `bankMoney: Infinity` (unlimited bank), `BOARD_SPACES_MAP` for O(1) lookups, shallow-cloned state updates, Chance/Chest deck scrubbing in `getStateForPlayer`, `FORCE_END_TURN` (blocked during debt), and `RESTART_GAME` (`GAME_RESTARTED`).
- **Catan (`@packages/catan-engine`):** Starts in `INITIAL_PLACEMENT_1` → `INITIAL_PLACEMENT_2` → `MAIN_TURN` (with `DISCARD_PHASE` / `ROBBER_PLACEMENT` sub-phases). Lazy clone-on-mutate board (`ensureBoard()`), VP/award recomputation gated to VP-affecting actions, hidden dev-card/deck scrubbing in `getStateForPlayer`, `FORCE_END_TURN` (`MAIN_TURN` only), and `RESTART_GAME`.
- **Scotland Yard (`@packages/scotland-yard-engine`):** 199-node graph, Mr. X reveal turns `[3, 8, 13, 18, 24]`, `getStateForPlayer` scrubbing Mr. X's position to sentinel `0` on non-reveal turns, win checks for capture / 24 moves survived / all detectives stuck / Mr. X trapped (`_mrXHasValidMove`), `SKIP_TURN`, and `RESTART_GAME`.
- **Night of the Ninja (`@packages/night-of-the-ninja-engine`):** Secret Lotus/Crane/Ronin Houses, 2-pass draft (`DRAFT_PASS_1` / `DRAFT_PASS_2`), 5-step Night phases (`SPY` → `MYSTIC` → `TRICKSTER` → `BLIND_ASSASSIN` → `SHINOBI`), `REACT_WINDOW`, House reveal & Honor token scoring to 10 pts, `getStateForPlayer` masking opponent hands/Houses/tokens/private knowledge, `FORCE_TIMEOUT_STEP`, and `RESTART_GAME`.
- **AI Strategies (`@packages/ai`):** Stateless `IBotStrategy` classes (`MonopolyBot`, `CatanBot`, `ScotlandYardBot`, `NightOfTheNinjaBot`). `BotController` sweeps `roomManager.botRooms()` every 1 second (`unref()`'d), supports simultaneous `pendingPlayers` phases, validates candidate actions via `engine.isValidAction()` before `room.dispatch()`, and skips/retries safely on errors.

---

## 5. Server (`@packages/server`)

### 5.1 Environment Variables
| Env | Default | Purpose |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Server bind address. |
| `PORT` | `3000` | HTTP & WebSocket port. |
| `CORS_ORIGIN` | `http://localhost:5173,http://localhost:8080` | Comma-separated CORS origin allowlist. |
| `TURN_TIME_LIMIT_MS` | `0` (disabled) | Auto-forfeit turn limit in ms. |
| `REDIS_URL` | *(unset)* | `ioredis` URL; falls back to in-memory `Map` when unset. |

### 5.2 HTTP & WebSocket Surface (`server.ts`)
- **HTTP (`@fastify/rate-limit`: 100 req/min/IP):**
  - `POST /rooms` — Creates a room (`gameType`, `playerCount`, `hotSeat`, `bots`, `isPublic`), generates UUID `roomId` and collision-free 6-char `roomCode`, issues `p1` session token.
  - `GET /rooms?gameType=` — Returns public rooms (`RoomManager.listPublicRooms()`).
  - `POST /rooms/:roomId/join` — Resolves room by UUID or `roomCode` (`resolveRoom`), claims next non-bot unowned seat, returns `{ roomId, roomCode, playerId, gameType, sessionToken }`.
  - `POST /rooms/:roomId/spectate` — Resolves room by UUID or `roomCode`, issues in-memory `{ spectatorId, token }`.
- **WebSocket (`/rooms/:roomId/ws`):**
  - Authenticates `?playerId=` or `?spectatorId=` + `token=`, attaches 30s ping/pong heartbeat and per-socket token bucket (`20` burst, `10/s` refill), replays `CHAT_HISTORY`, and enforces spectator read-only restrictions (only `CHAT` frames accepted).

### 5.3 `Room` & `RoomManager`
- **`Room`:** Tracks `connections`, `spectatorConnections`, `sessionTokens`, `tokenIssuedAt` (cleared on `addConnection` so live tokens do not expire), `disconnectedAt`, `chatHistory` (`MAX_CHAT_HISTORY = 50` in-memory ring buffer), `recentChatIds` (Pub/Sub echo dedupe), `botSeats`, `isHotSeat`/`ownerPlayerId`, `isPublic`, `roomCode`, and `turnStartedAt`/`turnTimeLimitMs`.
- **`RoomManager`:** Caps rooms at `MAX_ROOMS = 10_000`; indexes rooms by both UUID and uppercase `roomCode`; runs 5-minute cleanup (30m idle eviction closing sockets + Redis key deletion, 5m unredeemed-token expiry, 5m disconnect auto-forfeit via `FORCE_END_TURN`/`SKIP_TURN`).

### 5.4 Wire Protocol Frames
| Frame | Direction | Payload |
| --- | --- | --- |
| `STATE_UPDATE` | Server → Client | `{ type, state, timer: { turnStartedAt, turnTimeLimitMs }, spectatorCount }` |
| `EVENTS` | Server → Client | `{ type, events }` |
| `CHAT_HISTORY` | Server → New Client | `{ type, messages }` |
| `CHAT_MESSAGE` | Server → Room | `{ type, message }` |
| `ACTION_REJECTED` | Server → Actor/Owner | `{ type, error }` |
| `ERROR` | Server → Client | `{ type, error }` |
| Game action / `CHAT` | Client → Server | Per-game Zod-validated action or `{ type: 'CHAT', text }` |

---

## 6. Persistence & Multi-Instance Pub/Sub

- **`RedisStore`:** Uses `SCAN` (`COUNT 200`) for `getKeys('room:*')` and `redisReplacer`/`redisReviver` (`__JSON_INFINITY__`, `__JSON_NAN__`) so Monopoly's `bankMoney: Infinity` round-trips cleanly.
- **Coalesced Saves & Background Rehydration:** `Room.saveState()` writes immediately on first call per tick and coalesces burst writes via `queueMicrotask`. On boot, `start()` listens immediately and runs `roomManager.initFromRedis(ENGINES)` asynchronously in batches of 50 (`Promise.allSettled`), restoring state, flags, tokens, and `roomCode` (minting codes for legacy snapshots) with cryptographic RNG.
- **`PubSubManager`:** Uses duplicated `ioredis` connections + `redisReplacer`/`redisReviver` over `ps:room:{id}`. Subscribes on first local connection (player or spectator) and unsubscribes on last close. `Room.dispatch` publishes a single combined `{ state, events, timer }` payload when events occur.

---

## 7. Web Client (`packages/web-client`)

- **Code Splitting (`App.tsx`, `vite.config.ts`):** `React.lazy` + `Suspense` splits `Lobby`, `GameRoom`, `CatanRoom`, `ScotlandYardRoom`, and `NightOfTheNinjaRoom` into per-room chunks, with `react`/`react-dom` in `vendor-react`.
- **Lobby (`Lobby.tsx`):** Polls `GET /rooms` every 5s with game-type filter pills, supports Hot-Seat vs. Online creation, dynamic `GAME_CONFIGS` player counts, tail-seat bot toggles, public-listing opt-in, manual join/spectate by ID or code, and `?join=`/`?watch=` deep-link auto-entry.
- **Rooms & Boards:** `*Room` containers own authenticated WebSockets, chat state (`RoomChat`), `TurnTimer`, `RoomInvite`, `useToasts`, `SoundEngine` (procedural Web Audio), and `RESTART_GAME` rematch flows. Presentational boards (`MonopolyBoard`, `CatanBoard`, `ScotlandYardBoard`, `NightOfTheNinjaBoard`) are memoized (`React.memo`, `StaticGraph`, batched `ResizeObserver` coordinate sweeps).

---

## 8. Containerization, Testing & CI

- **Docker (`docker-compose.yml`):** Orchestrates `redis:7-alpine` (AOF + healthcheck), `server` (`packages/server/Dockerfile` building `@packages/*` incl. `@packages/ai` and `@packages/night-of-the-ninja-engine`, running `tsx dist/server.js`), and `client` (`packages/web-client/Dockerfile` + `nginx.conf` SPA fallback).
- **Testing & CI:** Vitest workspace (`vitest.config.mts`) runs **46 baseline files / 534 tests** plus the **19-file / 260-test QA layer** (`qa-*.test.ts`/`qa-*.test.tsx`), for **65 files / 794 tests** total (all 794 passing, including the 26 `BUG-001`..`BUG-010` regression tests in 6 `qa-known-defects.test.ts` files). QA includes deterministic engine invariants and hidden-information projection matrices, HTTP/WS integration, Zod schema matrices, Redis/PubSub unit coverage, stress/fault-injection tests, RTL component tests, and 3 Puppeteer E2E suites. Tooling: `scripts/qa-mutation.mjs` (24 curated mutants, 24/24 killed) and `scripts/qa-live-redis.mjs` (ephemeral real Redis persistence/SCAN/PubSub smoke). See [TESTING.md](./TESTING.md) and [COVERAGE.md](../COVERAGE.md).
- **CI / Deployment:** `.github/workflows/ci.yml` enforces `npm run typecheck`, root + client `oxlint`, `npm test`, and server/client production builds. The full defect register, reproduction locations, stress metrics, and tooling usage are documented in [TESTING.md](./TESTING.md). `.github/workflows/deploy.yml` deploys `main` to the VPS via Docker Compose.
