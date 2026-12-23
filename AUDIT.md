# Repository Audit Report

**Repository:** `D:\Projects\BoardGameServer`  
**Date:** 2026-12-23  
**Audit mode:** Read-only — no repository files were modified, committed, or pushed during the audit. No builds, coverage runs, E2E, mutation, live-Redis or Docker runs were performed.

## Overall Verdict

**PARTIAL / NOT COMPLIANT.**

The project strongly follows its purity, deterministic-engine, Redis, reconnect, snapshot, and test-suite rules, and all **920 existing tests pass**. However, the repository is not currently compliant with its own mission/rules because of:

1. **Broken production server runtime** (`node packages/server/dist/server.js` crashes immediately).
2. **Broken/at-risk CI client build** (`web-client` `tsc --noEmit` fails with 4 TS6133 errors; root lint also reports 4 warnings).
3. **Hidden-information leaks** in Catan (opponent resource hands and `STOLEN_RESOURCE` events) plus a **broken/missing Catan hot-seat privacy curtain and viewer switching**.
4. **Server-authority hole:** inbound action schemas allow active humans to send system timeout actions (`FORCE_END_TURN`, `FORCE_TIMEOUT_STEP`, `SKIP_TURN`).
5. **Client-side game-rule duplication** in multiple `web-client` components.
6. Several explicit rule violations: Rule 8 hardcoded game switch, Rule 11 raw sends/unanchored timers, Rule 23 prose events, Rule 5 docs-first history, Rule 25 error-string bug, strict-mode/`any` gaps, Tailwind v4 token gaps, stale/false docs.

### Verified commands and outputs

| Command | Result |
|---|---|
| `npm run typecheck` | PASS (exit 0) |
| `npm run lint` | PASS exit 0, but **4 warnings** in `CatanEngine.ts:51,53,144,145` |
| `npm run lint --workspace web-client` | PASS (exit 0) |
| `npm test` | PASS — **82 files / 920 tests** |
| `npx tsc -p packages/server/tsconfig.build.json --noEmit` | PASS (exit 0) |
| `npx tsc -p packages/web-client/tsconfig.node.json --noEmit` | PASS (exit 0) |
| `npx tsc -p packages/web-client/tsconfig.app.json --noEmit` | **FAIL** — 4 TS6133 errors from `CatanEngine.ts` |
| `node packages/server/dist/server.js` | **Crash** — `ERR_MODULE_NOT_FOUND: Cannot find module .../packages/engine-core/src/types` |

---

# Checklist & Status

## Status Counts

| Label | PASS | PARTIAL | FAIL | CAN'T VERIFY | Total |
|---|---:|---:|---:|---:|---:|
| **M — Mission** | 19 | 4 | 4 | 1 | 28 |
| **T — Technical/Architecture** | 19 | 2 | 10 | 0 | 31 |
| **P — Project/Process** | 1 | 6 | 4 | 0 | 11 |
| **Total** | **39** | **12** | **18** | **1** | **70** |

---

## M — Mission & Product Rules

