# Project Tracker — Remaining & Deferred Work

Tracks **only incomplete, planned, and deferred tasks**. Completed implementations live in [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md), resolved defects and audit fixes in [FIXES.md](./FIXES.md), and QA/test verification in [docs/TESTING.md](./docs/TESTING.md) and [COVERAGE.md](./COVERAGE.md).

---

## Process Rule: New Games

> **Documentation First:** Before writing engine, AI, server, or UI code for any new game, add its official rules skill (`.agents/skills/<game>-engine/SKILL.md`), add its planned phases below, and register it in [AGENTS.md](./AGENTS.md) and [.agents/rules/mission-and-tech.md](./.agents/rules/mission-and-tech.md).

---

## Incomplete / Deferred Backlog

### Web Client (`packages/web-client`)
- **Shared Room Shell (`useGameRoom` + `<RoomShell>`):** Incrementally extract duplicated WebSocket connection, `RoomChat`, `EventLog`, `useToasts`, `TurnTimer`, and header scaffolding across `GameRoom.tsx`, `CatanRoom.tsx`, `ScotlandYardRoom.tsx`, `NightOfTheNinjaRoom.tsx`, `CluedoRoom.tsx`, `TicketToRideRoom.tsx`, and `SplendorRoom.tsx` without altering per-game layouts, hot-seat handoff, or `ui-tests/` selectors.
- **Transient WebSocket Auto-Reconnect:** Add bounded exponential-backoff reconnect for unexpected `1006` socket drops with a non-destructive `"Reconnecting..."` banner, guarding against `1008` auth failures and duplicate-tab close loops (requires updating existing `*Room.test.tsx` `onclose` expectations).
- **Interactive Clickable Nodes in `ScotlandYardBoard`:** Allow players to click reachable stations directly on the SVG map instead of typing node numbers, including UX to disambiguate multi-transport edges (e.g., `taxi` vs. `bus` vs. `secret`) and 2-step `DOUBLE_MOVE` routing.

### Engine & Server (`@packages/catan-engine`, `@packages/server`)
- **Catan `calculateLongestRoad` Bitmask Optimization:** Replace sorted string memo keys in `CatanEngine.ts` with integer/bitmask edge tracking if profiling shows a hot path.
- **Wire Protocol v2 (Merged `STATE_UPDATE` + `EVENTS`):** Combine `STATE_UPDATE` and `EVENTS` into a single atomic frame behind a versioned protocol (deferred because current server/client tests assert the two-frame contract).
- **Compiled JS Docker Server Runtime:** Replace `tsx dist/server.js` in `packages/server/Dockerfile` with plain `node` execution once all `@packages/*` workspace packages publish explicit `exports` / compiled `dist` builds.
