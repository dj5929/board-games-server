---
name: monopoly-engine
description: Use this skill when working on the Monopoly engine to understand the implemented rules, edge cases, and codebase-specific behavior.
---
# Monopoly Game Logic (Implemented Rules)

**Preparation & Lifecycle**:
- Supports 2–8 players (`GAME_CONFIGS['monopoly']`).
- Players start with $1500 at position `0` (`GO`), `bankMoney: Infinity`, and shuffled 16-card `chanceDeck` / `chestDeck`.
- Initial `status` is `'LOBBY'`, transitioning to `'IN_PROGRESS'` on the first successful action. `RESTART_GAME` resets to a fresh `'LOBBY'` state from any seat (including after `'FINISHED'`).

**Movement & Turn**:
- Rolling doubles (`dice1 === dice2`) keeps `hasRolled = false` so the active player rolls again, unless escaping jail or hitting 3 consecutive doubles (`doublesCount >= 3`), which sends the player to Jail (`position = 10`, `inJail = true`, `hasRolled = true`, `doublesCount = 0`).
- Passing `GO` (`newPos < oldPos`) awards $200 from the Bank (`PASSED_GO`). Card moves to Jail (`targetIndex === 10`) do not award `GO` money.
- `FORCE_END_TURN` advances a stalled/AFK player's turn regardless of `hasRolled` and emits `TURN_TIMED_OUT`.

**Properties & Bank**:
- The Bank has `Infinity` funds and never goes broke.
- Landing on an unowned purchasable space allows optional `BUY_PROPERTY` for the listed price before ending the turn. **There is no property auction mechanic** in the engine.
- Owning every property in a color group doubles base (unimproved) rent.

**Railroads & Utilities**:
- **Railroads**: Rent scales by count owned: 1 = $25, 2 = $50, 3 = $100, 4 = $200 (doubled if moved via Chance `MOVE_TO_NEAREST_RR`).
- **Utilities**: Rent is 4× dice sum if 1 owned, 10× dice sum if 2 owned (forced 10× if moved via Chance `MOVE_TO_NEAREST_UTIL`).

**Taxes**:
- Income Tax (`tax1`): $200. Luxury Tax (`tax2`): $100.

**Houses & Hotels**:
- `BUY_HOUSE` / `SELL_HOUSE` enforce even-build and even-sell rules across the color group, require owning the full color group, and are blocked if any property in the group is mortgaged.
- Global bank limits are enforced: **32 houses** (building levels `1..4`) and **12 hotels** (building level `5`), with no house-shortage auctions.

**Mortgages**:
- `MORTGAGE_PROPERTY` pays `Math.floor(price / 2)`; blocked if any property in the color group has buildings. Mortgaged properties collect $0 rent.
- `UNMORTGAGE_PROPERTY` costs `Math.floor((price / 2) * 1.1)` (50% + 10% interest).

**Trading (`PROPOSE_TRADE` / `ACCEPT_TRADE` / `REJECT_TRADE` / `CANCEL_TRADE`)**:
- Trades swap properties (`offeredProperties`, `requestedProperties`) and non-negative integer cash (`offeredMoney`, `requestedMoney`). "Get Out of Jail Free" cards are **not** traded.
- Only one `activeTrade` may exist at a time, and traded properties cannot belong to any color group that has buildings.
- **10% Mortgage Transfer Interest & Solvency**: Receiving a mortgaged property in a trade requires immediately paying `Math.ceil(Math.floor(price / 2) * 0.1)` per mortgaged property to the Bank.
  - `PROPOSE_TRADE` requires `fromPlayer.money >= offeredMoney`, `toPlayer.money >= requestedMoney`, and proposer post-trade net cash `>=` proposer's mortgage-transfer interest on `requestedProperties`.
  - `ACCEPT_TRADE` re-validates ownership, absence of buildings, and that both proposer and recipient have post-trade net cash `>=` their respective 10% mortgage-transfer interest; failures return an error (`PROPOSER_INSUFFICIENT_FUNDS` / `INSUFFICIENT_FUNDS` / etc.) and leave `activeTrade` unchanged so the recipient can raise cash or reject.

**Jail**:
- Enter jail via `GO_TO_JAIL` space, `GO_TO_JAIL` card, or 3 consecutive doubles.
- Before rolling: `PAY_JAIL_FINE` ($50) or `USE_JAIL_CARD` exits jail and allows rolling normally.
- Rolling doubles in jail exits jail with `hasRolled = true` (no extra turn). On the 3rd failed roll (`jailTurns === 3`), a $50 fine is charged (creating a `'BANK'` debt if cash < $50) and the player moves normally.

**Debt & Bankruptcy**:
- Unaffordable rent, taxes, jail fine, or Chance/Chest card payments create `player.debt` (`to: 'BANK' | PlayerId`). While in debt, only `SELL_HOUSE`, `MORTGAGE_PROPERTY`, `PROPOSE_TRADE`, `ACCEPT_TRADE`, `REJECT_TRADE`, `PAY_DEBT`, `DECLARE_BANKRUPTCY`, and `RESTART_GAME` are allowed.
- `DECLARE_BANKRUPTCY` to a player transfers cash, properties, and Get Out of Jail Free cards to the creditor; if the creditor cannot pay the 10% mortgage-transfer interest on inherited mortgaged properties, a `'BANK'` debt (`Mortgage Transfer Interest`) is added to the creditor instead of going negative.
- `DECLARE_BANKRUPTCY` to the Bank clears ownership/buildings/mortgages (no auction) and returns jail cards to the decks. Game finishes (`status: 'FINISHED'`) when `<= 1` `ACTIVE` player remains.

**Hidden Info (`getStateForPlayer`)**:
- Sets `hasSharedProjection: true` and masks `chanceDeck` / `chestDeck` entries as `'HIDDEN'`.