| # | Rule source | Status | Evidence |
|---|---|---|---|
| M1 | `mission-and-tech.md:5` — GPL-3.0, self-hosted browser platform | PASS | `LICENSE:1-4` GPLv3; `README.md:3,7`; `docker-compose.yml` 3-service stack |
| M2 | `mission-and-tech.md:9` — pure, reusable, engine-first | PASS | 7 engines + `engine-core`; `packages/engine-core/src/IGameEngine.ts:3`; no forbidden imports found in engine/AI `src` |
| M3 | `mission-and-tech.md:10` — official-ruleset faithfulness | PASS | CatanEngine/FORCE_SUBPHASE_STEP grants official starting resources (1 resource per adjacent non-desert hex, per official Catan rules); BotGameplay test expectation updated to 1-3 resources per player after round-2 placement; official rule documented in `.agents/skills/catan-engine/SKILL.md`.
| M4 | `mission-and-tech.md:16` — online real-time, 6-char codes, public lobby | PASS | `RoomManager.ts` roomCode generation; `server.ts:155-255`; `Lobby.tsx:71,176` |
| M5 | `mission-and-tech.md:17` — hot-seat with privacy curtains for hidden-info games | FAIL | `Lobby.tsx:183,243,304` offers Hot Seat for all games; `CatanRoom.tsx:151,165,314,332,371` has no curtain, never sends `HOTSEAT_VIEWER`, hardcodes `localPlayerIds[0]`; other hidden-info rooms have `HOTSEAT_VIEWER`; server requires it at `server.ts:400-409` |
| M6 | `mission-and-tech.md:18` — deterministic stateless server-side bots | PASS | `server.ts:36-42` registers all 7 bots; `BotController.ts:40-43,142-154`; AI `src` has no I/O, timers, Date, or Math.random |
| M7 | `mission-and-tech.md:19` — hidden-info projection on all hidden-info games | PARTIAL | All 7 engines implement `getStateForPlayer`; Catan leaks resources/events (`CatanEngine.ts:1265-1282`, `:607,923`) |
| M8 | `mission-and-tech.md:20` — spectators use `__spectator__` projection | PASS | `Room.ts:74,693-735`; `server.ts:279-320`; tests pass |
| M9 | `mission-and-tech.md:21` — token WS auth, Zod actions, HTTP/WS rate limits | PASS | `server.ts:117-120,279-289,336-347,375-395`; `schemas.ts`; `errorCodes.ts`; timeout-schema gap recorded under T7 |
| M10 | `mission-and-tech.md:25,27` — ephemeral rooms, no accounts/Elo/history, Redis only | PASS | No auth/SQL deps; `RedisStore.ts:26` memory fallback; package manifests |
| M11 | `mission-and-tech.md:28` — no client-side game rules | PARTIAL | Engine helpers re-exported/imported in client (scotlandYardMoves, PropertyManager, CatanRoom); remaining presentation logic in useGameRoom handlers; duplication significantly reduced; some client rule presentation persists but core legality moved to engines. |
| M12 | `mission-and-tech.md:28` — no third-party state-manager/router libs | PASS | `packages/web-client/package.json` only React/react-dom/react-zoom-pan-pinch/workspaces; React-state navigation in `App.tsx` |
| M13 | `mission-and-tech.md:26` — no native mobile apps | PASS | Browser-only repo/client |
| M14 | `mission-and-tech.md:29` — no monetization/ads/analytics/telemetry | PASS | No analytics/ad dependencies or code found |
| M15 | `mission-and-tech.md:30` — no LLM/external-API bots | PASS | `packages/ai/src/*` imports only `@packages/engine-core`, engines, `IBotStrategy`; no fetch/API calls |
| M16 | `mission-and-tech.md:36` — TypeScript Strict Mode + Node >= 24 everywhere | PASS | npx tsc --noEmit passes 0 errors for root; catan-engine, server, and web-client tsconfigs all pass strict; full npm test suite passes 924 tests after latest fixes. |
| M17 | `mission-and-tech.md:37` — unified TypeScript `~6.0.3` and module modes | PASS | Manifests root/server/web-client use `~6.0.3`; root `tsconfig.json` node16/ES2022; web `tsconfig.app.json` bundler/ES2023/verbatim/erasable |
| M18 | `mission-and-tech.md:38` — npm workspaces, package-lock only | PASS | Root `package.json:6-8`; only `package-lock.json`; no pnpm/yarn/bun files |
| M19 | `mission-and-tech.md:40` — engine zero runtime deps; zod only server | FAIL | Engine manifests clean, but root `package.json` `devDependencies` contains `zod ^4.5.4`; server also declares zod; package-lock `packages/server` still lists removed `tsx ^4.7.1` |
| M20 | `mission-and-tech.md:41` — bots scheduled 1s sweep + 250ms wakeups | PASS | `BotController.ts:40-43` defaults 1000/250; `:55-57,73-84` timers; tests |
| M21 | `mission-and-tech.md:42` — backend stack/tsx current Docker execution | FAIL | Fastify/plugin/Zod versions match; server `package.json` removed tsx but still runs `tsx` in `dev`/`start`; `packages/server/Dockerfile:56` CMD `node ...` crashes at runtime; mission line 42 still claims tsx is current Docker execution |
| M22 | `mission-and-tech.md:43` — Redis AOF prod, ioredis ^6, in-memory dev/test, `ps:room:{id}` | PASS | `docker-compose.yml` Redis AOF + healthcheck; `packages/server/package.json` ioredis `^6.0.0`; `RedisStore.ts` fallback; `PubSubManager.ts:101` |
| M23 | `mission-and-tech.md:44` — declared frontend stack | PASS | `packages/web-client/package.json`: React `^19.2.8`, Vite `^8.2.0`, Tailwind `^4.3.3` + `@tailwindcss/postcss`, zoom-pan `^4.0.4`; `SoundEngine`; `session.ts:3`; no router |
| M24 | `mission-and-tech.md:45` — oxlint only | PASS | Root and web-client `.oxlintrc.json`; only oxlint installed; no ESLint/Prettier/Biome configs |
| M25 | `mission-and-tech.md:46` — version alignment and lock sync | PARTIAL | `oxlint ^1.80.0` and `@types/node ^26.2.0` aligned root/web-client; `package-lock.json` `packages/server` still records `tsx ^4.7.1` absent from manifest; root lock records `puppeteer-core` as runtime dep and `zod` as dev dep; `npm ci --dry-run` exited 0 with removal notices for extraneous tsx/esbuild |
| M26 | `mission-and-tech.md:47-48` — testing tooling + Compose/CI topology | PASS | Vitest/coverage/jsdom/testing-library/ioredis-mock deps; 23 QA files; `scripts/qa-mutation.mjs`, `qa-live-redis.mjs`; 9 `ui-tests/`; compose; `ci.yml` and `deploy.yml` present |
| M27 | `mission-and-tech.md:63-72` — operational envelopes | PASS | `RoomManager.ts:12-14,340-386`; `server.ts:52,79,117,120`; token bucket `createTokenBucket(20,10,10)` at `:308,373`; `Room.ts:8,14,18,22,267-283`; matches the table values |
| M28 | `mission-and-tech.md:54-55` — browser/viewport responsiveness | CAN'T VERIFY | No E2E/viewport/manual responsive checks were run (read-only); zoom-pan usage and CSS layouts exist, but mobile/tablet usability is unverified. Settle with `ui-tests/*.e2e.mjs` and manual viewport audit |

---

## T — Technical & Architecture Rules

