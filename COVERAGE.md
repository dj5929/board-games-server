# Universal Multiplayer Board Game Platform — Test Coverage

Coverage is measured with **Vitest + `@vitest/coverage-v8`**. See [docs/TESTING.md](docs/TESTING.md) for the full testing guide (test layers, QA inventory, known-defect policy, mutation harness, stress metrics, live Redis checks, and E2E instructions).

```bash
# Full coverage run
npm run test:cov
```

## Suite Snapshot (2026-12-21)

- **Baseline suite:** **46 files / 534 tests**, all passing.
- **QA suite:** **19 files / 260 tests** — **260 passing**, **0 failing** (all 26 regression tests across the 6 `qa-known-defects.test.ts` files now pass), **0 skipped**.
- **Root total (`npm test`):** **65 files / 794 tests** — **794 passed**, **0 failed**, **0 skipped**. Root `typecheck`, root + client `oxlint` (0 errors, 0 warnings), `@packages/server` build, and `web-client` build (`tsc -b && vite build`) all pass.
- **Coverage:** **88.03% statements / 79.70% branches / 85.85% functions / 90.43% lines** across all exercised files.

### QA Suite by Package

| Package | QA files | Tests | Passed | Regression tests (`qa-known-defects`) |
| --- | ---: | ---: | ---: | ---: |
| `engine-core` | 2 | 13 | 13 | 5 |
| `monopoly-engine` | 2 | 26 | 26 | 2 |
| `catan-engine` | 2 | 24 | 24 | 6 |
| `scotland-yard-engine` | 1 | 32 | 32 | 0 |
| `night-of-the-ninja-engine` | 2 | 33 | 33 | 4 |
| `ai` | 2 | 24 | 24 | 2 |
| `server` | 7 | 90 | 90 | 7 |
| `web-client` | 1 | 18 | 18 | 0 |
| **Total** | **19** | **260** | **260** | **26** |

