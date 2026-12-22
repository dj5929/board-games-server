# Test Coverage Matrix

Single source of truth for current suite totals and **Vitest + `@vitest/coverage-v8`** metrics (`all: false`, import-graph scope). See [docs/TESTING.md](docs/TESTING.md) for test layers, commands, and per-file QA inventory, and [FIXES.md](FIXES.md) for the resolved `BUG-001`–`BUG-011` register.

```bash
npm run test:cov
```

## Suite Snapshot (2026-12-22)

- **Baseline:** **59 files / 636 tests**, all passing.
- **QA suite:** **23 files / 284 tests** (incl. 27 resolved `BUG-001`-`BUG-011` regressions across 6 `qa-known-defects.test.ts` files), all passing.
- **Root total (`npm test`):** **82 files / 920 tests** - **920 passed**, **0 failed**, **0 skipped**. Typecheck, root + client `oxlint` (0 errors, 0 warnings), and server/client production builds pass.
- **Overall V8 coverage:** **85.83% statements / 77.39% branches / 81.97% functions / 88.10% lines**.

> Per-file QA inventory and regression counts live in [docs/TESTING.md §3](docs/TESTING.md#3-qa-suite-inventory).

## Component Summary

| Component | Stmts | Branch | Funcs | Lines | Notable File Coverage |
| --- | --:| --:| --:| --:| --- |
| **All exercised files** | **85.83%** | **77.39%** | **81.97%** | **88.10%** | Vitest `all: false` import graph |
| `engine-core/src` | 100% | 100% | 100% | 100% | `gameConfig.ts`, `types.ts`, `utils.ts` 100% |
| `monopoly-engine/src` | 97.48% | 94.12% | 97.10% | 98.98% | `MonopolyEngine.ts` 97.46%, `board.ts` 100%, `cards.ts` 100% |
| `scotland-yard-engine/src` | 93.33% | 88.66% | 100% | 97.39% | `ScotlandYardEngine.ts` 92.69%, `board.ts` / `positions.ts` / `utils.ts` 100% |
| `catan-engine/src` | 93.56% | 87.04% | 100% | 99.17% | `CatanEngine.ts` 92.70%, `board.ts` 100% |
| `night-of-the-ninja-engine/src` | 93.58% | 83.30% | 99.28% | 98.28% | `NightOfTheNinjaEngine.ts` 93.22%, `cards.ts` 100% |
| `splendor-engine/src` | 88.63% | 75.49% | 98.27% | 92.26% | `SplendorEngine.ts` 87.62%, `cards.ts` 100% |
| `cluedo-engine/src` | 87.19% | 81.98% | 97.26% | 88.40% | `CluedoEngine.ts` 82.47%, `board.ts` 97.16%, `cards.ts` 100% |
| `ticket-to-ride-engine/src` | 83.30% | 68.34% | 89.18% | 87.65% | `TicketToRideEngine.ts` 78.43%, `map.ts` 100%, `graph.ts` 97.18%, `cards.ts` 97.05% |
| `ai/src` | 89.41% | 77.77% | 93.86% | 91.24% | `ScotlandYardBot.ts` 96.73%, `MonopolyBot.ts` 95.57%, `CatanBot.ts` 93.44%, `CluedoBot.ts` 92.75%, `SplendorBot.ts` 84.17%, `NightOfTheNinjaBot.ts` 81.89%, `TicketToRideBot.ts` 81.38% |
| `server/src` | 87.37% | 84.94% | 82.01% | 88.93% | `schemas.ts` 100%, `PubSubManager.ts` 98.21%, `Room.ts` 94.17%, `gameAdapters.ts` 93.18%, `RoomManager.ts` 90.05%, `BotController.ts` 90.14%, `server.ts` 78.43%, `RedisStore.ts` 60.60% |
| `web-client/src` (app) | 100% | 100% | 100% | 100% | `App.tsx` 100% |
| `web-client/src/hooks` | 94.26% | 80.72% | 100% | 97.90% | `useToasts.ts` 100%, `useGameRoom.ts` 93.43% statements / 97.61% lines |
| `web-client/src/utils` | 91.31% | 85.34% | 95.65% | 93.15% | `invite.ts` 100%, `splendorStyles.ts` 100%, `scotlandYardMoves.ts` 91.48%, `SoundEngine.ts` 92.19%, `session.ts` 80.00% |
| `web-client/src/components` | 69.41% | 67.03% | 62.02% | 71.01% | `AudioToggle` / `RulebookModal` / `TurnTimer` / `CatanRobberVictimModal` 100%, `RoomChat` 95.00%, `NightOfTheNinjaResolution` 93.81%, `CatanTradeManager` 93.33%, `CluedoBoard` 92.64%, `NightOfTheNinjaBoard` 92.00%, `CatanDevCardManager` 91.66%, `Lobby` 91.02%, `TicketToRideBoard` 90.47%, `SplendorBoard` 89.18%, `CatanDiscardModal` 88.23%, `RoomShell` / `RoomInvite` 87.50%, `ScotlandYardBoard` 84.90%, `CluedoNotepad` 74.07%, `ScotlandYardRoom` 71.54%, `NightOfTheNinjaRoom` 70.04%, `TicketToRideRoom` 64.57%, `GameRoom` 56.11%, `SplendorRoom` 54.54%, `CluedoRoom` 45.02%, `CatanRoom` 37.66% |

## Coverage Scope & Known Exceptions

- **Engines & AI:** Covers `GAME_CONFIGS` bounds, seeded determinism, deep-freeze immutability, prototype-key/malformed action matrices, hidden-info `getStateForPlayer` projections, AFK timeout actions, `RESTART_GAME`, randomized legal walks, and full-bot game completion.
- **`RedisStore.ts` (60.60%) & `server.ts` `start()`:** Default V8 runs omit `REDIS_URL` (using the in-memory fallback), so live `ioredis` branches are exercised functionally via `npx tsx scripts/qa-live-redis.mjs` and Redis-backed E2E runs. Server lifecycle helpers (`waitForRedisReady`, `shutdown`), `/healthz` + `/readyz`, WS hardening, and room reliability contracts are unit/integration-tested in `qa-lifecycle.test.ts`, `qa-http-ws.test.ts`, `Room.test.ts`, and `RoomManager.test.ts`.
- **Large Room Shells (`GameRoom`, `CatanRoom`, `ScotlandYardRoom`, `NightOfTheNinjaRoom`, `CluedoRoom`, `TicketToRideRoom`, `SplendorRoom`):** Shared lifecycle/chrome lives in `useGameRoom` (93.43%) and `RoomShell` (87.50%), while per-game boards/modals/managers are unit-tested with RTL; full multi-user room flows, UI elements, and edge cases across all 7 games are validated by the 9 Puppeteer suites in `ui-tests/`.
- **Non-V8 Quality Gates:** Mutation harness, live Redis smoke, and browser E2E suites are tracked in [docs/TESTING.md §7–§8](docs/TESTING.md#7-curated-mutation-testing-scriptsqa-mutationmjs).
