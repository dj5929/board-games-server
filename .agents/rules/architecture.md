# Architectural Rules & System Boundaries

Canonical architectural rules for the monorepo. Rules 1–5 are the core **Golden Rules** (referenced by code comments and docs across the repo); Rules 6–13 govern package boundaries, server authority, hidden information, AI, persistence, wire protocol, and client separation; Rules 14–28 cover reliability, concurrency, operations, engine integrity, and error/reconnect contracts. For concrete per-game implementations and server internals, see [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md).

> **Status tags:** Unmarked rules and *(Enforced today)* reflect current code. *(Target)* marks accepted architectural contracts not yet fully implemented in source code—apply them when adding new features or refactoring the affected area, and do **not** assume they already exist without checking.

---

## 1. Golden Rules (Rules 1–5)

- **Rule 1: The Core is Pure.** Game engines (`@packages/*-engine` and `@packages/engine-core`) must **never** import networking, database, filesystem, timer, or UI libraries. Each engine is a purely deterministic state machine: `(currentState, playerAction, rng) => Result<{ nextState, events }, string>`. No `Date.now()`, `process.env`, `console.*`, or I/O inside engine logic.
- **Rule 2: Modular Game Interface.** Every board game implements `IGameEngine` (`getInitialState`, `reduce`, `isValidAction`, and optional `getStateForPlayer` / `hasSharedProjection`). The WebSocket server routes standard actions without embedding game rules; cross-game phase/timeout routing lives exclusively in `packages/server/src/gameAdapters.ts`.
- **Rule 3: Immutability.** Never mutate the input `state` or `action` objects in place. Return a fresh state via shallow/structural-sharing clones (e.g., Monopoly shallow cloning, Catan lazy `ensureBoard()`) or `structuredClone`, and enforce compile-time immutability with TypeScript `readonly` modifiers. Validate read-only turn/legality guards *before* cloning.
- **Rule 4: Invert Randomness.** Dice rolls, card shuffles (prefer `shuffleArray` from `@packages/engine-core`), tie-breakers, and ID generation inside engines must use the injected `IRandomProvider` (`rng`), never `Math.random()` or `crypto.randomBytes()`, so every game transition is deterministically testable.
- **Rule 5: Documentation First for New Games.** When starting any new game, add its official rules skill (`.agents/skills/<game>-engine/SKILL.md`), add its planned phases in [PROJECT_TRACKER.md](../../PROJECT_TRACKER.md), and register it in [README.md](../../README.md#repository-structure) and [AGENTS.md](../../AGENTS.md) **before** beginning engine, AI, server, or UI stages.

---

## 2. Package Dependency Graph (Strict DAG)

Imports may **only** flow downward along this DAG. Upward, circular, and lateral engine-to-engine imports are forbidden.

| Layer / Package | May Depend On | Must Never Depend On |
| --- | --- | --- |
| `@packages/engine-core` | *(none)* | Any game engine, `@packages/ai`, `@packages/server`, `web-client`, I/O libs |
| `@packages/*-engine` | `@packages/engine-core` | Other `@packages/*-engine`, `@packages/ai`, `@packages/server`, `web-client`, I/O libs |
| `@packages/ai` | `@packages/engine-core`, `@packages/*-engine` | `@packages/server`, `web-client`, networking, DB, LLM/external APIs |
| `@packages/server` | `@packages/engine-core`, `@packages/*-engine`, `@packages/ai`, server deps (`fastify`, `ioredis`, `zod`, etc.) | `web-client`, browser/DOM APIs |
| `packages/web-client` | `@packages/engine-core`, `@packages/*-engine` (types, `GAME_CONFIGS`, static board data), browser/React deps | `@packages/ai`, `@packages/server`, `fastify`, `ioredis`, `node:*` built-ins |

> **Client contract rule:** Import shared types, `GAME_CONFIGS`, `isGameType`, and static board/card definitions from `@packages/engine-core` or `@packages/*-engine`—never duplicate game constants or rules in `packages/web-client`.

---

## 3. Server Authority, Hidden Info & AI (Rules 6–9)

- **Rule 6: Hidden-Information Projection Contract.**
  - Any game with hidden information (secret decks, opponent hands, hidden roles, private knowledge, unrevealed positions) **must** implement `getStateForPlayer(state, playerId)` and scrub all secret fields without mutating authoritative state.
  - Set `readonly hasSharedProjection = true` **only** when `getStateForPlayer` returns an identical projection for every `playerId` (e.g., masking shared decks only); otherwise the server must serialize per recipient.
  - Spectators always receive the `__spectator__` (`SPECTATOR_PLAYER_ID`) projection—never privileged player state.
  - Hot-seat owners only see the seat selected via `hotSeatViewerId` (guarded by privacy handoff curtains for hidden-info games).
  - **Post-game reveal policy:** once `state.status === 'FINISHED'`, `getStateForPlayer` reveals player-held hidden information (hands, reserved cards, tickets, roles, case files, resources/development cards) and hidden positions for post-game review. Shuffle-order deck contents may remain redacted or empty at `FINISHED` because they no longer affect the finished match. Current behavior: Catan, Cluedo, Night of the Ninja, Scotland Yard, and Splendor return the full finished state; Ticket to Ride reveals hands/tickets but returns empty train/destination decks; Monopoly masks chance/chest deck order under all statuses (it has no player-held hidden state).
  - Never leak hidden data through emitted `EVENTS`, `ACTION_REJECTED` error strings, `CHAT_MESSAGE`, or logs.
- **Rule 7: Single Dispatch Pipeline & Server Authority.**
  - Every mutating game action—online human WS, hot-seat local seat, AI bot, turn timer, and disconnect forfeit—**must** execute through `Room.dispatch()`, which runs `engine.isValidAction()` followed by `engine.reduce()`.
  - Validate every inbound game action against `actionSchemaByGame[room.gameType]` (`packages/server/src/schemas.ts`) and pin `action.playerId` to the authenticated socket identity (except hot-seat room owners dispatching for local seats).
  - Never trust client-supplied `gameType`, state snapshots, turn ownership, or RNG seeds.
  - Restrict spectators strictly to `CHAT` frames.
- **Rule 8: Centralized Cross-Game Routing (`gameAdapters.ts`).**
  - Server-side inspection of game-specific fields (`phase`, `turnPhase`, `pendingPlayers`, `pendingDiscards`, `activeResponderId`, `activeTrade`, `currentPlayerIndex`) and selection of forced timeout actions (`FORCE_END_TURN`, `FORCE_SUBPHASE_STEP`, `FORCE_TIMEOUT_STEP`, `SKIP_TURN`) live **solely** in `packages/server/src/gameAdapters.ts`—shared by `Room.checkTurnTimeout`, `RoomManager` disconnect forfeit, and `BotController`.
  - Do not scatter `if (gameType === '...')` rule switches across `server.ts`, `Room.ts`, or `RoomManager.ts`.
- **Rule 9: Stateless, Deterministic AI Strategies (`@packages/ai`).**
  - Every game ships a bot implementing `IBotStrategy` (`decide(state, playerId, engine) => TAction`), registered in `server.ts`.
  - Strategies must be **stateless** across rooms and ticks (derive decisions purely from the passed `state`), read-only against `state` (may call `engine.reduce` to simulate), and free of I/O, timers, network calls, or external/LLM APIs.
  - `BotController` must re-validate every returned action with `engine.isValidAction()` before `Room.dispatch()`, isolate `strategy.decide()` errors per room, and drive ticks via an `unref()`'d sweep (`1s`) plus debounced event-driven wakeups (`250ms`).

---

## 4. Persistence, Pub/Sub & Connection Lifecycle (Rules 10–11)

- **Rule 10: Redis-Safe Serialization & Multi-Instance Safety.**
  - All game state persisted via `RedisStore` or broadcast via `PubSubManager` must round-trip cleanly through `JSON.stringify`/`JSON.parse` with `redisReplacer`/`redisReviver`. Do not store functions, class instances, symbols, circular references, `Map`, or `Set` in game state (use plain objects/readonly arrays). Rely on `Infinity`/`-Infinity`/`NaN` only where `redisReplacer`/`redisReviver` already handles them.
  - Never use blocking Redis `KEYS`; enumerate keys incrementally via `SCAN` (`COUNT 200`).
  - Keep `Room.saveState()` coalesced (immediate first write + `queueMicrotask` flush for bursts); skip write-back during Redis rehydration.
  - Keep `chatHistory` **in-memory only** (never written to Redis snapshots) and deduplicate same-instance Pub/Sub echoes via `recentChatIds`.
  - `PubSubManager` subscribes on a room's first local connection (player or spectator) and unsubscribes on its last close.
- **Rule 11: Resilient Connection & Room Lifecycle.**
  - `removeConnection` and `removeSpectatorConnection` must verify socket identity before deleting a slot so a delayed close event from a superseded socket never evicts its replacement.
  - Wrap all per-socket sends in `safeSend()` so one broken socket cannot abort a room broadcast.
  - Call `.unref()` on all server `setInterval`/`setTimeout` handles (room turn timers, cleanup sweeps, `BotController` sweep/wakeups) so processes and test runners exit cleanly.
  - Spectators do **not** extend room `lastActivity` TTL and are not persisted to Redis.
  - Enforce bounded resources: `MAX_ROOMS = 10_000`, `MAX_CHAT_LENGTH = 500`, `MAX_CHAT_HISTORY = 50`, `30 min` idle TTL, and `5 min` cleanup/token-expiry/disconnect-forfeit sweeps.
  - The in-memory `Map` fallback in `RedisStore` is strictly for local dev and automated tests; production runs AOF-backed Redis.

---

## 5. Wire Protocol & Web Client Boundaries (Rules 12–13)

- **Rule 12: Wire Protocol Stability.**
  - Preserve the existing two-frame broadcast contract (`STATE_UPDATE` followed by `EVENTS`) and frame shapes (`STATE_UPDATE` carries `{ type, state, timer: { turnStartedAt, turnTimeLimitMs }, spectatorCount }`; alongside `EVENTS`, `CHAT_HISTORY`, `CHAT_MESSAGE`, `ACTION_REJECTED`, `ERROR`, inbound `CHAT`, and `HOTSEAT_VIEWER`).
  - Additive, backward-compatible fields are allowed without a protocol bump: `code` on `ACTION_REJECTED`/`ERROR`, `stateVersion` on `STATE_UPDATE`, and optional `expectedVersion`/`clientSeq` on inbound dispatch envelopes (Rules 15, 25). Never remove or rename existing fields.
  - Any breaking wire change (e.g., merging `STATE_UPDATE` + `EVENTS`) must be introduced behind a versioned protocol-never silently changed in place.
- **Rule 13: Zero Game Logic & Room/Board Split in `packages/web-client`.**
  - The client renders strictly from the server-projected `IGameState` and dispatches Zod-compatible actions over WebSocket. Never compute legal moves, dice/RNG outcomes, win conditions, scoring, or hidden-info filtering in React components.
  - Split containers from presentation: `*Room.tsx` owns WebSocket lifecycle, timers, chat, toasts, SFX, invites, and `RESTART_GAME` rematch overlays; `*Board.tsx` is memoized (`React.memo`) and receives data/callbacks via props or `children` (see [packages/web-client/AGENTS.md](../../packages/web-client/AGENTS.md)). Shared chrome/lifecycle helpers (`useGameRoom`, `<RoomShell>`) centralize WebSocket reconnect, chat, toasts, and event-log presentation while every `*Room.tsx` keeps its game-specific layout, hot-seat handoff, and turn controls.
  - Isolate `react-zoom-pan-pinch` transform layers from rapidly updating HUD overlays, and keep static SVG/board geometry separate from dynamic tokens/highlights (see [boardgame-web-client](../skills/boardgame-web-client/SKILL.md#3-web-client-svg-boards--react-zoom-pan-pinch-performance)).
  - Lazy-load every room chunk in `App.tsx`, persist active credentials in `sessionStorage` (`bgs_active_session`) until `Leave` (`?join=`/`?watch=` deep links win), and guard `useEffect` WebSocket hooks with an `isActive` flag against React Strict Mode double-mounts.

---

## 6. Reliability, Concurrency & Operations (Rules 14–21)

- **Rule 14: Non-Re-Entrant, Synchronous Dispatch Atomicity.** *(Enforced today.)*
  - `Room.dispatch()` executes `engine.isValidAction()` → `engine.reduce()` → state swap synchronously with **no `await`** inside the critical section.
  - Never allow timeout callbacks, Pub/Sub handlers, or bot listeners to re-enter `dispatch()` mid-transition; `Room.dispatch()` guards re-entrancy with a synchronous queue so nested dispatches run only after the current transition commits.
- **Rule 15: Monotonic `stateVersion` & Stale-Action Rejection.** *(Enforced today.)*
  - Maintain a monotonic `stateVersion` per room incremented on every accepted transition and sent in `STATE_UPDATE` (and Pub/Sub state broadcasts). A fresh room starts at version `0`.
  - Support optional `expectedVersion` / `clientSeq` on inbound actions so duplicate or stale clicks (e.g., double-clicking `END_TURN` or acting after a turn timeout) are rejected idempotently with `ACTION_REJECTED` code `STALE_VERSION` instead of mutating the wrong turn.
- **Rule 16: Snapshot `schemaVersion` & Safe Rehydration Fallback.** *(Enforced today.)*
  - Stamp persisted Redis room snapshots with a `schemaVersion` (global or per game; currently `ROOM_SNAPSHOT_SCHEMA_VERSION = 1`).
  - On `initFromRedis`, run an explicit migration (`migrateRoomSnapshot`: legacy unversioned/`0` snapshots are upgraded and re-persisted) or cleanly discard incompatible snapshots (deleting the Redis key) instead of rehydrating mismatched state shapes across rolling VPS deploys (`deploy.yml`).
- **Rule 17: Graceful Shutdown & Flush Contract.** *(Enforced today.)*
  - Handle `SIGTERM` and `SIGINT` in `server.ts`: stop accepting new HTTP/WS traffic, stop `BotController`, cleanup, and turn timers, flush pending `queueMicrotask` `saveState()` writes to Redis (`Room.flushState()` via `RoomManager.destroy()`), close sockets cleanly, and disconnect Redis before exit.
- **Rule 18: Container Health & Readiness Endpoints.** *(Enforced today.)*
  - Expose lightweight `/healthz` (liveness: returns `200` when the event loop is responsive) and `/readyz` (readiness: verifies Redis `PING` when `REDIS_URL` is configured; returns `503` when unreachable) for Docker Compose healthchecks and external reverse proxies. Both probes are exempt from HTTP rate limiting.
- **Rule 19: Single-Writer / Multi-Instance Concurrency Contract.** *(Enforced today by the single-instance Compose topology.)*
  - Current deployment (`docker-compose.yml`) runs exactly **one** `server` container, so each room has one in-process writer and single-writer semantics hold. `PubSubManager` only fans out state/events to read-side subscribers; it does not provide distributed locking.
  - Because `Room.dispatch()` runs in-process without distributed locking, scaling to **more than one** `server` instance **requires** routing all writes for a given room to a single active writer (sticky sessions / room-affinity proxy) **or** adding a Redis CAS/version-check or distributed ownership lease first. The repo does not ship either today, so multi-instance deployment is explicitly deferred (tracked in [PROJECT_TRACKER.md](../../PROJECT_TRACKER.md)).
- **Rule 20: Startup Fail-Fast vs. Graceful Degradation.** *(Enforced today.)*
  - **Fail fast:** Port/bind errors and invalid required configuration abort boot (`process.exit(1)`). When `NODE_ENV=production` and `REDIS_URL` is configured, `start()` fails boot if Redis is unreachable after bounded retries (`waitForRedisReady()`: 5 attempts, 1s delay, 2s timeout per ping).
  - **Degrade cleanly:** Unset `REDIS_URL` in dev/tests falls back to in-memory `Map`; a single corrupt/incompatible Redis snapshot during `initFromRedis` is logged and skipped without crashing the process.
- **Rule 21: Inbound WebSocket Hardening (`maxPayload` & `Origin` Check).** *(Enforced today.)*
  - Configure an explicit `maxPayload` byte cap on `@fastify/websocket` (`WS_MAX_PAYLOAD_BYTES = 64 KB`) to block oversized frame abuse (oversized frames close with `1009`).
  - Validate the WebSocket upgrade `Origin` header against `CORS_ORIGIN` (since browsers bypass CORS preflight on WS upgrades), aligned with the best-effort hardening posture in [mission-and-tech.md](./mission-and-tech.md). Non-browser clients that omit `Origin` are allowed; a present `Origin` must be in the allowlist (or allowlist is `*`), otherwise the upgrade is rejected with `403`.

---

## 7. Engine Integrity, Events & Error Contracts (Rules 22–28)

- **Rule 22: Non-Softlock & Conservation-Law Engine Invariants.** *(Verified in QA suites; mandatory for all new engines.)*
  - **Conservation laws:** Finite pools (money, cards, tokens, houses, hotels, trains, pieces) must never silently duplicate or vanish across valid transitions.
  - **Zero non-terminal softlocks:** Every `IN_PROGRESS` state must provide either at least one legal player action or a valid adapter-routed timeout/skip step so a room can never wedge permanently.
- **Rule 23: Semantic-Only Events (No Presentation Text in Engines).**
  - `IGameEvent` payloads carry structured domain facts only (IDs, amounts, tile/card IDs, flags)—never localized display prose, emojis, CSS classes, or sound names. Presentation formatting, toasts, and SFX live solely in `packages/web-client`.
- **Rule 24: Bounded State Footprint.**
  - Keep `IGameState` bounded in serialized JSON size—never accumulate unbounded action logs or event histories inside authoritative room state (protects Redis snapshots and per-recipient WebSocket broadcasts).
- **Rule 25: Machine-Readable Error Codes.** *(Enforced today.)*
  - Pair human-readable `error` strings in `ACTION_REJECTED` and `ERROR` frames with a stable union/enum `code` (`packages/server/src/errorCodes.ts`: `INVALID_ACTION`, `NOT_YOUR_TURN`, `INVALID_SCHEMA`, `RATE_LIMITED`, `STALE_VERSION`, `ROOM_FULL`, etc.) so clients never rely on brittle string matching. Retain the `error` prose for backward compatibility.
- **Rule 26: Ephemeral Deterministic Crash/Repro Ring Buffer.** *(Enforced today.)*
  - Leverage pure `reduce(state, action, rng)` by retaining a bounded in-memory ring buffer of `{ initialSeed, lastNActions }` per room (`MAX_REPRO_ACTIONS = 50`, `initialSeed` seeded per room, `Room.getReproInfo()`) and optionally persisting `initialSeed`/`stateVersion`/`reproActions` in snapshots to reproduce rare rules bugs without introducing a relational match-history DB.
- **Rule 27: Client Reconnect = Full Authoritative Resync.** *(Enforced today.)*
  - On reconnect, the client discards transient local action locks and replaces its view wholesale with the server's fresh `STATE_UPDATE`-never attempting to diff, merge, or replay local state over authoritative server state. `useGameRoom` auto-reconnects unexpected drops with bounded exponential backoff (5 attempts, 500ms base, 8s cap) behind a non-destructive `"Reconnecting..."` banner, resets local locks via `onReconnect`, clears credentials on `1008`, and never retries intentional `1000`/`1001` closes.
- **Rule 28: Engine Public Surface Boundary (Barrel Discipline).** *(Enforced today.)*
  - Consumers (`@packages/ai`, `@packages/server`, `packages/web-client`) may import **only** from a package's public entry point (e.g., `@packages/<game>-engine`), never deep-importing internal files (`@packages/<game>-engine/src/...`).

---

## 8. Intentionally Skipped Patterns (Out of Scope)

Do **not** introduce the following patterns unless the mission/non-goals in [mission-and-tech.md](./mission-and-tech.md) are explicitly revised:

- **Client-side optimistic prediction / rollback networking:** Unnecessary complexity for turn-based board games with hidden information and server-side RNG.
- **Full Event Sourcing / CQRS / relational match-history DB:** Violates the ephemeral-rooms / Redis-only non-goal.
- **Third-party state-sync or FSM frameworks (Colyseus, Yjs, CRDTs, XState):** Redundant on top of pure `reduce()` + `Room.dispatch()`.
- **Microservices, message brokers (Kafka/RabbitMQ), or Kubernetes:** Violates the low-ops single-VPS Docker Compose posture.

---

## 9. New-Game End-to-End Integration Checklist

When adding a new game (`<game>`), wire every point below (follow Rule 5 **before** step 2):

1. **Docs first (Rule 5):** `.agents/skills/<game>-engine/SKILL.md`, [PROJECT_TRACKER.md](../../PROJECT_TRACKER.md), [README.md](../../README.md#repository-structure), and [AGENTS.md](../../AGENTS.md).
2. **Engine core:** Add `<game>` to `GameType` and `GAME_CONFIGS` in `packages/engine-core/src/gameConfig.ts`.
3. **Engine package:** Create `packages/<game>-engine/` (zero runtime deps beyond `@packages/engine-core`) implementing `IGameEngine`, `getStateForPlayer` (if hidden info) + `hasSharedProjection` (if shared), `RESTART_GAME`, and its timeout/skip action.
4. **AI package:** Add `<Game>Bot` implementing `IBotStrategy`, export it from `packages/ai/src/index.ts`, and add workspace dep in `packages/ai/package.json`.
5. **Server & Docker:** Add Zod schema to `actionSchemaByGame` (`packages/server/src/schemas.ts`), register engine in `ENGINES` and bot in `botController` (`packages/server/src/server.ts`), add phase/timeout/bot routing in `packages/server/src/gameAdapters.ts`, add workspace dep in `packages/server/package.json`, and add `COPY` entries in `packages/server/Dockerfile` and `packages/web-client/Dockerfile`.
6. **Web client:** Add lazy-loaded `*Room.tsx` and memoized `*Board.tsx` (with hot-seat privacy curtain if hidden info), wire routes/selection in `App.tsx` and `Lobby.tsx`, and add workspace dep in `packages/web-client/package.json`.
7. **Lint & QA gates:** Add `<game>-engine` to root `lint` script in `package.json`, write TDD + QA suites (seeded determinism, deep-freeze immutability, hidden-info projection matrix, Redis round-trip), add E2E coverage in `ui-tests/`, and complete the [Pre-Completion Verification Checklist](./testing.md#pre-completion-verification-checklist).
