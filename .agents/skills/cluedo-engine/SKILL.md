---
name: cluedo-engine
description: Use this skill when working on the Cluedo engine to understand the implemented Hasbro 2011 ruleset, 24x24 mansion layout, Red Bonus cards, 2-player rules, hidden-information projections, and codebase-specific behavior.
---
# Cluedo Game Logic (Implemented Rules — Hasbro 2011 Edition)

**Overview**: Supports 2–6 players (`GAME_CONFIGS['cluedo'].minPlayers = 2`, `maxPlayers = 6`), matching the Hasbro *Clue: The Classic Mystery Game* (`38712` / Cluedo Refresh) ruleset. One suspect, one weapon, and one room are hidden in the **Murder Envelope** (`caseFile`); players move around the 9-room mansion, make **Suggestions** to eliminate possibilities, optionally trigger **Red Bonus cards** (`?` corridor spaces), and travel to the **Center** space to make a final **Accusation**.

**Components & Setup**:
- **6 Suspects**: `PLUM` (Professor Plum), `WHITE` (Mrs. White), `SCARLET` (Miss Scarlet), `GREEN` (Mr. Green), `MUSTARD` (Colonel Mustard), `PEACOCK` (Mrs. Peacock).
- **6 Weapons**: `ROPE`, `DAGGER`, `WRENCH`, `PISTOL`, `CANDLESTICK`, `LEAD_PIPE`.
- **9 Rooms**: `COURTYARD`, `GAME_ROOM`, `STUDY`, `DINING_ROOM`, `GARAGE`, `LIVING_ROOM`, `KITCHEN`, `BEDROOM`, `BATHROOM`.
- **21 Black Clue Cards**: One card per suspect, weapon, and room.
  - Each deck is shuffled separately; 1 Suspect, 1 Weapon, and 1 Room are placed secretly into `caseFile`.
  - The remaining 18 cards are shuffled together:
    - **2 players**: Top 4 cards are placed **facedown** at the side of the board (`twoPlayerSideCards`, 4 slots); the remaining 14 cards are dealt 7 each (`faceupLeftoverCards: []`).
    - **3–6 players**: Dealt equally to players (`6`, `4`, `3`, `3` cards each); any indivisible remainder (**2** cards for 4 players, **3** cards for 5 players) is placed **faceup** (`faceupLeftoverCards`) for all players to cross off immediately.
- **Starting Positions**: All 6 suspect tokens and all 6 weapon tokens begin in `CENTER` (even when fewer than 6 players are seated). Each seated player is assigned a distinct suspect token.
- **Turn Order**: Decided by initial dice-roll order during setup (via injected `rng`), continuing clockwise (`(idx + 1) % playerCount`).
- **13 Red Bonus Cards** (`useRedBonusCards`): Enabled by default for 3–6 players (optional classic mode disables them), and **never used in 2-player games**:
  - `MOVE_ANYWHERE` (×3), `ADD_SIX` (×2), `EXTRA_TURN` (×2), `BONUS_QUESTION` (×2), `REVEAL_CARD` (×2), `SNEAKY_PEEK` (×2).
  - Reshuffled from discard if the draw pile runs dry.

**Board Topology (24×24 Grid)**:
- **Corner Secret Passages** (move at start of turn without rolling):
  - `KITCHEN` ⇄ `GARAGE`
  - `BEDROOM` ⇄ `LIVING_ROOM`
- **Joining Doors** (move at start of turn without rolling):
  - `KITCHEN` ⇄ `DINING_ROOM`
  - `BEDROOM` ⇄ `BATHROOM`
- **Corridors & Doorways**: Orthogonal movement only (no diagonals, no revisiting a corridor square in the same move, no ending on or passing through a corridor square occupied by another token). Rooms and `CENTER` hold multiple tokens.
- **Early Stop**: Exact roll is **not** required to enter a room, enter `CENTER`, or land on a Red Bonus (`?`) space. Entering a room ends movement immediately and requires making a Suggestion; players cannot exit and re-enter the same room in a single turn.

**Turn Flow & Phases**:
1. **`TURN_START`**:
   - Roll 2 dice (`ROLL_DICE`), OR
   - If in a room with a Secret Passage or Joining Door, move directly (`USE_PASSAGE`) without rolling, OR
   - If `movedBySuggestion === true` (another player pulled your token into this room since your last turn), stay and suggest (`STAY_AND_SUGGEST`) without rolling, OR
   - If in `CENTER`, make an Accusation (`MAKE_ACCUSATION`).
2. **`MOVE`** (`remainingSteps` from 2d6 or `+6` bonus):
   - Move (`MOVE`) to any reachable room, `CENTER`, `?` Red Bonus space (within `<= remainingSteps`), or corridor square at exact `remainingSteps`. If no move is legally reachable (boxed in), `END_TURN` is permitted.
