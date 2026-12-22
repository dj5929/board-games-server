# Project Tracker — Remaining & Deferred Work

Tracks **only incomplete, planned, and deferred tasks**. Completed implementations live in [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md), resolved defects and audit fixes in [FIXES.md](./FIXES.md), and QA/test verification in [docs/TESTING.md](./docs/TESTING.md) and [COVERAGE.md](./COVERAGE.md).

---

> **New games:** Follow Rule 5 (Documentation First) in [.agents/rules/architecture.md](./.agents/rules/architecture.md) before writing code.

---

## Incomplete / Deferred Backlog

### Engine & Server (`@packages/catan-engine`, `@packages/server`)
- **Catan `calculateLongestRoad` Bitmask Optimization:** Replace sorted string memo keys in `CatanEngine.ts` with integer/bitmask edge tracking if profiling shows a hot path.
- **Wire Protocol v2 (Merged `STATE_UPDATE` + `EVENTS`):** Combine `STATE_UPDATE` and `EVENTS` into a single atomic frame behind a versioned protocol (deferred because current server/client tests assert the two-frame contract).
- **Compiled JS Docker Server Runtime:** Replace `tsx dist/server.js` in `packages/server/Dockerfile` with plain `node` execution once all `@packages/*` workspace packages publish explicit `exports` / compiled `dist` builds.
