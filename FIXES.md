# 🛠️ Codebase Fixes & Audit Log

Concise log of resolved bugs, security/integrity audit findings, and infrastructure fixes across the platform.

---

## 🟢 Phase 42 — Post-Scan Fixes (Current)

### 21. Root `typecheck` Failed in `catan-engine` Rematch Tests
- **Location:** `packages/catan-engine/__tests__/restart.test.ts`
- **Issue:** `reduceHelper` was typed `: any`, triggering 3 `TS7006` implicit-`any` errors under `npm run typecheck`, plus a `TS2532` strict-index error on `events[0]`.
- **Fix:** Typed `reduceHelper` to return `Result<IStateTransition<ICatanState, IGameEvent>, string>` and guarded `events[0]?.type`.

### 22. Server `Dockerfile` Missing `@packages/ai` Workspace
- **Location:** `packages/server/Dockerfile`
- **Issue:** `@packages/server` depends on `@packages/ai` (Phase 35), but `packages/server/Dockerfile` never copied `packages/ai/package.json` or `packages/ai` into the build or runtime stages.
- **Fix:** Added `packages/ai/package.json` to the manifest copy and `COPY packages/ai ./packages/ai` to both stages.

### 23. Redeemed Session Tokens Expired After 5 Minutes
- **Location:** `packages/server/src/Room.ts` (`addConnection`), `packages/server/src/RoomManager.ts`
- **Issue:** `Room.addConnection` never cleared `this.tokenIssuedAt.delete(playerId)`, so `RoomManager`'s 5-minute unredeemed-token sweep revoked active players' tokens after 5 minutes.
- **Fix:** `addConnection` now deletes `playerId` from `tokenIssuedAt` upon redemption; regression tests added in `Room.test.ts` and `RoomManager.test.ts`.

### 24. 5-Minute Disconnect Auto-Forfeit Broken Across Games
- **Location:** `packages/server/src/RoomManager.ts` (`startCleanup`)
- **Issue:** Only checked `state.activePlayerId` (Monopoly uses `currentPlayerIndex`, so it never triggered) and dispatched `END_TURN` (invalid in Scotland Yard and before rolling in Monopoly/Catan).
- **Fix:** Resolved active seat via `state.activePlayerId ?? state.players?.[state.currentPlayerIndex || 0]?.id` and dispatched `SKIP_TURN` (Scotland Yard) or `FORCE_END_TURN` (Monopoly, Catan `MAIN_TURN`).

### 25. Redis Rehydration Used Constant `0.5` RNG & `loadState` Omitted `roomCode`
- **Location:** `packages/server/src/RoomManager.ts` (`initFromRedis`), `packages/server/src/Room.ts` (`loadState`)
- **Issue:** Rehydrated rooms were constructed with `{ next: () => 0.5 }` (locking all post-restart rolls/draws), and `Room.loadState` did not restore `roomCode`.
- **Fix:** `initFromRedis` now defaults to a `crypto.randomBytes`-backed `IRandomProvider`; `loadState` restores `data.roomCode` when present.

