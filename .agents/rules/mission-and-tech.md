# Project Mission & Tech Stack

## Mission & Product Identity

A casual, self-hosted, friends-night browser-based multiplayer board game platform (open-source, **GPL-3.0**), designed for low-ops single-VPS Docker Compose deployment.

### Core Pillars (Trade-Off Priority Order)

1. **Pure, Reusable, Engine-First Extensibility:** Game rules live in isolated, deterministic engines so new games plug cleanly into the shared server, AI, and client architecture.
2. **Official-Ruleset Faithfulness:** Preserve authentic board mechanics, win conditions, and edge cases per game.
3. **Low-Latency Real-Time Performance & Responsive UX:** Fast, smooth state synchronization and snappy interactive boards without heavy client overhead.

### Play-Mode & Security Contract

- **Mandatory for every game:**
  - **Online real-time multiplayer** (6-char shareable invite codes and optional public lobby).
  - **Hot-seat local pass-and-play** (with privacy handoff curtains for hidden-information games).
  - **Server-side AI bots** (`@packages/ai`) — deterministic, stateless strategies.
  - **Hidden-information projection (`getStateForPlayer`)** on all games with hidden information so players never receive private opponent/deck state.
- **Optional:** Live read-only **spectators** (supported on the server using the hidden-info-safe `__spectator__` projection).
- **Hardening posture:** Token-based WebSocket auth, Zod action validation, and HTTP/WS rate limits are maintained as **best-effort hardening** suitable for casual friends-night self-hosting—do not add heavy enterprise auth or security ceremony.

### Explicit Non-Goals (Out of Scope)

- **No user accounts, login, Elo, or long-term match history** (ephemeral token-based rooms only).
- **No native mobile apps** (web browser only).
- **No relational database** (Redis key-value + Pub/Sub only; in-memory fallback strictly for dev/tests).
- **No client-side game rules or third-party state-manager/router libraries** (React state + shared engine contracts only).
- **No paid monetization, ads, or third-party analytics/telemetry.**
- **No LLM or external-API AI bots** (deterministic server-side bots in `@packages/ai` only).

---

## Tech Stack & Tooling Policy

- **Language & Runtime:** TypeScript (Strict Mode) on **Node.js `>= 24`** everywhere (local dev, CI `24.x`, Docker `node:24-alpine`; declared via root `package.json` `"engines": { "node": ">=24" }`).
  - **Unified TypeScript `~6.0.3`:** Root, engines, `@packages/ai`, and `@packages/server` use `typescript@~6.0.3` (`module`/`moduleResolution`: `node16`, CommonJS output, target `ES2022`, no deprecated `baseUrl`). `packages/web-client` uses the same `typescript@~6.0.3` (ESM bundler mode, target `es2023`, `erasableSyntaxOnly` for Vite 8).
- **Package Manager & Monorepo:** **`npm` workspaces** with `package-lock.json` only (do not introduce `pnpm`, `yarn`, or `bun`).
- **Core Engines (`@packages/engine-core`, `@packages/*-engine`):** Pure, immutable, deterministic state-reducer functions (zero side effects; no networking, DB, or UI imports).
  - **Dependency rule:** Engines stay **zero-runtime-dependency** apart from `@packages/engine-core` (and `@packages/engine-core` holds no runtime dependencies). `zod` is declared only by `@packages/server` (the unused engine declarations were removed and the lockfile synced).
