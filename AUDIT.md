# Code Audit (Read-Only, Redo)

**Date:** 2026-12-20  
**Scope:** Fresh read-only audit of the current workspace (no code changes made), emphasizing implementation correctness, test coverage, efficiency/optimization, and model (AI/bot) cutting-edgedness.  
**Workspace:** `D:\Projects\BoardGameServer` (git repo, `win32`)

## 1. Method & Evidence

### Reviewed (code-level)
- Docs/rules/status: `AGENTS.md`, `PROJECT_TRACKER.md`, `COVERAGE.md`, `FIXES.md`, `docs/ARCHITECTURE.md`.
- Core contracts: `packages/engine-core/src/{types,IGameEngine,utils,gameConfig,index}.ts`.
- Engines: `packages/monopoly-engine/src/{MonopolyEngine,types,board,cards}.ts` (key paths), `packages/catan-engine/src/{CatanEngine,types,board}.ts`, `packages/scotland-yard-engine/src/{ScotlandYardEngine,types,board}.ts`.
- Server: `packages/server/src/{server,Room,RoomManager,RedisStore,PubSubManager,BotController,schemas}.ts`, `packages/server/package.json`.
- AI: `packages/ai/src/{IBotStrategy,index,MonopolyBot,CatanBot,ScotlandYardBot}.ts`, `packages/ai/package.json`.
- Client (selected): `packages/web-client/src/{App,Lobby,components/*Room,components/RoomInvite,utils/invite,hooks/useToasts}.tsx/ts`, `packages/web-client/package.json`.
- Tests sampled across `packages/*/__tests__` and `packages/*/test` (including bot, room, schemas, timer, restart, edge cases).

### Commands executed
- `git status --short`
- `npm test -- --run`
- `npm run typecheck`
- `npm run lint`
- Targeted `git diff --unified=5 -- ...` for changed engine/server/client files

### Verification results
- **Tests:** PASS — **40 test files / 473 tests passed** (Vitest v4.1.11, ~4.95s).
- **Typecheck:** PASS — `tsc --noEmit -p tsconfig.json`.
- **Lint:** PASS — `oxlint` (root configured scope) with 0 reported errors/warnings.

### Workspace state (important)
Audit is against a **dirty, uncommitted local snapshot** (not a clean release baseline):
- Modified: 41 files (engines, server, web-client, tests, docs/rules, Dockerfile; `vitest.config.ts` deleted).
- Untracked: `AUDIT.md`, `packages/web-client/src/utils/invite.ts`, `vitest.config.mts`.

This means behavior and docs may differ from committed `main`. The current snapshot includes substantive fixes/features (see below) that should be reviewed/committed as a coherent changeset.

## 2. Executive Summary

**Overall:** strong. The core architecture remains clean (pure immutable engine reducers, injected RNG, server-authoritative validation/dispatch, per-player hidden-state projection, Redis persistence/pubsub, reconnect/session controls, and bot automation through the same dispatch path). The checked quality gates all pass.

**Compared with the previous local snapshot, several high-risk gaps appear fixed in this workspace:** Monopoly trade reducer defense-in-depth/solvency checks, Catan resource-domain validation, Catan stalled-subphase AFK progression (`FORCE_SUBPHASE_STEP`), RoomManager rehydration RNG, bot sweep scoping/idle skipping, schema tightening for Catan/Scotland Yard payloads, and some client room-invite/chat/toast wiring issues.

**Remaining risks are mostly medium/low:** a few correctness edge cases and policy decisions, scalability ceilings (serialization/fanout), and the fact that AI bots are heuristic (not cutting-edge ML/search). No failing tests/type/lint issues were observed.

## 3. Changes Observed in This Snapshot (Relevant to Audit)