### 26. Multi-Instance Pub/Sub Double-Broadcast & `Infinity` Loss
- **Location:** `packages/server/src/Room.ts` (`dispatch`, `broadcastState`), `packages/server/src/PubSubManager.ts`
- **Issue:** `Room.dispatch` published to Pub/Sub twice when events existed (`broadcastState` + `broadcastEvents`), and `PubSubManager` used plain `JSON.stringify`/`JSON.parse` (turning Monopoly's `bankMoney: Infinity` into `null` on remote instances).
- **Fix:** `broadcastState(false)` skips the redundant publish when `broadcastEvents` follows; `PubSubManager` now uses `redisReplacer` / `redisReviver`.

### 27. Client `ACTION_REJECTED` Mismatch, SY Reconnect Overlay & Lobby Copy Guard
- **Location:** `packages/web-client/src/components/{ScotlandYardRoom,GameRoom,CatanRoom,Lobby,RoomInvite}.tsx`, `src/utils/invite.ts`, `src/hooks/useToasts.ts`
- **Issue:** `ScotlandYardRoom` read `data.reason` instead of `data.error` on `ACTION_REJECTED` and missed Game Over when joining/reconnecting onto a `FINISHED` snapshot; `GameRoom`/`CatanRoom` ignored `ACTION_REJECTED`; `Lobby.copyInvite` ignored `copyText` failure; `RoomInvite.tsx` triggered `only-export-components` lint warnings and rooms had `exhaustive-deps` warnings.
- **Fix:** Read `data.error` in `ScotlandYardRoom` and derive fallback Game Over from `state.status === 'FINISHED'`; surface `ACTION_REJECTED` toasts in `GameRoom`/`CatanRoom`; check `copyText` result + unmount timer cleanup in `Lobby`; moved invite helpers to `src/utils/invite.ts`, wrapped `addToast` in `useCallback`, and fixed hook dependency arrays (0 lint warnings).

### 28. Scotland Yard Trapped Mr. X Check & Engine `FINISHED`/`RESTART_GAME` Guards
- **Location:** `packages/scotland-yard-engine/src/ScotlandYardEngine.ts`, `packages/catan-engine/src/CatanEngine.ts`, `packages/monopoly-engine/src/MonopolyEngine.ts`
- **Issue:** `ScotlandYardEngine` did not end the game when turn wrapped to a trapped Mr. X with 0 legal moves; `CatanEngine` `PLAY_YEAR_OF_PLENTY`/`PLAY_MONOPOLY`/`PLAY_ROAD_BUILDING` lacked direct `MAIN_TURN` guards in `reduce`; `RESTART_GAME` accepted non-member `playerId`s.
- **Fix:** Added `_mrXHasValidMove` trapped check on turn wrap to Mr. X (`GAME_OVER` → `DETECTIVE`), added `MAIN_TURN` guards in Catan dev-card reducers, added `FINISHED` guard in `MonopolyEngine.reduce`, and validated `playerId` membership on `RESTART_GAME`.

### 29. QA Defect Register Resolution (`BUG-001`–`BUG-010`)
- **BUG-001 (`packages/engine-core/src/gameConfig.ts`, `packages/server/src/server.ts`):** Replaced `value in GAME_CONFIGS` with `Object.prototype.hasOwnProperty.call(GAME_CONFIGS, value)` and guarded `ENGINES` lookup via own-property check so prototype keys return `false` / `400 Unknown game type`.
- **BUG-002 (`packages/monopoly-engine/src/MonopolyEngine.ts`):** Added `space.type !== 'PROPERTY'` and `!space.housePrice` guards in `isValidAction` for `BUY_HOUSE`/`SELL_HOUSE`.
- **BUG-003 & BUG-005 (`packages/night-of-the-ninja-engine/src/NightOfTheNinjaEngine.ts`):** Added `default: return false;` in `isValidAction` and null/object validation on `action.payload` in `resolveCardActionValid`.
- **BUG-004 (`packages/catan-engine/src/CatanEngine.ts`):** Added `getOwn` helper for board/graph vertex and edge lookups so prototype-key IDs return `{ success: false }` instead of throwing.
- **BUG-006 & BUG-010 (`packages/server/src/Room.ts`, `packages/server/src/server.ts`):** Added connection identity checking (`removeConnection(playerId, connection)` + superseded close counter) so stale socket closes do not evict replacement sockets, and wrapped all room socket sends in `Room.safeSend()` so failing sends do not abort broadcasts or escape `dispatch()`.
- **BUG-007 & BUG-008 (`packages/server/src/server.ts`):** Rejected invalid `GET /rooms?gameType=` filters with `400 Unknown game type`, and registered HTTP routes inside an encapsulated `fastify.register(...)` plugin after `@fastify/rate-limit` so the 100 req/min limit is applied across all routes (splitting `packages/server/test/server.test.ts` across two app instances to stay under 100 req/min per app).
- **BUG-009 (`packages/ai/src/CatanBot.ts`):** Added `BUILD_ROAD`, `PLAY_ROAD_BUILDING`, `PLAY_YEAR_OF_PLENTY`, `PLAY_MONOPOLY`, port-aware `bankTrade`, and abundance-sorted discards so bots expand and finish all-bot Catan games cleanly.

---

## 🟢 Prior Completed Fixes & Security Audit Resolutions (Phases 25–41)

| ID / Ref | Area | Summary | Status |
| --- | --- | --- | --- |
| **#1–#8** | Catan / Web Client | `PlayerId` import fix, robber hex immutability, Monopoly shallow cloning, Catan robber no-victim confirm, missing Catan toasts, Road Building 1-road/cancel exit, `boardGraph` port lookup, spectator null crash in `pendingDiscards`. | ✅ Fixed |
| **#9, #11** | Scotland Yard | Same-board hidden movement (`MrXShadow`), `IGameEngine.getStateForPlayer` per-player scrub, `ResizeObserver` fit-to-screen + gentler `0.005` zoom step. | ✅ Fixed |
| **#10, #12–#17** | Engines / Server / Repo | Longest-road tie/revoke + post-game award skip, Monopoly bankrupt card return to chest, `GAME_CONFIGS` player bounds (Monopoly 2–8, Catan 3–4, SY 3–6), Catan `INITIAL_PLACEMENT_1/2`, Online Lobby mode restored, strict `isValidAction` default `false`, `RoomManager` logger injection, `.gitignore` `.js`/`.tsbuildinfo` cleanup. | ✅ Fixed |
| **#12–#15 (P32)** | Docker / Persistence / Client | `Toast`/`EventLogEntry.id` string typing, `Room` `initialState` constructor for Redis rehydration, `redisReplacer`/`redisReviver` for `Infinity`, `PubSubManager` multi-instance broadcasting. | ✅ Fixed |
| **#19–#20 (P34)** | Performance / Timer | `React.lazy` + `Suspense` + `manualChunks`, memoized boards + shared Monopoly token DOM pass + `useToasts` adoption, server single-serialization + `saveState` coalescing + `SCAN`/batched rehydration, Catan lazy board clone + gated award checks, Monopoly `LOBBY → IN_PROGRESS` first-action transition (`LOW-9`). | ✅ Fixed |
| **CRITICAL-1..5** | Security Audit | Forced socket `playerId` on dispatch (with hot-seat owner exception), `getStateForPlayer` hidden info in Catan/Monopoly/SY, Road Building connectivity check, per-game `actionSchemaByGame`. | ✅ Done |
| **CRITICAL-6** | Persistence | `RedisStore` snapshots + `RoomManager.initFromRedis` crash recovery (Phase 31/32). | ✅ Done |
| **MED-1..9** | Server Resilience | Idle cleanup closes sockets (`MED-1`), `@fastify/rate-limit` + WS token bucket (`MED-2`), `MAX_ROOMS=10000` (`MED-3`), `ACTION_REJECTED` feedback (`MED-4`), 5m token TTL + ping/pong + disconnect forfeit (`MED-5,9`), stale socket close on reconnect (`MED-6`), SY identity check (`MED-7`), Monopoly `ALREADY_ROLLED` guard (`MED-8`). | ✅ Done |
| **LOW-1..10** | Engine & Schema Polish | Strict `.int().nonnegative()`/`.positive()` schemas (`LOW-1`), 32-bit `CryptoRandomProvider` (`LOW-2`), memoized Catan longest-road DFS (`LOW-3`), `BOARD_SPACES_MAP` (`LOW-4`), `crypto.randomUUID()` IDs (`LOW-5,6`), dev-card array clone (`LOW-10`). | ✅ Done |

### Known Non-Blocking Notes
- **Monopoly Pass GO check:** Relies on `position < oldPosition` for normal 2-dice rolls (card-directed movements handle $200 explicitly).
- **Scotland Yard `winner` field:** Exists on `ScotlandYardState` rather than base `IGameState` (harmless via structural typing).
- **Catan Initial Placement resources:** Phase 30 intentionally omits second-settlement starting resources (`0` starting resources per player) and advances `MAIN_TURN` starting from the player who placed first in round 2.