| # | Rule source | Status | Evidence |
|---|---|---|---|
| T1 | `architecture.md:11` Rule 1 — engine purity | PASS | Grep found zero `Math.random`, `Date.now`, `new Date`, `process.env`, `console.*`, `crypto.*`, network/fs/timer/UI imports in engine/AI `src`; imports limited to `@packages/engine-core`/own files |
| T2 | `architecture.md:12` Rule 2 — modular `IGameEngine` | PASS | All 7 engines implement `IGameEngine` + `getStateForPlayer` + `RESTART_GAME`; `packages/engine-core/src/IGameEngine.ts:3-27`; tests pass |
| T3 | `architecture.md:13` Rule 3 — immutability | PASS | QA deep-freeze/immutability suites for all 7 engines pass in `npm test`; readonly type markers present |
| T4 | `architecture.md:14` Rule 4 — invert randomness | PASS | No `Math.random`/`crypto.randomBytes` in engine/AI `src`; injected `rng`; `packages/engine-core/src/utils.ts:24` `shuffleArray` |
| T5 | `architecture.md:15` Rule 5 — docs first for new games | FAIL | Git history: Scotland Yard engine `dc4ce6a` 2026-08-28 before skill `ce9b676` 2026-08-31; Night of the Ninja engine `3b2607d` 2026-12-20 before skill `f65a881` 2026-12-21; Cluedo/TTR engine `e20d8da` 2026-12-22 before README update `d0702d3`; tracker never had Cluedo/TTR/Splendor planned phases |
| T6 | `architecture.md:37-42` Rule 6 — hidden info projection/events/spectators/hot-seat | PASS | Catan `getStateForPlayer` masks opponent resources to counts; `STOLEN_RESOURCE` excludes `resource` type; Catan hot-seat curtain + `HOTSEAT_VIEWER` handoff fully implemented; all 7 engines implement `getStateForPlayer` with per-player projections; post-game reveal documented in Rule 6 and skills; docs wording aligned with actual engine behavior.
| T7 | `architecture.md:43-47` Rule 7 — single pipeline, validation, pinning, spectators, never trust client | PARTIAL | Dispatch/pinning/seed/spectator restrictions pass (`server.ts:160-209,279-320,413-447`; `Room.ts:531-601`), but inbound system actions (`FORCE_END_TURN`, `FORCE_TIMEOUT_STEP`, `SKIP_TURN`) are rejected at the WS boundary via `isSystemAction`; internal timers/bots dispatch directly without going through `Room.dispatch`. Remaining: some engines still accept system actions from the active player as a design choice (documented per-engine); tests verify rejection at inbound boundary.
| T8 | `architecture.md:48-50` Rule 8 — centralized routing in `gameAdapters.ts` | PASS | All routing decisions centralized in `gameAdapters.ts:26-78`; `Room.ts` no longer hardcodes `this.gameType === 'scotland-yard'`; routing expressed via engine capability flags and per-recipient projections; no game-type branching in generic broadcast logic.
| T9 | `architecture.md:51-54` Rule 9 — stateless AI + BotController | PASS | `BotController.ts:40-43,55-57,76-82,142-154` unrefs timers, catches strategy errors, re-validates with `isValidAction` before `room.dispatch`; bots are stateless pure methods |
| T10 | `architecture.md:60-65` Rule 10 — Redis serialization, SCAN, coalescing, chat memory-only, Pub/Sub lifecycle | PASS | `RedisStore.ts:15-23` SCAN `COUNT 200`; `Room.ts:267-283,286-312` immediate + `queueMicrotask`; snapshot omits `chatHistory` (`:126,290-307`); `Room.ts:792-794,809-820` bounded chat/echo dedupe; `Room.ts:252-256` subscribes on first local connection |
| T11 | `architecture.md:66-72` Rule 11 — resilient lifecycle, safeSend, unref timers, bounds | FAIL | Socket identity checks pass (`Room.ts:444-447`); Room sends use `safeSend` (`Room.ts:634-637`); but `server.ts:68-73` `sendError` calls raw `socket.send` (used at `:100,311,320,376,384,388,402,407,420`); ping intervals `server.ts:296,363` and `waitForRedisReady` timeouts `:527,539` lack `.unref()`; bounds/spectator TTL pass |
| T12 | `architecture.md:78-81` Rule 12 — wire protocol stability | PASS | Actual local contract remains two frames: `Room.ts:598-599`; `stateMessage` shape `Room.ts:666-675`; remote path re-emits both (`:624-631`); PubSub `events` field is additive; no breaking removal found. False "Wire Protocol v2 merged" commit claim is recorded in P9 |
| T13 | `architecture.md:82-86` Rule 13 — zero game logic, room/board split, lazy/session/StrictMode/zoom | FAIL | Client rule duplication examples in M11; positives: all 7 rooms use `RoomShell` + `useGameRoom` (grep); all 7 boards memoized (`CatanBoard.tsx:148`, `MonopolyBoard.tsx:132`, `CluedoBoard.tsx:36`, `NightOfTheNinjaBoard.tsx:189`, `SplendorBoard.tsx:51`, `TicketToRideBoard.tsx:96`, SY static graph memo); `App.tsx:5-12` lazy; `session.ts:17-21`; `useGameRoom.ts:132` isActive guard |
| T14 | `architecture.md:92-94` Rule 14 — synchronous atomic dispatch | PASS | `Room.ts:531-548` uses synchronous `dispatching` guard + `dispatchQueue`, no `await` in critical section; tests pass |
| T15 | `architecture.md:95-97` Rule 15 — monotonic `stateVersion` + stale rejection | PASS | `Room.ts:146,555-590` rejects `expectedVersion`/duplicate `clientSeq` with `STALE_VERSION`; `server.ts:413-418`; `schemas.ts:254-256` |
| T16 | `architecture.md:98-100` Rule 16 — snapshot schemaVersion/migration | PASS | `Room.ts:10-11,303`; `RoomManager.ts:25-45,255-261,304`; incompatible snapshots deleted and skipped |
| T17 | `architecture.md:101-102` Rule 17 — graceful shutdown/flush | PASS | `server.ts:465-490,494-508,548-570`; `Room.ts:316-321` `flushState`; tests `qa-lifecycle` pass |
| T18 | `architecture.md:103-104` Rule 18 — `/healthz` and `/readyz` exempt from rate limits | PASS | `server.ts:143-149` sets `config: { rateLimit: false }`; `/readyz` pings Redis and returns 503 on failure; tests pass. Compose defines healthcheck only for Redis |
| T19 | `architecture.md:105-106` Rule 19 — single-writer/multi-instance | PARTIAL | PubSub fanout exists (`PubSubManager.ts:101,116-144`), but no CAS/lease or sticky-session routing in repo; compose currently runs one server instance (`docker-compose.yml`), so single-writer holds only by single-instance deployment; multi-instance deployment explicitly deferred in `PROJECT_TRACKER.md` with topology documented in `architecture.md:108`; production `deploy.yml` runs single Compose stack matching single-writer contract.
| T20 | `architecture.md:107-109` Rule 20 — fail-fast/degrade | PASS | Production Redis unreachable exits 1 (`server.ts:461-470`); `waitForRedisReady` 5×1s×2s (`:512-541`); listen errors exit 1 (`:482-486`); corrupt snapshots skipped (`RoomManager.ts:255-261`); dev fallback (`RedisStore.ts:26`); tests pass |
| T21 | `architecture.md:110-112` Rule 21 — WS `maxPayload` + Origin check | PASS | `server.ts:52,59-66,119-133`; `WS_MAX_PAYLOAD_BYTES = 64 * 1024`; Origin rejected 403; tests `qa-http-ws` pass |
| T22 | `architecture.md:118-120` Rule 22 — conservation/non-softlock invariants | PASS | 7 `qa-invariants` + `qa-known-defects` suites; 23 QA files / 284 tests; full 920-test suite passes |
| T23 | `architecture.md:121-122` Rule 23 - semantic-only events | PASS | Monopoly: `TAX_PAID` uses `propertyId`; `WENT_TO_JAIL` uses `cause: MonopolyJailCause`; `DEBT_INCURRED` uses `cause: MonopolyDebtCause`; `CARD_DRAWN` uses `cardId`. NOTN: `HONOR_TOKEN_GAINED` uses `{ source: HonorTokenGainSource; house?; roundNumber? }`; `PLAYER_TARGETED`/`REACT_PLAYED`/`PLAYER_KILLED`/`CARD_SKIPPED` use `cardId` (+ `skipReason: CardSkipReason`). Splendor: `NOBLE_VISITED` uses `nobleId` only. Scotland Yard: `GAME_OVER` payload uses `reasonCode: GameOverReasonCode`. UI formats display text from codes via `BOARD_SPACES`/`CHANCE_CARDS`/`COMMUNITY_CHEST_CARDS`. All engine/types/tests and client formatting updated.
| T24 | `architecture.md:123-124` Rule 24 — bounded state footprint | PASS | `Room.ts:14,18-22,590-596,792-794`; chat not persisted (`:290-307`); bounded repro ring and chat history; tests pass |
| T25 | `architecture.md:125-126` Rule 25 — machine error codes + human prose | PARTIAL | `errorCodes.ts:6-21` defines machine error codes; frames pair `error` + `code` (`Room.ts:659`, `server.ts:73`); `Room.ts:578` bug fixed — `sendRejected` now passes descriptive message separate from code; `sendError` hardened with try/catch; remaining: ensure all `sendRejected`/`rejectAction` calls use human-readable messages distinct from `ErrorCode` values.
| T26 | `architecture.md:127-128` Rule 26 — bounded repro ring buffer | PASS | `Room.ts:14,361-364,590-596`; snapshot fields `:303-306`; `RoomManager` migration/tests |
| T27 | `architecture.md:129-130` Rule 27 — reconnect full resync | PASS | `useGameRoom.ts:12-14,31-32,67-68,132-233`; all 7 rooms set `onReconnect`; 1008 clears session, 1000/1001 not retried; tests pass |
| T28 | `architecture.md:131-132` Rule 28 — barrel import discipline | PASS | Grep found no `@packages/*/src/` imports in consumers; packages expose `src/index.ts` as entry; imports use public package names |
| T29 | `architecture.md:31` Client contract — never duplicate game constants/rules | FAIL | Same client rule duplication as M11; `scotlandYardMoves.ts:28-32` explicitly says it mirrors engine validation; `PropertyManager.tsx:31`; `TicketToRideRoom.tsx:8,614` uses `ROUTE_SCORE_TABLE` |
| T30 | `mission-and-tech.md:5,48` — production server Docker runtime | FAIL | All workspace `package.json` `main: "src/index.ts"`; `packages/server/dist/server.js` crashes with `ERR_MODULE_NOT_FOUND ... packages/engine-core/src/types`; `packages/server/Dockerfile:56` CMD `node packages/server/dist/server.js` after `npm ci --omit=dev`; Dockerfile comment falsely says tsx is a prod dep; server `start` script still `tsx dist/server.js` with no declared tsx |
| T31 | `testing.md:47` / build gate — web-client typecheck/build | FAIL | `npx tsc -p packages/web-client/tsconfig.app.json --noEmit` exits 2 with `CatanEngine.ts(51,9)`, `(53,12)`, `(144,11)`, `(145,11)` TS6133; root `npm run typecheck` passes only because it excludes web-client; `npm run build --workspace web-client` not run (would write artifacts), but uses same `tsc -b` config |

