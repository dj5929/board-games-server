# Board Game Server - Rule Audit Findings

## Overview
This document captures verified audit findings and resolutions across all 6 game engines, server sync/security, and the web client. Every actionable bug and test coverage gap identified in the initial audit has been investigated, fixed, and verified with automated tests.

---

## MONOPOLY ENGINE Audit

| Rule | Where Implemented | Tested? | Verdict |
|------|------------------|---------|---------|
| Buy house limit (32 total) | `MonopolyEngine.ts` (`BUY_HOUSE`) | Yes (`edge-cases.test.ts`, cross-player verified) | CONFIRMED |
| Buy hotel limit (12 total) | `MonopolyEngine.ts` (`BUY_HOUSE`) | Yes (`edge-cases.test.ts`) | CONFIRMED |
| House before hotel requirement | `MonopolyEngine.ts` (`BUY_HOUSE`) | Yes (`edge-cases.test.ts`) | CONFIRMED |
| Rent calculation with houses/hotels | `MonopolyEngine.ts` (`ROLL_DICE`) | Yes (`game-flow.test.ts`) | CONFIRMED |
| Debt system (rent > balance, no negative money) | `MonopolyEngine.ts` (`ROLL_DICE`, `PAY_DEBT`) | Yes (`debt.test.ts`, `edge-cases.test.ts`) | CONFIRMED |
| Bankruptcy & single-player win condition | `MonopolyEngine.ts` (`DECLARE_BANKRUPTCY`, `END_TURN`) | Yes (`debt.test.ts`, `edge-cases.test.ts`) | CONFIRMED |
| Jail mechanics (3x doubles, pay $50, card, roll doubles) | `MonopolyEngine.ts` (`ROLL_DICE`, `PAY_JAIL_FINE`, `USE_JAIL_CARD`) | Yes (`edge-cases.test.ts`) | CONFIRMED |
| Rolling doubles grants extra turn (up to 2x; 3x -> Jail) | `MonopolyEngine.ts` (`ROLL_DICE`) | Yes (`edge-cases.test.ts`) | CONFIRMED |
| Go $200 collection & circuit wrap | `MonopolyEngine.ts` (`ROLL_DICE`) | Yes (`game-flow.test.ts`) | CONFIRMED |
| Property purchase on own turn | `MonopolyEngine.ts` (`BUY_PROPERTY`) | Yes (`game-flow.test.ts`) | CONFIRMED |
| Tax payment (Luxury/Income) | `MonopolyEngine.ts` (`ROLL_DICE`) | Yes (`game-flow.test.ts`) | CONFIRMED |
| Auction mechanic | Intentionally omitted (documented in `monopoly-engine/SKILL.md`) | N/A | DOCUMENTED LIMITATION |
| Speed die / Free Parking house rule | Intentionally omitted (classic base ruleset) | N/A | DOCUMENTED LIMITATION |

---

## CATAN ENGINE Audit

