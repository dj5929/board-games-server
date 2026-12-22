# Codebase Fixes & Audit Log

Single source of truth for resolved QA-tracked defects (`BUG-001`–`BUG-011`), security/systems audit findings, and hardening fixes across the platform. See [docs/TESTING.md §3](docs/TESTING.md#3-qa-suite-inventory) for the regression test files and [.agents/rules/testing.md](.agents/rules/testing.md) for the known-defect policy.

---

## QA Defect Register (`BUG-001`–`BUG-011`, All Fixed)

| ID | Severity | Area | Fix | Regression Tests |
| --- | --- | --- | --- | ---: |
| **BUG-001** | Medium | `engine-core` / `server.ts` | `isGameType()` and `ENGINES` lookup use `Object.prototype.hasOwnProperty.call`; prototype keys return `false` / `400`. | 5 engine-core + 3 server |
| **BUG-002** | Medium | `MonopolyEngine` | `isValidAction` checks `space.type === 'PROPERTY'`, `colorGroup`, and `housePrice` for `BUY_HOUSE`/`SELL_HOUSE`. | 2 |
| **BUG-003** | Low | `NightOfTheNinjaEngine` | Added `default: return false;` in `isValidAction` for unknown action types. | 3 |
| **BUG-004** | Medium | `CatanEngine` | Added own-property `getOwn` helper for board/graph vertex and edge lookups so prototype keys return failed `Result`. | 6 |
| **BUG-005** | Low | `NightOfTheNinjaEngine` | Added non-null object guard on `action.payload` in `resolveCardActionValid` before reading `subType`. | 1 |
| **BUG-006** | High | `Room.ts` / `server.ts` | Identity-checked `removeConnection`/`removeSpectatorConnection` prevent stale closes from evicting replacement sockets. | 1 |
| **BUG-007** | Low | `server.ts` | `GET /rooms?gameType=<invalid>` returns `400 Unknown game type`. | 1 |
| **BUG-008** | Medium | `server.ts` | HTTP routes registered inside an encapsulated `fastify.register(...)` plugin after `@fastify/rate-limit` (100 req/min). | 1 |
| **BUG-009** | Medium | `CatanBot` | Added `BUILD_ROAD`, `PLAY_ROAD_BUILDING`/`YEAR_OF_PLENTY`/`MONOPOLY`, port-aware `bankTrade`, and abundance discards so all-bot games finish. | 2 |
| **BUG-010** | Medium | `Room.ts` | `Room.safeSend()` isolates per-socket write failures so healthy connections still receive frames. | 1 |
| **BUG-011** | Medium | `catan-engine/board.ts` | Filtered outer coastal edges using `isLandHex` (`adjacentHexes.filter(isLandHex).length === 1`) instead of `adjacentHexes.length === 1`, restoring all 9 maritime ports (`4× 3:1`, `5× 2:1`). | 1 |

---

## Phase 43 - Architectural Rules Hardening & Shared Room Shell (Rules 12-27)

- **Dispatch Atomicity, Versioning & Repro Buffer (`Room.ts`, `schemas.ts`, `PubSubManager.ts`, `engine-core/src/utils.ts`):**
  - `Room.dispatch()` now guards synchronous re-entrancy with a queue (nested dispatch from bot/listener callbacks runs only after the in-flight transition commits) (Rule 14).
  - Added monotonic `stateVersion` (starting at `0`) incremented on accepted transitions, emitted on `STATE_UPDATE`, and synchronized through Pub/Sub. Optional inbound `expectedVersion` / `clientSeq` (validated via `dispatchOptionsSchema`, first `clientSeq: 0` accepted using a `-1` baseline) reject stale/duplicate actions with `ACTION_REJECTED { code: 'STALE_VERSION' }` (Rule 15).
  - Added `createSeededRandom` in `engine-core`; rooms retain `initialSeed` and a bounded `reproActions` ring buffer (`MAX_REPRO_ACTIONS = 50`) available via `Room.getReproInfo()` and persisted in snapshots (Rule 26).
  - Added `Room.flushState()` / `pendingWrites` so shutdown awaits coalesced snapshot writes.
- **Snapshot Schema Migration (`Room.ts`, `RoomManager.ts`):**
  - Snapshots now carry `schemaVersion = 1` (`ROOM_SNAPSHOT_SCHEMA_VERSION`). `migrateRoomSnapshot()` migrates legacy unversioned/`0` snapshots forward, backfills missing fields, and re-persists; defined incompatible versions are logged, deleted from Redis, and skipped instead of rehydrated (Rule 16). Restored rooms seed per-room RNG deterministically and restore `stateVersion` / repro fields.
  - `RoomManager.destroy()` closes connections/turn timers, flushes pending writes, and detaches Pub/Sub subscriptions.
- **Health, Startup & Shutdown (`server.ts`, `RedisStore.ts`):**
  - Added `/healthz` and `/readyz` (Redis `PING` when `REDIS_URL` is configured, `503` on failure; both exempt from rate limiting) and `buildApp(logger, { rateLimitMax })` test override (Rule 18).
  - Production boot with `REDIS_URL` now waits for Redis via bounded retries (`waitForRedisReady()`: 5 attempts, 2s per-ping timeout, 1s delay) and exits `1` when unreachable (Rule 20). Added `RedisStore.ping()` / `disconnect()`.
  - `SIGTERM`/`SIGINT` trigger exported `shutdown()`: stop `BotController`, close Fastify HTTP/WS, destroy rooms (flush snapshots), disconnect Redis (Rule 17).
- **WebSocket Hardening & Machine Error Codes (`server.ts`, `errorCodes.ts`):**
  - Configured `@fastify/websocket` `maxPayload = 64 KB` (oversized frames close `1009`) and upgrade-time `verifyClient` Origin validation (`isWsOriginAllowed`: absent `Origin` allowed for non-browser clients, present origins must match `CORS_ORIGIN` or `*`, otherwise `403`) (Rule 21).
  - Added `ErrorCodes` union (`INVALID_ACTION`, `NOT_YOUR_TURN`, `INVALID_SCHEMA`, `RATE_LIMITED`, `STALE_VERSION`, `ROOM_FULL`, etc.) and paired `code` with the existing human-readable `error` string on `ACTION_REJECTED` and `ERROR` frames, including `classifyActionError()` for engine rejections (Rule 25).
- **Dependency & Toolchain Alignment:** Removed unused `zod` from `engine-core`, `monopoly-engine`, `catan-engine`, and `scotland-yard-engine` package manifests; aligned web-client `@types/node` (`^26.2.0`) and `oxlint` (`^1.80.0`) with the root workspace; unified TypeScript across backend/engines and web-client on `typescript@~6.0.3` (sync lockfile via `npm install`), migrating backend `tsconfig` from deprecated `module`/`moduleResolution: node10` and `baseUrl` to `module`/`moduleResolution: node16` and removing unused `baseUrl` from package tsconfigs.
- **Shared Web Client Shell (`useGameRoom.ts`, `RoomShell.tsx`, all 7 `*Room.tsx`):**
  - Extracted shared WebSocket lifecycle, chat, toast, metadata, and event-log state into `useGameRoom`, and shared chrome into `<RoomShell>` across Monopoly, Catan, Scotland Yard, Night of the Ninja, Cluedo, Ticket to Ride, and Splendor while preserving per-game layouts, hot-seat handoff, toast tones/positions, event-log headings/counters, and `ui-tests/` selectors (Rule 13).
  - Added bounded exponential-backoff auto-reconnect for unexpected drops (typically `1006`; `MAX_RECONNECT_ATTEMPTS = 5`, 500ms base delay, 8s cap) with a non-destructive `"Reconnecting..."` banner, wholesale fresh `STATE_UPDATE` replacement, and `onReconnect` local-action-lock reset. `1008` clears stored session and stops; `1000`/`1001` close without retry (Rule 27).
  - Night of the Ninja and Scotland Yard `!state` loading branches render inside `<RoomShell>` so early `ACTION_REJECTED` toasts remain visible.
- **Interactive Scotland Yard Board (`ScotlandYardBoard.tsx`, `ScotlandYardRoom.tsx`, `scotlandYardMoves.ts`):**
  - Added `getReachableMoveOptions()` mirroring engine legality (selected ticket, secret routes for Mr. X, detective occupancy, ticket counts, and DOUBLE_MOVE same-ticket `>= 2` rule for the second leg).
  - Board highlights clickable reachable stations, dispatches single-transport destinations immediately, opens an accessible `role="dialog"` transport chooser for multi-ticket destinations, and renders origin/waypoint markers. Two-click `DOUBLE_MOVE` routing now works from the board; node-number input remains supported. Options are suppressed for spectators, inactive local seats, privacy-curtain views, and finished games.
- **Regression Tests:** Added `packages/server/test/qa-lifecycle.test.ts` (3), expanded `Room.test.ts` / `RoomManager.test.ts` / `qa-http-ws.test.ts` (Rules 14-18, 20, 21, 25, 26), and added web-client coverage for `useGameRoom` reconnect contracts (6), Scotland Yard move legality (6), `ScotlandYardBoard` interactions (4), and board-driven `ScotlandYardRoom` moves (3). Full suite: **82 files / 920 tests passing**; typecheck, root + client lint (0 errors/warnings), and server/client builds green.

---

## Phase 42 - Post-Scan & Lifecycle Hardening

- **Audit Remediation (`CatanEngine`, `server.ts`, `web-client`):**
  - **CatanEngine:** Added `turnPhase === 'MAIN_TURN'` guards in `reduce()` for `BUY_DEV_CARD` and `PLAY_KNIGHT` to match `isValidAction()`.
  - **Server (`server.ts`):** Fixed `createTokenBucket` continuous sub-second refill (preventing starvation for steady <10 msg/s traffic) and prevented hot-seat owners from dispatching actions for bot seats (`!room.isBot(claimedPlayerId)`).
  - **Web Client:** Added `ws.onclose` handlers and `!state` error screens to `CluedoRoom.tsx` and `TicketToRideRoom.tsx`; hardened `App.tsx` `bgs_active_session` validation and cleared stale sessions on `1008` WS closes across all 6 room components; capped `useToasts` at 5 simultaneous toasts; fixed mobile/narrow-screen wrapping and overflow across `ScotlandYardRoom.tsx`, `GameRoom.tsx`, `CatanRoom.tsx`, `NightOfTheNinjaRoom.tsx`, `RoomChat.tsx`, and rematch overlays.
- **Typecheck & Lint (`restart.test.ts`, `Room.test.ts`, `web-client`):** Typed Catan `reduceHelper` cleanly (`TS7006`/`TS2532`); extracted `src/utils/invite.ts`, wrapped `useToasts.addToast` in `useCallback` with unmount timer cleanup, and resolved hook deps (**0 errors, 0 warnings**).
- **Docker Builds (`packages/server/Dockerfile`, `packages/web-client/Dockerfile`):** Added `@packages/ai` to server Dockerfile and `@packages/night-of-the-ninja-engine` to web-client Dockerfile.
- **Session Token & Disconnect Lifecycle (`Room.ts`, `RoomManager.ts`, `gameAdapters.ts`):** `Room.addConnection` clears `tokenIssuedAt` upon redemption (preventing 5m eviction of active players); shared `resolveTimeoutTargets` handles `FORCE_END_TURN` / `FORCE_SUBPHASE_STEP` / `SKIP_TURN` / `FORCE_TIMEOUT_STEP` across all four games.
- **Redis Rehydration & Pub/Sub (`RoomManager.ts`, `Room.ts`, `PubSubManager.ts`):** `initFromRedis` uses cryptographic RNG (instead of `0.5`) and mints missing legacy `roomCode`s; `Room.loadState` restores `roomCode`; `Room.dispatch` eliminates duplicate Pub/Sub publishes; `PubSubManager` uses `redisReplacer`/`redisReviver` (`Infinity`/`NaN`).
- **Engine & Client Edge Cases (`ScotlandYardEngine`, `CatanEngine`, `MonopolyEngine`, `*Room.tsx`, `Lobby.tsx`):** Added `_mrXHasValidMove` trapped check, Catan `MAIN_TURN` dev-card guards, Monopoly `FINISHED` reduce guard, and `RESTART_GAME` seat-membership check; fixed `ScotlandYardRoom` `ACTION_REJECTED` (`data.error`) + `FINISHED` reconnect overlay; surfaced `ACTION_REJECTED` toasts in `GameRoom`/`CatanRoom` and inline `role="alert"` banners in `Lobby`.

---

## Prior Security & Systems Audit Resolutions (Phases 25–41)

| Ref | Area | Summary |
| --- | --- | --- |
| **CRITICAL-1..5** | Security | Forced socket `playerId` (with hot-seat owner exception), `getStateForPlayer` scrubbing (Catan/Monopoly/SY/NotN), Catan Road Building connectivity check, per-game `actionSchemaByGame`. |
| **CRITICAL-6** | Persistence | `RedisStore` snapshots + `RoomManager.initFromRedis` crash recovery with `initialState` constructor + `redisReplacer`/`redisReviver`. |
| **MED-1..9** | Resilience | Idle cleanup closes sockets (`MED-1`); `@fastify/rate-limit` + WS token bucket (`MED-2`); `MAX_ROOMS=10000` (`MED-3`); `ACTION_REJECTED` (`MED-4`); 5m token TTL, 30s ping/pong, 5m disconnect forfeit (`MED-5,9`); stale socket cleanup (`MED-6`); SY identity check (`MED-7`); Monopoly `ALREADY_ROLLED` (`MED-8`). |
| **LOW-1..10** | Hardening | Strict `.int().nonnegative()`/`.positive()` schemas (`LOW-1`); 32-bit `CryptoRandomProvider` (`LOW-2`); memoized Catan longest-road DFS (`LOW-3`); `BOARD_SPACES_MAP` (`LOW-4`); `crypto.randomUUID()` UI IDs (`LOW-5,6`); Monopoly `LOBBY -> IN_PROGRESS` first-action transition (`LOW-9`); dev-card array clone (`LOW-10`). |
| **Engine & UI Fixes (#1–#20)** | Cross-cutting | Catan robber immutability, no-victim confirm, Road Building 1-road/cancel, longest-road tie/revoke, initial placement (`INITIAL_PLACEMENT_1/2`), `GAME_CONFIGS` player bounds, Monopoly shallow clone + bankrupt card return, SY same-board `MrXShadow` + `ResizeObserver` fit-to-screen, `RoomInvite` copy guard, `Lobby` `encodeURIComponent`, `GameRoom`/`CatanRoom`/`ScotlandYardRoom` `GAME_RESTARTED` resets. |

### Non-Blocking Design Notes
- **Monopoly Pass GO check:** Relies on `position < oldPosition` for 2-dice rolls; card-directed moves award $200 explicitly.
- **Scotland Yard `winner` field:** Lives on `ScotlandYardState` rather than base `IGameState`.
- **Catan Initial Placement resources:** Round-2 settlements intentionally award `0` starting resources; round-2 starter takes the first `MAIN_TURN`.
