# Universal Multiplayer Board Game Platform (Agent Rules)

Full Vitest suite green (**77 files / 884 tests**: 55/609 baseline + 22/275 QA, 0 failed, 0 skipped, incl. 27 resolved `BUG-001`–`BUG-011` regressions). Root `typecheck`, root + client `oxlint` (0 errors, 0 warnings), and server/client production builds pass.

- **Engines (`@packages/*-engine`):** Monopoly (2–8), Catan (3–4, two-round placement), Scotland Yard (3–6, hidden movement + `getStateForPlayer` + trapped Mr. X win check), Night of the Ninja (4–11, 2-pass draft, 5-step night abilities, reactions, House reveal/Honor scoring, `getStateForPlayer`), Cluedo (2–6, Hasbro 2011 mansion grid, Secret Passages & Joining Doors, Red Bonus cards, 2-player variant, `getStateForPlayer`), Ticket to Ride (2–5, USA 2015 map, 30 Destination Tickets, Longest Continuous Path, `getStateForPlayer`), Splendor (2–4, 90 Development Cards, 10 Nobles, 10-token limit, `getStateForPlayer`). All engines support `RESTART_GAME` / `GAME_RESTARTED` and AFK timeout actions (`FORCE_END_TURN` / `FORCE_SUBPHASE_STEP` / `SKIP_TURN` / `FORCE_TIMEOUT_STEP`).
- **AI & Server (`@packages/ai`, `@packages/server`):** Stateless bots (`MonopolyBot`, `CatanBot`, `ScotlandYardBot`, `NightOfTheNinjaBot`, `CluedoBot`, `TicketToRideBot`, `SplendorBot`) driven by `BotController` (1s sweep + 250ms event-driven wakeup via `scheduleRoom`); shared `gameAdapters.ts` (`resolveTimeoutTargets`, `resolveBotCandidates`); Fastify 5 + WS + Zod 4 per-game schemas; `RedisStore` (`redisReplacer`/`redisReviver` for `Infinity`/`NaN`, optional TTL) + `PubSubManager`; WS token-bucket throttling; hot-seat owner dispatch + `HOTSEAT_VIEWER`; spectator mode; public directory (`GET /rooms`); `CHAT_HISTORY` (`MAX_CHAT_HISTORY=50`); 6-char invite codes (`RoomManager.resolveRoom`).
- **Web Client (`web-client`):** React 19 + Vite 8 + Tailwind 4, lazy-loaded rooms (`GameRoom`, `CatanRoom`, `ScotlandYardRoom`, `NightOfTheNinjaRoom`, `CluedoRoom`, `TicketToRideRoom`, `SplendorRoom`), `sessionStorage` active-session restore (`bgs_active_session`), `Lobby` visibility-paused directory polling + inline alerts, `RoomChat` (quick-emoji chips), `RoomInvite` (`?join=`/`?watch=`), `TurnTimer`, `useToasts`, and "Play Again" rematch overlays.

**Local dev & checks:**
- **Server & Dev Commands:** Server uses `REDIS_URL` if set, otherwise falls back to an in-memory `Map` (for local Redis: `docker run -d --name redis -p 6379:6379 redis:alpine`; ignore `dump.rdb`). Start fresh dev servers via [start-servers](.agents/skills/start-servers/SKILL.md) or recycle `:3000` + `:5173` with `npm run restart:servers` (`scripts/restart-servers.mjs`; supports `--kill-only`).
- E2E (`ui-tests/*.e2e.mjs`, `node ui-tests/run-e2e.mjs all`): `puppeteer-core` against `:5173` + `:3000` (`rooms-browser`, `ai-bots`, `monopoly`, `catan`, `scotland-yard`, `night-of-the-ninja`, `cluedo`, `ticket-to-ride`, `splendor`).
- QA tooling: `node scripts/qa-mutation.mjs` (24/24 mutants), `npx tsx scripts/qa-live-redis.mjs` (ephemeral Redis), `npm run test:cov` (V8 coverage).
- Docs: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) (implemented system & games) · [docs/TESTING.md](./docs/TESTING.md) · [COVERAGE.md](./COVERAGE.md) · [FIXES.md](./FIXES.md) · [PROJECT_TRACKER.md](./PROJECT_TRACKER.md) (incomplete & deferred work).

## Agent Rules & Guidelines