| Rule | Where Implemented | Tested? | Verdict |
|------|------------------|---------|---------|
| Hex number token production & desert | `CatanEngine.ts` (`ROLL_DICE`) | Yes (`game-flow.test.ts`) | CONFIRMED |
| Building cost payment & limits (15/5/4) | `CatanEngine.ts` (`BUILD_ROAD`/`SETTLEMENT`/`UPGRADE_CITY`) | Yes (`game-flow.test.ts`, `edge-cases.test.ts`) | CONFIRMED |
| Resource hand limit (>7 discard) & robber placement | `CatanEngine.ts` (`ROLL_DICE`, `DISCARD_RESOURCES`, `MOVE_ROBBER`) | Yes (`game-flow.test.ts`, `edge-cases.test.ts`) | CONFIRMED |
| Longest continuous path & tie-breaking | `CatanEngine.ts` (`checkWinConditionAndAwards`) | Yes (`edge-cases.test.ts`) | CONFIRMED |
| Knight card & robber move without adjacent victims | `CatanEngine.ts` (`PLAY_KNIGHT`, `MOVE_ROBBER`) | Yes (`edge-cases.test.ts`) | CONFIRMED |
| `PLAY_KNIGHT` / `BUY_DEV_CARD` `MAIN_TURN` guard in `reduce()` | `CatanEngine.ts` (`reduce`) | Yes (`edge-cases.test.ts`) | FIXED |
| Development card deck exhaustion | `CatanEngine.ts` (`BUY_DEV_CARD`) | Yes (`edge-cases.test.ts`) | CONFIRMED |
| Monopoly / Road Building / Year of Plenty / VP cards | `CatanEngine.ts` (`PLAY_*`, `checkWinConditionAndAwards`) | Yes (`game-flow.test.ts`, `qa-known-defects.test.ts`) | CONFIRMED |
| Port trade ratios (2:1 specialized, 3:1 generic, 4:1 base) | `CatanEngine.ts` (`TRADE_BANK`) | Yes (`edge-cases.test.ts`) | CONFIRMED |
| Game end (10+ victory points) & placement validation | `CatanEngine.ts` (`checkWinConditionAndAwards`) | Yes (`initial-placement.test.ts`, `edge-cases.test.ts`) | CONFIRMED |
| 2-player variant | Intentionally 3–4 players (`GAME_CONFIGS['catan']`) | Yes (`qa-invariants.test.ts`) | DOCUMENTED LIMITATION |

---

## SCOTLAND YARD ENGINE Audit

| Rule | Where Implemented | Tested? | Verdict |
|------|------------------|---------|---------|
| Initial ticket counts & starting nodes | `ScotlandYardEngine.ts` (`getInitialState`) | Yes (`engine.test.ts`, `qa-invariants.test.ts`) | CONFIRMED |
| Taxi, bus, underground, ferry (`secret`) movement | `ScotlandYardEngine.ts` (`_isValidSingleMove`) | Yes (`game-flow.test.ts`) | CONFIRMED |
| Invalid ticket / route rejection | `ScotlandYardEngine.ts` (`isValidAction`) | Yes (`game-flow.test.ts`) | CONFIRMED |
| Ticket economy (detective -> Mr. X) & stuck skips | `ScotlandYardEngine.ts` (`reduce`) | Yes (`game-flow.test.ts`, `qa-invariants.test.ts`) | CONFIRMED |
| Mr. X visibility (`mrXRevealedTurns`) & `getStateForPlayer` | `ScotlandYardEngine.ts` (`getStateForPlayer`) | Yes (`game-flow.test.ts`, `qa-invariants.test.ts`) | CONFIRMED |
| Trapped Mr. X win condition | `ScotlandYardEngine.ts` (`_mrXHasValidMove`) | Yes (`qa-invariants.test.ts`) | CONFIRMED |
| Game restart persistence | `ScotlandYardEngine.ts` (`RESTART_GAME`) | Yes (`restart.test.ts`) | CONFIRMED |
| Multiple Mr. X players | Standard rules use 1 Mr. X + 2–5 detectives | N/A | NOT APPLICABLE |

---

## NIGHT OF THE NINJA ENGINE Audit

