---
name: catan-engine
description: Use this skill when working on the Catan engine to understand the implemented rules, edge cases, and codebase-specific behavior.
---
# Catan Game Logic (Implemented Rules)

**Preparation & Initial Placement**:
- Supports 3–4 players (`GAME_CONFIGS['catan']`) on a generated 19-hex board. Initial `status` is `'IN_PROGRESS'`.
- Two-round snake initial placement (`INITIAL_PLACEMENT_1` forward through `placementOrder`, then `INITIAL_PLACEMENT_2` reversed) where each player places a settlement (`PLACE_INITIAL_SETTLEMENT`, respecting the distance rule) followed by an attached road (`PLACE_INITIAL_ROAD`).
- **Starting Resources**: Following the official Catan rule, placing the round-2 initial settlement grants 1 resource per adjacent non-desert hex. The same grant is applied when `FORCE_SUBPHASE_STEP` auto-places a round-2 settlement. Round-1 settlements grant nothing; players enter `MAIN_TURN` with those starting resources, and the round-2 starter takes the first main turn.

**Turn Structure (`turnPhase`)**:
- Phases: `INITIAL_PLACEMENT_1`, `INITIAL_PLACEMENT_2`, `MAIN_TURN`, `DISCARD_PHASE`, `ROBBER_PLACEMENT`.
- During `MAIN_TURN`, the active player must `ROLL_DICE` once before calling `END_TURN` (`hasRolled === true`).
- Building, trading, buying dev cards, and playing non-VP dev cards are allowed during `MAIN_TURN` (both before and after `ROLL_DICE`, subject to `!playedDevCardThisTurn` for dev cards).
- `RESTART_GAME` resets to a fresh initial state from any seat (even when `FINISHED`).

**Resource Production**:
- Rolls `2–6` or `8–12` produce 1 resource per adjacent settlement and 2 per adjacent city on matching non-robber hexes. `DESERT` produces nothing.

**The Robber & Rolling a 7**:
- Rolling `7` produces no resources. Any player with `> 7` total cards gets `pendingDiscards[playerId] = Math.floor(total / 2)` and enters `DISCARD_PHASE`.
- Once all `pendingDiscards` are resolved via `DISCARD_RESOURCES`, `turnPhase` transitions to `ROBBER_PLACEMENT` (or skips directly there if no one had `> 7` cards).
- `MOVE_ROBBER` moves the robber to a different hex, optionally steals 1 random resource from an adjacent `targetPlayerId`, and returns to `MAIN_TURN`.

**Building & Component Limits**:
- **Road (1 Wood, 1 Brick)**: Max 15 per player; must connect to the player's road/building network (unless they have no buildings yet).
- **Settlement (1 Wood, 1 Brick, 1 Wheat, 1 Sheep)**: Max 5 per player; must connect to a friendly road and satisfy the distance rule (no adjacent buildings).
- **City (2 Wheat, 3 Ore)**: Max 4 per player; upgrades an existing friendly settlement.
- **Development Card (1 Wheat, 1 Sheep, 1 Ore)**: Drawn from the 25-card `devCardDeck` (14 Knight, 5 Victory Point, 2 Road Building, 2 Year of Plenty, 2 Monopoly).

**Trading**:
- **Supply (`TRADE_BANK`)**: 4:1 base rate, 3:1 with a generic port, or 2:1 with a specialized resource port. Matching resources and `DESERT` cannot be traded.
- **Player-to-Player (`PROPOSE_TRADE` / `ACCEPT_TRADE` / `REJECT_TRADE` / `CANCEL_TRADE`)**: Active player proposes to another seat; `activeTrade` is auto-cancelled on `END_TURN` / `FORCE_END_TURN`. Resource domains (`WOOD`, `BRICK`, `SHEEP`, `WHEAT`, `ORE`) and non-negative integer counts are strictly validated.

**Development Cards & Hidden Info**:
- Max 1 played dev card per turn (`playedDevCardThisTurn`), and a card cannot be played on the same turn it was bought (`boughtThisTurn`).
- `PLAY_KNIGHT` moves the robber immediately inline during `MAIN_TURN` (and optionally steals) without entering `ROBBER_PLACEMENT`. `PLAY_ROAD_BUILDING` places 1 or 2 connected roads (up to the 15-road cap).
- **VP Cards**: Counted automatically in `player.victoryPoints` upon purchase (no separate play action).
- `getStateForPlayer` masks `devCardDeck` and opponents' `developmentCards` as `'HIDDEN'`, masks opponents' `resources` to zeros while preserving `resourceCount`, and omits the stolen resource type from the public `STOLEN_RESOURCE` event. Hot-seat play uses a privacy curtain with `HOTSEAT_VIEWER` handoff like the other hidden-info rooms.

**Win Condition & Awards**:
- **Longest Road** (2 VP): Requires `>= 5` continuous roads; a solo leader takes the award, a tie lets the current holder retain it if still tied (otherwise resets `longestRoadOwner` to `null`), and dropping below 5 clears the award.
- **Largest Army** (2 VP): Requires `>= 3` played Knight cards; strictly exceeding the current size transfers the award.
- **Victory**: First player to reach `>= 10` VPs while `activePlayerId === player.id` wins immediately (`status: 'FINISHED'`).

**AFK Timeout Recovery Policies (`FORCE_END_TURN` / `FORCE_SUBPHASE_STEP`)**:
- `MAIN_TURN`: `FORCE_END_TURN` cancels any active trade and advances to the next player (`TURN_TIMED_OUT`), even before rolling.
- `DISCARD_PHASE`: `FORCE_SUBPHASE_STEP` deterministically discards the required card count starting from the stalled player's highest-count resources.
- `ROBBER_PLACEMENT`: `FORCE_SUBPHASE_STEP` moves the robber to the Desert hex when available (otherwise the first non-robber hex) and returns to `MAIN_TURN` without stealing a resource card.
- `INITIAL_PLACEMENT_1` / `INITIAL_PLACEMENT_2`: `FORCE_SUBPHASE_STEP` places a settlement on the first legal vertex with an available adjacent edge (if needed) and attaches a legal road, advancing placement order.

