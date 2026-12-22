# Testing & QA Rules

See [docs/TESTING.md](../../docs/TESTING.md) for the complete testing guide and [COVERAGE.md](../../COVERAGE.md) for V8 coverage metrics.

* **Unit Testing First:** Write unit tests first (TDD).
* **Test Edge Cases & Hidden Info:** Cross-reference `.agents/skills/*-engine/SKILL.md` for edge conditions (Monopoly rent/debt/even-build, Catan initial placement/longest-road ties/robber, Scotland Yard hidden movement/trapped win, Night of the Ninja 2-pass draft/abilities/reactions/house reveal, Cluedo 24×24 mansion/Red Bonus/2p variant, Ticket to Ride USA double routes/longest path, Splendor 10-token limit/nobles/15-VP final round).
* **Layered QA Suite (`77 files / 884 tests`):** Baseline package tests (`55/609`) live alongside `qa-*.test.ts`/`qa-*.test.tsx` (`22/275`) covering deterministic invariants, deep-freeze immutability, prototype-key/malformed inputs, hidden-info projection matrices, HTTP/WS integration, schemas, Redis/PubSub, stress/fault injection, and RTL components. Always use seeded RNG and avoid brittle timing thresholds in assertions.
* **Known-Defect Policy:** Capture newly discovered bugs as failing tests in `qa-known-defects.test.ts` (never use `.skip`, `.todo`, `test.fails`, or weakened assertions). All 11 logged defects (`BUG-001`–`BUG-011`, 27 regression tests) are currently fixed and passing; `npm test` exits `0`.
* **Keep Coverage & Docs Synced:** Run `npm run test:cov` and update [COVERAGE.md](../../COVERAGE.md), [docs/TESTING.md](../../docs/TESTING.md), `README.md`, and `AGENTS.md` after adding/modifying tests.
* **Mutation & Live Redis Checks:** Run `node scripts/qa-mutation.mjs` after changing guarded rules/validators (requires clean target files); run `npx tsx scripts/qa-live-redis.mjs` after changing `RedisStore`/`PubSubManager` (requires `redis-server` on PATH).
* **E2E UI Verification:** Browser suites live under `ui-tests/` (9 suites: `rooms-browser`, `ai-bots`, `monopoly`, `catan`, `scotland-yard`, `night-of-the-ninja`, `cluedo`, `ticket-to-ride`, `splendor`); see `.agents/skills/boardgame-web-client/SKILL.md` and [docs/TESTING.md](../../docs/TESTING.md).
