# Architectural Golden Rules

* **Rule 1: The Core is Pure.** Game engines (`@packages/*-engine` and `@packages/engine-core`) must NEVER import networking, database, or UI libraries. Each engine is a purely deterministic state machine: `(currentState, playerAction, rng) => Result<{ nextState, events }, string>`.
* **Rule 2: Modular Game Interface.** Every board game implements `IGameEngine` (including optional `getStateForPlayer` for hidden information). The WebSocket server routes standard actions without embedding game rules; phase/timeout routing lives in `packages/server/src/gameAdapters.ts`.
* **Rule 3: Immutability.** Never mutate the input `state` object in place. Return a fresh state via shallow/structural-sharing clones (e.g., Monopoly shallow cloning, Catan lazy `ensureBoard()`) or `structuredClone`, and enforce compile-time immutability with TypeScript's `readonly` modifiers.
* **Rule 4: Invert Randomness.** Dice rolls, card shuffles, and ID generation inside engines must use the injected `IRandomProvider` (`rng`), never `Math.random()`, so all game logic is deterministically testable.
* **Rule 5: Documentation First for New Games.** When starting any new game, create its rules skill (`.agents/skills/<game>-engine/SKILL.md`) and update `PROJECT_TRACKER.md`, `AGENTS.md`, and `.agents/rules/mission-and-tech.md` **before** beginning engine, AI, server, or UI stages.