| Rule | Where Implemented | Tested? | Verdict |
|------|------------------|---------|---------|
| 2-pass character draft | `NightOfTheNinjaEngine.ts` (`DRAFT_PICK`) | Yes (`draft.test.ts`) | CONFIRMED |
| All 5 night steps (`SPY`..`SHINOBI`) | `NightOfTheNinjaEngine.ts` (`NIGHT_DECLARE`/`NIGHT_RESOLVE`) | Yes (`night-abilities.test.ts`) | CONFIRMED |
| Reactions (`Mirror Monk`, `Martyr`, `PASS_REACT`) | `NightOfTheNinjaEngine.ts` (`PLAY_REACT`, `PASS_REACT`) | Yes (`reveal-and-scoring.test.ts`) | CONFIRMED |
| House reveal, Mastermind & Honor scoring | `NightOfTheNinjaEngine.ts` (`resolveHouseReveal`) | Yes (`reveal-and-scoring.test.ts`) | CONFIRMED |
| `getStateForPlayer` (hidden info scrubbing) | `NightOfTheNinjaEngine.ts` (`getStateForPlayer`) | Yes (`qa-invariants.test.ts`, `reveal-and-scoring.test.ts`) | CONFIRMED |
| `BUG-003` (`isValidAction` unknown action returns `false`) | `NightOfTheNinjaEngine.ts` (`isValidAction`) | Yes (`qa-known-defects.test.ts`) | FIXED |
| `BUG-005` (`RESOLVE_CARD_ACTION` missing/non-object payload) | `NightOfTheNinjaEngine.ts` (`resolveCardActionValid`) | Yes (`qa-known-defects.test.ts`) | FIXED |
| AFK timeout enforcement (`FORCE_TIMEOUT_STEP`) | `NightOfTheNinjaEngine.ts` (`buildTimeoutAction`) | Yes (`reveal-and-scoring.test.ts`) | CONFIRMED |
| Game restart persistence | `NightOfTheNinjaEngine.ts` (`RESTART_GAME`) | Yes (`reveal-and-scoring.test.ts`) | CONFIRMED |

---

## CLUEDO ENGINE Audit

| Rule | Where Implemented | Tested? | Verdict |
|------|------------------|---------|---------|
| 24x24 mansion grid, doors, passages & joining doors | `packages/cluedo-engine/src/board.ts` | Yes (`CluedoEngine.test.ts`) | CONFIRMED |
| Suspect/weapon distribution & 3-card Case File | `CluedoEngine.ts` (`buildFreshState`) | Yes (`CluedoEngine.test.ts`) | CONFIRMED |
| Suggestions, clockwise disproof (incl. eliminated) | `CluedoEngine.ts` (`MAKE_SUGGESTION`, `SHOW_CARD`) | Yes (`CluedoEngine.test.ts`) | CONFIRMED |
| All 6 Red Bonus cards & deck reshuffle | `CluedoEngine.ts` (`resolveLandedBonusCard`) | Yes (`CluedoEngine.test.ts`) | CONFIRMED |
| 2-player variant (4 side cards, no Red Bonus, peek) | `CluedoEngine.ts` (`PEEK_MYSTERY_CARD`) | Yes (`CluedoEngine.test.ts`) | CONFIRMED |
| Accusation in Center & unsolved game end | `CluedoEngine.ts` (`MAKE_ACCUSATION`) | Yes (`CluedoEngine.test.ts`) | CONFIRMED |
| `getStateForPlayer` (hidden Case File, hands, side cards) | `CluedoEngine.ts` (`getStateForPlayer`) | Yes (`qa-invariants.test.ts`) | CONFIRMED |

---

## TICKET TO RIDE ENGINE Audit

| Rule | Where Implemented | Tested? | Verdict |
|------|------------------|---------|---------|
| Route claiming, wild Locomotives & double-route rules | `TicketToRideEngine.ts` (`CLAIM_ROUTE`) | Yes (`TicketToRideEngine.test.ts`) | CONFIRMED |
| Train card draw rules (blind vs face-up Locomotive) | `TicketToRideEngine.ts` (`DRAW_TRAIN_CARD`) | Yes (`TicketToRideEngine.test.ts`) | CONFIRMED |
| 3-Locomotive face-up wipe & impossible-pool guard | `TicketToRideEngine.ts` (`refillFaceUpDisplay`) | Yes (`TicketToRideEngine.test.ts`) | CONFIRMED |
| Destination ticket deal, min-keep & bottom return | `TicketToRideEngine.ts` (`KEEP_TICKETS`, `DRAW_TICKETS`) | Yes (`TicketToRideEngine.test.ts`) | CONFIRMED |
| Deck exhaustion reshuffle & `PASS_TURN` safeguard | `TicketToRideEngine.ts` (`drawFromTrainDeck`, `PASS_TURN`) | Yes (`TicketToRideEngine.test.ts`) | CONFIRMED |
| Longest continuous path bonus & tie-breaker hierarchy | `TicketToRideEngine.ts` (`finalizeGame`) | Yes (`TicketToRideEngine.test.ts`) | CONFIRMED |
| `getStateForPlayer` hidden decks/hands/tickets | `TicketToRideEngine.ts` (`getStateForPlayer`) | Yes (`TicketToRideEngine.test.ts`, `qa-invariants.test.ts`) | CONFIRMED |

