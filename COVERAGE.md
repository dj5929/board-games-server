# Universal Multiplayer Board Game Platform — Test Coverage

Coverage is measured with **Vitest + `@vitest/coverage-v8`**. Regenerate with:

```bash
npm run test:cov
```

Baseline: **40 test files / 480 tests passing** (`npm test`). Root `typecheck`, root `oxlint`, client `oxlint`, `@packages/server` build, and `web-client` build (`tsc -b && vite build`) all pass with **0 errors and 0 warnings**.

## Component Summary

| Component | Stmts | Branch | Funcs | Lines | Scope |
| --- | --:| --:| --:| --:| --- |
| **All exercised files** | **86.47%** | **77.08%** | **80.06%** | **89.08%** | Vitest `all: false` import graph |
| `engine-core/src` | 100% | 100% | 100% | 100% | Configs, types, fisher-yates `shuffleArray` |
| `monopoly-engine/src` | 96.74% | 92.20% | 95.65% | 98.81% | `MonopolyEngine.ts` 96.71%, `board.ts` 100%, `cards.ts` 100% |
| `scotland-yard-engine/src` | 92.91% | 88.17% | 100% | 96.87% | `ScotlandYardEngine.ts` 92.23%, `utils.ts` 100%, `board.ts`/`positions.ts` 100% |
| `ai/src` | 91.97% | 74.78% | 94.11% | 96.03% | `CatanBot.ts` 91.50%, `MonopolyBot.ts` 91.89%, `ScotlandYardBot.ts` 92.80% |
| `catan-engine/src` | 91.08% | 83.50% | 96.70% | 97.20% | `CatanEngine.ts` 91.74%, `board.ts` 85.85% |
| `server/src` | 83.89% | 79.57% | 81.88% | 85.56% | `schemas.ts` 100%, `RoomManager.ts` 87.31%, `BotController.ts` 88.88%, `Room.ts` 87.00%, `PubSubManager.ts` 85.71%, `server.ts` 79.00%, `RedisStore.ts` 64.70% |
| `web-client/src` | — | — | — | — | `App.tsx` 100%, `useToasts.ts` 100%, `SoundEngine.ts` 100%, `invite.ts` 100%, `TurnTimer.tsx` 100%, `Lobby.tsx` 95.52%, `RoomChat.tsx` 95.00%, `RoomInvite.tsx` 87.50%, `GameRoom.tsx` 70.09%, `ScotlandYardRoom.tsx` 58.73%, `CatanRoom.tsx` 44.44% |

## Key Coverage Highlights

- **Engines (`monopoly`, `catan`, `scotland-yard`, `engine-core`):** Initial setup/placement, turn-phase gating, `isValidAction` validation matrices, hidden-information `getStateForPlayer` projections, AFK timeout actions (`FORCE_END_TURN` / `SKIP_TURN`), rematch resets (`RESTART_GAME`), bankruptcy/debt/even-build/longest-road/largest-army/trapped-Mr.-X win rules.
- **AI (`@packages/ai`):** Heuristic decisions across all phases for `MonopolyBot`, `CatanBot`, and `ScotlandYardBot` (including Mr. X flee/double-move safety, detective log-deduction chase, Catan distance-rule placement).
- **Server (`@packages/server`):** HTTP endpoints (`POST /rooms`, `GET /rooms?gameType=`, `/join`, `/spectate` via UUID or short code), WebSocket auth/impersonation/rate-limiting, `Room` hot-seat owner rules, spectator read-only projections, in-room chat & `CHAT_HISTORY` replay, `BotController` 1s sweep + bot-vs-bot games, `PubSubManager` cross-instance sync (including `Infinity`), `RoomManager` cleanup/forfeit/rehydration.
- **Web Client (`web-client`):** Routing & lazy chunks (`App`), Lobby creation/join/spectate/filtering/bots/deep-linking, `RoomChat` + quick emojis, `RoomInvite`, `TurnTimer`, `useToasts`, `SoundEngine`, and room WS state/event/chat/rematch flows (`GameRoom`, `CatanRoom`, `ScotlandYardRoom`).

## Known Exceptions

- **`catan-engine/src/board.ts` (~85.85%):** Unreachable `outerEdges` perimeter branch (every generated board edge has 2 adjacent hexes).
- **`server/src/server.ts` `start()` & `RedisStore.ts` live Redis branch:** Process startup listener and live `ioredis` network paths are exercised via Docker Compose / E2E tests rather than unit tests (`ioredis-mock` covers `PubSubManager`).
- **Presentational boards & modals** (`MonopolyBoard`, `CatanBoard`, `ScotlandYardBoard`, `Dice3D`, `PropertyManager`, `TradeManager`, `Catan*Modal`, `RulebookModal`): Validated through Puppeteer Chrome E2E tests (`ui-tests/`) rather than unit tests; omitted from the `all: false` coverage table unless imported by a room test.