- **AI (`@packages/ai`):** Pluggable, stateless, deterministic server-side bot strategies scheduled by `BotController` (`1s` sweep + `250ms` event-driven wakeups).
- **Backend (`@packages/server`):** Fastify 5 (`^5.12.1`), `@fastify/websocket` (`^11.3.0`), `@fastify/cors` (`^11.3.0`), `@fastify/rate-limit` (`^11.2.0`), **Zod 4** (`^4.5.4`) for per-game WebSocket action schemas, and `tsx` (`^4.x`) as a dev-only watcher (`npm run dev --workspace @packages/server`). Production runs compiled plain CommonJS via `node packages/server/dist/server.js` after `npm run build` builds every workspace package to `dist/` with conditional `exports` (`types` -> `src/index.ts`, `require` -> `dist/index.js`, `default` -> `src/index.ts`).
- **Persistence & Multi-Instance Pub/Sub:** Redis (`redis:7-alpine`, `ioredis@^6.0.0`, AOF enabled) is **required in production** (`docker-compose.yml`). The in-memory `Map` fallback is strictly for **local dev and automated tests**. `PubSubManager` fans out cross-instance room updates over `ps:room:{id}`.
- **Frontend (`packages/web-client`):** React 19 (`^19.2.8`), Vite 8 (`^8.2.0`), Tailwind CSS 4 (`^4.3.3` via `@tailwindcss/postcss`, CSS-first `@theme`), `react-zoom-pan-pinch` (`^4.0.4`), SVG/CSS boards, Web Audio API (`SoundEngine`), `sessionStorage` active-session restore (`bgs_active_session`), and React-state navigation (no router library).
- **Linting & Formatting:** **`oxlint` only** (no ESLint, Prettier, or Biome), keeping the current minimal `.oxlintrc.json` / `packages/web-client/.oxlintrc.json` configs until tightened separately.
- **Version Alignment Rule:** Keep `oxlint` (`^1.80.0` root and `web-client`) and `@types/node` (`^26.2.0` root and `web-client`) aligned across workspaces when modifying toolchain dependencies; `package-lock.json` is the single lockfile and must stay in sync for `npm ci`.
- **Testing & QA:** Vitest 4 (`^4.1.11`) + `@vitest/coverage-v8` (`^4.1.11`), `jsdom` (`^30.0.1`), `@testing-library/react` / `user-event` / `jest-dom`, `ioredis-mock` (`^8.13.1`), curated mutation harness (`scripts/qa-mutation.mjs`), live Redis smoke (`scripts/qa-live-redis.mjs`), and Puppeteer Core (`^25.10.0`) Chrome/Edge E2E (`ui-tests/`).
- **Deployment & CI:** Docker Compose (`redis:7-alpine` + `server` + `nginx:1.27-alpine` client) behind an external TLS reverse proxy forwarding WebSocket `Upgrade` headers. GitHub Actions runs `ci.yml` (typecheck, root + client lint, tests, server + client builds) and `deploy.yml` (VPS SSH deploy on push to `main`).

---

## Browser & Viewport Targets

- **Browsers:** Desktop-first **modern evergreen browsers** (latest 2 versions of Chrome, Edge, Firefox, and Safari). Automated Puppeteer E2E targets local Chrome/Edge.
- **Devices:** Mobile and tablet must remain usable via responsive layouts and pinch-zoom (no native apps).

---

## Operational & Scale Envelopes

Codifies the current design limits enforced by the server (no speculative latency SLAs):

| Parameter | Limit / Value | Source / Behavior |
| --- | --- | --- |
| Max concurrent rooms | `10,000` per server instance | `MAX_ROOMS` in `RoomManager.ts` |
| Room idle TTL | `30 min` (`1800s`) | `ROOM_TTL_SECONDS` / `ROOM_TTL_MS` |
| Cleanup / expiry intervals | `5 min` sweep; `5 min` unredeemed token & disconnect auto-forfeit | `RoomManager.ts` |
| WebSocket heartbeat | `30s` ping/pong | `server.ts` |
| HTTP rate limit | `100 req/min/IP` | `@fastify/rate-limit` |
| Per-socket WS token bucket | `20` burst, `10/s` refill (`10` initial) | `createTokenBucket(20, 10, 10)` in `server.ts` |
| Room chat bounds | `500` chars/message, `50` retained history | `MAX_CHAT_LENGTH` / `MAX_CHAT_HISTORY` in `Room.ts` |
| Persistence write strategy | Immediate first write + `queueMicrotask` coalescing | `Room.saveState()` |

---

For the monorepo directory tree, see [README.md](../../README.md#repository-structure). For implemented engines, server internals, and UI details, see [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md).