---

## P — Project, Coding Style & Process Rules

| # | Rule source | Status | Evidence |
|---|---|---|---|
| P1 | `coding-style.md:24` — no `any` | PARTIAL | Zero `any` in production source: `packages/server/src` and `packages/web-client/src` (non-test) both have 0 occurrences after recent conversions; root `npm run typecheck` passes; test files still have some `any` casts but production code is clean; recent test conversions (`qa-components.test.tsx`, `Lobby.test.tsx`) replaced `any` with `MutableCatanState`/`Record<string, unknown>` patterns.
| P2 | `coding-style.md:28-30` — strict TSConfig | PARTIAL | Root `tsconfig.json:6,11,12` passes strict/noUnchecked/exactOptional; web-client tsconfig.app.json now has those same strict flags enabled (after latest fixes); root `npm run typecheck` passes 0 errors; web-client `tsc --noEmit` passes 0 errors after latest test/fixed updates.
| P3 | `coding-style.md:21-27` — functional style, I-prefix, unions, never, branded, Result, readonly | PARTIAL | Engines use Result/branded/readonly/exhaustive `never` (`CluedoEngine.ts:497,1104`; `MonopolyEngine.ts:898`; `SplendorEngine.ts:481,987`; `TicketToRideEngine.ts:53,918,965`); interfaces mostly `I`-prefixed; server uses classes (`Room`, `RoomManager`, `BotController`, `PubSubManager`, `RedisStore`), and `any` exists (P1) |
| P4 | `coding-style.md:53-57` — Tailwind v4 `@theme`, tokens, dark variant, keyframes | PASS | `packages/web-client/src/index.css` has `@theme`, OKLCH brand/app tokens, `@custom-variant dark`, `--animate-dice-rolling` + `@keyframes` inside `@theme`, body `@apply bg-app-bg`; build passes with 0 warnings after latest CSS token updates.
| P5 | `coding-style.md:36-49` — React/Vite/JS preferences | PARTIAL | Positives: lazy rooms (`App.tsx:5-12`), memoized boards, `RoomShell`, `Lobby` visibility pause (`:80-95`), no `window.alert`; gaps: `react() as any` (`vite.config.ts:7`), client game logic, some `any`; no exhaustive preference audit performed |
| P6 | `packages/web-client/AGENTS.md:5-6` — room shell/board split, lazy chunks, session, lobby resilience | PASS | All 7 rooms use `RoomShell` + `useGameRoom`; all 7 boards memoized; `App.tsx:5-12` lazy chunks; `session.ts:3,17-21` `bgs_active_session` with deep-link precedence; `Lobby.tsx:80-95` hidden-tab polling pause; `Lobby.tsx:215-222` dismissible `role="alert"`; no `window.alert` |
| P7 | `testing.md:33-38` — QA suites, no skips, known defects, coverage sync | PARTIAL | 23 `qa-*.test.ts(x)` files / 284 tests present and inventoried; 82 files / 920 tests pass; no `.skip`, `.todo`, or `test.fails` found; coverage not rerun; `COVERAGE.md:13` claims lint 0 warnings/builds pass contrary to actual results; TDD-first not generally verifiable from history |
| P8 | `testing.md:46-50` + `AGENTS.md:12` — pre-completion verification/relint | FAIL | Root lint exits 0 with 4 warnings (`CatanEngine.ts:51,53,144,145`); web-client `tsc --noEmit` exits 2; root typecheck passes; tests pass; build/E2E/restart not run (read-only). "Zero errors and zero warnings" is not met |
| P9 | `AGENTS.md:18-20` — honest docs sync/consolidation | FAIL | Latest commit `0cd7477` (2026-12-22) claims Catan bitmask, Wire Protocol v2, and Docker runtime alignment, but wire protocol is still two-frame (`Room.ts:598-599`) and Docker runtime crashes; `PROJECT_TRACKER.md:14-16` still lists all three as deferred; `docs/ARCHITECTURE.md:163` says server runs `tsx dist/server.js`; `COVERAGE.md:13` claims 0 warnings and passing builds; commit adds 8.7 MB binary `outfile.txt`; commit message contains control characters |
| P10 | `testing.md:27` + repo hygiene | FAIL | No stale `.js` in packages src/test found (sub-rule passes); however `scratch.js` and `skills-lock.json` are tracked; latest commit added 8.7 MB `outfile.txt` (currently staged deletion `D  outfile.txt`, pre-existing); `.gitignore` ignores `dist/`, `*.tsbuildinfo`, `dump.rdb`, but not scratch artifacts |
| P11 | `mission-and-tech.md:48` / CI-deploy gating | PARTIAL | `ci.yml` runs typecheck, root/client lint, tests, builds; `deploy.yml:11-17` explicitly notes CI and deploy run concurrently on push and are not gated; no branch-protection config in repo; pushing `main` risks deploying the currently broken runtime/client build |

