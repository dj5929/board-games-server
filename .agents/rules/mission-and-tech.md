# Project Mission & Tech Stack
A high-performance, browser-based multiplayer board game platform.
* **Language:** TypeScript (Strict Mode) / Node.js
* **Backend:** Fastify 5, `@fastify/websocket`, Redis (`ioredis`)
* **Core Engines:** Pure, immutable state-reducer functions (zero side effects)
* **AI:** Pluggable server-side bot strategies (`@packages/ai`)
* **Frontend:** React 19, Vite 8, Tailwind CSS 4, SVG/CSS boards
* **Validation:** Zod 4 (per-game WebSocket action schemas on server)
* **Testing:** Vitest 4 + `@vitest/coverage-v8` + Puppeteer E2E (`ui-tests/`)

## Project Structure (Monorepo)
```text
.
├── packages/
│   ├── engine-core/              # Shared interfaces, RNG contract, game configs
│   ├── monopoly-engine/          # Monopoly state machine and rules
│   ├── catan-engine/             # Catan state machine and rules
│   ├── scotland-yard-engine/     # Scotland Yard state machine and graph
│   ├── night-of-the-ninja-engine/# Night of the Ninja state machine and cards
│   ├── ai/                       # Bot strategies (MonopolyBot, CatanBot, ScotlandYardBot, NightOfTheNinjaBot)
│   ├── server/                   # Fastify + WS server, rooms, persistence, BotController
│   └── web-client/               # React UI, Lobby, and Game Rooms
└── ui-tests/                     # Puppeteer E2E browser scripts
```