- **Engine correctness/hardening:** `RESTART_GAME` authorization/finished guards (Monopoly/Catan/Scotland Yard); Monopoly trade validation centralized (`validateTradeProposal`) and enforced in reducer + `isValidAction`; trade accept/reject/cancel now return explicit errors on invalid state; mortgage-transfer interest solvency checks added; Catan resource validation helpers; Catan `FORCE_SUBPHASE_STEP` for discard/robber/initial placement; Catan trade/resource domain checks.
- **Core/server API:** `IGameEngine.hasSharedProjection?: boolean` hint added; Monopoly sets `hasSharedProjection: true`.
- **Server behavior:** Room broadcasts dedupe shared projection payloads once per broadcast; pubsub publish coalesced with event/state dispatch path; token redemption clears `tokenIssuedAt`; RoomManager uses crypto RNG for rehydration; tracks `botRooms()` separately; AFK cleanup handles Catan discard/subphase progression; server logger enabled by default (`LOG_ENABLED !== 'false'`).
- **Schemas:** Catan resource enums/maps and Scotland Yard ticket/move schemas tightened (`z.enum`/`z.partialRecord`, integer node IDs).
- **AI/server perf:** `BotController` can sweep `botRooms()` and skips unchanged idle room states via `WeakMap` state-reference check.
- **Client:** RoomInvite moved to `utils/invite`; Lobby copy timer cleanup; rooms handle `ACTION_REJECTED`/chat history more directly; hook deps updated; `useToasts.addToast` memoized.
- **Tooling/docs:** test count now 473; `vitest.config.ts` replaced by untracked `vitest.config.mts` (workspace currently has no tracked vitest config file). Docs/rules updated but may lag some details.

## 4. Findings (Prioritized)

## High

### H1. Dirty/uncommitted baseline includes behavior changes and config churn
- **Evidence:** `git status --short` shows 41 modified files, 1 deleted tracked file (`vitest.config.ts`), and 3 untracked files (`AUDIT.md`, `packages/web-client/src/utils/invite.ts`, `vitest.config.mts`).
- **Issue:** The audited state is not a reproducible committed baseline. The vitest config rename/deletion is especially easy to miss in review/CI.
- **Impact:** Release/CI parity risk; reviewers cannot assume `main` has these fixes. 
- **Recommendation:** Split into coherent commits (engine correctness, server/runtime, client, docs/tooling) and ensure the intended vitest config file is tracked.

### H2. Monopoly trade acceptance can still fail after partially externalized decisions (product/policy edge case)
- **Where:** `packages/monopoly-engine/src/MonopolyEngine.ts` (`ACCEPT_TRADE`).
- **Issue:** Acceptance re-validates ownership/funds/buildings and now rejects when post-trade cash cannot cover mandatory 10% mortgage-transfer interest (`PROPOSER_INSUFFICIENT_FUNDS` / `INSUFFICIENT_FUNDS`). That prevents negative cash (good), but it means a previously proposed/visible trade can become unexecutable until players rearrange cash/assets; the trade remains active.
- **Impact:** Rules/legal-state correctness is safer than before, but UX/game-flow can deadlock socially around an active trade. This is a policy choice, not a crash bug.
- **Recommendation:** Confirm intended rule: reject acceptance (current), auto-cancel stale trade, or allow explicit “accept + unmortgage/raise cash” flow.

## Medium

### M1. Catan forced discard policy is deterministic but arbitrary
- **Where:** `packages/catan-engine/src/CatanEngine.ts` (`FORCE_SUBPHASE_STEP`, `DISCARD_PHASE`).
- **Issue:** On timeout/forced discard, engine discards highest-count resources first (deterministic order by resource key sort order as written). It is legal in count/value but not player-chosen.
- **Impact:** Correct for stall recovery; potentially surprising/unfair strategically.
- **Recommendation:** Document as an explicit AFK policy; optionally randomize with RNG or discard proportionally.

### M2. Catan forced robber placement does not steal
- **Where:** `CatanEngine.ts` (`FORCE_SUBPHASE_STEP`, `ROBBER_PLACEMENT`).
- **Issue:** Forced robber move selects a valid hex (prefers desert/non-robber) and moves robber, but does not choose a victim/steal.
- **Impact:** Safe stall recovery; minor rules/expectation deviation (normal robber placement may steal).
- **Recommendation:** Document policy or select a deterministic/legal victim when available.

