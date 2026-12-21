# Testing & QA Guide

This document describes how the platform is tested: the test layers, exact commands, QA-suite inventory, defect policy, coverage methodology, stress benchmarks, mutation harness, live-Redis checks, and browser E2E flows.

For per-file coverage numbers, see [COVERAGE.md](../COVERAGE.md). For CI/deployment layout, see [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## 1. Test Layers

The project uses four complementary layers:

| Layer | Location | Purpose | Current snapshot |
| --- | --- | --- | --- |
| **Baseline unit & integration tests** | `packages/*/test/**`, `packages/*/__tests__/**`, `packages/web-client/src/**/__tests__/**` | Original TDD suite for engines, AI, server, and React components | **46 files / 534 tests**, all passing |
| **QA suite** | `qa-*.test.ts` / `qa-*.test.tsx` alongside baseline tests | Adversarial invariants, malformed/prototype-key inputs, hidden-information projections, HTTP/WS integration, stress/fault injection, RTL component tests | **19 files / 260 tests** — all 260 passing (including 26 resolved defect regressions) |
| **QA tooling** | `scripts/qa-mutation.mjs`, `scripts/qa-live-redis.mjs` | Mutation resistance and real-Redis infrastructure verification | 24/24 mutants killed; live Redis checks passing |
| **Browser E2E** | `ui-tests/*.e2e.mjs` | Real Chrome via `puppeteer-core` against live server + client | 3 scripts passing |

**Root Vitest total:** **65 files / 794 tests** — **794 passed**, **0 failed**, **0 skipped**.

> All 10 confirmed defects (`BUG-001`..`BUG-010`) are now resolved and their 26 regression tests pass under `qa-known-defects.test.ts`.

`vitest.config.mts` defines the workspace as `packages/*`; root `npm test` runs every package project, including `web-client`.

---

## 2. Commands

### Core verification

```bash
# Full workspace test run (65 files / 794 tests, all passing)
npm test

# Run one package/test file
npx vitest run packages/server/test/qa-rooms.test.ts
npx vitest run packages/engine-core/test/qa-known-defects.test.ts

# Coverage
npm run test:cov

# Static checks
npm run typecheck
npm run lint
npm --prefix packages/web-client run lint

# Production builds
npm run build --workspace @packages/server
npm run build --workspace web-client
```

### QA tooling

```bash
# Mutation resistance (requires target production files to be git-clean)
node scripts/qa-mutation.mjs

# Live Redis smoke test (requires redis-server on PATH and tsx)
npx tsx scripts/qa-live-redis.mjs
```

### Browser E2E

Start the backend and frontend first, then run each script from the repository root:

```bash
# Terminal 1: Fastify + WS server on :3000
npm run dev --workspace @packages/server

# Terminal 2: Vite dev server on :5173
npm run dev --workspace web-client

# Terminal 3: browser suites
node ui-tests/rooms-browser.e2e.mjs
node ui-tests/ai-bots.e2e.mjs
node ui-tests/night-of-the-ninja.e2e.mjs
```

Optional real Redis persistence (in-memory fallback is used when `REDIS_URL` is unset):

```bash
# Docker
docker run -d --name redis -p 6379:6379 redis:alpine

# Or local binary (no persistence)
redis-server --port 6379 --save "" --appendonly no

# Set before starting the server
REDIS_URL=redis://127.0.0.1:6379
```

`ui-tests/*.e2e.mjs` use Chrome at `C:/Program Files/Google/Chrome/Application/chrome.exe` (or Edge fallback), wait for the app, collect console/page/network failures, and print `=== RESULT: PASS ===` on success. See the `ui-testing` skill for authoring conventions.

---

## 3. QA Suite Inventory

| QA file | Tests | Baseline result | Focus |
| --- | ---: | --- | --- |
| `packages/engine-core/test/qa-core.test.ts` | 8 | 8 pass | Game config ranges, `isGameType`, Fisher-Yates `shuffleArray` |
| `packages/engine-core/test/qa-known-defects.test.ts` | 5 | 5 pass | BUG-001 prototype-key rejection in `isGameType` |
| `packages/monopoly-engine/test/qa-invariants.test.ts` | 24 | 24 pass | Player bounds, determinism, deep-freeze immutability, malformed actions, legal-action walks, hidden-info projection, house/legality gating |
| `packages/monopoly-engine/test/qa-known-defects.test.ts` | 2 | 2 pass | BUG-002 illegal `BUY_HOUSE` on Railroad/Utility |
| `packages/catan-engine/__tests__/qa-invariants.test.ts` | 18 | 18 pass | Player bounds, immutability, malformed actions, restart, randomized legal walks, hidden-info matrix (deck/hands/dev cards) |
| `packages/catan-engine/__tests__/qa-known-defects.test.ts` | 6 | 6 pass | BUG-004 prototype-key vertex/edge IDs return failed `Result` |
| `packages/scotland-yard-engine/__tests__/qa-invariants.test.ts` | 32 | 32 pass | Bounds, immutability, malformed/restart actions, hidden Mr. X projection, trapped-Mr.-X win, special rules, legal walks |
| `packages/night-of-the-ninja-engine/__tests__/qa-invariants.test.ts` | 29 | 29 pass | Bounds, immutability, malformed/restart actions, full-game walks, hidden hand/House/token/knowledge projection matrix |
| `packages/night-of-the-ninja-engine/__tests__/qa-known-defects.test.ts` | 4 | 4 pass | BUG-003 strict boolean for unknown action types; BUG-005 missing payload rejected cleanly |
| `packages/ai/test/qa-ai.test.ts` | 22 | 22 pass | Bot determinism, legality across all four games, hidden-information discipline, `BotController` full games, tick clamping/start-stop idempotence |
| `packages/ai/test/qa-known-defects.test.ts` | 2 | 2 pass | BUG-009 CatanBot `BUILD_ROAD`, dev card plays, and full-game completion |
| `packages/server/test/qa-schemas.test.ts` | 10 | 10 pass | Shared ID schema, per-game Zod schemas, malformed/prototype-key payload rejection |
| `packages/server/test/qa-redis.test.ts` | 13 | 13 pass | `redisReplacer`/`redisReviver` Infinity/NaN round-trip, in-memory fallback, snapshot coalescing, rehydration resilience |
| `packages/server/test/qa-pubsub.test.ts` | 6 | 6 pass | Pub/Sub publish/subscribe/unsubscribe, tagged JSON, malformed payload handling, cleanup with fake Redis clients |
| `packages/server/test/qa-http-ws.test.ts` | 19 | 19 pass | HTTP validation/defaults/join/spectate/directory, WS auth/projections/anti-spoofing, chat history, token-bucket flood protection |
| `packages/server/test/qa-stress.test.ts` | 9 | 9 pass | Scale (10/100/1000 rooms), dispatch/chat endurance, cleanup sweep, `MAX_ROOMS`, rehydration fault injection, strategy failure isolation |
| `packages/server/test/qa-known-defects.test.ts` | 7 | 7 pass | BUG-006 stale close isolation, BUG-007 invalid directory filter 400, BUG-001 prototype gameType 400, BUG-008 rate limit 429, BUG-010 safe broadcast send |
| `packages/web-client/src/components/__tests__/qa-components.test.tsx` | 18 | 18 pass | React Testing Library coverage for `CatanDevCardManager`, `CatanDiscardModal`, `CatanRobberVictimModal`, `CatanTradeManager`, `RulebookModal` |
| **Total** | **260** | **260 pass / 0 fail** | |

### Testing techniques used

- **Seeded deterministic RNG:** local `mulberry32`/`DeterministicRNG` providers seed every shuffle/roll so runs are reproducible; no engine test calls `Math.random()`.
- **Immutability checks:** states are deep-frozen and `structuredClone`d before reductions; tests assert the input JSON is unchanged and the reducer returns a new state.
- **Randomized legal-action walks:** seeded walks repeatedly choose valid actions from `isValidAction` until terminal conditions, asserting no throws and preserving invariants at every step.
- **Hidden-information projection matrices:** for every viewer (each player, spectator) tests compare visible vs. masked fields for Catan decks/dev cards, Monopoly decks, Scotland Yard Mr. X position, and Night of the Ninja hands/Houses/tokens/private knowledge.
- **Malformed-input and prototype-key fuzzing:** actions/IDs/chat payloads exercise `__proto__`, `constructor`, `toString`, `hasOwnProperty`, missing fields, wrong types, blanks, and out-of-range values.
- **Deterministic time:** cleanup/forfeit/token expiry tests fake `setInterval`/`clearInterval`/`Date` while preserving real `process.hrtime` for metric measurement.
- **Real HTTP/WS loop:** `qa-http-ws.test.ts` uses `app.inject()` for HTTP and binds a local ephemeral port with real `ws` clients for WebSocket flows.
- **Fault injection:** mock `RedisStore` rejections, malformed/unknown snapshots, throwing bot strategies, and throwing socket `send()` callbacks verify isolation and recovery.

---

## 4. Known-Defect Policy & Defect Register

The QA suite keeps confirmed bugs as normal failing tests under `qa-known-defects.test.ts`. This preserves executable reproductions and prevents regressions without hiding failures.

**Rules for known-defect tests:**
- Do not use `.skip`, `.todo`, `test.fails`, or weakened assertions to silence them.
- Do not delete a failing reproduction unless the defect is fixed or intentionally invalidated.
- When a defect is fixed, make the reproduction pass, move/remove it from the `*-known-defects` file as appropriate, and update this document plus [COVERAGE.md](../COVERAGE.md).
- `npm test` (and CI `npm run test`) will exit non-zero while any known-defect reproduction fails; that is expected current state, not test flakiness.

### Defect register (10 resolved defects / 26 regression tests)

All 10 confirmed defects are now **fixed**, and their 26 regression tests in `qa-known-defects.test.ts` pass:

| ID | Severity | Area | Summary | Regression tests | Status |
| --- | --- | --- | --- | ---: | --- |
| **BUG-001** | Medium | `engine-core` + server | `isGameType()` now uses `Object.prototype.hasOwnProperty.call(GAME_CONFIGS, value)` and `server.ts` validates `ENGINES` via own-property check; `POST /rooms` returns `400 { error: 'Unknown game type' }`. | 5 engine-core + 3 server | Fixed |
| **BUG-002** | Medium | Monopoly engine | `isValidAction()` checks `space.type === 'PROPERTY'`, `space.colorGroup`, and `space.housePrice`, rejecting `BUY_HOUSE`/`SELL_HOUSE` on Railroads and Utilities. | 2 | Fixed |
| **BUG-003** | Low | Night of the Ninja engine | `isValidAction()` includes a `default: return false;` branch so unknown action types always return `false`. | 3 | Fixed |
| **BUG-004** | Medium | Catan engine | Board/graph lookups use an own-property helper (`getOwn`), so prototype keys as vertex/edge IDs return `{ success: false }` without throwing. | 6 | Fixed |
| **BUG-005** | Low | Night of the Ninja engine | `resolveCardActionValid` checks `!payload \|\| typeof payload !== 'object'` before reading `payload.subType`. | 1 | Fixed |
| **BUG-006** | High | Server WebSocket | `Room.removeConnection` and `removeSpectatorConnection` accept an optional `connection` identity and ignore superseded/stale socket closes. | 1 | Fixed |
| **BUG-007** | Low | Server HTTP | `GET /rooms?gameType=<invalid>` returns `400 { error: 'Unknown game type' }` instead of falling through to the unfiltered directory. | 1 | Fixed |
| **BUG-008** | Medium | Server HTTP | HTTP routes are registered inside an encapsulated `fastify.register(...)` plugin after `@fastify/rate-limit`, enforcing the 100 req/min limit. | 1 | Fixed |
| **BUG-009** | Medium | AI | `CatanBot` now proposes `BUILD_ROAD`, plays `ROAD_BUILDING`/`YEAR_OF_PLENTY`/`MONOPOLY`, uses port-aware bank trades, and completes all-bot games. | 2 | Fixed |
| **BUG-010** | Medium | Server broadcast | `Room.safeSend()` isolates per-connection `send()` failures so healthy clients receive frames and `Room.dispatch()` never throws. | 1 | Fixed |

Reproduce any file individually, for example:

```bash
npx vitest run packages/engine-core/test/qa-known-defects.test.ts
npx vitest run packages/server/test/qa-known-defects.test.ts
npx vitest run packages/ai/test/qa-known-defects.test.ts
```

---

## 5. Coverage Methodology

Coverage is collected with **Vitest + `@vitest/coverage-v8`** using the root workspace config (`all: false`, import-graph coverage):

```bash
npm run test:cov
```

Latest measured snapshot (2026-12-21, full suite including QA tests):

| Metric | Coverage |
| --- | ---: |
| Statements | **88.03%** |
| Branches | **79.70%** |
| Functions | **85.85%** |
| Lines | **90.43%** |

See [COVERAGE.md](../COVERAGE.md) for the component table, per-file details, and known coverage exceptions. Important caveats:

- The default unit coverage run executes `RedisStore` with no `REDIS_URL` (in-memory fallback), so live `ioredis` branches are not part of the V8 percentage; they are exercised functionally by `scripts/qa-live-redis.mjs` and the real-Redis E2E run.
- Presentational/room UI shells have lower statement coverage than supporting modals/managers; complex room flows are covered by Puppeteer E2E rather than RTL.
- Regenerate coverage and update both [COVERAGE.md](../COVERAGE.md) and this document after adding/removing tests.

---

## 6. Stress, Performance & Fault Injection

`packages/server/test/qa-stress.test.ts` asserts logical capacity, cleanup, and recovery invariants; wall-clock timings are printed as `QA_METRIC <name> <json>` and are also written (best effort) to `%TEMP%/opencode/qa-stress-metrics.json` on Windows. Treat timings as machine-dependent trend data rather than pass/fail thresholds.

Latest measured run:

| Scenario | Measurement |
| --- | --- |
| 10 rooms: create / 30 lookups / directory / remove | 1.26 ms / 0.93 ms / 0.15 ms / 0.18 ms |
| 100 rooms: create / 300 lookups / directory / remove | 2.90 ms / 5.81 ms / 0.13 ms / 0.18 ms |
| 1,000 rooms: create / 3,000 lookups / 500-entry directory / remove | 24.41 ms / 36.95 ms / 1.40 ms / 3.11 ms (~40,962 creates/s, ~81,182 lookups/s) |
| Dispatch endurance: 50 rooms, 4,000 dispatches | 293.89 ms (~13,611 dispatches/s; 16,100 broadcast frames) |
| BotController sweep: 100 bot rooms, 60 ticks | 47.41 ms (~1,265 ticks/s) |
| Chat endurance: 20 rooms, 4,000 messages × 3 recipients | 56.48 ms (~70,823 msg/s; 12,000 frames) |
| Cleanup sweep (5 simulated minutes): 400 rooms | 200 idle removed, 200 fresh kept, 50 tokens revoked, 50 stale turns forfeited; synchronous sweep 2.77 ms |
| Rehydration fault injection: 100 Redis keys | 70 restored, 10 legacy codes minted, 10 malformed skipped, 10 unknown-game skipped, 10 rejected gets skipped; 11.45 ms |
| `MAX_ROOMS = 10000` capacity guard | Rejects beyond cap and drains cleanly afterward |

Fault cases covered elsewhere in QA tests include: Redis `set`/`get` rejections, malformed snapshots, unknown game types during rehydrate, throwing bot strategies, throwing socket `send()` (BUG-010), WS flood token buckets, and cleanup-sweep interactions with active/expired tokens and disconnected turns.

---

## 7. Mutation Testing

**Harness:** `scripts/qa-mutation.mjs` (custom isolated runner; Stryker is not installed and no dependency was added). Run:

```bash
node scripts/qa-mutation.mjs
```

**How it works:**
1. Refuses to mutate any target file that has uncommitted changes (`git status --porcelain` must be clean for that file).
2. Backs up exact file bytes and SHA-256 hashes before starting.
3. Applies one targeted source mutation at a time (each `find` snippet must occur exactly once), runs the targeted passing QA/baseline test files, and expects a non-zero exit to count as **killed**.
4. If a mutant appears green, it re-runs once before declaring a survivor, ruling out a flaky pass.
5. Restores exact original bytes in `finally` plus `SIGINT`/`SIGTERM` handlers, verifies SHA-256 and global `git status`, and writes `%TEMP%/opencode/qa-mutation-results.json`.
6. Results are scoped to the passing tests associated with each mutant (known-defect tests are not part of scoring).

**Final result:** **24 valid mutants, 24 killed, 0 survived, 0 invalid → 100% mutation score**, integrity verified.

| ID | Mutation | Target file |
| --- | --- | --- |
| M01 | `isGameType` accepts every non-empty string | `engine-core/src/gameConfig.ts` |
| M02 | Catan `minPlayers` 3 → 2 | `engine-core/src/gameConfig.ts` |
| M03 | Monopoly `maxPlayers` 8 → 6 | `engine-core/src/gameConfig.ts` |
| M04 | Monopoly `ROLL_DICE` legality inverted | `monopoly-engine/src/MonopolyEngine.ts` |
| M05 | Monopoly `END_TURN` allowed before rolling | `monopoly-engine/src/MonopolyEngine.ts` |
| M06 | Catan projection leaks ordered `devCardDeck` | `catan-engine/src/CatanEngine.ts` |
| M07 | Catan projection leaks opponents' `developmentCards` | `catan-engine/src/CatanEngine.ts` |
| M08 | Scotland Yard projection leaks Mr. X position | `scotland-yard-engine/src/ScotlandYardEngine.ts` |
| M09 | Scotland Yard trapped Mr. X win check disabled | `scotland-yard-engine/src/ScotlandYardEngine.ts` |
| M10 | `Room.removeConnection` forgets disconnect timestamp | `server/src/Room.ts` |
| M11 | `MAX_CHAT_HISTORY` 50 → 40 | `server/src/Room.ts` |
| M12 | Chat length validation drops max-length check | `server/src/Room.ts` |
| M13 | Spectator state uses raw unprojected state | `server/src/Room.ts` |
| M14 | `RoomManager.MAX_ROOMS` 10000 → 5000 | `server/src/RoomManager.ts` |
| M15 | `resolveRoom` ignores invite codes | `server/src/RoomManager.ts` |
| M16 | Public directory includes private rooms | `server/src/RoomManager.ts` |
| M17 | `POST /rooms` accepts playerCount above maxPlayers | `server/src/server.ts` |
| M18 | `idSchema` stops rejecting blank/overlong IDs | `server/src/schemas.ts` |
| M19 | `nonnegativeInt` accepts negative integers | `server/src/schemas.ts` |
| M20 | `redisReplacer` loses Infinity tag | `server/src/RedisStore.ts` |
| M21 | `redisReviver` maps NaN tag to 0 | `server/src/RedisStore.ts` |
| M22 | BotController tick clamp lowered 10 → 1 | `server/src/BotController.ts` |
| M23 | BotController ignores Catan discard blockers | `server/src/BotController.ts` |
| M24 | CatanBot never buys development cards | `ai/src/CatanBot.ts` |

The 24 mutants are a curated high-value set, not an exhaustive whole-repo mutation score. Add mutants as new rules/guards are added.

---

## 8. Live Redis Verification

`scripts/qa-live-redis.mjs` is a standalone smoke test that spawns an ephemeral `redis-server` on a random port (no persistence) and verifies the real `RedisStore` / `PubSubManager` paths that the in-memory unit environment does not cover:

```bash
npx tsx scripts/qa-live-redis.mjs
```

Checks performed:
- `RedisStore.isRedisConnected()` is `true` when `REDIS_URL` is set.
- `Infinity`, `-Infinity`, and `NaN` survive `redisReplacer` → Redis → `redisReviver`, including nested objects.
- `getKeys('pattern')` paginates across more than one `SCAN` page (250 keys with `COUNT 200`) and does not return unrelated keys.
- `del` removes keys and the smoke script cleans up after itself.
- Two `PubSubManager` instances using real Redis deliver a combined `{ state, events, timer }` message across the room channel with Infinity/NaN revived.
- Unsubscribing stops further delivery.

Expected output is JSON with `"ok": true` and all check flags `true`; it exits non-zero on failure and kills the ephemeral Redis server. (On some platforms an ioredis `ECONNRESET` notice may print during teardown when the spawned server is killed; it does not affect the result.)

Live Redis is also exercised end-to-end: starting the server with `REDIS_URL=redis://127.0.0.1:6379` during the browser E2E run persisted `room:*` snapshots and passed the AI-bots and Night of the Ninja suites (the rooms-browser suite uses the default in-memory path); all three scripts pass overall.

---

## 9. Browser E2E Suites

All scripts drive real headless Chrome via `puppeteer-core` against `http://localhost:5173` and `http://localhost:3000` (WS at `ws://localhost:3000`).

| Script | Scenarios | Result |
| --- | --- | --- |
| `ui-tests/rooms-browser.e2e.mjs` | Lobby directory empty state, public room create/list/join, in-game chat + quick emoji + history replay, spectator joins full room, private room hidden, game-type filter + show-all | **PASS** |
| `ui-tests/ai-bots.e2e.mjs` | Bot selector in Lobby, `bots:["p2"]` POST payload, bot seat not joinable, human roll starts game, bot autonomously resolves its turn, human drives subsequent turn | **PASS** |
| `ui-tests/night-of-the-ninja.e2e.mjs` | 4-player (1 human + 3 bots) creation, bot seats rejected for join, spectator sees masked hands/Houses, full 2-pass draft/night/reveal match to 10+ Honor Game Over, Play Again rematch reset, 4-human hot-seat privacy curtain handoff | **PASS** |

All three passed with **no console/page/network failures**. The AI-bots and Night of the Ninja suites were also run with a live `redis-server` backing the server process.

For writing new browser tests, follow `.agents/skills/ui-testing/SKILL.md` (locate buttons by text, read DOM room IDs, normalize CSS-uppercased text, attach failure collectors, clean up processes).

---

## 10. Adding Tests / Updating Docs

1. Put baseline package tests in the existing package test directory; put new QA adversarial tests in `qa-*.test.ts`/`qa-*.test.tsx` next to them.
2. Use deterministic RNG, deep-freeze immutability checks, and explicit `Result` assertions; never mutate production rules to make a test pass.
3. If you find a defect, add a failing reproduction under the package's `qa-known-defects.test.ts`, record an ID/severity/summary here and in [COVERAGE.md](../COVERAGE.md), and do not weaken or skip it.
4. Run `npm run typecheck`, `npm run lint`, `npm --prefix packages/web-client run lint`, and the relevant Vitest files. Run `node scripts/qa-mutation.mjs` if you changed guards/rules covered by mutants.
5. Regenerate coverage with `npx vitest run --coverage --coverage.reportOnFailure` and update counts/metrics in this file and [COVERAGE.md](../COVERAGE.md).
6. Keep `README.md`, `AGENTS.md`, and `ARCHITECTURE.md` test counts synchronized when the suite size changes.

### Evidence / result artifacts

- Root test output: `%TEMP%/opencode/qa-root-test-final.log` (or capture with `npm test`)
- Coverage log: `%TEMP%/opencode/qa-coverage2.log` / `qa-coverage-final.log`
- JSON per-test results: `%TEMP%/opencode/qa-results.json` (via `npx vitest run --reporter=json --outputFile=...`)
- Mutation results: `%TEMP%/opencode/qa-mutation-results.json`
- Stress metrics: `%TEMP%/opencode/qa-stress-metrics.json`
- Live Redis smoke: stdout JSON from `npx tsx scripts/qa-live-redis.mjs`
- Browser E2E: stdout `=== RESULT: PASS ===` from each script (logs in `%TEMP%/opencode/qa-e2e-*.log` for the QA run)