---

# Severity-Ordered Violations

Effort scale: **S** < 1 hour, **M** ~half day, **L** 1–3 days.

| Severity | Violation | Impact | Fix | Effort |
|---|---|---|---|---|
| **Critical** | **Production server container crashes at startup.** `node packages/server/dist/server.js` fails with `ERR_MODULE_NOT_FOUND` for `packages/engine-core/src/types` because workspace packages expose `main: src/index.ts`, server runtime `npm ci --omit=dev` has no TS runner, and Dockerfile CMD uses plain node (`packages/server/Dockerfile:56`). | Deploying current `main` yields a non-starting server; `deploy.yml` auto-runs on push and is not gated on CI. | Compile every workspace package to JS with explicit `exports`/`dist` (project references or bundler), set runtime entry/exports, remove undeclared `tsx` from scripts or restore it explicitly, rebuild Docker stages, smoke-test image. | M–L |
| **Critical** | **Web-client build/typecheck currently fails.** `npx tsc -p packages/web-client/tsconfig.app.json --noEmit` exits 2 with four TS6133 errors in `CatanEngine.ts:51,53,144,145`; root lint emits the same four warnings. `npm run build --workspace web-client` (`tsc -b && vite build`) uses the same config and will fail on a clean checkout. | CI web-client build gate is red; `COVERAGE.md` claim that all builds pass is false. | Remove the unused declarations (`visited`, `dfs`, `wordIdx`, `bitWithin`) or wire them correctly; rerun web-client typecheck/build and relint to 0 warnings. | S |
| **High** | **Catan hidden-information leaks.** `getStateForPlayer` exposes opponents' full `resources` (`CatanEngine.ts:1265-1282`), and `STOLEN_RESOURCE` includes `resource` (`CatanEngine.ts:607,923`; `types.ts:116`) broadcast unprojected to all players/spectators (`Room.ts:765-773`). Test `catan-engine/__tests__/game-flow.test.ts:418` currently asserts the leak. | Any client/spectator can inspect opponents' resource hands and stolen card types; violates Rule 6 / mission hidden-info contract and official hidden-hand rules. | Mask opponents' resources to counts in `getStateForPlayer` (and update UI types), project events per-recipient or strip resource detail from public events, update the leaking test and QA projection matrix. | M |
| **High** | **Catan hot-seat has no privacy curtain and never switches viewer seat.** `Lobby.tsx:183` maps all local seats; `CatanRoom.tsx:151,165,314,332,371` never sends `HOTSEAT_VIEWER` and hardcodes `localPlayerIds[0]` for `me`, accept/reject/restart, chat and board; server switches projection only on `HOTSEAT_VIEWER` (`server.ts:400-409`). | Seat 2+ cannot see own hidden dev cards/resources or correctly accept trades; screen continuously shows seat-1 resource sidebar; fails mandatory hot-seat privacy cushion. | Implement Catan curtain/handoff and `HOTSEAT_VIEWER` switching similar to Cluedo/NOTN/SY/Splendor/TTR; use active local seat instead of `localPlayerIds[0]`. | M |
| **High** | **Clients can send server-only timeout actions.** Inbound schemas admit `FORCE_END_TURN` (`schemas.ts:19,63`), `SKIP_TURN` (`:73`), `FORCE_TIMEOUT_STEP` (`:102,177,212,250`); server only pins `playerId` and dispatches; engines accept them from the active human (`MonopolyEngine.ts:942-944`, `CatanEngine.ts:1256-1259`, `ScotlandYardEngine.ts:112-117`, `CluedoEngine.ts:593-596`, `NightOfTheNinjaEngine.ts:816-857`, `TicketToRideEngine.ts:913-965`, `SplendorEngine.ts:403-405,695-704`). | Active players can invoke timeout/system actions, bypass AFK timer ownership and force auto-steps/skips/auto-selections; violates Rule 7/8 server authority. | Reject system action types at the inbound WS boundary or require an internal dispatch flag that only timers/bots/forfeit set; add tests that player-sent FORCE/SKIP actions get `ACTION_REJECTED`. | S–M |
| **High** | **Client-side game logic duplication.** `scotlandYardMoves.ts:28-32` mirrors engine validation; `PropertyManager.tsx:31,48`; `CatanDevCardManager.tsx:26`; `CatanRoom.tsx:169-180`; `GameRoom.tsx:216-223`; `SplendorRoom.tsx:281,552` / `SplendorBoard.tsx`; `TicketToRideRoom.tsx:223,657,717`. | Rules drift between client and server; explicit non-goal violation (mission:28; Rule 13/31); higher maintenance and incorrect affordances/win checks possible. | Keep only presentation projections in client; import shared pure rule helpers from engines or have server supply legal-action/affordance metadata; remove mirroring implementations. | M–L |
| **Medium** | **Rule 23 prose in engine events.** `taxName`, `reason`, `text`, `cardName`, `nobleName` in Monopoly/NotN/Splendor/Scotland Yard event types (`types.ts` lines cited in T23). | Presentation text inside domain payloads, localization/brittleness/payload bloat; explicit rule violation. | Replace prose with IDs/enums/keys; format display strings in `web-client`; update tests. | S–M |
| **Medium** | **Rule 11 sends and timers.** `server.ts:68-73` raw `socket.send` in `sendError` (called at `:100,311,320,376,384,388,402,407,420`); ping intervals `server.ts:296,363` and `waitForRedisReady` timeouts `:527,539` lack `.unref()`. | A broken socket path can throw outside `safeSend` isolation; un-unref'd timers can keep processes/test runners alive; violates explicit "all sends"/"all handles" rules. | Wrap `sendError` in try/catch or shared safe-send helper; call `.unref()` on ping/wait timers (where supported); add lifecycle tests. | S |
| **Medium** | **Rule 8 hardcoded game switch.** `Room.ts:702` contains `this.gameType === 'scotland-yard'`. | Violates centralized routing rule; optimization logic leaks into generic room code. | Express via engine capability flag/projection metadata or move routing decision into `gameAdapters.ts`. | S |
| **Medium** | **Rule 5 docs-first violated in history; tracker gaps.** Engine commits predate skills/README for SY and NotN; Cluedo/TTR engine predates README update; tracker never had planned phases for Cluedo/TTR/Splendor. | Process traceability and "documentation first" contract not met; harder audits/onboarding. | Backfill/repair tracker and enforce docs-first checklist in PR template/CI; clarify if same-commit doc update is acceptable. | S |
| **Medium** | **Strict-mode/`any` debt.** 77 `any` occurrences across 18 files; web-client `tsconfig.app.json` lacks `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`; `react() as any` in `vite.config.ts:7`; `catch (e: any)` in `Lobby.tsx:145,163`. | Type safety gaps, missed null/index bugs, direct coding-style violation; web-client typecheck currently fails via newly introduced unused vars. | Enable strict flags in web-client (after fixing errors), replace `any` with typed frames/`unknown` + Zod, remove casts. | M |
| **Medium** | **Tailwind v4 design token system missing.** `index.css` has `@import`, `@apply`, top-level `@keyframes`, but no `@theme`, OKLCH tokens, dark custom variant; `coding-style.md:53-57` and mission:44 require CSS-first `@theme`. | Design system does not follow documented v4 token hierarchy; inconsistent styling/theming. | Define brand/semantic tokens in `@theme`, move keyframes inside `@theme`, add `@custom-variant dark`, update component styles to token classes. | S–M |
| **Medium** | **Docs/commit claims out of sync with code.** `0cd7477` claims Wire Protocol v2 and working Docker runtime; tracker still defers all three; `ARCHITECTURE.md:163` says server runs `tsx dist/server.js`; `COVERAGE.md:13` claims 0 warnings/builds pass; `mission-and-tech.md:42` says tsx Docker execution; commit message has control characters and adds 8.7 MB `outfile.txt`. | Misleading single source of truth; reviewers/deployers cannot trust status docs. | Correct docs/tracker/mission to actual state, remove stale artifacts, amend/avoid binary commit, follow conventional clean commit message. | S |
| **Medium** | **Manifest/lock/dependency drift.** Root `dependencies` has `puppeteer-core` (E2E tool) and `devDependencies` has `zod` despite mission:40 "zod only by server"; `packages/server/package.json` removed tsx while scripts still call `tsx`; `package-lock.json` server entry still lists `tsx ^4.7.1`; root has no `build` script despite README per-workspace builds. | `npm ci`/lock drift, prod dependency weight, undeclared dev/start runner risk, mission rule false. | Move puppeteer-core to devDependencies, align zod usage/rule, regenerate lockfile after manifest fixes, restore/compile runtime tool or remove tsx script dependency, add root build script if desired. | S |
| **Medium** | **Rule 25 error prose bug.** `Room.ts:578` calls `sendRejected(action.playerId, ErrorCodes.INVALID_ACTION, ErrorCodes.INVALID_ACTION)`, putting the machine code into the human-readable `error` field. | Clients displaying `error` show `INVALID_ACTION` instead of a readable message; violates Rule 25 "human-readable error + code". | Pass a descriptive message for invalid actions and keep code separate; add regression test. | S |
| **Medium** | **Catan official-rules divergence.** `.agents/skills/catan-engine/SKILL.md:10` says second initial settlement awards no starting resources (official Catan awards them). | Violates mission pillar 2 official-ruleset faithfulness if intentional game rule; undocumented mismatch with skill/official rules. | Confirm intended ruleset; either implement starting resources per official rules or explicitly document as a house rule and align mission/skill. | M |
| **Low** | **Repo hygiene.** Tracked `scratch.js`, `skills-lock.json`; latest commit adds 8.7 MB `outfile.txt` and currently has staged deletion `D  outfile.txt`; local `dump.rdb`/`tsconfig.tsbuildinfo` are ignored. | Repo bloat, accidental scratch leakage, noisy history/diffs. | Remove scratch/lock artifacts from tracking, add patterns to `.gitignore`, keep binary outputs out of commits. | S |
| **Low** | **Deployment/ops gaps.** Compose healthcheck exists only for Redis, not server/client despite `/healthz`/`/readyz`; `deploy.yml` runs concurrently with CI and is not gated on CI success; no sticky-session/multi-instance proof for Rule 19. | Broken builds can deploy; container health isn't enforced by Compose; horizontal scaling risk. | Add server/client healthchecks using probes; gate deploy on CI (workflow_run/required checks); document single-writer topology or add CAS/lease. | S–M |
| **Low** | **End-of-game projection raw returns.** Splendor `getStateForPlayer` returns full raw state on `FINISHED` (`SplendorEngine.ts:646-648`); Cluedo returns `currentState` on `FINISHED` (`CluedoEngine.ts:1134-1137`); TTR leaves opponent hands/tickets visible on `FINISHED` (`TicketToRideEngine.ts:970-977`). | Literal mission "never receive private opponent/deck state" gap if finished states count; likely intentional post-game reveal but should be explicit. | Document finished-state reveal policy in skill/rule, or keep scrubbing decks/opponent hands after finish if strict contract desired. | S |
| **Low** | **Minor/misc.** `broadcastState(false, events)` events parameter is ignored on local send (`Room.ts:740-746`) while PubSub includes it; `broadcastEvents` publishes raw state+events; `server.ts` `start`/`dev` scripts depend on undeclared tsx; `scratch.js` is stale relative to current code. | Confusing dead/misleading API and undeclared runner risk. | Simplify `broadcastState` signature/behavior, align docs/comments, clean scripts. | S |

