# Universal Multiplayer Board Game Platform

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](./LICENSE)
![Language: TypeScript](https://img.shields.io/badge/Language-TypeScript-3178c6.svg)
![Monorepo: npm workspaces](https://img.shields.io/badge/Monorepo-npm%20workspaces-8b5cf6.svg)

A real-time multiplayer board game platform built as a **TypeScript npm-workspaces monorepo** pairing pure functional game engines, Fastify + WebSocket rooms, server-side AI bots, Redis persistence/PubSub, and a React + Vite client. See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for system internals, action lifecycle, and full per-game details.

### Supported Games

| Game | Players | Package |
| --- | :---: | --- |
| **Monopoly** | 2–8 | `@packages/monopoly-engine` |
| **Catan** | 3–4 | `@packages/catan-engine` |
| **Scotland Yard** | 3–6 | `@packages/scotland-yard-engine` |
| **Night of the Ninja** | 4–11 | `@packages/night-of-the-ninja-engine` |
| **Cluedo** | 2–6 | `@packages/cluedo-engine` |
| **Ticket to Ride** | 2–5 | `@packages/ticket-to-ride-engine` |
| **Splendor** | 2–4 | `@packages/splendor-engine` |

---

## Quick Start

> **Prerequisites:** Node.js `>= 24` and npm. For optional local Redis persistence and full server startup steps, see [.agents/skills/start-servers/SKILL.md](.agents/skills/start-servers/SKILL.md).

```bash
npm install
npm run dev --workspace @packages/server   # Fastify + WS server -> http://localhost:3000
npm run dev --workspace web-client         # Vite dev client    -> http://localhost:5173
```

### Workspace Scripts

| Command | Purpose |
| --- | --- |
| `npm test` | Run full Vitest suite (see [COVERAGE.md](./COVERAGE.md) for current counts) |
| `npm run test:cov` | Run tests with V8 coverage report |
| `npm run typecheck` | Type-check root, engines, `@packages/ai`, and `@packages/server` |
| `npm run lint` | Lint engines, `@packages/ai`, and `@packages/server` via `oxlint` |
| `npm run lint --workspace web-client` | Lint `web-client` via `oxlint` |
| `npm run build --workspace @packages/server` | Compile `@packages/server` to `dist/server.js` |
| `npm run build --workspace web-client` | Type-check (`tsc -b`) and build `web-client` production bundle |
| `npm run restart:servers` | Stop listeners on `:3000`/`:5173` and restart fresh dev servers (`--kill-only` supported) |

For QA tooling (`qa-mutation.mjs`, `qa-live-redis.mjs`) and Chrome E2E commands (`ui-tests/run-e2e.mjs`), see [docs/TESTING.md](./docs/TESTING.md#2-commands).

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
│   ├── ai/                           # Server-side bot strategies for all 7 games
│   ├── server/                       # Fastify + WS server, rooms, gameAdapters, Redis, BotController
│   └── web-client/                   # React 19 + Vite 8 + Tailwind 4 frontend
├── ui-tests/                         # Puppeteer Chrome E2E scripts
├── scripts/                          # qa-mutation.mjs, qa-live-redis.mjs, restart-servers.mjs
├── docs/                             # ARCHITECTURE.md & TESTING.md
├── .github/workflows/                # ci.yml (CI) & deploy.yml (VPS Docker deploy)
├── docker-compose.yml                # redis + server + nginx client stack
└── vitest.config.mts                 # Root Vitest workspace config
```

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

- **[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)** — Engine contracts, implemented games, AI/server/persistence internals, client pipeline, action lifecycle, deployment.
- **[docs/TESTING.md](./docs/TESTING.md)** — Test layers, commands, QA inventory, stress benchmarks, mutation/live-Redis/E2E guides.
- **[COVERAGE.md](./COVERAGE.md)** — Current test totals, Vitest V8 coverage matrix, and known exceptions.
- **[FIXES.md](./FIXES.md)** — Defect register (`BUG-001`–`BUG-011`) and audit/hardening log.
- **[PROJECT_TRACKER.md](./PROJECT_TRACKER.md)** — Incomplete tasks, upcoming work, and deferred backlog.
- **[AGENTS.md](./AGENTS.md)** — Agent rules and skills index (`.agents/rules/`, `.agents/skills/`).

## License

GPL-3.0 — see [LICENSE](./LICENSE).
