# Testing & QA Rules

Maps repository testing/QA rules to the companion skills in `.agents/skills/` and aligns key details with the actual repo configuration. For test layers, commands, QA inventory, mutation/live-Redis tooling, and E2E suites, see [docs/TESTING.md](../../docs/TESTING.md). For suite counts and V8 metrics, see [COVERAGE.md](../../COVERAGE.md). For the defect register, see [FIXES.md](../../FIXES.md).

## Skill Mapping

| Area / Concern | Authoritative Skill(s) / Rule |
| --- | --- |
| **Vitest runner, projects, filtering, mocking, V8 coverage, type tests** | [vitest](../skills/vitest/SKILL.md) ([projects](../skills/vitest/references/advanced-projects.md) · [filtering](../skills/vitest/references/features-filtering.md) · [mocking](../skills/vitest/references/features-mocking.md) · [coverage](../skills/vitest/references/features-coverage.md) · [vi](../skills/vitest/references/advanced-vi.md) · [type-testing](../skills/vitest/references/advanced-type-testing.md)) |
| **E2E authoring conventions & troubleshooting workarounds** | [boardgame-web-client](../skills/boardgame-web-client/SKILL.md#4-e2e-authoring-conventions-ui-tests) ([troubleshooting](../skills/boardgame-web-client/SKILL.md#5-troubleshooting--known-workarounds)) |
| **Dev server startup, ports (`:3000`/`:5173`) & local Redis** | [start-servers](../skills/start-servers/SKILL.md) |
| **TDD workflow mode (`PLAN` → `IMPLEMENT` → restart backend)** | [agent-workflow](../skills/agent-workflow/SKILL.md) |
| **UI accessibility, responsive & runtime error audits** | [impeccable](../skills/impeccable/SKILL.md) ([audit](../skills/impeccable/reference/audit.md) · [harden](../skills/impeccable/reference/harden.md)) |
| **Test authoring style & assertions** | [coding-style.md](./coding-style.md#5-testing-style-vitest--testingmd) |
| **Game-specific edge cases, hidden info & win rules** | [monopoly](../skills/monopoly-engine/SKILL.md) · [catan](../skills/catan-engine/SKILL.md) · [scotland-yard](../skills/scotland-yard-engine/SKILL.md) · [night-of-the-ninja](../skills/night-of-the-ninja-engine/SKILL.md) · [cluedo](../skills/cluedo-engine/SKILL.md) · [ticket-to-ride](../skills/ticket-to-ride-engine/SKILL.md) · [splendor](../skills/splendor-engine/SKILL.md) |

---

## 1. Vitest Workspace & Version Alignment (`vitest`)

- **Version note:** This repo runs **`vitest@^4.1.11`** and **`@vitest/coverage-v8@^4.1.11`**. The vendored `vitest` skill targets Vitest `5.1.0-beta.1`, so skip v5-only features (such as `--since-last-run`, `--last-failed`, `autoAttachSubprocess`, and implicit `extends: true`).
- **Workspace projects (`vitest.config.mts`):** Configures `projects: ['packages/*']`. `packages/web-client/vite.config.ts` sets `environment: 'jsdom'`, `setupFiles: ['./vitest.setup.ts']` (`@testing-library/jest-dom`), and `globals: true`.
- **Filtering & fast iteration:** Use `npx vitest run <path>`, `-t "<name>"`, `--changed` / `--changed origin/main`, or `npx vitest related <files> --run` while iterating, then run full `npm test` before finishing.
- **Mocking & timers:** Use `vi` utilities (`mock`, `spyOn`, `useFakeTimers`, `hoisted`). When faking timers in server/stress tests, preserve `process.hrtime` if measuring durations.
- **Coverage (V8 AST remapping in v4):** `npm run test:cov` runs `vitest run --coverage` using `@vitest/coverage-v8`. Without an explicit `coverage.include`, Vitest v4 reports only files loaded via the import graph (matching [COVERAGE.md](../../COVERAGE.md)'s `all: false` scope).
- **Web client component tests:** Use `@testing-library/react`, `@testing-library/user-event`, and `@testing-library/jest-dom` matchers with accessible queries.
- **Stale `.js` guard:** Never emit compiled `.js` files inside `packages/*/{src,test,__tests__}` (see [boardgame-web-client troubleshooting](../skills/boardgame-web-client/SKILL.md#5-troubleshooting--known-workarounds)); Vitest can execute stale JS alongside `.ts`.

---

## 2. Project-Wide Testing & QA Rules

- **Unit Testing First:** Write unit tests first (TDD), aligned with `IMPLEMENT` mode in [agent-workflow](../skills/agent-workflow/SKILL.md).
- **Test Edge Cases & Hidden Info:** Cross-reference the matching `.agents/skills/<game>-engine/SKILL.md` for game-specific edge conditions, hidden-information projections (`getStateForPlayer`), and win rules.
- **Layered QA Suite:** Keep baseline unit/integration tests alongside `qa-*.test.ts`/`qa-*.test.tsx` suites (deterministic invariants, deep-freeze immutability, prototype-key/malformed inputs, hidden-info matrices, HTTP/WS integration, stress/fault injection, RTL components). Always use seeded RNG and avoid brittle timing thresholds in assertions.
- **Known-Defect Policy:** Capture newly discovered bugs as failing tests in `qa-known-defects.test.ts` (never use `.skip`, `.todo`, `test.fails`, or weakened assertions). Convert them to permanent regression tests and update [FIXES.md](../../FIXES.md) once resolved.
- **Keep Coverage & Docs Synced:** After adding or modifying tests, run `npm run test:cov` and sync [COVERAGE.md](../../COVERAGE.md) and [docs/TESTING.md](../../docs/TESTING.md).
- **Mutation & Live Redis Gates:** Run `node scripts/qa-mutation.mjs` after changing guarded rules/validators (requires clean target files); run `npx tsx scripts/qa-live-redis.mjs` after changing `RedisStore`/`PubSubManager` (requires `redis-server` on PATH).
- **Browser E2E (`ui-tests/`):** Follow [boardgame-web-client §4](../skills/boardgame-web-client/SKILL.md#4-e2e-authoring-conventions-ui-tests) for authoring conventions (`puppeteer-core`, React-state navigation, strict console/page/network failure checks) and [start-servers](../skills/start-servers/SKILL.md) when running against manually started `:3000`/`:5173` servers.

---

## Pre-Completion Verification Checklist

Before marking any task complete:
1. **Lint & Relint:** Run `npx oxlint` on modified files, `npm run lint` (`.oxlintrc.json` across engines, `@packages/ai`, `@packages/server`), and `npm run lint --workspace web-client` when touching `web-client`. After fixing any lint errors, always re-run until there are zero errors and zero warnings.
2. **Typecheck:** Run `npm run typecheck` (`tsc --noEmit -p tsconfig.json`) and `npm run build --workspace web-client` (`tsc -b && vite build`) when touching `web-client`.
3. **Unit & Component Tests:** Run `npx vitest run` for affected tests (or full `npm test`), and `npm run test:cov` when changing test coverage.
4. **Backend Restart (when modified):** Restart the local Fastify server after backend/engine edits (see [agent-workflow](../skills/agent-workflow/SKILL.md) and [start-servers](../skills/start-servers/SKILL.md), or `npm run restart:servers`).
5. **E2E Sanity:** If modifying WebSocket flows, board clicks, or zoom/pan controls, verify with `node ui-tests/run-e2e.mjs <suite>` (see [docs/TESTING.md](../../docs/TESTING.md#2-commands)). For visual/a11y/responsive UI changes, also run the relevant [impeccable audit](../skills/impeccable/reference/audit.md) checks.