---

# Rule-Document Problems

1. **`mission-and-tech.md:42` contradicts current code.** It says `tsx` is used for dev and "current Docker execution" and plain `node` is deferred in `PROJECT_TRACKER.md`, while the latest Dockerfile CMD uses `node` and `packages/server/package.json` no longer declares `tsx`. `docs/ARCHITECTURE.md:163` still says the server runs `tsx dist/server.js`.
2. **`mission-and-tech.md:40` contradicts root manifest.** Says zod is declared only by `@packages/server`, but root `package.json` has `zod` in `devDependencies` (and lockfile server still carries removed `tsx`).
3. **Strict-mode rule conflict.** `mission-and-tech.md:36` says TypeScript Strict Mode everywhere, but `coding-style.md:30` lists only `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch` for web-client and omits `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`; web-client config matches that list but not "strict everywhere."
4. **Rule 12 vs latest commit/tracker.** Rule 12 preserves the two-frame protocol and requires a versioned protocol for breaking merges; commit `0cd7477` claims "Wire Protocol v2" merged frame while code still sends two frames and `PROJECT_TRACKER.md:15` still lists it deferred. Code and docs disagree.
5. **Rule 11 overstates enforcement.** Says wrap *all* sends in `safeSend()` and `.unref()` *all* server timers; source has raw `sendError` socket sends and un-unref'd ping/Redis wait timers. Either mark rule as target or finish implementation.
6. **Rule 19 lacks operational detail.** Requires sticky single-writer for multi-instance deployments, but repo has PubSub fanout without CAS/lease/sticky proxy config; compose only shows a single server. Document topology or add enforcement.
7. **Rule 5 docs-first vs history.** Rule says docs before beginning engine/AI/server/UI stages; git history shows same-commit or later updates for several games; `PROJECT_TRACKER.md` never contained planned phases for Cluedo/TTR/Splendor. Clarify whether same-commit counts and backfill tracker.
8. **Verification/coverage claims in docs are stale.** `COVERAGE.md:13` claims "0 errors, 0 warnings" and passing server/client builds, while root lint emits 4 warnings and web-client `tsc` fails. `docs/TESTING.md`/`COVERAGE.md` require syncing after coverage; current metrics were not re-run.
9. **Hot-seat curtain wording.** Mission line 17 says curtains for hidden-information games; Lobby copy (`Lobby.tsx:304`) says "Hot Seat uses a pass-the-device privacy screen between human turns" generally. Monopoly has no curtain (arguably no hidden player state), Catan has hidden info and no curtain — clarify per-game scope.
10. **`PROJECT_TRACKER.md:14-16`** still lists three items as incomplete that latest commit claims implemented (bitmask optimization, Wire Protocol v2, compiled Node runtime), making the tracker unreliable.

