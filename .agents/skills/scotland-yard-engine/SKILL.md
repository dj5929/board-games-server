---
name: scotland-yard-engine
description: Use this skill when working on the Scotland Yard engine to understand the implemented rules, hidden-movement semantics, and codebase-specific behavior.
---
# Scotland Yard Game Logic (Implemented Rules)

**Overview**: Supports 3–6 players (`GAME_CONFIGS['scotland-yard']`). Seat 0 (`playerOrder[0]`) is **Mr. X** (`MR_X`) and the remaining seats are **Detectives** (`DETECTIVE`). Mr. X moves in secret; the detectives coordinate to catch him before he completes 24 moves.

**Preparation**:
- Starting positions are shuffled from the 18 standard starting nodes (`STARTING_POSITIONS`). Initial `status` is `'IN_PROGRESS'` and `currentTurn` starts at `1`.
- **Mr. X** starts with **4 taxi, 3 bus, 3 underground, `(playerCount - 1)` secret, and 2 double-move** tickets.
- **Each Detective** starts with **10 taxi, 8 bus, 4 underground, 0 secret, and 0 double-move** tickets.

**Movement & Turn Order**:
- **Mr. X moves first** (`activePlayerId = playerOrder[0]`), followed by each detective in `playerOrder` order. `currentTurn` increments each time turn order wraps back to index `0`.
- A `MOVE` traverses an edge matching `ticketType` (`taxi`, `bus`, `underground`, or `secret`).
- **Secret Tickets (Mr. X only)**: May traverse any edge type on the graph, including boat/water (`secret`) routes. Detectives cannot use secret or water routes.
- **Detective Collision**: Detectives cannot move onto a node currently occupied by another detective. Moving onto Mr. X's node catches him immediately.

**Ticket Economy**:
- Spending a ticket deducts it from the moving player.
- **Detective tickets are never replenished per round**; instead, every ticket spent by a detective (`taxi`, `bus`, or `underground`) is **transferred to Mr. X's ticket inventory**.
- Detectives with 0 `taxi`, `bus`, and `underground` tickets are automatically skipped when advancing turns.

**Mr. X's Hidden Movement & Double Moves**:
- `MR_X_REVEAL_TURNS = [3, 8, 13, 18, 24]` (indexed against `mrXLog.length`).
- Each Mr. X move appends `ticketType` to `mrXLog` and emits `PLAYER_MOVED` with `targetNode` set to `undefined` on hidden turns or his true node on reveal turns.
- **Double Move (`DOUBLE_MOVE`, Mr. X only)**: Consumes 1 `double` ticket plus 1 ticket per leg (validating same-ticket double usage requires `>= 2` tickets), appends both legs to `mrXLog`, checks capture after each leg, and **is allowed on reveal turns** in the engine (each leg triggers reveal visibility if `mrXLog.length` hits `MR_X_REVEAL_TURNS`).

**Win & Loss Conditions**:
- **Detectives win** (`winner: 'DETECTIVE'`) if:
  - A detective moves onto Mr. X's node (`Mr. X was caught!`),
  - Mr. X moves onto a detective's node (`Mr. X moved to a detective!`), or
  - Turn order reaches Mr. X and `_mrXHasValidMove(state)` is false (`Mr. X is trapped!`).
- **Mr. X wins** (`winner: 'MR_X'`) if:
  - `mrXLog.length >= 24` without capture (`Mr. X survived 24 rounds!`), or
  - All detectives have 0 `taxi`, `bus`, and `underground` tickets (`All detectives are stuck!`).

**AFK Timeout & Rematch**:
- `SKIP_TURN`: System-initiated timeout skipping the active player's turn without moving or spending tickets, advancing turn order (incrementing `currentTurn` on wrap to index 0) and checking all-detectives-stuck / trapped-Mr.-X win conditions.
- `RESTART_GAME`: Resets to a fresh initial state preserving `playerOrder` from any seat (including after `'FINISHED'`).

---

## Implementation Notes (Codebase-Specific)

### Hidden-Movement & Per-Player Projection
- **`getStateForPlayer(state, playerId)`** (`packages/scotland-yard-engine/src/ScotlandYardEngine.ts`): Returns unchanged state to Mr. X (`playerOrder[0] === playerId`), on reveal turns (`mrXRevealedTurns.includes(mrXLog.length)`), or when `status === 'FINISHED'`. Otherwise scrubs Mr. X's `position` to `0` (not a real board node).
- **`Room.deliverStateToConnections`** (`packages/server/src/Room.ts`): Projects state per recipient when `getStateForPlayer` differs from raw/spectator state, ensuring Mr. X's position never leaks to detective or spectator sockets.

### Shared / Same-Board Visibility (`ScotlandYardBoard.tsx` & `ScotlandYardRoom.tsx`)
- When **everyone plays on one shared board** (hot-seat: `localPlayerIds.length > 1`), Mr. X's token is **hidden** except when:
  - It is a reveal turn (`mrXRevealedTurns`), OR
  - It is Mr. X's own active turn and Mr. X has confirmed the pass-the-device privacy curtain (`mrXTurnRevealed`), OR
  - The game is finished.
- In multi-human hot-seat (`humanLocalIds.length > 1`), `ScotlandYardRoom.tsx` covers the board with a pass-the-device privacy curtain at the start of each Mr. X turn and synchronizes `HOTSEAT_VIEWER` so Mr. X's true position is only projected after Mr. X confirms.
- When Mr. X is hidden, a `MrXShadow` indicator ("Mr. X is on the move...") is rendered in place of his token.
- For **private / online** single-player views: a detective viewer only sees Mr. X on reveal turns or after game over; a lone Mr. X viewer always sees his own position (the server already delivers his projected true state).
- The sidebar (`ScotlandYardRoom.tsx`) shows the Mr. X travel log, per-local-player ticket inventories (secret/double only for Mr. X), and supports node-number entry with a ticket dropdown and double-move mode — the map itself is display-only (movement is dispatched via the node input / auto-deduced tickets).
