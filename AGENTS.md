# Universal Multiplayer Board Game Platform (Agent Rules)

**Current State:** Phases 1–42 + Night of the Ninja (Phases 1–5) + Cluedo (Phases 1–5) + Ticket to Ride (Phases 1–5) + Splendor (Phases 1–5) complete. Full Vitest suite green (**77 files / 884 tests**: 55/609 baseline + 22/275 QA, 0 failed, 0 skipped, incl. 27 resolved `BUG-001`–`BUG-011` regressions). Root `typecheck`, root + client `oxlint` (0 errors, 0 warnings), and server/client production builds pass.

- **Engines (`@packages/*-engine`):** Monopoly (2–8), Catan (3–4, two-round placement), Scotland Yard (3–6, hidden movement + `getStateForPlayer` + trapped Mr. X win check), Night of the Ninja (4–11, 2-pass draft, 5-step night abilities, reactions, House reveal/Honor scoring, `getStateForPlayer`), Cluedo (2–6, Hasbro 2011 mansion grid, Secret Passages & Joining Doors, Red Bonus cards, 2-player variant, `getStateForPlayer`), Ticket to Ride (2–5, USA 2015 map, 30 Destination Tickets, Longest Continuous Path, `getStateForPlayer`), Splendor (2–4, 90 Development Cards, 10 Nobles, 10-token limit, `getStateForPlayer`). All engines support `RESTART_GAME` / `GAME_RESTARTED` and AFK timeout actions (`FORCE_END_TURN` / `FORCE_SUBPHASE_STEP` / `SKIP_TURN` / `FORCE_TIMEOUT_STEP`).
- **AI & Server (`@packages/ai`, `@packages/server`):** Stateless bots (`MonopolyBot`, `CatanBot`, `ScotlandYardBot`, `NightOfTheNinjaBot`, `CluedoBot`, `TicketToRideBot`, `SplendorBot`) driven by `BotController` (1s sweep + 250ms event-driven wakeup via `scheduleRoom`); shared `gameAdapters.ts` (`resolveTimeoutTargets`, `resolveBotCandidates`); Fastify 5 + WS + Zod 4 per-game schemas; `RedisStore` (`redisReplacer`/`redisReviver` for `Infinity`/`NaN`, optional TTL) + `PubSubManager`; WS token-bucket throttling; hot-seat owner dispatch + `HOTSEAT_VIEWER`; spectator mode; public directory (`GET /rooms`); `CHAT_HISTORY` (`MAX_CHAT_HISTORY=50`); 6-char invite codes (`RoomManager.resolveRoom`).
- **Web Client (`web-client`):** React 19 + Vite 8 + Tailwind 4, lazy-loaded rooms (`GameRoom`, `CatanRoom`, `ScotlandYardRoom`, `NightOfTheNinjaRoom`, `CluedoRoom`, `TicketToRideRoom`, `SplendorRoom`), `sessionStorage` active-session restore (`bgs_active_session`), `Lobby` visibility-paused directory polling + inline alerts, `RoomChat` (quick-emoji chips), `RoomInvite` (`?join=`/`?watch=`), `TurnTimer`, `useToasts`, and "Play Again" rematch overlays.

**Local dev & checks:**
- Server uses `REDIS_URL` if set, otherwise falls back to an in-memory `Map` (for local Redis: `docker run -d --name redis -p 6379:6379 redis:alpine`; ignore `dump.rdb`).
- E2E (`ui-tests/*.e2e.mjs`, `node ui-tests/run-e2e.mjs all`): `puppeteer-core` against `:5173` + `:3000` (`rooms-browser`, `ai-bots`, `monopoly`, `catan`, `scotland-yard`, `night-of-the-ninja`, `cluedo`, `ticket-to-ride`, `splendor`).
- QA tooling: `node scripts/qa-mutation.mjs` (24/24 mutants), `npx tsx scripts/qa-live-redis.mjs` (ephemeral Redis), `npm run test:cov` (V8 coverage).
- Docs: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) (implemented system & games) · [docs/TESTING.md](./docs/TESTING.md) · [COVERAGE.md](./COVERAGE.md) · [FIXES.md](./FIXES.md) · [PROJECT_TRACKER.md](./PROJECT_TRACKER.md) (incomplete & deferred work).

## Agent Rules & Guidelines

### New Game Caveat — Documentation First (always applied)
* When starting any **new game**, add its documentation **first** (official rules skill in `.agents/skills/<game>-engine/SKILL.md`, phases in `PROJECT_TRACKER.md`, references in `AGENTS.md` / `.agents/rules/`) **before** starting engine, AI, server, or UI stages.

### Hung-Process Guard (always applied)
* If any command, background process, or spawned server shows no progress for **>5 minutes**, stop it (kill by port/PID), inspect logs, fix the root cause, then restart and re-verify. Never leave wedged or duplicate processes.

### Global Rules (`.agents/rules/`)
* [mission-and-tech.md](.agents/rules/mission-and-tech.md) — Tech Stack & Monorepo Structure
* [architecture.md](.agents/rules/architecture.md) — Engine Purity & Immutability Rules
* [testing.md](.agents/rules/testing.md) — TDD & Testing/QA Matrix
* [coding-style.md](.agents/rules/coding-style.md) — TypeScript Conventions

### On-Demand Skills (`.agents/skills/`)
* [catan-engine](.agents/skills/catan-engine/SKILL.md) · [monopoly-engine](.agents/skills/monopoly-engine/SKILL.md) · [scotland-yard-engine](.agents/skills/scotland-yard-engine/SKILL.md) · [night-of-the-ninja-engine](.agents/skills/night-of-the-ninja-engine/SKILL.md) · [cluedo-engine](.agents/skills/cluedo-engine/SKILL.md) · [ticket-to-ride-engine](.agents/skills/ticket-to-ride-engine/SKILL.md) · [splendor-engine](.agents/skills/splendor-engine/SKILL.md)
* [agent-workflow](.agents/skills/agent-workflow/SKILL.md) · [consolidate-command](.agents/skills/consolidate-command/SKILL.md) · [relint-after-fix](.agents/skills/relint-after-fix/SKILL.md) · [restart-servers](.agents/skills/restart-servers/SKILL.md) · [troubleshooting](.agents/skills/troubleshooting/SKILL.md) · [ui-testing](.agents/skills/ui-testing/SKILL.md)

### Directory-Scoped Rules
* [Web Client UI Patterns](packages/web-client/AGENTS.md) — Room Shells, Memoized Boards & HUD Conventions
