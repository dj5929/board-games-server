# Universal Multiplayer Board Game Platform (Agent Rules)

Pure functional TypeScript board game engines, Fastify 5/WS/Redis server, stateless AI bots, and React 19/Vite 8/Tailwind 4 client across 7 games.

- **Docs index:** [README.md](./README.md) (setup, scripts, repo structure) · [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) (implemented engines, AI, server, client, deploy) · [docs/TESTING.md](./docs/TESTING.md) (test commands, QA inventory, benchmarks, mutation, E2E) · [COVERAGE.md](./COVERAGE.md) (current suite counts & V8 coverage) · [FIXES.md](./FIXES.md) (defect register `BUG-001`–`BUG-011` & audit log) · [PROJECT_TRACKER.md](./PROJECT_TRACKER.md) (incomplete & deferred backlog).

## Always-Applied Agent Rules

- **Mandatory Skill Loading:** Load [boardgame-web-client](.agents/skills/boardgame-web-client/SKILL.md) before making ANY change in the project (`packages/*`, `scripts/*`, `ui-tests/*`, or docs).
- **Documentation First (New Games):** Follow Rule 5 in [.agents/rules/architecture.md](.agents/rules/architecture.md) before writing code for any new game.
- **Hung-Process Guard:** If any command, background process, or spawned server shows no progress for **>5 minutes**, stop it (kill by port/PID), inspect logs, fix the root cause, then restart and re-verify. Never leave wedged or duplicate processes.
- **Pre-Completion Verification & Relint:** Follow the verification checklist in [.agents/rules/testing.md](.agents/rules/testing.md#pre-completion-verification-checklist) (always re-run lint after lint fixes until 0 errors / 0 warnings).

## Consolidate Command (when requested)

When the user asks to "Consolidate" or consolidate changes:
1. **Review Changes:** Inspect completed tasks, features, bug fixes, and test/coverage updates (`git status`, `git diff`).
2. **Sync Docs (single source of truth):** Update [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) (architecture/features), [FIXES.md](./FIXES.md) (bug/hardening fixes), [docs/TESTING.md](./docs/TESTING.md) (QA inventory/guides), [COVERAGE.md](./COVERAGE.md) (suite counts & V8 metrics), [PROJECT_TRACKER.md](./PROJECT_TRACKER.md) (remove completed items), and [README.md](./README.md) (only if scripts/structure/games changed).
3. **Consistency Check:** Only document work as completed once verified by passing tests, typecheck, lint, and builds.
4. **Commit & Push:** Stage changes, verify `git diff --cached --stat`, write a concise conventional commit (`feat:` / `fix:` / `test:` / `docs:` / `chore:`), and `git commit` + `git push origin main` (triggers `ci.yml` and `deploy.yml`).

## Index of Rules & Skills

### Global Rules (`.agents/rules/`)
- [mission-and-tech.md](.agents/rules/mission-and-tech.md) — Mission, Tech Stack & Versions
- [architecture.md](.agents/rules/architecture.md) — Architectural Golden Rules & System Boundaries (Rules 1–28)
- [coding-style.md](.agents/rules/coding-style.md) — Coding Style, Skill Mapping & Strict TSConfig
- [testing.md](.agents/rules/testing.md) — TDD, QA Rules & Pre-Completion Verification Checklist

### Skills (`.agents/skills/`)
- **Mandatory:** [boardgame-web-client](.agents/skills/boardgame-web-client/SKILL.md) (routes to companion skills `vercel-react-best-practices`, `tailwind-design-system`, `impeccable`, `vitest`)
- **Game engines:** [monopoly-engine](.agents/skills/monopoly-engine/SKILL.md) · [catan-engine](.agents/skills/catan-engine/SKILL.md) · [scotland-yard-engine](.agents/skills/scotland-yard-engine/SKILL.md) · [night-of-the-ninja-engine](.agents/skills/night-of-the-ninja-engine/SKILL.md) · [cluedo-engine](.agents/skills/cluedo-engine/SKILL.md) · [ticket-to-ride-engine](.agents/skills/ticket-to-ride-engine/SKILL.md) · [splendor-engine](.agents/skills/splendor-engine/SKILL.md)
- **Workflow & dev servers:** [agent-workflow](.agents/skills/agent-workflow/SKILL.md) · [start-servers](.agents/skills/start-servers/SKILL.md)

### Directory-Scoped Rules
- [packages/web-client/AGENTS.md](packages/web-client/AGENTS.md) — Room Shells, Memoized Boards & HUD Conventions
