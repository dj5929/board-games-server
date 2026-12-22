# Testing & QA Guide

Guide to the test layers, commands, QA inventory, defect register, coverage snapshot, stress benchmarks, mutation harness, live-Redis verification, and browser E2E suites.

For per-component V8 coverage, see [COVERAGE.md](../COVERAGE.md). For system architecture, see [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## 1. Test Layers

| Layer | Location | Purpose | Current Snapshot |
| --- | --- | --- | --- |
| **Baseline unit & integration** | `packages/*/test/**`, `packages/*/__tests__/**`, `packages/web-client/src/**/__tests__/**` | Core TDD suite for engines, AI, server, and React components | **55 files / 609 tests**, all passing |
| **QA suite** | `qa-*.test.ts` / `qa-*.test.tsx` alongside baseline tests | Adversarial invariants, prototype-key/malformed inputs, hidden-info matrices, HTTP/WS integration, stress/fault injection, RTL tests | **22 files / 275 tests**, all passing (incl. 27 resolved defect regressions) |
| **QA tooling** | `scripts/qa-mutation.mjs`, `scripts/qa-live-redis.mjs` | Curated mutation resistance & ephemeral real-Redis verification | 24/24 mutants killed; live Redis passing |
| **Browser E2E** | `ui-tests/*.e2e.mjs` + `ui-tests/run-e2e.mjs` | Headless Chrome/Edge via `puppeteer-core` against live server + client across all 7 games | 9 suites passing |

**Root Vitest total (`npm test`):** **77 files / 884 tests** — **884 passed**, **0 failed**, **0 skipped**. `vitest.config.mts` runs all `packages/*` projects, including `web-client`.

---

## 2. Commands

```bash
# Full workspace suite (77 files / 884 tests)
npm test

# Single file or coverage
npx vitest run packages/server/test/qa-http-ws.test.ts
npm run test:cov

# Static checks & builds
npm run typecheck
npm run lint
npm run lint --workspace web-client
npm run build --workspace @packages/server
npm run build --workspace web-client

# QA tooling
node scripts/qa-mutation.mjs          # Requires clean git status on mutated target files
npx tsx scripts/qa-live-redis.mjs     # Requires redis-server on PATH
```

### Browser E2E (`:3000` + `:5173`)

```bash
# Self-contained runner (starts server + client, runs suites, tears down cleanly)
node ui-tests/run-e2e.mjs all
node ui-tests/run-e2e.mjs monopoly catan scotland-yard night-of-the-ninja cluedo ticket-to-ride splendor

# Or start server and client in separate terminals and run suites individually
npm run dev --workspace @packages/server
npm run dev --workspace web-client
node ui-tests/rooms-browser.e2e.mjs
node ui-tests/ai-bots.e2e.mjs
node ui-tests/monopoly.e2e.mjs
node ui-tests/catan.e2e.mjs
node ui-tests/scotland-yard.e2e.mjs
node ui-tests/night-of-the-ninja.e2e.mjs
node ui-tests/cluedo.e2e.mjs
node ui-tests/ticket-to-ride.e2e.mjs
node ui-tests/splendor.e2e.mjs
```

Optional Redis persistence: `docker run -d --name redis -p 6379:6379 redis:alpine` (or `redis-server --port 6379 --save "" --appendonly no`) with `REDIS_URL=redis://127.0.0.1:6379`. See `.agents/skills/boardgame-web-client/SKILL.md` for E2E authoring conventions.

---

## 3. QA Suite Inventory

| QA File | Tests | Focus |
| --- | ---: | --- |
| `packages/engine-core/test/qa-core.test.ts` | 8 | `GAME_CONFIGS` bounds, `isGameType`, Fisher-Yates `shuffleArray` |
| `packages/engine-core/test/qa-known-defects.test.ts` | 5 | `BUG-001` prototype-key rejection in `isGameType` |
| `packages/monopoly-engine/test/qa-invariants.test.ts` | 24 | Bounds, determinism, deep-freeze immutability, malformed actions, legal walks, projection, house gating |
| `packages/monopoly-engine/test/qa-known-defects.test.ts` | 2 | `BUG-002` `BUY_HOUSE` rejected on Railroad/Utility |
| `packages/catan-engine/__tests__/qa-invariants.test.ts` | 18 | Bounds, immutability, malformed actions, restart, legal walks, hidden-info deck/dev-card matrix |
| `packages/catan-engine/__tests__/qa-known-defects.test.ts` | 7 | `BUG-004` prototype-key vertex/edge IDs fail cleanly; `BUG-011` 9 coastal maritime ports generated |
| `packages/scotland-yard-engine/__tests__/qa-invariants.test.ts` | 32 | Bounds, immutability, malformed/restart actions, hidden Mr. X projection, trapped win, special rules, legal walks |
| `packages/night-of-the-ninja-engine/__tests__/qa-invariants.test.ts` | 29 | Bounds, immutability, malformed/restart actions, full-game walks, hidden hand/House/token/intel matrix |
| `packages/night-of-the-ninja-engine/__tests__/qa-known-defects.test.ts` | 4 | `BUG-003` strict boolean unknown action; `BUG-005` missing payload rejected |
| `packages/cluedo-engine/__tests__/qa-invariants.test.ts` | 2 | Immutability, deep-freeze walks, event safety, hidden Case File/hand/side-card projection |
| `packages/ticket-to-ride-engine/__tests__/qa-invariants.test.ts` | 2 | Hidden decks/hands/tickets projection, 110-card/30-ticket/45-train conservation, deep-freeze walks |
| `packages/splendor-engine/__tests__/qa-invariants.test.ts` | 3 | Hidden deck/blind-reserve projection, 90-card/token/noble conservation, prototype-key rejection |
| `packages/ai/test/qa-ai.test.ts` | 22 | Bot determinism, legality across Monopoly/Catan/SY/NotN, hidden-info discipline, `BotController` full games, lifecycle |
| `packages/ai/test/qa-known-defects.test.ts` | 2 | `BUG-009` `CatanBot` `BUILD_ROAD`, dev card plays, and full-game completion |
| `packages/server/test/qa-schemas.test.ts` | 16 | Shared `idSchema`, per-game Zod schemas (all 7 games), malformed/prototype-key rejection |
| `packages/server/test/qa-redis.test.ts` | 13 | `redisReplacer`/`redisReviver` `Infinity`/`NaN`, in-memory fallback, save coalescing, rehydration |
| `packages/server/test/qa-pubsub.test.ts` | 6 | Pub/Sub publish/subscribe/unsubscribe, tagged JSON, malformed payload isolation |
| `packages/server/test/qa-rooms.test.ts` | 26 | Room lifecycle, tokens, bot seats, hot-seat/spectators, chat history, echo dedupe, disconnect cleanup |
| `packages/server/test/qa-http-ws.test.ts` | 20 | HTTP validation/join/spectate/directory, WS auth/projections/anti-spoofing, chat history, token-bucket throttling |
| `packages/server/test/qa-stress.test.ts` | 9 | Scale (10/100/1000 rooms), dispatch/chat endurance, cleanup sweep, `MAX_ROOMS`, fault injection |
| `packages/server/test/qa-known-defects.test.ts` | 7 | `BUG-006` stale close, `BUG-007` invalid filter 400, `BUG-001` proto `gameType` 400, `BUG-008` rate limit 429, `BUG-010` `safeSend` |
| `packages/web-client/src/components/__tests__/qa-components.test.tsx` | 18 | RTL tests: `CatanDevCardManager`, `CatanDiscardModal`, `CatanRobberVictimModal`, `CatanTradeManager`, `RulebookModal` |
| **Total** | **275** | **275 passing / 0 failing** |

### Core Techniques
- **Deterministic RNG & Immutability:** Seeded `mulberry32`/`DeterministicRNG` providers; states deep-frozen and `structuredClone`d prior to reduction.
- **Randomized Legal Walks & Projection Matrices:** Seeded walks select legal `isValidAction` moves to terminal states; every viewer (`player`, `spectator`) is checked against masked fields.
- **Fuzzing, Time & Fault Injection:** Exercises `__proto__`/`constructor`/`toString`/`hasOwnProperty`, faked `Date`/`setInterval` timers (preserving `process.hrtime`), real HTTP `app.inject()` + ephemeral `ws` clients, Redis rejections, throwing bots, and throwing socket `send()`.

---

## 4. Defect Policy & Register

Confirmed bugs are captured as failing tests in `qa-known-defects.test.ts` (never `.skip`, `.todo`, `test.fails`, or weakened assertions) and converted to permanent passing regression tests upon fix.

### Resolved Defects (11/11 Fixed — 27 Regression Tests Passing)

| ID | Severity | Area | Summary | Regression Tests |
| --- | --- | --- | --- | ---: |
| **BUG-001** | Medium | `engine-core` + server | `isGameType()` and `ENGINES` use `hasOwnProperty`; `POST /rooms` returns `400` on prototype keys. | 5 engine-core + 3 server |
| **BUG-002** | Medium | Monopoly engine | `isValidAction()` enforces `PROPERTY` + `colorGroup` + `housePrice` on `BUY_HOUSE`/`SELL_HOUSE`. | 2 |
| **BUG-003** | Low | Night of the Ninja engine | `isValidAction()` has `default: return false;` for unknown action types. | 3 |
| **BUG-004** | Medium | Catan engine | `getOwn()` board/graph lookup returns failed `Result` on prototype-key vertex/edge IDs. | 6 |
| **BUG-005** | Low | Night of the Ninja engine | `resolveCardActionValid` validates non-null object `payload` before reading `subType`. | 1 |
| **BUG-006** | High | Server WebSocket | `removeConnection`/`removeSpectatorConnection` check connection identity so stale closes never evict replacements. | 1 |
| **BUG-007** | Low | Server HTTP | `GET /rooms?gameType=<invalid>` returns `400 Unknown game type`. | 1 |
| **BUG-008** | Medium | Server HTTP | HTTP routes sit inside an encapsulated `fastify.register(...)` plugin after `@fastify/rate-limit` (100 req/min). | 1 |
| **BUG-009** | Medium | AI | `CatanBot` proposes `BUILD_ROAD`, dev-card plays, and port-aware bank trades to finish all-bot games. | 2 |
| **BUG-010** | Medium | Server broadcast | `Room.safeSend()` isolates per-socket write failures so healthy connections still receive frames. | 1 |
| **BUG-011** | Medium | Catan board generator | `generateBoard()` filters coastal edges via `isLandHex` (`filter(isLandHex).length === 1`) so all 9 maritime ports (`4x 3:1`, `5x 2:1`) are placed. | 1 |

---

## 5. Coverage Methodology

Collected via `npm run test:cov` (`@vitest/coverage-v8`, `all: false` import graph). Snapshot (2026-12-22, 77 files / 884 tests):

| Metric | Coverage |
| --- | ---: |
| Statements | **85.73%** |
| Branches | **75.72%** |
| Functions | **81.92%** |
| Lines | **88.03%** |

See [COVERAGE.md](../COVERAGE.md) for the per-component breakdown and known exceptions (`RedisStore` live branches covered via `qa-live-redis.mjs` + Redis E2E; large room shells covered via `ui-tests/`).

---

## 6. Stress & Fault Injection Benchmarks

`packages/server/test/qa-stress.test.ts` asserts logical invariants and logs `QA_METRIC <name> <json>` trend timings (machine-dependent):

| Scenario | Reference Measurement |
| --- | --- |
| Scale: 10 / 100 / 1,000 rooms (create, 3x lookups, directory, remove) | 1,000 rooms: 24.41 ms create (~40,962/s) / 36.95 ms lookups (~81,182/s) / 1.40 ms directory / 3.11 ms remove |
| Dispatch endurance: 50 rooms, 4,000 dispatches (16,100 frames) | 293.89 ms (~13,611 dispatches/s) |
| `BotController` sweep: 100 bot rooms, 60 ticks | 47.41 ms (~1,265 ticks/s) |
| Chat endurance: 20 rooms, 4,000 messages x 3 recipients (12,000 frames) | 56.48 ms (~70,823 msg/s) |
| Cleanup sweep (5 simulated min, 400 rooms) | 2.77 ms (200 idle removed, 200 fresh kept, 50 tokens revoked, 50 turns forfeited) |
| Rehydration fault injection (100 Redis keys) | 11.45 ms (70 restored, 10 legacy codes minted, 10 malformed / 10 unknown / 10 rejected skipped) |
| `MAX_ROOMS = 10000` capacity guard | Rejects beyond cap and drains cleanly |

---

## 7. Curated Mutation Testing (`scripts/qa-mutation.mjs`)

Custom isolated runner (no Stryker dependency). Refuses dirty target files, backs up SHA-256 hashes/bytes, runs targeted test suites per mutant (re-running green mutants once), and restores bytes via `finally` + `SIGINT`/`SIGTERM`.

**Result:** **24/24 mutants killed (100% score)** across `engine-core` (M01–M03), `MonopolyEngine` (M04–M05), `CatanEngine` (M06–M07), `ScotlandYardEngine` (M08–M09), `Room` (M10–M13), `RoomManager` (M14–M16), `server` (M17), `schemas` (M18–M19), `RedisStore` (M20–M21), `BotController` (M22–M23), and `CatanBot` (M24).

---

## 8. Live Redis & Browser E2E

### Live Redis (`npx tsx scripts/qa-live-redis.mjs`)
Spawns an ephemeral `redis-server` and verifies `isRedisConnected()`, `Infinity`/`-Infinity`/`NaN` `redisReplacer`/`redisReviver` round-trips, multi-page `SCAN` (`COUNT 200` across 250 keys), `del` cleanup, cross-manager `PubSubManager` delivery, and unsubscribe isolation (`"ok": true`).

### Browser E2E (`ui-tests/*.e2e.mjs`)
Drives headless Chrome (`C:/Program Files/Google/Chrome/Application/chrome.exe` or Edge fallback) against `:5173` and `:3000` with zero console/page/network failures:

| Script | Verified Flows |
| --- | --- |
| `ui-tests/rooms-browser.e2e.mjs` | Public directory create/list/join, live chat + quick emoji + history replay, spectator on full room, private room hidden, `?gameType=` filter |
| `ui-tests/ai-bots.e2e.mjs` | Bot selector, `bots:["p2"]` POST, bot seat excluded from `/join`, autonomous bot turn after human roll |
| `ui-tests/monopoly.e2e.mjs` | 40-space board, online 2P + spectator, Roll/Buy, `PropertyManager` build guard + mortgage/unmortgage, `TradeManager`/`TradeNotification` guards + reject/accept, `Restart` modal, `AudioToggle`/`RoomInvite`/`RulebookModal`/`Event Log`/`RoomChat` |
| `ui-tests/catan.e2e.mjs` | 19-hex SVG + coastal ports, 2-round initial placement + disconnected-road rejection, `MAIN_TURN` roll/end-turn guard, build toggles, `CatanTradeManager`, `CatanDevCardManager`, bot round, spectator, `AudioToggle`/`RoomInvite`/`RulebookModal`/`Event Log`/`RoomChat` |
| `ui-tests/scotland-yard.e2e.mjs` | 199-node SVG + zoom/reset, Mr. X hidden location masking vs Turn 3 reveal, invalid node toast, Double Move 2-step execution, detective bots, hot-seat Mr. X privacy curtain, `AudioToggle`/`RoomInvite`/`RoomChat` |
| `ui-tests/night-of-the-ninja.e2e.mjs` | 4-player (1 human + 3 bots) full match to 10+ Honor, phase stepper, draft guard, `Hide/Show House`, bot seat exclusion, spectator masking, Play Again rematch, 4-human hot-seat handoff + `Lock Hand`, `AudioToggle`/`RoomInvite`/`RulebookModal`/`Event Log`/`RoomChat` |
| `ui-tests/cluedo.e2e.mjs` | 24x24 mansion grid, `CluedoNotepad` auto-cross + manual mark cycle, Red Bonus + Suggestion/Disprove, wrong-accusation elimination (`OUT`) + bot Case File solve + Murder Envelope + Play Again, 2P hot-seat curtain, spectator masking, `AudioToggle`/`RoomInvite`/`RulebookModal`/`Investigation Log`/`RoomChat` |
| `ui-tests/ticket-to-ride.e2e.mjs` | 100-route USA SVG, initial `>=2` & mid-game `>=1` ticket guards, 2nd-draw Locomotive restriction, route claim + Gray route color, full match to Final Standings + Play Again, 2P hot-seat curtain, spectator masking, `AudioToggle`/`RoomInvite`/`RulebookModal`/`Event Log`/`RoomChat` |
| `ui-tests/splendor.e2e.mjs` | 3-tier 12-card market + Nobles + Bank, `Take Gems` guard, blind reserve + Gold + spectator masking, 10-token `DISCARD_TOKENS` limit, full match to >=15 VP Winner + Play Again, 2P hot-seat curtain, `AudioToggle`/`RoomInvite`/`RulebookModal`/`Event Log`/`RoomChat` |

---

## 9. Maintenance Checklist

1. Place baseline tests in package test directories and adversarial QA suites in adjacent `qa-*.test.ts`/`qa-*.test.tsx` files.
2. When fixing or discovering a bug, add/keep a regression test in `qa-known-defects.test.ts` and update the register above.
3. After changes, run `npm run typecheck`, `npm run lint`, `npm run lint --workspace web-client`, `npm test`, and `npm run test:cov` (plus `node scripts/qa-mutation.mjs` if touching guarded rules), then sync counts in `README.md`, `AGENTS.md`, `COVERAGE.md`, and this guide.
