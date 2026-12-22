# Test Coverage Matrix

Coverage is collected via **Vitest + `@vitest/coverage-v8`** (`all: false`, import-graph scope). See [docs/TESTING.md](docs/TESTING.md) for test layers, QA inventory, and the resolved `BUG-001`–`BUG-010` register.

```bash
npm run test:cov
```

## Suite Snapshot (2026-12-22)

- **Baseline:** **55 files / 609 tests**, all passing.
- **QA suite:** **22 files / 274 tests** (incl. 26 resolved `BUG-001`–`BUG-010` regressions across 6 `qa-known-defects.test.ts` files), all passing.
- **Root total (`npm test`):** **77 files / 883 tests** — **883 passed**, **0 failed**, **0 skipped**. Typecheck, root + client `oxlint` (0 errors, 0 warnings), and server/client production builds pass.
- **Overall V8 coverage:** **85.55% statements / 75.61% branches / 81.78% functions / 87.87% lines**.

### QA Files by Package

| Package | QA files | Tests | Passed | Defect regressions (`qa-known-defects`) |
| --- | ---: | ---: | ---: | ---: |
| `engine-core` | 2 | 13 | 13 | 5 (`BUG-001`) |
| `monopoly-engine` | 2 | 26 | 26 | 2 (`BUG-002`) |
| `catan-engine` | 2 | 24 | 24 | 6 (`BUG-004`) |
| `scotland-yard-engine` | 1 | 32 | 32 | 0 |
| `night-of-the-ninja-engine` | 2 | 33 | 33 | 4 (`BUG-003`, `BUG-005`) |
| `cluedo-engine` | 1 | 2 | 2 | 0 |
| `ticket-to-ride-engine` | 1 | 2 | 2 | 0 |
| `splendor-engine` | 1 | 3 | 3 | 0 |
| `ai` | 2 | 24 | 24 | 2 (`BUG-009`) |
| `server` | 7 | 97 | 97 | 7 (`BUG-001`, `BUG-006`–`BUG-008`, `BUG-010`) |
| `web-client` | 1 | 18 | 18 | 0 |
| **Total** | **22** | **274** | **274** | **26** |

## Component Summary

| Component | Stmts | Branch | Funcs | Lines | Notable File Coverage |
| --- | --:| --:| --:| --:| --- |
| **All exercised files** | **85.55%** | **75.61%** | **81.78%** | **87.87%** | Vitest `all: false` import graph |
| `engine-core/src` | 100% | 100% | 100% | 100% | `gameConfig.ts`, `types.ts`, `utils.ts` 100% |
| `monopoly-engine/src` | 97.48% | 94.12% | 97.10% | 98.98% | `MonopolyEngine.ts` 97.46%, `board.ts` 100%, `cards.ts` 100% |
| `scotland-yard-engine/src` | 93.33% | 88.66% | 100% | 97.39% | `ScotlandYardEngine.ts` 92.69%, `board.ts` / `positions.ts` / `utils.ts` 100% |
| `catan-engine/src` | 91.94% | 85.92% | 97.82% | 97.50% | `CatanEngine.ts` 92.70%, `board.ts` 85.85% |
| `night-of-the-ninja-engine/src` | 93.58% | 83.30% | 99.28% | 98.28% | `NightOfTheNinjaEngine.ts` 93.22%, `cards.ts` 100% |
| `splendor-engine/src` | 88.63% | 75.49% | 98.27% | 92.26% | `SplendorEngine.ts` 87.62%, `cards.ts` 100% |
| `cluedo-engine/src` | 87.19% | 81.98% | 97.26% | 88.40% | `CluedoEngine.ts` 82.47%, `board.ts` 97.16%, `cards.ts` 100% |
| `ticket-to-ride-engine/src` | 83.30% | 68.34% | 89.18% | 87.65% | `TicketToRideEngine.ts` 78.43%, `map.ts` 100%, `graph.ts` 97.18%, `cards.ts` 97.05% |
| `ai/src` | 89.33% | 77.68% | 93.86% | 91.24% | `ScotlandYardBot.ts` 96.73%, `MonopolyBot.ts` 95.57%, `CatanBot.ts` 93.16%, `CluedoBot.ts` 92.75%, `SplendorBot.ts` 84.17%, `NightOfTheNinjaBot.ts` 81.89%, `TicketToRideBot.ts` 81.38% |
| `server/src` | 89.03% | 85.09% | 85.98% | 90.26% | `schemas.ts` 100%, `PubSubManager.ts` 98.21%, `gameAdapters.ts` 93.18%, `Room.ts` 92.07%, `BotController.ts` 90.14%, `RoomManager.ts` 88.65%, `server.ts` 83.87%, `RedisStore.ts` 71.69% |
| `web-client/src` (app) | 100% | 100% | 100% | 100% | `App.tsx` 100% |
| `web-client/src/hooks` | 100% | 100% | 100% | 100% | `useToasts.ts` 100% |
| `web-client/src/utils` | 91.28% | 84.84% | 93.75% | 92.47% | `invite.ts` 100%, `splendorStyles.ts` 100%, `SoundEngine.ts` 92.19%, `session.ts` 80.00% |
| `web-client/src/components` | 70.49% | 63.28% | 62.51% | 72.43% | `AudioToggle` / `RulebookModal` / `TurnTimer` / `CatanRobberVictimModal` 100%, `RoomChat` 95.00%, `NightOfTheNinjaResolution` 93.81%, `CatanTradeManager` 93.33%, `CluedoBoard` 92.64%, `NightOfTheNinjaBoard` 92.00%, `CatanDevCardManager` 91.66%, `Lobby` 91.02%, `TicketToRideBoard` 90.47%, `SplendorBoard` 89.18%, `CatanDiscardModal` 88.23%, `RoomInvite` 87.50%, `CluedoNotepad` 74.07%, `NightOfTheNinjaRoom` 73.07%, `GameRoom` 68.36%, `TicketToRideRoom` 68.28%, `NightOfTheNinjaCards` 68.18%, `ScotlandYardRoom` 67.28%, `SplendorRoom` 58.52%, `CluedoRoom` 53.33%, `CatanRoom` 45.62% |

## Coverage Scope & Known Exceptions

- **Engines & AI:** Covers `GAME_CONFIGS` bounds, seeded determinism, deep-freeze immutability, prototype-key/malformed action matrices, hidden-info `getStateForPlayer` projections, AFK timeout actions, `RESTART_GAME`, randomized legal walks, and full-bot game completion.
- **`catan-engine/src/board.ts` (85.85%):** Unreachable `outerEdges` perimeter branch (every generated hex edge has 2 adjacent hexes).
- **`RedisStore.ts` (71.69%) & `server.ts` `start()`:** Default V8 runs omit `REDIS_URL` (using the in-memory fallback), so live `ioredis` branches are exercised functionally via `npx tsx scripts/qa-live-redis.mjs` and Redis-backed E2E runs.
- **Large Room Shells (`CatanRoom`, `ScotlandYardRoom`, `GameRoom`, `NightOfTheNinjaRoom`):** Modals/managers are unit-tested with RTL; full multi-user room flows are validated by the 3 Puppeteer suites in `ui-tests/`.
- **Non-V8 Quality Gates:** 24/24 curated mutants killed (`scripts/qa-mutation.mjs`), live Redis smoke (`scripts/qa-live-redis.mjs`), and 3/3 browser E2E suites (`ui-tests/`).
