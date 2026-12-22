---
name: splendor-engine
description: Use this skill when working on the Splendor engine to understand the implemented official Space Cowboys ruleset, 90 Development Cards, 10 Noble tiles, gem/gold economy, 10-token limit, Noble visit rules, hidden-information projections, and codebase-specific behavior.
---
# Splendor Game Logic (Implemented Rules — Space Cowboys Standard Edition)

**Overview**: Supports 2–4 players (`GAME_CONFIGS['splendor'].minPlayers = 2`, `maxPlayers = 4`), matching the official *Splendor* ruleset. Players collect gem tokens (`DIAMOND`, `SAPPHIRE`, `EMERALD`, `RUBY`, `ONYX`) and wild `GOLD` tokens, reserve or purchase Development Cards across 3 tiers for permanent gem discounts and prestige points, attract Noble tiles, and race to `>= 15` prestige points before completing the final round evenly.

---

## Components & Setup

- **Gem & Gold Supply**:
  - **5 Gem Colors**: `DIAMOND` (White), `SAPPHIRE` (Blue), `EMERALD` (Green), `RUBY` (Red), `ONYX` (Black).
  - **Gold (`GOLD`)**: Always **5** wild tokens regardless of player count.
  - **Colored Supply by Player Count**:
    - **2 players**: **4** of each color (`20` colored + `5` gold = `25` total).
    - **3 players**: **5** of each color (`25` colored + `5` gold = `30` total).
    - **4 players**: **7** of each color (`35` colored + `5` gold = `40` total).
- **90 Development Cards**:
  - **Tier 1 (40 cards)**: 8 per bonus color (`0–1` prestige points).
  - **Tier 2 (30 cards)**: 6 per bonus color (`1–3` prestige points).
  - **Tier 3 (20 cards)**: 4 per bonus color (`3–5` prestige points).
  - Each card grants a permanent `+1` discount of its `bonus` color toward future card purchases.
- **10 Noble Tiles**: Each worth **3** prestige points (`4+4` bonus pairs and `3+3+3` bonus triples).
- **Setup**:
  1. Shuffle each tier deck independently (`tier1`, `tier2`, `tier3`) using `rng` and reveal **4** face-up cards per tier (`market[1..3]`).
  2. Shuffle the 10 Nobles and reveal **`playerCount + 1`** face-up Nobles (`3` for 2p, `4` for 3p, `5` for 4p).
  3. All players start with `0` tokens, `0` purchased cards, `0` reserved cards, `0` nobles, and `0` points. Turn order begins at seat 0 (`p1`).

---

## Turn Flow & Rules

Play proceeds clockwise (`MAIN_TURN`). On their turn, the active player chooses **one** of four actions:

### 1. Take Gem Tokens (`TAKE_TOKENS`)
- **3 Different Gems**: Take `1` token each of **3 distinct** colored gems (never `GOLD`).
  - *Short-supply exception*: If fewer than `3` colored gem piles have `>= 1` token in the bank, the player may take `1` token from each available colored pile (`2` or `1` distinct colors). Taking fewer than `3` distinct colors when `>= 3` colored piles are non-empty is invalid.
- **2 Identical Gems**: Take `2` tokens of **1** colored gem (never `GOLD`), **only if the bank holds `>= 4` tokens** of that color before the action.

### 2. Reserve a Development Card (`RESERVE_CARD`)
- Allowed only while the player holds **`< 3` reserved cards** (`max 3`).
- Target either:
  - A face-up market card (`source: 'MARKET'`, `tier`, `slotIndex`), which is immediately replaced from that tier's deck if non-empty, **or**
  - The blind top card of a non-empty tier deck (`source: 'DECK'`, `tier`).
- If **`bank.GOLD > 0`**, the player also receives **1 `GOLD`** wild token. (Reserving remains legal even when `bank.GOLD === 0`.)