All 10 confirmed defects (26 regression tests) are now **fixed** (see [docs/TESTING.md §4](docs/TESTING.md#4-known-defect-policy--defect-register)):

| Defect | Severity | Regression tests | Status |
| --- | --- | ---: | --- |
| **BUG-001** `isGameType` accepts prototype keys; `POST /rooms` returns 500 | Medium | 8 | Fixed |
| **BUG-002** Monopoly accepts `BUY_HOUSE` on Railroad/Utility | Medium | 2 | Fixed |
| **BUG-003** Night of the Ninja `isValidAction` returns `undefined` for unknown actions | Low | 3 | Fixed |
| **BUG-004** Catan prototype-key vertex/edge IDs throw instead of failing result | Medium | 6 | Fixed |
| **BUG-005** Night of the Ninja missing `RESOLVE_CARD_ACTION` payload throws | Low | 1 | Fixed |
| **BUG-006** Stale socket close evicts replacement WS connection | High | 1 | Fixed |
| **BUG-007** `GET /rooms?gameType=<invalid>` returns all rooms | Low | 1 | Fixed |
| **BUG-008** Global HTTP rate limit is not applied | Medium | 1 | Fixed |
| **BUG-009** CatanBot never builds roads / stalls all-bot games | Medium | 2 | Fixed |
| **BUG-010** Throwing socket `send()` aborts broadcasts and escapes dispatch | Medium | 1 | Fixed |

## Component Summary

| Component | Stmts | Branch | Funcs | Lines | Scope |
| --- | --:| --:| --:| --:| --- |
| **All exercised files** | **88.03%** | **79.70%** | **85.85%** | **90.43%** | Vitest `all: false` import graph |
| `engine-core/src` | 100% | 100% | 100% | 100% | `gameConfig.ts`, `types.ts`, `utils.ts`, `IGameEngine.ts`, `index.ts` |
| `monopoly-engine/src` | 97.48% | 94.12% | 97.10% | 98.98% | `MonopolyEngine.ts` 97.46%, `board.ts` 100%, `cards.ts` 100% |
| `scotland-yard-engine/src` | 93.33% | 88.66% | 100% | 97.39% | `ScotlandYardEngine.ts` 92.69%, `utils.ts` 100%, `board.ts`/`positions.ts` 100% |
| `catan-engine/src` | 91.91% | 85.83% | 97.82% | 97.49% | `CatanEngine.ts` 92.66%, `board.ts` 85.85% |
| `night-of-the-ninja-engine/src` | 93.58% | 83.30% | 99.28% | 98.28% | `NightOfTheNinjaEngine.ts` 93.22%, `cards.ts` 100% |
| `ai/src` | 90.88% | 77.01% | 96.00% | 93.69% | `ScotlandYardBot.ts` 96.80%, `MonopolyBot.ts` 95.49%, `CatanBot.ts` 93.16%, `NightOfTheNinjaBot.ts` 81.89% |
| `server/src` | 89.51% | 85.28% | 88.19% | 90.24% | `schemas.ts` 100%, `PubSubManager.ts` 98.21%, `BotController.ts` 94.36%, `RoomManager.ts` 94.48%, `Room.ts` 90.20%, `server.ts` 84.03%, `RedisStore.ts` 74.50% |
| `web-client/src/components` | 72.47% | 67.40% | 69.04% | 74.51% | `TurnTimer.tsx` 100%, `RulebookModal.tsx` 100%, `AudioToggle.tsx` 100%, `CatanRobberVictimModal.tsx` 100%, `Lobby.tsx` 95.55%, `RoomChat.tsx` 95.00%, `NightOfTheNinjaResolution.tsx` 93.81%, `CatanTradeManager.tsx` 93.33%, `NightOfTheNinjaBoard.tsx` 92.00%, `CatanDevCardManager.tsx` 91.66%, `CatanDiscardModal.tsx` 88.23%, `RoomInvite.tsx` 87.50%, `NightOfTheNinjaRoom.tsx` 72.83%, `GameRoom.tsx` 70.09%, `NightOfTheNinjaCards.tsx` 68.18%, `ScotlandYardRoom.tsx` 58.73%, `CatanRoom.tsx` 44.44% |
| `web-client/src` (app/hooks/utils) | 93.52% | 93.02% | 97.06% | 93.27% | `App.tsx` 100%, `useToasts.ts` 100%, `invite.ts` 100%, `SoundEngine.ts` 92.19% |

<!-- raw totals row removed or kept updated? Note vitest summary prints percentages -->

## Key Coverage Highlights

- **Engines (`engine-core`, `monopoly`, `catan`, `scotland-yard`, `night-of-the-ninja`):** Player-count bounds and `GAME_CONFIGS`, deterministic seeded RNG, deep-freeze immutability, malformed action/payload matrices (including prototype-key IDs), `isValidAction` gating, initial placement/phase transitions, hidden-information projection matrices (`getStateForPlayer` masks Catan decks/opponent dev cards, Monopoly decks, Scotland Yard Mr. X position, Night of the Ninja hands/Houses/tokens/private knowledge), AFK timeout actions (`FORCE_END_TURN` / `SKIP_TURN` / `FORCE_TIMEOUT_STEP`), rematch resets (`RESTART_GAME`), randomized legal-action walks, and win/terminal rules (bankruptcy/debt/even-build/longest-road/largest-army/trapped-Mr.-X/House reveal).
- **AI (`@packages/ai`):** Heuristic decisions across all phases for `MonopolyBot`, `CatanBot`, `ScotlandYardBot`, and `NightOfTheNinjaBot`; determinism and legality of proposed actions; hidden-information discipline (detective decisions do not depend on secret Mr. X); `BotController` full-game sweeps, tick-interval clamping, idempotent start/stop, discard-phase handling, and strategy-failure isolation. `CatanBot` road building, dev card plays, and port-aware bank trades drive all-bot Catan games to completion (BUG-009 resolved).
- **Server (`@packages/server`):** HTTP validation/defaults, join/spectate by UUID or short invite code, public directory filtering, WebSocket auth and anti-spoofing, hidden-info spectator projections, in-room chat validation/broadcast/history cap (`MAX_CHAT_HISTORY = 50`)/legacy echo dedupe, token-bucket WS flood protection, room token/bot-seat/lifecycle rules, cleanup sweeps (idle removal, token revocation, 5-minute disconnect auto-forfeit), `MAX_ROOMS` capacity, Redis replacer/reviver Infinity/NaN handling, snapshot persistence/coalescing, background rehydration fault injection, Pub/Sub fan-out/subscription lifecycle, and stress/endurance/fault tests.
- **Web Client (`web-client`):** Routing and lazy chunks (`App`), Lobby creation/join/spectate/filtering/bots/deep-linking, `RoomChat` + quick emojis, `RoomInvite`, `TurnTimer`, `useToasts`, `SoundEngine`, room WS flows, plus RTL tests for `CatanDevCardManager`, `CatanDiscardModal`, `CatanRobberVictimModal`, `CatanTradeManager`, and `RulebookModal`.
- **Beyond line coverage:** **24/24 curated mutants killed (100%)** via `scripts/qa-mutation.mjs`; **live Redis smoke** (`scripts/qa-live-redis.mjs`) verifies real `RedisStore`/`PubSubManager` paths; **3/3 Puppeteer E2E suites** pass (`rooms-browser`, `ai-bots`, `night-of-the-ninja`). See [docs/TESTING.md](docs/TESTING.md) for metrics and procedures.

## Known Exceptions

- **`catan-engine/src/board.ts` (~85.85%):** Unreachable `outerEdges` perimeter branch (every generated board edge has 2 adjacent hexes).
- **`server/src/server.ts` `start()` & `RedisStore.ts` live Redis branch:** The default V8 run has no `REDIS_URL`, so `RedisStore` uses its in-memory fallback and live `ioredis` branches are not counted. Live persistence/SCAN/PubSub paths are verified functionally by `npx tsx scripts/qa-live-redis.mjs`, and the full server startup/WS stack is exercised by `ui-tests/` (including AI-bots and Night of the Ninja runs with real Redis).
- **Presentational boards & large room shells** (`CatanRoom`, `GameRoom`, `ScotlandYardRoom`, `NightOfTheNinjaRoom`, boards): Supporting modals/managers are covered by RTL (`qa-components.test.tsx`); full room/board flows are validated through Puppeteer Chrome E2E tests (`ui-tests/`) rather than exhaustive unit tests.
- **Known-defect regressions:** All 26 regression tests across the 6 `qa-known-defects.test.ts` files (`BUG-001`..`BUG-010`) now pass; `npm test` and `npm run test:cov` exit 0.