### Mandatory Skill Loading (always applied)
* **Load [boardgame-web-client](.agents/skills/boardgame-web-client/SKILL.md) before making ANY change in the project** (`packages/*`, `scripts/*`, `ui-tests/*`, or docs). It consolidates the project's mission/tech stack, architectural golden rules, TypeScript coding style, layered QA/testing matrix, troubleshooting workarounds, E2E UI verification conventions, `packages/web-client` guardrails, and companion-skill routing.

### New Game Caveat — Documentation First (always applied)
* When starting any **new game**, add its documentation **first** (official rules skill in `.agents/skills/<game>-engine/SKILL.md`, phases in `PROJECT_TRACKER.md`, references in `AGENTS.md` / `.agents/rules/`) **before** starting engine, AI, server, or UI stages.

### Hung-Process Guard (always applied)
* If any command, background process, or spawned server shows no progress for **>5 minutes**, stop it (kill by port/PID), inspect logs, fix the root cause, then restart and re-verify. Never leave wedged or duplicate processes.

### Relint After Fix (always applied)
* Whenever you complete a set of lint fixes, always run the lint check again (`npm run lint`, `npm run lint --workspace web-client`, or `npx oxlint` + `npm run typecheck`) to ensure no new lint errors were introduced and all existing errors were resolved. If new errors appear, fix them and repeat until the lint check passes with zero errors and zero warnings.

### Consolidate Command (when requested)
* When the user asks to "Consolidate" or consolidate changes:
  1. **Review Changes:** Inspect completed tasks, features, bug fixes, and test/coverage updates from the current session (`git status`, `git diff`).
  2. **Sync Docs:** Record newly implemented architecture/features in `docs/ARCHITECTURE.md` (bug/hardening fixes in `FIXES.md`, test/coverage updates in `docs/TESTING.md` and `COVERAGE.md`), remove completed items from `PROJECT_TRACKER.md` (keeping only incomplete/planned/deferred work), and sync `README.md` and `AGENTS.md`.
  3. **Consistency Check:** Only document work as completed once verified by passing tests, typecheck, lint, and builds. Keep the incomplete/deferred backlog in `PROJECT_TRACKER.md` accurate.
  4. **Commit & Push:** Stage changes, verify `git diff --cached --stat`, write a concise conventional commit (`feat:` / `fix:` / `test:` / `docs:` / `chore:`), and `git commit` + `git push origin main` (triggers `ci.yml` and `deploy.yml`).

### Global Rules (`.agents/rules/` — also consolidated in `boardgame-web-client`)
* [mission-and-tech.md](.agents/rules/mission-and-tech.md) — Tech Stack & Monorepo Structure
* [architecture.md](.agents/rules/architecture.md) — Engine Purity & Immutability Rules
* [testing.md](.agents/rules/testing.md) — TDD & Testing/QA Matrix
* [coding-style.md](.agents/rules/coding-style.md) — TypeScript Conventions

### Skills (`.agents/skills/`)
* **Mandatory (on every project change):** [boardgame-web-client](.agents/skills/boardgame-web-client/SKILL.md) → companion routing: [vercel-react-best-practices](.agents/skills/vercel-react-best-practices/SKILL.md) · [tailwind-design-system](.agents/skills/tailwind-design-system/SKILL.md) · [impeccable](.agents/skills/impeccable/SKILL.md) · [vitest](.agents/skills/vitest/SKILL.md)
* **Game engines:** [catan-engine](.agents/skills/catan-engine/SKILL.md) · [monopoly-engine](.agents/skills/monopoly-engine/SKILL.md) · [scotland-yard-engine](.agents/skills/scotland-yard-engine/SKILL.md) · [night-of-the-ninja-engine](.agents/skills/night-of-the-ninja-engine/SKILL.md) · [cluedo-engine](.agents/skills/cluedo-engine/SKILL.md) · [ticket-to-ride-engine](.agents/skills/ticket-to-ride-engine/SKILL.md) · [splendor-engine](.agents/skills/splendor-engine/SKILL.md)
* **Workflow & dev servers:** [agent-workflow](.agents/skills/agent-workflow/SKILL.md) · [start-servers](.agents/skills/start-servers/SKILL.md)

### Directory-Scoped Rules
* [Web Client UI Patterns](packages/web-client/AGENTS.md) — Room Shells, Memoized Boards & HUD Conventions
