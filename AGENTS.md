# Universal Multiplayer Board Game Platform (Agent Rules)

**Current State:** Phases 1–42 complete + Night of the Ninja (Phases 1–5). Full suite green (**65 files / 794 tests** — baseline 46/534 + QA 19/260, **794 passed**, **0 failed**, **0 skipped**, including all 10 resolved `BUG-001`..`BUG-010` regression tests). Root `typecheck`, root + client `oxlint` (0 errors, 0 warnings), and server/client production builds all pass. See [docs/TESTING.md](./docs/TESTING.md) and [COVERAGE.md](./COVERAGE.md).

- **Games & Engines:** Monopoly (2–8), Catan (3–4, two-round initial placement), Scotland Yard (3–6, hidden movement + `getStateForPlayer` + trapped Mr. X win check), Night of the Ninja (4–11, 2-pass draft, 5-step night abilities, reactions, House reveal/Honor scoring, `getStateForPlayer` hidden info). All four support `RESTART_GAME` / `GAME_RESTARTED` rematches and AFK timeout actions (`FORCE_END_TURN` / `SKIP_TURN` / `FORCE_TIMEOUT_STEP`).
- **AI & Server:** `@packages/ai` (`MonopolyBot`, `CatanBot`, `ScotlandYardBot`, `NightOfTheNinjaBot`) driven by `BotController`; Fastify 5 + WS + Zod 4 per-game schemas + Redis persistence/PubSub (`redisReplacer`/`redisReviver` preserving `Infinity`) + token-bucket WS throttling + hot-seat owner dispatch + spectator mode + public room directory (`GET /rooms`) + in-room chat with `CHAT_HISTORY` (`MAX_CHAT_HISTORY=50`) + 6-char invite codes (`RoomManager.resolveRoom`).
- **Web Client:** React 19 + Vite 8 + Tailwind 4 with lazy-loaded rooms (`GameRoom`, `CatanRoom`, `ScotlandYardRoom`, `NightOfTheNinjaRoom`), `RoomChat` (with quick-emoji chips), `RoomInvite` + `?join=`/`?watch=` deep links, `TurnTimer`, `useToasts`, and "Play Again" rematch overlays.

**Local dev:** Server uses `REDIS_URL` if set, otherwise falls back to an in-memory store. For Redis dev: `docker run -d --name redis -p 6379:6379 redis:alpine` before `npm run dev`. Ignore `dump.rdb`.
**Automated UI testing:** `puppeteer-core` drives headless Chrome against `:5173` + `:3000` (`ui-tests/rooms-browser.e2e.mjs`, `ai-bots.e2e.mjs`, `night-of-the-ninja.e2e.mjs`). See the `ui-testing` skill and [docs/TESTING.md](./docs/TESTING.md).
**QA tooling:** `node scripts/qa-mutation.mjs` (curated mutation testing, 24/24 killed), `npx tsx scripts/qa-live-redis.mjs` (ephemeral real-Redis smoke test), and `npm run test:cov` (V8 coverage). Full details in [docs/TESTING.md](./docs/TESTING.md).
**Docs:** [PROJECT_TRACKER.md](./PROJECT_TRACKER.md) (roadmap) · [FIXES.md](./FIXES.md) (bug log & fixes) · [COVERAGE.md](./COVERAGE.md) (coverage & test matrix) · [docs/TESTING.md](./docs/TESTING.md) (testing/QA guide) · [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) (architecture).

## Agent Rules & Guidelines

### New Game Caveat — Documentation First (always applied)
* When starting to implement any **new game**, always add its documentation **first** (official rules skill in `.agents/skills/<game>-engine/SKILL.md`, roadmap phases in `PROJECT_TRACKER.md`, and references in `AGENTS.md` / `.agents/rules/`) **before** starting engine, AI, server, or UI implementation stages.

### Hung-Process Guard (always applied)
* If any command, background process, or spawned server shows no progress for **more than 5 minutes**, stop it (kill by port/PID directly), inspect its logs, fix the root cause, and only then restart and re-verify. Never leave companion processes wedged or spawn duplicate processes while troubleshooting.

### Global Rules (`.agents/rules/`)
* [mission-and-tech.md](.agents/rules/mission-and-tech.md) — Tech Stack & Folder Structure
* [architecture.md](.agents/rules/architecture.md) — Game Engine Immutability & Purity Rules
* [testing.md](.agents/rules/testing.md) — TDD Strictness & Testing Coverage Matrix
* [coding-style.md](.agents/rules/coding-style.md) — TypeScript Conventions

### On-Demand Skills (`.agents/skills/`)
* [catan-engine](.agents/skills/catan-engine/SKILL.md) — Official Catan Engine Rules
* [monopoly-engine](.agents/skills/monopoly-engine/SKILL.md) — Official Monopoly Engine Edge-Case Rules
* [scotland-yard-engine](.agents/skills/scotland-yard-engine/SKILL.md) — Official Scotland Yard Engine Rules & Hidden-Movement Semantics
* [night-of-the-ninja-engine](.agents/skills/night-of-the-ninja-engine/SKILL.md) — Official Night of the Ninja Rules & Hidden-Information Semantics
* [troubleshooting](.agents/skills/troubleshooting/SKILL.md) — Known Bugs & Workarounds
* [consolidate-command](.agents/skills/consolidate-command/SKILL.md) — Consolidating Changes
* [agent-workflow](.agents/skills/agent-workflow/SKILL.md) — PRAR Execution Modes
* [relint-after-fix](.agents/skills/relint-after-fix/SKILL.md) — Relint After Lint Fixes
* [restart-servers](.agents/skills/restart-servers/SKILL.md) — Restart / Kill Running Dev Servers
* [ui-testing](.agents/skills/ui-testing/SKILL.md) — Automated Chrome UI Testing

### Directory-Scoped Rules
* [Web Client UI Patterns](packages/web-client/AGENTS.md) — React HUD Injection Patterns
