# 🚀 Universal Multiplayer Board Game Platform

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](./LICENSE)
![Language: TypeScript](https://img.shields.io/badge/Language-TypeScript-3178c6.svg)
![Monorepo: npm workspaces](https://img.shields.io/badge/Monorepo-npm%20workspaces-8b5cf6.svg)

A modular, real-time, multiplayer board game platform built as a **TypeScript monorepo** combining a **React + Vite** web client, a **Fastify + WebSocket** server, server-side **AI bots**, and **pure functional game engines**.

### Supported Games
- 🎩 **Monopoly (2–8 players)** — property deeds, color-group monopolies, even-build houses/hotels, mortgaging, trading, jail, Chance/Community Chest, debt resolution, and bankruptcy.
- 🐑 **Catan (3–4 players)** — two-round initial placement, hex-grid resource production, maritime/port & player trading, robber/discard on 7, development cards, Longest Road & Largest Army awards, and 10 VP win condition.
- 🕵️ **Scotland Yard (3–6 players)** — London 199-node transit graph, hidden movement on reveal turns `[3, 8, 13, 18, 24]`, shared hot-seat board visibility, double/secret moves, ticket flow, and detective/Mr. X win conditions.
- 🥷 **Night of the Ninja (4–11 players)** — secret Lotus/Crane/Ronin Houses, 2-pass Ninja card drafting, 5-step Night resolution (`Spy → Mystic → Trickster → Blind Assassin → Shinobi`), `Mirror Monk` / `Martyr` reactions, `Mastermind` reveal override, and 10-point Honor token scoring.

---

## ✨ Highlights

- **Pure, deterministic game engines** — immutable state machines (`reduce(state, action, rng)`) with zero side effects and injected RNG.
- **Real-time multiplayer & hot-seat** — WebSocket rooms with UUID IDs and per-seat session tokens (`POST /rooms`, `/join`), supporting both **online** play (strict seat-token binding) and **local hot-seat** (owner session drives all seats on a shared screen).
- **Computer AI players (`@packages/ai`)** — pluggable strategies (`MonopolyBot`, `CatanBot`, `ScotlandYardBot`, `NightOfTheNinjaBot`) driven by `BotController`; bots fill tail seats in the Lobby while keeping seat 1 human.
- **Public room browser & invites** — live Lobby directory (`GET /rooms?gameType=`), opt-in `isPublic` flag, 6-character unambiguous room codes, and deep links (`?join=CODE` / `?watch=CODE`).
- **In-room chat & spectator mode** — read-only spectators (`POST /rooms/:id/spectate`) with hidden-info projections and live watcher counts, plus real-time player/spectator chat with quick-emoji chips and a 50-message late-joiner history replay.
- **Turn timers & rematch** — optional `TURN_TIME_LIMIT_MS` AFK auto-forfeit (`FORCE_END_TURN` / `SKIP_TURN`) with live `TurnTimer` bars, and in-place "Play Again" rematches (`RESTART_GAME` / `GAME_RESTARTED`).
- **Resilience & performance** — Redis snapshotting + background rehydration, cross-instance Redis Pub/Sub, HTTP & WS token-bucket rate limiting, React `lazy`/`Suspense` code-splitting, memoized boards, and procedural Web Audio sound effects.

---

## 🚀 Quick Start

> **Prerequisites:** [Node.js](https://nodejs.org/) `>= 20` and **npm**. (Optional: Redis via `REDIS_URL`, otherwise an in-memory store is used.)

```bash
npm install
npm run dev --workspace @packages/server   # Fastify + WS server -> http://localhost:3000
npm run dev --workspace web-client         # Vite dev client    -> http://localhost:5173
```

### Workspace Scripts

| Command | Description |
| --- | --- |
| `npm test` | Run the full Vitest suite (65 files / 794 tests: baseline 46/534 + QA 19/260, all passing) — see [docs/TESTING.md](docs/TESTING.md). |
| `npm run test:cov` | Run tests with V8 coverage report. |
| `node scripts/qa-mutation.mjs` | Run the curated mutation-testing harness (24 mutants across engines/server/AI; requires clean target files). |
| `npx tsx scripts/qa-live-redis.mjs` | Spawn an ephemeral `redis-server` and verify live `RedisStore` persistence/SCAN and cross-manager Pub/Sub (requires `redis-server` on PATH). |
| `npm run typecheck` | Type-check root, engines, `@packages/ai`, and `@packages/server` (`tsconfig.json`). |
| `npm run lint` | Lint engines, `@packages/ai`, and `@packages/server` via `oxlint`. |
| `npm run lint --workspace web-client` | Lint `web-client` via `oxlint`. |
| `npm run build --workspace @packages/server` | Compile `@packages/server` to `dist/server.js`. |
| `npm run build --workspace web-client` | Type-check (`tsc -b`) and build `web-client` production bundle. |
| `node ui-tests/<suite>.e2e.mjs` | Run a Puppeteer Chrome E2E suite against running server `:3000` + Vite client `:5173` (`rooms-browser`, `ai-bots`, `night-of-the-ninja`). |

See **[docs/TESTING.md](docs/TESTING.md)** for the complete QA guide: layers, QA file inventory, resolved defect register, coverage methodology, stress metrics, mutation harness, live Redis checks, and browser E2E instructions.

---

## 📁 Repository Structure

```text
BoardGameServer/
├── packages/
│   ├── engine-core/                  # Shared IGameEngine/IGameState contracts, RNG & GAME_CONFIGS
│   ├── monopoly-engine/              # Monopoly pure rules engine
│   ├── catan-engine/                 # Catan pure rules engine
│   ├── scotland-yard-engine/         # Scotland Yard pure rules engine & 199-node graph
│   ├── night-of-the-ninja-engine/    # Night of the Ninja pure rules engine & 33-card deck
│   ├── ai/                           # Bot strategies (MonopolyBot, CatanBot, ScotlandYardBot, NightOfTheNinjaBot)
│   ├── server/                       # Fastify + WebSocket server, RoomManager, Redis, BotController
│   └── web-client/                   # React 19 + Vite 8 + Tailwind 4 frontend
├── ui-tests/                   # Puppeteer Chrome E2E test scripts
├── scripts/                    # QA tooling: qa-mutation.mjs, qa-live-redis.mjs
├── docs/ARCHITECTURE.md        # System architecture deep-dive
├── docs/TESTING.md             # Testing & QA guide (layers, defects, metrics, tools)
├── .github/workflows/          # CI (ci.yml) & VPS deploy (deploy.yml)
├── docker-compose.yml          # Redis + server + nginx client stack
└── vitest.config.mts           # Root Vitest workspace config
```

---

## 🗺️ Action Lifecycle

```mermaid
flowchart TD
    Player([Player]) -->|UI action| Client[Web Client React Room]
    Client -->|WebSocket JSON| WS[Fastify WS Handler]
    WS -->|Auth + Zod per-game schema| Room[Room.dispatch]
    Room -->|isValidAction + reduce| Engine[Pure Game Engine]
    Engine -->|nextState + events| Room
    Room -->|Per-player projection + Pub/Sub| Clients[Connected Players & Spectators]
```

1. **Client UI (`web-client`):** Sends typed actions over an authenticated WebSocket (`?playerId=` or `?spectatorId=` + `token=`).
2. **Server Validation (`@packages/server`):** Rewrites `action.playerId` to the authenticated socket identity (except hot-seat owner sessions driving local seats) and validates payloads via game-specific Zod schemas in `packages/server/src/schemas.ts`.
3. **Pure Engine Reduction (`@packages/*-engine`):** Computes `{ nextState, events }` immutably using the server's cryptographic `IRandomProvider`.
4. **Snapshot & Broadcast:** `Room` persists snapshots to Redis (`redisReplacer`/`redisReviver` preserving `Infinity`), broadcasts per-player `getStateForPlayer` projections + `EVENTS`, and bridges instances via `PubSubManager`.

---

## ⚙️ Note on TypeScript Versions
- Root, engines, `@packages/ai`, and `@packages/server` use `typescript@^5.3.3`.
- `web-client` uses `typescript@~6.0.2` (required for Vite 8 compatibility).

---

## 🚀 Production Deployment (Docker Compose on VPS)

Stateful WebSocket rooms and Redis persistence target a Docker Compose stack (`docker-compose.yml`: `redis` + `server` + nginx `client`), with automated pushes via `.github/workflows/deploy.yml`.

### One-time VPS Bootstrap
```bash
sudo usermod -aG docker $USER && exec su -l $USER
sudo mkdir -p /opt/board-game-server && sudo chown $USER /opt/board-game-server
# Copy .env.production.example -> /opt/board-game-server/.env and set:
#   CLIENT_ORIGIN=https://games.example.com
#   CLIENT_API_URL=https://api.example.com
```

### GitHub Actions Secrets (`deploy.yml`)
| Secret | Purpose |
| --- | --- |
| `VPS_HOST` | Public IP or hostname of the VPS. |
| `VPS_USER` | SSH user in the `docker` group. |
| `VPS_SSH_KEY` | Authorized private SSH key. |
| `VPS_PORT` | *(optional)* SSH port (default `22`). |

On push to `main`, `deploy.yml` syncs `/opt/board-game-server` to `origin/main`, loads `.env`, runs `docker compose up -d --build --remove-orphans`, and prunes dangling images. Enable GitHub branch protection requiring the `CI` workflow to gate deploys on passing checks. Terminate TLS in a reverse proxy (nginx/caddy/traefik) forwarding WebSocket `Upgrade` headers.

---

## 🧭 Engineering Docs

- **[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)** — Engine contracts, server internals, persistence/PubSub, client pipeline, and deployment.
- **[docs/TESTING.md](./docs/TESTING.md)** — Full testing/QA guide: suite inventory, commands, known defects, coverage methodology, stress benchmarks, mutation harness, live Redis checks, and browser E2E.
- **[FIXES.md](./FIXES.md)** — Bug log, security audit resolutions, and implementation notes.
- **[COVERAGE.md](./COVERAGE.md)** — Current Vitest coverage matrix, QA suite counts, and known exceptions.
- **[PROJECT_TRACKER.md](./PROJECT_TRACKER.md)** — Phase-by-phase roadmap and completion status.

## 📄 License

GPL-3.0 — see [LICENSE](./LICENSE).