### M3. Bot pacing remains 1 action/second and globally ticked
- **Where:** `packages/server/src/BotController.ts`, `packages/server/src/server.ts`.
- **Issue:** BotController now sweeps only `botRooms()` and skips unchanged idle states (good), but still runs every 1000ms and performs at most one action per room per tick.
- **Impact:** CPU is better than before at room scale; bot-vs-bot/fast demo games remain artificially slow. Under very high bot-room counts, tick work is still linear.
- **Recommendation:** Consider per-room scheduled wakeups (on state change/timer) or configurable tick rate.

### M4. Broadcast/persistence still serialize full state payloads
- **Where:** `packages/server/src/Room.ts`, `packages/server/src/PubSubManager.ts`, `packages/server/src/RedisStore.ts`.
- **Issue:** Every mutation saves full JSON state (microtask-coalesced) and broadcasts/publishes full state. Shared-projection optimization reduces recipient serialization for Monopoly; Catan/Scotland Yard still project per recipient when projections differ.
- **Impact:** Main scaling limit for large rooms/fanout/high event rates; fine for current scope.
- **Recommendation:** Add metrics around serialize/publish size and dispatch latency before scaling up.

### M5. Docs/coverage metadata appear slightly stale relative to current workspace
- **Evidence:** `COVERAGE.md` states 460 tests; current run passes 473. Workspace also contains test/config changes not reflected in coverage metadata.
- **Impact:** Audit/reporting drift; minor but can mislead CI/release notes.
- **Recommendation:** Regenerate coverage/test-count metadata after the workspace is stabilized.

## Low

### L1. `ACTION_REJECTED`/error payload naming is still slightly inconsistent
- **Where:** server sends `ACTION_REJECTED` with `{ error }`; `RoomInvite`/some client code historically looked for `reason`; Scotland Yard now tolerates both.
- **Impact:** Low UX/debug inconsistency risk for any remaining consumers expecting `reason`.
- **Recommendation:** Standardize on `error` (or include both) across all clients/tools.

### L2. Schema validation is improved but still trusts some IDs as plain strings
- **Where:** `packages/server/src/schemas.ts`.
- **Issue:** Resource/ticket enums and integer node IDs are tightened (good). Property/vertex/edge/player IDs remain generic strings.
- **Impact:** Low; engine still validates semantic legality. More precise schemas would improve early error quality.
- **Recommendation:** Optional: branded/string-pattern schemas where stable.

### L3. Connection add broadcasts/publishes full state
- **Where:** `Room.addConnection()` / spectator add path.
- **Issue:** New connections trigger save + broadcastState (default publish) in addition to targeted needs.
- **Impact:** Small redundant Redis/pubsub traffic on joins/reconnects.
- **Recommendation:** Consider connection-local send for join snapshot; keep pubsub publish only for actual state mutations.

## 5. Implementation Correctness Assessment

### Strengths confirmed
- **Pure engine boundary:** engines remain deterministic state machines with injected RNG (`IRandomProvider`) and no server/UI side effects.
- **Server authority:** actions are schema-validated, socket identity is enforced (`playerId` bound to authenticated player; hot-seat owner exception only for seats in same room), and dispatch gates on `engine.isValidAction()`.
- **Hidden info:** per-player projections implemented (`Monopoly` masked decks/shared projection, `Catan` masked dev cards/deck, `Scotland Yard` Mr. X position scrubbed except reveal/game-over). Room uses projection-aware broadcasting.
- **Rule enforcement (current snapshot):** turn/phase gates, restart authorization, trade ownership/funds/building checks, Catan resource-domain validation, Scotland Yard trapped/caught/stuck win paths, AFK force actions.
- **Lifecycle:** Redis snapshots + `SCAN` rehydration, reconnect/session token handling, token-expiry/idle cleanup, ping/pong, rate limiting, bot turns through normal dispatch.

