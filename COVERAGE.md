# Test Coverage Matrix

Coverage is collected via **Vitest + `@vitest/coverage-v8`** (`all: false`, import-graph scope). See [docs/TESTING.md](docs/TESTING.md) for test layers, QA inventory, and the resolved `BUG-001`–`BUG-010` register.

```bash
npm run test:cov
```

## Suite Snapshot (2026-12-21)

- **Baseline:** **52 files / 583 tests**, all passing.
- **QA suite:** **21 files / 268 tests** (incl. 26 resolved `BUG-001`–`BUG-010` regressions across 6 `qa-known-defects.test.ts` files), all passing.
- **Root total (`npm test`):** **73 files / 851 tests** — **851 passed**, **0 failed**, **0 skipped**. Typecheck, root + client `oxlint` (0 errors, 0 warnings), and server/client production builds pass.
- **Overall V8 coverage:** **85.82% statements / 76.45% branches / 82.07% functions / 88.05% lines**.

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
| `ai` | 2 | 24 | 24 | 2 (`BUG-009`) |
| `server` | 7 | 94 | 94 | 7 (`BUG-001`, `BUG-006`–`BUG-008`, `BUG-010`) |
| `web-client` | 1 | 18 | 18 | 0 |
| **Total** | **21** | **268** | **268** | **26** |

## Component Summary

| Component | Stmts | Branch | Funcs | Lines | Notable File Coverage |
| --- | --:| --:| --:| --:| --- |
| **All exercised files** | **85.82%** | **76.45%** | **82.07%** | **88.05%** | Vitest `all: false` import graph |
| `engine-core/src` | 100% | 100% | 100% | 100% | `gameConfig.ts`, `types.ts`, `utils.ts` 100% |
| `monopoly-engine/src` | 97.48% | 94.12% | 97.10% | 98.98% | `MonopolyEngine.ts` 97.46%, `board.ts` 100%, `cards.ts` 100% |
| `scotland-yard-engine/src` | 93.33% | 88.66% | 100% | 97.39% | `ScotlandYardEngine.ts` 92.69%, `board.ts` / `positions.ts` / `utils.ts` 100% |
| `catan-engine/src` | 91.91% | 85.83% | 97.82% | 97.49% | `CatanEngine.ts` 92.66%, `board.ts` 85.85% |
| `night-of-the-ninja-engine/src` | 93.58% | 83.30% | 99.28% | 98.28% | `NightOfTheNinjaEngine.ts` 93.22%, `cards.ts` 100% |
| `cluedo-engine/src` | 87.19% | 81.98% | 97.26% | 88.40% | `CluedoEngine.ts` 82.47%, `board.ts` 97.16%, `cards.ts` 100% |
| `ticket-to-ride-engine/src` | 79.57% | 62.13% | 85.13% | 83.61% | `TicketToRideEngine.ts` 73.45%, `map.ts` 100%, `graph.ts` 97.18%, `cards.ts` 97.05% |
| `ai/src` | 89.92% | 78.52% | 93.96% | 91.86% | `ScotlandYardBot.ts` 96.73%, `MonopolyBot.ts` 95.57%, `CatanBot.ts` 93.16%, `CluedoBot.ts` 92.75%, `NightOfTheNinjaBot.ts` 81.89%, `TicketToRideBot.ts` 81.38% |
| `server/src` | 88.86% | 84.93% | 85.98% | 90.19% | `schemas.ts` 100%, `PubSubManager.ts` 98.21%, `gameAdapters.ts` 93.18%, `Room.ts` 92.07%, `BotController.ts` 90.14%, `RoomManager.ts` 88.65%, `server.ts` 83.41%, `RedisStore.ts` 71.69% |
| `web-client/src` (app) | 90.90% | 86.04% | 100% | 94.44% | `App.tsx` 90.90% |
| `web-client/src/hooks` | 100% | 100% | 100% | 100% | `useToasts.ts` 100% |
| `web-client/src/utils` | 92.55% | 90.00% | 92.30% | 92.64% | `invite.ts` 100%, `SoundEngine.ts` 92.19% |
| `web-client/src/components` | 71.33% | 64.69% | 63.35% | 73.01% | `AudioToggle` / `RulebookModal` / `TurnTimer` / `CatanRobberVictimModal` 100%, `RoomChat` 95.00%, `NightOfTheNinjaResolution` 93.81%, `CatanTradeManager` 93.33%, `CluedoBoard` 92.64%, `Lobby` 91.61%, `NightOfTheNinjaBoard` 92.00%, `CatanDevCardManager` 91.66%, `TicketToRideBoard` 90.47%, `CatanDiscardModal` 88.23%, `RoomInvite` 87.50%, `CluedoNotepad` 74.07%, `NightOfTheNinjaRoom` 73.25%, `GameRoom` 68.57%, `NightOfTheNinjaCards` 68.18%, `ScotlandYardRoom` 67.50%, `TicketToRideRoom` 66.97%, `CluedoRoom` 51.38%, `CatanRoom` 45.59% |

## Coverage Scope & Known Exceptions

- **Engines & AI:** Covers `GAME_CONFIGS` bounds, seeded determinism, deep-freeze immutability, prototype-key/malformed action matrices, hidden-info `getStateForPlayer` projections, AFK timeout actions, `RESTART_GAME`, randomized legal walks, and full-bot game completion.
- **`catan-engine/src/board.ts` (85.85%):** Unreachable `outerEdges` perimeter branch (every generated hex edge has 2 adjacent hexes).
- **`RedisStore.ts` (71.69%) & `server.ts` `start()`:** Default V8 runs omit `REDIS_URL` (using the in-memory fallback), so live `ioredis` branches are exercised functionally via `npx tsx scripts/qa-live-redis.mjs` and Redis-backed E2E runs.
- **Large Room Shells (`CatanRoom`, `ScotlandYardRoom`, `GameRoom`, `NightOfTheNinjaRoom`):** Modals/managers are unit-tested with RTL; full multi-user room flows are validated by the 3 Puppeteer suites in `ui-tests/`.
- **Non-V8 Quality Gates:** 24/24 curated mutants killed (`scripts/qa-mutation.mjs`), live Redis smoke (`scripts/qa-live-redis.mjs`), and 3/3 browser E2E suites (`ui-tests/`).