---

## SERVER / SYNC AUDIT

| Issue | Where Implemented | Tested? | Verdict |
|-------|------------------|---------|---------|
| WS token-bucket continuous refill (sub-second starvation fix) | `packages/server/src/server.ts` (`createTokenBucket`) | Yes (`qa-http-ws.test.ts`) | FIXED |
| Hot-seat owner blocked from dispatching for bot seats | `packages/server/src/server.ts` (`ws` handler) | Yes (`server.test.ts`) | FIXED |
| Spoofed player IDs & per-game Zod schemas | `packages/server/src/server.ts`, `schemas.ts` | Yes (`qa-http-ws.test.ts`, `qa-schemas.test.ts`) | CONFIRMED |
| Persistence & rehydration (`RedisStore` Infinity/NaN) | `RedisStore.ts`, `RoomManager.ts` | Yes (`qa-redis.test.ts`, `RoomManager.test.ts`) | CONFIRMED |
| PubSub ordering & echo dedupe | `PubSubManager.ts`, `Room.ts` | Yes (`qa-pubsub.test.ts`, `qa-rooms.test.ts`) | CONFIRMED |
| Spectator mode entry/exit & chat history (`MAX=50`) | `Room.ts`, `server.ts` | Yes (`server.test.ts`, `qa-rooms.test.ts`) | CONFIRMED |
| 6-char invite code resolution & capacity stress | `RoomManager.ts` (`resolveRoom`) | Yes (`RoomManager.test.ts`, `qa-stress.test.ts`) | CONFIRMED |
| AFK timeout enforcement (`checkTurnTimeout` + 5m forfeit) | `Room.ts`, `RoomManager.ts`, `gameAdapters.ts` | Yes (`Room.test.ts`, `RoomManager.test.ts`) | CONFIRMED |

---

## CLIENT-SIDE (UI) AUDIT

| UI Issue | Where Implemented | Tested? | Verdict |
|----------|------------------|---------|---------|
| Missing `ws.onclose` & `!state` error UI | `CluedoRoom.tsx`, `TicketToRideRoom.tsx` | Yes (`CluedoRoom.test.tsx`, `TicketToRideRoom.test.tsx`) | FIXED |
| Stale/corrupt `bgs_active_session` validation & `1008` cleanup | `App.tsx` (`loadStoredSession`, `clearStoredSession`), all `*Room.tsx` | Yes (`App.test.tsx`, `CluedoRoom.test.tsx`, `TicketToRideRoom.test.tsx`) | FIXED |
| Toast stacking cap (max 5) & narrow-width wrapping | `useToasts.ts`, all `*Room.tsx` | Yes (`useToasts.test.ts`) | FIXED |
| Mobile/narrow responsive layout & chat/popover wrapping | `App.tsx`, `ScotlandYardRoom.tsx`, `GameRoom.tsx`, `CatanRoom.tsx`, `RoomChat.tsx`, `NightOfTheNinjaRoom.tsx` | Verified by build & lint | FIXED |
| Rematch ("Play Again") overlay mobile padding & scroll | `GameRoom.tsx`, `CatanRoom.tsx`, `ScotlandYardRoom.tsx`, `NightOfTheNinjaRoom.tsx`, `CluedoRoom.tsx` | Yes (`*Room.test.tsx`) | FIXED |
| Room invite `?join=`/`?watch=` params | `Lobby.tsx`, `RoomInvite.tsx` | Yes (`Lobby.test.tsx`, `RoomInvite.test.tsx`) | CONFIRMED |