### Residual correctness/policy notes
- Forced Catan discard/robber behaviors are recovery policies, not full strategic player choices (M1/M2).
- Trade acceptance strictness around mortgage-interest liquidity is safer but can leave active but currently unexecutable trades (H2).
- Real Redis/network startup behavior is only partially exercised by unit tests (see coverage section).

## 6. Test Coverage Assessment

### Observed
- **Passing:** 40 files / 473 tests.
- **Type/lint:** passing.
- Reported coverage metadata in `COVERAGE.md` is stale (still says 460).

### Strong coverage areas
- Engine rule flows: placement, turn phases, trade/debt/bankruptcy, robber/discard/dev cards, hidden projections, restart, AFK/timeout, Scotland Yard movement/win conditions.
- Server: room auth/dispatch/rate-limit/chat history, pubsub behavior, room manager lifecycle/rehydration/forfeit, schemas, bot controller.
- AI: bot decision tests for all three games.
- Client: selected room/lobby/invite/timer/toast flows and room action wiring.

### Gaps / blind spots
- **Real infra paths:** live `ioredis` network behavior and actual Fastify listen/startup path remain lightly unit-covered (mostly by design / E2E).
- **Presentation-heavy UI:** board/modals still rely mainly on E2E/manual coverage.
- **Policy tests worth adding (if stabilized):** explicit tests documenting Catan forced-discard selection and forced-robber no-steal policy; trade acceptance failure when mortgage interest makes either party insolvent post-trade; client handling for all server error payload shapes.
- **Config drift:** vitest config file rename state should be validated by CI in a clean checkout.

## 7. Efficiency / Optimization Assessment

### Good choices present
- Monopoly guard-before-clone and O(1) space lookup.
- Catan lazy board clone-on-mutate and VP/award recalculation gating (per code/docs structure).
- Shared-projection broadcast fast path (`hasSharedProjection` / identical projection reuse) and single-payload reuse for no-projection states.
- Microtask-coalesced room snapshot persistence.
- Redis `SCAN`-based key iteration and batched async rehydration.
- BotController scoped to `botRooms()` and skips unchanged idle state references.
- Client route-level code splitting / lazy rooms (`App.tsx`) and memoized handlers/components in places.

### Remaining hotspots / limits
- Full-state JSON serialization for snapshots and pubsub payloads.
- Per-recipient projection serialization for Catan/Scotland Yard when projections differ.
- Fixed 1s bot tick and linear sweep over bot rooms.
- Join/reconnect broadcasts may publish more than necessary.

## 8. Model (AI/Bot) Cutting-Edgedness

### What exists
- `@packages/ai` provides deterministic heuristic bots (`MonopolyBot`, `CatanBot`, `ScotlandYardBot`) behind `IBotStrategy`.
- Bot actions are validated by `engine.isValidAction()` before dispatch; invalid/throwing strategy outputs are safely skipped.
- No ML/LLM model, no MCTS/minimax/expectimax search, no self-play training, no evaluation harness/Elo, no difficulty settings.

### Assessment
- **Cutting-edgedness:** **not cutting-edge** (rule-based/heuristic).  
- **Production quality for current product goal:** **good pragmatic baseline** (deterministic, cheap, safe, testable).
- **To become cutting-edge:** add lookahead/search (MCTS/expectiminimax), hidden-info reasoning for Scotland Yard, opponent modeling, difficulty levels, and offline evaluation (win rate/Elo/latency/illegal-action metrics). If using LLMs, keep the current strict schema + `isValidAction` gate as the execution boundary.

## 9. Audit Conclusion

This redone audit finds the current workspace **functionally healthy** (473/473 tests, typecheck, lint pass) and materially improved on several previously risky correctness/defense-in-depth areas. The main blockers to calling it a clean audit baseline are **workspace hygiene** (dirty/uncommitted changes + vitest config rename) and a few **policy/scale follow-ups** (forced Catan subphase behavior, trade solvency UX policy, serialization/bot-sweep scaling, stale coverage metadata).

**No code changes were made during this audit.** The file `AUDIT.md` was updated with this redone report.