3. **`SUGGEST`** (entered a room, stayed after being moved, used passage, or drew `BONUS_QUESTION`):
   - `MAKE_SUGGESTION { suspect, weapon, room }` (`room` must match current room unless resolving `BONUS_QUESTION`).
   - Pulls `suspect` token (setting `movedBySuggestion = true` if owned by another player) and `weapon` token into `room`.
4. **`DISPROVE`** (clockwise from suggester, **including eliminated players**):
   - Engine auto-passes players holding 0 matching cards (`SUGGESTION_PASSED`) and pauses at the first player holding ≥ 1 matching card (`activeResponderId`) to choose 1 card (`SHOW_CARD`).
   - **No one can answer**:
     - 3–6 players: suggestion ends unanswered (`TURN_END`).
     - 2 players: enters **`TWO_PLAYER_PEEK`** (`PEEK_MYSTERY_CARD`) where the suggester secretly peeks at 1 of the 4 facedown `twoPlayerSideCards`.
5. **`BONUS_CARD`** (when landing on `?`):
   - `MOVE_ANYWHERE`: `RESOLVE_BONUS_MOVE_ANYWHERE` to any of the 9 rooms (triggers `SUGGEST`) or `CENTER` (triggers `CENTER_DECISION`).
   - `ADD_SIX`: immediately grants `+6` steps and returns to `MOVE`.
   - `EXTRA_TURN`: sets `extraTurnPending = true` and proceeds to `TURN_END`.
   - `BONUS_QUESTION`: enters `SUGGEST` with `bonusQuestionActive = true` (may specify any of the 9 rooms).
   - `REVEAL_CARD`: active player chooses target (`RESOLVE_BONUS_TARGET`) -> target chooses 1 card to reveal secretly (`SHOW_CARD` in `REVEAL_CARD_PICK`).
   - `SNEAKY_PEEK`: active player chooses target + card index (`RESOLVE_BONUS_PEEK`) -> secretly sees that card.
6. **`CENTER_DECISION` / Accusation (`MAKE_ACCUSATION`)**:
   - Must be in `CENTER` to accuse.
   - **Correct**: Accuser wins immediately (`status = 'FINISHED'`, `revealedCaseFile = caseFile`).
   - **Incorrect**: Accuser is marked `eliminated = true` (envelope remains secret; cannot move, suggest, or accuse, **must still disprove** other players' suggestions). If **all** players are eliminated, game ends unsolved (`winners = []`, `unsolved = true`, `revealedCaseFile = caseFile`).
7. **`TURN_END`**: Active player ends turn (`END_TURN`). If `extraTurnPending`, active player takes another full turn; otherwise advances clockwise to the next non-eliminated player.

**AFK Timeout & Rematch**:
- `FORCE_TIMEOUT_STEP`: Safely resolves stalled `DISPROVE` / `REVEAL_CARD_PICK` (picks first legal card), `TWO_PLAYER_PEEK` (picks slot 0), or ends the active player's turn without making an accusation.
- `RESTART_GAME`: Any seat can reset to a fresh Cluedo game preserving players and suspect assignments.

---

## Implementation Notes (Codebase-Specific)

- **`getStateForPlayer(state, viewerId)`**: When `status !== 'FINISHED'`, scrubs `caseFile` to `null`, masks other players' `hand` to `[]` (preserving `handCount`), masks `twoPlayerSideCards` to `[null, null, null, null]`, scrubs `redBonusDeck` / `redBonusDiscard` to `[]` (preserving counts), and strips all `privateKnowledge` entries except `viewerId`.
- **Event Safety**: Public broadcast events (`CARD_SHOWN`, `BONUS_CARD_PEEKED`, `MYSTERY_CARD_PEEKED`, `ACCUSATION_RESULT`) never include secret `cardId` or envelope truth while `IN_PROGRESS`; secret reveals live exclusively in `privateKnowledge[viewerId]`.
- **Server (`@packages/server`)**: `cluedoActionSchema` in `schemas.ts`; `gameAdapters.ts` routes timeouts (`activeResponderId` when in `DISPROVE` / `REVEAL_CARD_PICK`, otherwise `activePlayerId`) and `resolveBotCandidates` checks `activeResponderId` before `activePlayerId`.
- **Web Client (`@packages/web-client`)**: `CluedoRoom.tsx`, `CluedoBoard.tsx`, and `CluedoNotepad.tsx` support hot-seat `HOTSEAT_VIEWER` privacy handoff, interactive BFS-highlighted grid movement, interactive Suggestion/Accusation/Disprove modals, and a synchronized Clue Sheet notepad.
