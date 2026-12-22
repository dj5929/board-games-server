---
name: ticket-to-ride-engine
description: Use this skill when working on the Ticket to Ride engine to understand the implemented official 2015 USA ruleset, 36-city 100-route North America graph, 30 Destination Tickets, Train Car deck & Locomotive rules, Longest Continuous Path scoring, hidden-information projections, and codebase-specific behavior.
---
# Ticket to Ride Game Logic (Implemented Rules — USA 2015 Edition)

**Overview**: Supports 2–5 players (`GAME_CONFIGS['ticket-to-ride'].minPlayers = 2`, `maxPlayers = 5`), matching the Days of Wonder *Ticket to Ride* (North America / USA, 2015 ruleset). Players collect Train Car cards to claim railway routes between 36 North American cities, fulfill secret Destination Tickets, trigger the final round when a player drops to `<= 2` train cars, and compete for the 10-point Longest Continuous Path bonus.

---

## Components & Setup

- **Player Train Cars & Colors**: Each player starts with **45** colored train cars (`BLUE`, `RED`, `GREEN`, `YELLOW`, `BLACK`) and `0` points.
- **110 Train Car Cards**:
  - **12 each** of 8 regular colors: `PURPLE` (Box), `WHITE` (Passenger), `BLUE` (Tanker), `YELLOW` (Reefer), `ORANGE` (Freight), `BLACK` (Hopper), `RED` (Coal), `GREEN` (Caboose).
  - **14** multi-colored `LOCOMOTIVE` (wild) cards.
- **30 Destination Ticket Cards**: Official 30 North America city pairs ranging from **4** pts (`Denver -> El Paso`) to **22** pts (`Seattle -> New York`).
- **North America Map**: **36 cities**, **100 route segments** (lengths `1..6`, 8 colors + `GRAY` neutral tracks, including parallel double-routes).
- **Setup**:
  1. Shuffle the 110-card Train Car deck and deal **4** cards to each player.
  2. Turn **5** Train Car cards face-up (`faceUpCards`). If **3 or more** of the 5 face-up cards are `LOCOMOTIVE`, discard all 5 and deal 5 replacements (guarded against infinite loops if fewer than 3 non-locomotives remain in the entire available card pool).
  3. Shuffle the 30 Destination Ticket cards and deal **3** to each player (`INITIAL_TICKETS` phase). Each player must keep **at least 2** (may keep all 3); returned cards are placed on the bottom of the Destination Ticket deck.

---

## Turn Flow & Rules

Once all players finish `INITIAL_TICKETS`, play proceeds clockwise (`MAIN_TURN`). On their turn, the active player performs **one** of three actions:

### 1. Draw Train Car Cards (`DRAW_TRAIN_CARD`)
- A player draws up to **2** Train Car cards:
  - **Blind draw (`source: 'DECK'`)**: Draw the top card of the Train Car deck. Drawing a `LOCOMOTIVE` from the deck blind counts as **1** card; the player still draws a second card.
  - **Face-up draw (`source: 0..4`)**: Take one of the 5 face-up cards and immediately flip a replacement from the deck.
    - If the **first** draw is a face-up `LOCOMOTIVE`, the player's turn ends **immediately** (only 1 card drawn).
    - On the **second** draw (`drawsRemaining === 1`), a player **cannot** take a face-up `LOCOMOTIVE`.
  - **3-Locomotive Face-Up Wipe**: Whenever `>= 3` of the face-up cards are `LOCOMOTIVE`, all 5 face-up cards are immediately discarded and 5 new cards are turned face-up (when sufficient non-locomotives exist across face-up + deck + discard).
  - **Deck Exhaustion**: When `trainDeck` empties, `trainDiscardPile` is shuffled into a fresh `trainDeck`. If both deck and discard are empty and all face-up cards are gone (or only face-up Locomotives remain on a 2nd draw), the draw ends cleanly so the game never deadlocks.

