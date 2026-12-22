# Project Mission & Tech Stack
A high-performance, browser-based multiplayer board game platform.
* **Language:** TypeScript (Strict Mode) / Node.js `>= 20`
* **Backend:** Fastify 5, `@fastify/websocket`, Redis (`ioredis`) with in-memory fallback
* **Core Engines:** Pure, immutable state-reducer functions (zero side effects)
* **AI:** Pluggable server-side bot strategies (`@packages/ai`)
* **Frontend:** React 19, Vite 8, Tailwind CSS 4, SVG/CSS boards
* **Validation:** Zod 4 (per-game WebSocket action schemas on server)
* **Testing & QA:** Vitest 4 + `@vitest/coverage-v8`, curated mutation harness (`scripts/qa-mutation.mjs`), live Redis smoke (`scripts/qa-live-redis.mjs`), Puppeteer E2E (`ui-tests/`)

## Project Structure (Monorepo)
```text
.
├── packages/
│   ├── engine-core/              # Shared interfaces, RNG contract, GAME_CONFIGS
│   ├── monopoly-engine/          # Monopoly state machine and rules (2–8)
│   ├── catan-engine/             # Catan state machine and rules (3–4)
│   ├── scotland-yard-engine/     # Scotland Yard state machine and 199-node graph (3–6)
│   ├── night-of-the-ninja-engine/# Night of the Ninja state machine and cards (4–11)
│   ├── cluedo-engine/            # Cluedo state machine and 24×24 mansion grid (2–6)
│   ├── ticket-to-ride-engine/    # Ticket to Ride USA map, tickets & routes (2–5)
│   ├── splendor-engine/          # Splendor state machine, 90 cards & 10 nobles (2–4)
│   ├── ai/                       # Bot strategies (Monopoly, Catan, Scotland Yard, Night of the Ninja, Cluedo, Ticket to Ride, Splendor)
│   ├── server/                   # Fastify + WS server, rooms, gameAdapters, persistence, BotController
│   └── web-client/               # React UI, Lobby, and Game Rooms
├── scripts/                      # QA & dev tooling (qa-mutation.mjs, qa-live-redis.mjs, restart-servers.mjs)
└── ui-tests/                     # Puppeteer E2E browser scripts
```
