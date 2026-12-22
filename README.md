# Universal Multiplayer Board Game Platform

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](./LICENSE)
![Language: TypeScript](https://img.shields.io/badge/Language-TypeScript-3178c6.svg)
![Monorepo: npm workspaces](https://img.shields.io/badge/Monorepo-npm%20workspaces-8b5cf6.svg)

A real-time multiplayer board game platform built as a **TypeScript npm-workspaces monorepo** pairing pure functional game engines, Fastify + WebSocket rooms, server-side AI bots, Redis persistence/PubSub, and a React + Vite client.

### Supported Games
- **Monopoly (2–8):** property deeds, color-group monopolies, even-build houses/hotels (32/12 limits), mortgaging, trading (with 10% mortgage-transfer interest), jail, Chance/Community Chest, debt resolution, and bankruptcy.
- **Catan (3–4):** two-round snake initial placement, hex resource production, maritime/port & player trading, robber & >7 discards, dev cards, Longest Road & Largest Army awards, and 10 VP win condition.
- **Scotland Yard (3–6):** 199-node London transit graph, hidden movement with reveal turns `[3, 8, 13, 18, 24]`, shared hot-seat visibility (`MrXShadow`), double/secret moves, detective-to-Mr.-X ticket flow, and capture/trapped/24-round win checks.
- **Night of the Ninja (4–11):** secret Lotus/Crane/Ronin Houses, 2-pass Ninja drafting, 5-step Night resolution (`Spy -> Mystic -> Trickster -> Blind Assassin -> Shinobi`), `Mirror Monk` / `Martyr` reactions, `Mastermind` reveal override, and 10-Honor victory.
- **Cluedo (2–6):** Hasbro 2011 mansion grid (9 rooms + Clue Center), Secret Passages (`Kitchen ⇄ Garage`, `Bedroom ⇄ Living Room`), Joining Doors (`Kitchen ⇄ Dining Room`, `Bedroom ⇄ Bathroom`), Red Bonus (`?`) cards, 2-player facedown side-card peek variant, and `getStateForPlayer` hidden projections.
- **Ticket to Ride (2–5):** Official 2015 USA North America map (36 cities, 100 routes, 30 Destination Tickets, 110 Train Car cards), 3-Locomotive face-up wipe rule, 2–3p vs. 4–5p double-route enforcement, final round at `<= 2` trains, Longest Continuous Path (`+10`) scoring, and `getStateForPlayer` hidden projections.
- **Splendor (2–4):** 90 symmetric Development Cards (Tiers 1–3), 10 Noble tiles (`+3` VP), 5 gem colors scaled `4/5/7` for `2/3/4` players + 5 wild Gold tokens, 10-token hand limit, 15+ VP final-round completion, and `getStateForPlayer` hidden projections.

---

## Highlights

- **Pure, deterministic engines:** immutable state reducers (`reduce(state, action, rng)`) with zero side effects, injected `IRandomProvider`, and per-player `getStateForPlayer` hidden-info projections.
- **Online & local hot-seat play:** authenticated WS rooms (`POST /rooms`, `/join`), strict seat-token binding online, single-owner hot-seat dispatch (plus `HOTSEAT_VIEWER` handoff curtain for Night of the Ninja), and `sessionStorage` reload persistence.
- **Server-side AI (`@packages/ai`):** `MonopolyBot`, `CatanBot`, `ScotlandYardBot`, `NightOfTheNinjaBot`, `CluedoBot`, `TicketToRideBot`, and `SplendorBot` driven by `BotController` (1s sweep + 250ms event-driven wakeups); bots occupy tail seats while seat 1 stays human.
- **Public browser, invites & chat:** `GET /rooms?gameType=` live directory, opt-in `isPublic`, 6-char invite codes + `?join=`/`?watch=` deep links, read-only spectators (`POST /rooms/:id/spectate`), and in-room chat with quick-emoji chips and 50-message history replay.
- **AFK timers, rematches & resilience:** configurable `TURN_TIME_LIMIT_MS` auto-forfeit, in-place `RESTART_GAME` rematches, Redis snapshotting + background rehydration, cross-instance Pub/Sub, HTTP/WS rate limits, lazy-loaded room chunks, and Web Audio SFX.

---

## Quick Start

> **Prerequisites:** Node.js `>= 20` and npm. (Optional: Redis via `REDIS_URL`; falls back to an in-memory `Map` when unset.)

```bash
npm install
npm run dev --workspace @packages/server   # Fastify + WS server -> http://localhost:3000
npm run dev --workspace web-client         # Vite dev client    -> http://localhost:5173
```

### Workspace Scripts

| Command | Purpose |
| --- | --- |
| `npm test` | Run full Vitest suite (77 files / 884 tests: 55/609 baseline + 22/275 QA) |
| `npm run test:cov` | Run tests with V8 coverage report |
| `npm run typecheck` | Type-check root, engines, `@packages/ai`, and `@packages/server` |
| `npm run lint` | Lint engines, `@packages/ai`, and `@packages/server` via `oxlint` |
| `npm run lint --workspace web-client` | Lint `web-client` via `oxlint` |
| `npm run build --workspace @packages/server` | Compile `@packages/server` to `dist/server.js` |
| `npm run build --workspace web-client` | Type-check (`tsc -b`) and build `web-client` production bundle |
| `npm run restart:servers` | Stop listeners on `:3000`/`:5173` and restart fresh dev servers (`scripts/restart-servers.mjs`; `--kill-only` supported) |
| `node scripts/qa-mutation.mjs` | Run curated 24-mutant harness (requires clean target files) |
| `npx tsx scripts/qa-live-redis.mjs` | Ephemeral `redis-server` persistence/SCAN/PubSub smoke test |
| `node ui-tests/run-e2e.mjs all` | Run Chrome E2E across all 7 games (`rooms-browser`, `ai-bots`, `monopoly`, `catan`, `scotland-yard`, `night-of-the-ninja`, `cluedo`, `ticket-to-ride`, `splendor`) against `:3000` + `:5173` |

---

## Repository Structure

```text
BoardGameServer/
├── packages/
│   ├── engine-core/                  # IGameEngine/IGameState contracts, RNG, GAME_CONFIGS
│   ├── monopoly-engine/              # Monopoly pure engine (2–8)
│   ├── catan-engine/                 # Catan pure engine (3–4)
│   ├── scotland-yard-engine/         # Scotland Yard pure engine & 199-node graph (3–6)
│   ├── night-of-the-ninja-engine/    # Night of the Ninja pure engine & 33-card deck (4–11)
│   ├── cluedo-engine/                # Cluedo pure engine & 24×24 mansion grid (2–6)
│   ├── ticket-to-ride-engine/        # Ticket to Ride pure engine & USA 2015 map (2–5)
│   ├── splendor-engine/              # Splendor pure engine, 90 cards & 10 nobles (2–4)
│   ├── ai/                           # Bot strategies (Monopoly, Catan, Scotland Yard, Night of the Ninja, Cluedo, Ticket to Ride, Splendor)
│   ├── server/                       # Fastify + WS server, Room/RoomManager, gameAdapters, Redis, BotController
│   └── web-client/                   # React 19 + Vite 8 + Tailwind 4 frontend
├── ui-tests/                         # Puppeteer Chrome E2E scripts
├── scripts/                          # qa-mutation.mjs, qa-live-redis.mjs, restart-servers.mjs
├── docs/                             # ARCHITECTURE.md & TESTING.md
├── .github/workflows/                # ci.yml (CI) & deploy.yml (VPS Docker deploy)
├── docker-compose.yml                # redis + server + nginx client stack
└── vitest.config.mts                 # Root Vitest workspace config
```

---

## Action Lifecycle

```mermaid
flowchart TD
    Player([Player]) -->|UI action| Client[Web Client React Room]
    Client -->|WebSocket JSON| WS[Fastify WS Handler]
    WS -->|Auth + Zod per-game schema| Room[Room.dispatch]
    Room -->|isValidAction + reduce| Engine[Pure Game Engine]
    Engine -->|nextState + events| Room
    Room -->|Per-player projection + Pub/Sub| Clients[Connected Players & Spectators]
```

1. **Client (`web-client`):** Sends typed actions over an authenticated WS (`?playerId=` or `?spectatorId=` + `token=`).
2. **Validation (`@packages/server`):** Enforces token-bucket rate limits, validates payloads via `actionSchemaByGame[room.gameType]`, and pins `action.playerId` to the socket identity (except hot-seat owner sessions).
3. **Reduction (`@packages/*-engine`):** Pure `isValidAction` + `reduce(state, action, rng)` using cryptographic RNG (`CryptoRandomProvider`).
4. **Broadcast & Persistence:** `Room` coalesces Redis snapshots (`redisReplacer`/`redisReviver`), delivers per-player `getStateForPlayer` projections + `EVENTS`, wakes `BotController` when applicable, and bridges instances via `PubSubManager`.

> **TypeScript versions:** Root, engines, `@packages/ai`, and `@packages/server` use `typescript@^5.3.3`; `web-client` uses `typescript@~6.0.2` (for Vite 8).

---

## Production Deployment (Docker Compose)

`docker-compose.yml` runs `redis:7-alpine` + `server` + nginx `client`, deployed on push to `main` via `.github/workflows/deploy.yml`.

```bash
# One-time VPS bootstrap: copy .env.production.example -> /opt/board-game-server/.env
# Required .env values: CLIENT_ORIGIN=https://games.example.com, CLIENT_API_URL=https://api.example.com
sudo usermod -aG docker $USER && exec su -l $USER
sudo mkdir -p /opt/board-game-server && sudo chown $USER /opt/board-game-server
```

**GitHub Secrets (`deploy.yml`):** `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, and optional `VPS_PORT` (default `22`). Terminate TLS in an external reverse proxy forwarding WebSocket `Upgrade` headers.

---

## Docs

- **[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)** — Engine contracts, server/AI internals, persistence/PubSub, client pipeline, deployment.
- **[docs/TESTING.md](./docs/TESTING.md)** — Test layers, QA inventory, resolved defect register (`BUG-001`–`BUG-011`), stress/mutation/live-Redis/E2E guides.
- **[COVERAGE.md](./COVERAGE.md)** — Vitest V8 coverage matrix and known exceptions.
- **[FIXES.md](./FIXES.md)** — Audit & bug-fix log.
- **[PROJECT_TRACKER.md](./PROJECT_TRACKER.md)** — Incomplete tasks, upcoming work, and deferred backlog.

## License

GPL-3.0 — see [LICENSE](./LICENSE).