### 2. Claim a Route (`CLAIM_ROUTE`)
- Claim any open route on the map by discarding Train Car cards equal to `route.length`:
  - Colored routes require regular cards of `route.color` (plus any number of `LOCOMOTIVE` wildcards, up to all `LOCOMOTIVE`s).
  - `GRAY` routes accept any single regular color (plus any number of `LOCOMOTIVE`s, or all `LOCOMOTIVE`s).
- **Double-Route Rules**:
  - A single player may **never** claim both parallel tracks between the same two cities.
  - In **2- or 3-player games**, claiming either track of a double route **closes the parallel track** to all other players.
  - In **4- or 5-player games**, both tracks can be claimed by different players.
- Deduct `route.length` from the player's `remainingTrains` and immediately add Route Points:
  - Length `1` -> **1** pt, `2` -> **2** pts, `3` -> **4** pts, `4` -> **7** pts, `5` -> **10** pts, `6` -> **15** pts.

### 3. Draw Destination Tickets (`DRAW_TICKETS` → `KEEP_TICKETS`)
- Draw up to **3** tickets from `destinationDeck` (or fewer if `< 3` remain).
- Keep **at least 1** (up to all drawn); unkept tickets go to the bottom of `destinationDeck`.

### Stuck Turn Safeguard (`PASS_TURN`)
- In the extreme edge case where a player has 0 legal actions (empty train card pool, empty ticket deck, and no affordable open routes), `PASS_TURN` advances the turn cleanly.

---

## Game End & Scoring

- **Final Round Trigger**: When any player finishes their turn with `remainingTrains <= 2` (0, 1, or 2 trains left), every player—**including the triggering player**—gets **one final turn** (`finalRoundTriggerPlayerId`, `finalTurnsRemaining`).
- **Final Scoring**:
  1. Sum Route Points already scored.
  2. Reveal all Destination Tickets: add `+points` for each ticket whose two cities are connected by a continuous path of that player's claimed routes, and **subtract `-points`** for each incomplete ticket.
  3. **Longest Continuous Path Bonus (+10 pts)**: Exact longest trail (measured in total train cars/spaces, not route count) across each player's claimed routes, allowing passing through the same city multiple times without reusing any claimed route edge. All tied players receive `+10`.
- **Tie-Breakers**:
  1. Highest total score.
  2. Most completed Destination Tickets.
  3. Holds the Longest Continuous Path bonus (`hasLongestPath === true`).
  4. Shared victory (`winners.length > 1`) if still tied.

---

## Implementation Notes (Codebase-Specific)

- **Hidden Information (`getStateForPlayer`)**: While `status !== 'FINISHED'`, scrubs `trainDeck` (preserving `trainDeckCount`), `trainDiscardPile` (preserving `trainDiscardCount`), `destinationDeck` (preserving `destinationDeckCount`), opponents' `hand` (preserving `handCount`), opponents' `tickets` (preserving `ticketCount`), and opponents' `pendingTickets` (preserving `pendingTicketCount`).
- **AFK Timeout (`FORCE_TIMEOUT_STEP`) & Rematch (`RESTART_GAME`)**:
  - `FORCE_TIMEOUT_STEP` auto-keeps the first 2 tickets in `INITIAL_TICKETS`, auto-keeps the first ticket in `DRAW_TICKETS`, auto-completes a 2nd blind/safe draw in `DRAW_CARDS`, or draws a blind/face-up card (or passes) in `TURN_START`.
  - `RESTART_GAME` deals a fresh game preserving seats and colors.
- **Server (`@packages/server`) & AI (`@packages/ai`)**: `ticketToRideActionSchema` in `schemas.ts`; `gameAdapters.ts` handles `pendingPlayers` (`INITIAL_TICKETS`) and `activePlayerId`; `TicketToRideBot` optimizes route claiming toward ticket shortest paths and card collection.
