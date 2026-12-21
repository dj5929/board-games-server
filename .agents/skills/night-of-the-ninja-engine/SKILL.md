---
name: night-of-the-ninja-engine
description: Use this skill when working on the Night of the Ninja engine to understand the implemented rules, hidden-information projections, and codebase-specific behavior.
---
# Night of the Ninja Game Logic (Implemented Rules)

**Overview**: Supports 4–11 players (`NIGHT_OF_THE_NINJA_CONFIG.minPlayers = 4`, `maxPlayers = 11`, `targetHonorPoints = 10`). Players receive secret **House cards** each round (`LOTUS`, `CRANE`, or solo `RONIN`), draft Ninja cards in two passes, declare and resolve Night actions in strict phase/initiative order, and compete to be the first to reach **10 Honor points**.

**Preparation & Decks**:
- **House Deck (`buildHouseDeckForPlayerCount`)**: Equal pairs of `LOTUS` and `CRANE` starting at rank `1` up to `floor(playerCount / 2)` (`1` = strongest, `5` = weakest), plus `RONIN` (`rank: null`, `'X'`) whenever `playerCount` is odd. Shuffled freshly every round (`setupNewRound`).
- **Ninja Deck (`ALL_NINJA_CARDS`, 33 cards)**:
  - `SPY` (1–6), `MYSTIC` (1–6), `TRICKSTER` (1–6: Shapeshifter #1, Grave Digger #2, Troublemaker #3, Spirit Merchant #4, Thief #5, Judge #6), `BLIND_ASSASSIN` (1–6), `SHINOBI` (1–6).
  - Out-of-sequence cards (`initiative: null`): `Mirror Monk` (`REACT`), `Martyr` (`REACT`), `Mastermind` (`REVEAL`).
- **Honor Token Pool**: Initial 35 tokens (`15×2`, `12×3`, `8×4`) shuffled at game start (`buildInitialHonorTokens`). When empty, `drawHonorToken` replenishes a shuffled 5-token batch (`[2, 2, 3, 3, 4]`).

**Round Flow & Phases**:
1. **`DRAFT_PASS_1`**: Each player is dealt 3 Ninja cards, picks 1 (`DRAFT_PICK`), and passes the remaining 2 clockwise (`(i + 1) % n`).
2. **`DRAFT_PASS_2`**: Players keep `hand[0]` from Pass 1 and must choose 1 of the 2 passed cards (`hand.slice(1)` — `hand[0]` is **not** valid to re-pick). The unselected card goes to the face-down `discardPile`.
3. **`NIGHT_DECLARE` → `NIGHT_RESOLVE` → `REACT_WINDOW`**:
   - Night steps run strictly in `NIGHT_PHASE_ORDER`: `SPY` → `MYSTIC` → `TRICKSTER` → `BLIND_ASSASSIN` → `SHINOBI`.
   - In `NIGHT_DECLARE`, all living players simultaneously submit 0 or more cards matching `nightStep` (`DECLARE_NIGHT_CARDS`).
   - Played cards are revealed and sorted by `initiative` ascending, breaking ties by seat order.
   - Eliminated players' queued cards are skipped (`CARD_SKIPPED`).
4. **Card Abilities (`RESOLVE_CARD_ACTION`)**:
   - **Spy (`SELECT_TARGET`)**: Secretly records target's `houseCard` in `privateKnowledge[actor].knownHouses` (living or eliminated targets allowed).
   - **Mystic (`MYSTIC_PICK`)**: Records target's `houseCard` plus 1 Ninja card at `cardIndex` in `knownNinjaCards` (when `target.hand.length > 0`).
   - **Shapeshifter (`SHAPESHIFTER_PICK` → `SHAPESHIFTER_DECIDE`)**: Peeks at 2 distinct players' Houses (may include self). If swapped, swaps their `houseCard`, sets `knowsOwnHouse: false` for swapped players other than `actorId`, invalidates third-party `knownHouses` for both targets, and records post-swap Houses for `actorId`.
   - **Grave Digger (`GRAVE_DIGGER_PICK`)**: Draws up to 2 shuffled cards from `discardPile`; actor keeps 1 in hand or plays it immediately (cannot `playImmediately` on `REACT` or `REVEAL`). Skipped if `discardPile` is empty.
   - **Troublemaker (`SELECT_TARGET` → `TROUBLEMAKER_DECIDE`)**: Peeks at target's House (living or eliminated) and optionally flips `houseRevealed: true` publicly.
   - **Spirit Merchant (`SPIRIT_MERCHANT_PICK` → `SPIRIT_MERCHANT_DECIDE`)**: Peeks at target's House (`mode: 'HOUSE'`) or 1 Honor token (`mode: 'HONOR_TOKEN'`). When peeking a token and `actor.honorTokenCount > 0`, actor may swap one of their own tokens (`actorTokenIndex`) with it, invalidating `knownHonorTokens` for both players.
   - **Thief (`THIEF_STEAL`)**: Immediately reveals actor's House (`houseRevealed: true`), then steals 1 Honor token at `tokenIndex` from a player with strictly more Honor tokens (`target.honorTokenCount > actor.honorTokenCount`). Skipped if no player has more tokens.
   - **Judge (`SELECT_TARGET`)**: Immediately reveals actor's House (`houseRevealed: true`) and kills 1 living target directly (bypasses `REACT_WINDOW`).
   - **Blind Assassin (`SELECT_TARGET`)**: Targets 1 living player and opens `REACT_WINDOW`.
   - **Shinobi (`SELECT_TARGET` → `SHINOBI_DECIDE`)**: Peeks at 1 living target's House, then chooses to spare or assassinate (opening `REACT_WINDOW`).
5. **Reactions (`REACT_WINDOW`)**:
   - Targeted player may `PLAY_REACT` (`Mirror Monk` reflects kill onto `attackerId`; `Martyr` accepts death and draws 1 Honor token) or `PASS_REACT` (target is killed).
6. **House Reveal & Scoring (`ROUND_SUMMARY` / `FINISHED`)**:
   - Surviving players reveal their Houses (`houseRevealed = true`).
   - If a surviving player still holds `Mastermind` in hand, it is revealed and forces their House to win (`'NONE'` if held by `RONIN`).
   - Otherwise, surviving `LOTUS` and `CRANE` ranks are sorted ascending and compared lexicographically (`compareHouseRanks`).
   - All members (including eliminated ones) of the winning House draw 1 Honor token; on a total tie, all living non-Ronin players draw 1 Honor token. If `RONIN` survived, `RONIN` also draws 1 Honor token.
   - If any player reaches `>= 10` Honor points, `status` becomes `'FINISHED'` and the highest-scoring player(s) win (`winners`). Otherwise transitions to `ROUND_SUMMARY` (`pendingPlayers` ready-check) until all players confirm `NEXT_ROUND`.

**AFK Timeout & Rematch**:
- `FORCE_TIMEOUT_STEP`: System-initiated fallback (`buildTimeoutAction`) auto-resolving a stalled draft pick, night declaration (empty `[]`), resolution sub-step (safe non-destructive default), `PASS_REACT`, or `NEXT_ROUND`.
- `RESTART_GAME`: Any seat can reset to Round 1 with fresh Honor pools and empty scores (including after `'FINISHED'`).

---

## Implementation Notes (Codebase-Specific)

- **`getStateForPlayer(state, viewerId)`**: When `status !== 'FINISHED'`, scrubs other players' `hand` to `[]` (preserving `handCount`), masks unrevealed/unpeeked `houseCard` to `null` (also masking own `houseCard` when `knowsOwnHouse === false`), replaces unpeeked opponent `honorTokens` entries with `null` (preserving `honorTokenCount`), empties `discardPile`/`honorTokenPool` (preserving counts), scrubs `currentResolution.options` on `GRAVE_DIGGER_PICK` to `[]` for non-actors, and strips other players' `pendingDraftPicks`, `pendingNightDeclarations`, and `privateKnowledge`.
- **Server (`@packages/server`)**: Uses `nightOfTheNinjaActionSchema` in `schemas.ts`; `Room.checkTurnTimeout` and `RoomManager` 5-minute disconnect forfeit dispatch `FORCE_TIMEOUT_STEP` targeting `pendingPlayers[0]` or `activePlayerId`; `BotController` supports `pendingPlayers` simultaneous turns for `NightOfTheNinjaBot`.
- **Web Client (`@packages/web-client`)**: `NightOfTheNinjaRoom.tsx`, `NightOfTheNinjaBoard.tsx`, `NightOfTheNinjaResolution.tsx`, and `NightOfTheNinjaCards.tsx` use `handCount` / `honorTokenCount` (since `hand` is `[]` and tokens are `null` for opponents in projected states) and enforce `hand.slice(1)` selection during `DRAFT_PASS_2`.