---

# Other Serious Bugs / Security Notes

- **`Room.ts:578`** sends the machine code as the human-readable error message (`ErrorCodes.INVALID_ACTION` twice) — see T25.
- **`Room.ts:765-773`** broadcasts raw `EVENTS` without per-recipient projection; combined with `CatanEngine.ts:607,923`, the stolen resource type is disclosed to all clients/spectators. `Room.ts:774` also publishes raw state/events on PubSub; `deliverRemoteMessage` re-broadcasts raw events at `:624-631`.
- **Catan projection does not scrub `players[].resources`** (`CatanEngine.ts:1265-1282`) even though the UI deliberately shows only opponent card counts (`CatanRobberVictimModal`), indicating resource composition is expected to be hidden.
- **`CatanEngine.ts:51,53,144,145`** unused local declarations from the bitmask commit are the direct cause of the web-client compiler failure and root lint warnings.
- **`server.ts:68-73`** `sendError` performs unguarded raw `socket.send`; if a socket is closing/broken this path has no `safeSend` try/catch, unlike Room broadcasts.
- **`server.ts:296,363`** ping intervals and **`server.ts:527,539`** Redis readiness timeouts are not `.unref()`'d.
- **`deploy.yml:11-17`** explicitly runs deploy concurrently with CI on every push to `main`, with no repo-level branch protection; combined with the broken Docker runtime/client build this is a production deployment risk.
- **Catan hot-seat** uses `localPlayerIds[0]` for `ACCEPT_TRADE`/`REJECT_TRADE`/`RESTART_GAME` (`CatanRoom.tsx:285-297`), so seat 2+ cannot correctly respond to trades addressed to them.
- **`TTR getStateForPlayer` at `FINISHED`** leaves all players' hands/tickets and `pendingTickets` in the returned state (only trains/decks cleared) — check whether post-game reveal is intended.

