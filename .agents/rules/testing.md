# Testing & QA Rules

* **Unit Testing First:** Write unit tests first (TDD).
* **Test Logic Edge Cases:** Cross-reference official game rules and explicitly write test cases for edge conditions (e.g., Monopoly rent scaling/debt/even-build, Catan initial placement/longest-road ties/robber, Scotland Yard hidden-movement/trapped win conditions, Night of the Ninja 2-pass draft/abilities/reactions/house reveal).
* **Keep Coverage Accurate:** Regenerate `npm run test:cov` and update [COVERAGE.md](../../COVERAGE.md) after adding or modifying tests.
* **Pure Reducers:** All game rules and state transitions must be unit-tested strictly against pure engine reducers (`MonopolyEngine`, `CatanEngine`, `ScotlandYardEngine`, `NightOfTheNinjaEngine`).
* **E2E UI Verification:** Full-stack browser flows (Lobby room browser, bots, chat, spectators) live under `ui-tests/`.
