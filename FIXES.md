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

## Phase 42 — Post-Scan & Lifecycle Hardening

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