### 3. Buy a Development Card (`BUY_CARD`)
- Purchase either a face-up market card (`source: 'MARKET'`, `tier`, `slotIndex`) or one of the player's own reserved cards (`source: 'RESERVED'`, `cardId`).
- **Discount & Payment**:
  - For each gem color `c`, required tokens after permanent card discounts = `Math.max(0, cost[c] - bonuses[c])`.
  - Colored tokens are spent up to the remaining requirement, and any shortfall is covered by `GOLD` wild tokens (returned to the bank).
  - Purchase is valid iff total `GOLD` needed `<= player.tokens.GOLD`.
- Add the card to `player.cards` and `card.points` to `player.points`. Market purchases immediately flip a replacement card from that tier's deck if non-empty.

### 4. Stuck Turn Safeguard (`PASS_TURN`)
- Allowed only when the active player has **zero** legal `TAKE_TOKENS`, `RESERVE_CARD`, or `BUY_CARD` moves. If all players pass consecutively with zero state changes, the game finishes cleanly via tie-break rules.

---

## End-of-Turn Sub-Phases

1. **10-Token Hand Limit (`DISCARD_TOKENS`)**:
   - After `TAKE_TOKENS` or `RESERVE_CARD`, if `totalTokens(player.tokens) > 10`, `phase` transitions to `DISCARD_TOKENS` and the player must return `total - 10` tokens (any combination of colored gems and/or `GOLD`) to the bank via `DISCARD_TOKENS`.
2. **Noble Visit (`SELECT_NOBLE`)**:
   - At the end of a turn (when `totalTokens <= 10`), check remaining face-up `nobles` where `bonuses[c] >= noble.cost[c]` for all colors in `noble.cost`.
   - **0 eligible**: Turn advances.
   - **1 eligible**: Automatically awards that Noble (`+3` points).
   - **2+ eligible**: `phase` transitions to `SELECT_NOBLE` and the player chooses **1** Noble via `SELECT_NOBLE` (**max 1 Noble per turn**).

---

## Game End & Scoring

- **Final Round Trigger**: Whenever any player finishes a turn with **`points >= 15`**, `finalRoundTriggered` becomes `true`. Play continues through the last player in seat order (`currentPlayerIndex === players.length - 1`) so every player takes an equal number of turns.
- **Winner & Tie-Breakers**:
  1. Highest prestige points (`points`).
  2. **Fewest purchased Development Cards** (`cards.length`; Nobles do not count).
  3. Shared victory (`winners.length > 1`) if still tied.

---

## Implementation Notes (Codebase-Specific)

- **Hidden Information (`getStateForPlayer`)**: While `status !== 'FINISHED'`, scrubs `decks[1..3]` (preserving `deckCounts`) and replaces opponents' deck-reserved cards (`reservedFromDeck: true`) with redacted placeholders (preserving `reservedCount` and `isBlindReserve: true`); face-up market-reserved cards remain visible per official Splendor rules (or wait: market-reserved cards are known when taken from market; deck-reserved cards are face-down!). Wait: in `getStateForPlayer`, opponent `reserved` entries with `isBlind: true` have card details masked (`id: 'HIDDEN'`, `cost: {}`, `points: 0`, `bonus: null`) while market-reserved cards stay readable!
- **AFK Timeout (`FORCE_TIMEOUT_STEP`) & Rematch (`RESTART_GAME`)**:
  - `FORCE_TIMEOUT_STEP` auto-discards excess tokens in `DISCARD_TOKENS`, picks the first eligible noble in `SELECT_NOBLE`, or executes a deterministic legal move (buy cheapest affordable / take tokens / reserve / pass) in `MAIN_TURN`.
  - `RESTART_GAME` resets decks, market, nobles, bank, and player tableaux while preserving seats.
- **Server (`@packages/server`) & AI (`@packages/ai`)**: `splendorActionSchema` in `schemas.ts`; `gameAdapters.ts` routes `activePlayerId`; `SplendorBot` scores cards by discount efficiency, VP/cost ratio, and Noble overlap.