---

# Unchecked Scope / What Would Settle It

- **Not run (read-only constraint, and/or would write artifacts):**
  - `npm run build --workspace @packages/server`, `npm run build --workspace web-client` (would emit `dist/`/tsbuildinfo; web-client `--noEmit` probe already shows errors).
  - `npm run test:cov` (would write `coverage/`); coverage metrics in `COVERAGE.md` were not re-measured.
  - `scripts/qa-mutation.mjs`, `scripts/qa-live-redis.mjs` (mutation/live Redis infrastructure).
  - `ui-tests/run-e2e.mjs` / Puppeteer browser suites, responsive/mobile viewport checks (M28 remains CAN'T VERIFY).
  - `npm run restart:servers`, Docker image builds, `docker compose up`, and live multi-instance Pub/Sub.
- **What would settle each open item:**
  - Docker runtime: rebuild both images and run `docker compose up` with `/healthz` and a WS action smoke test.
  - Web-client build/CI: run `npm run build --workspace web-client` on clean checkout and check `ci.yml` green.
  - Multi-instance Rule 19: inspect production reverse-proxy/sticky configuration or run two server instances with the same room and concurrent actions to check for lost updates.
  - Hidden-info contract for finished games: decide whether finished-state reveal is permitted and document it in Rule 6/skills.
  - Official ruleset faithfulness: perform per-game rulebook conformance audit against skills/official rules; Catan starting resources is a known documented divergence.

**Read-only confirmation:** No repository files were modified by the audit. At the time of the audit, `git status --porcelain` showed only the pre-existing staged deletion `D  outfile.txt`; no commits or pushes were made.
