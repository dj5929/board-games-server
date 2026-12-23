# Architecture Deep-Dive

> Canonical reference for all implemented engines, AI bots, server subsystems, persistence/PubSub, web client features, and deployment. Companion docs: [README.md](../README.md) · [TESTING.md](./TESTING.md) · [COVERAGE.md](../COVERAGE.md) · [FIXES.md](../FIXES.md) · [PROJECT_TRACKER.md](../PROJECT_TRACKER.md).

---

## 1. System Overview

The platform is a **TypeScript npm-workspaces monorepo** enforcing strict separation between pure game rules and I/O (`.agents/rules/architecture.md`):

> **Game rules live in pure, immutable, deterministic state machines (`reduce(state, action, rng)`) with injected `IRandomProvider`. Networking, persistence, AI scheduling, and React UI layers sit cleanly on top.**

```
┌──────────────────────────────────────────────────────────────────────┐
│  React Web Client (packages/web-client)                              │
│  - Code-split Lobby, GameRoom, CatanRoom, ScotlandYardRoom,          │
│    NightOfTheNinjaRoom, CluedoRoom, TicketToRideRoom, SplendorRoom   │
│  - sessionStorage restore, RoomChat, RoomInvite, TurnTimer, SFX      │
├──────────────────────────────────────────────────────────────────────┤
│  Fastify + WebSocket Server (packages/server) + AI (packages/ai)     │
│  - HTTP room API, public directory, 6-char codes, WS auth & throttling│
│  - gameAdapters, BotController (1s sweep + 250ms wakeup),            │
│    AFK TurnTimer, RedisStore & PubSubManager                         │
├──────────────────────────────────────────────────────────────────────┤
│  Pure Game Engines (engine-core, monopoly, catan, scotland-yard,     │
│                     night-of-the-ninja, cluedo, ticket-to-ride,      │
│                     splendor)                                        │
│  - reduce(state, action, rng) -> Result<{ nextState, events }, err>  │
│  - isValidAction() gate & getStateForPlayer() hidden projections     │
└──────────────────────────────────────────────────────────────────────┘
```

### Action Lifecycle
1. Client sends an action (or `CHAT` / `HOTSEAT_VIEWER` frame) over its authenticated WebSocket (`?playerId=` or `?spectatorId=` + `token=`).
2. Server WS handler checks the per-socket token bucket. `CHAT` bypasses the action schema via `Room.broadcastChat`; `HOTSEAT_VIEWER` lets a hot-seat owner switch their projected viewer seat. Game actions are validated against `actionSchemaByGame[room.gameType]`, have `action.playerId` pinned to the authenticated socket identity (except hot-seat room owners dispatching for local seats), and may carry optional `expectedVersion` / `clientSeq` optimistic-concurrency fields (Rule 15).
3. `Room.dispatch()` queues synchronous re-entrant calls (Rule 14), verifies `expectedVersion` / `clientSeq`, then runs `engine.isValidAction()` followed by `engine.reduce(state, action, rng)` with no `await` in the critical section.
4. On failure, `ACTION_REJECTED` (`{ type, error, code }`) or `ERROR` (`{ type, error, code }`) is sent back to the acting connection (or hot-seat owner) using stable machine-readable codes from `errorCodes.ts` (Rule 25).
5. On success, `Room` updates `state` and increments `stateVersion`, appends the action to the bounded repro ring buffer (`MAX_REPRO_ACTIONS = 50`, Rule 26), resets `turnStartedAt`, notifies `BotController` (`scheduleRoom`) if the room has bots, coalesces a Redis snapshot via `saveState()` (with `schemaVersion`, `stateVersion`, `initialSeed`), sends per-player `STATE_UPDATE` (`getStateForPlayer` projection + `timer` + `spectatorCount` + `stateVersion`) and `EVENTS` locally, and publishes to Redis Pub/Sub for remote instances.

---

## 2. `engine-core` & Game Engines

- **Branded IDs (`types.ts`):** `PlayerId` and `PropertyId` nominal brands (`playerId()`, `propertyId()`).
- **Transitions & RNG:** `Result<IStateTransition<S, E>, string>`; `IRandomProvider { next(): number }` (never `Math.random()`).
- **`IGameEngine<S, A, E>`:** `getInitialState(playerIds, rng)`, `reduce(state, action, rng)`, `isValidAction(state, action)`, optional `getStateForPlayer?(state, playerId)`.
- **`GAME_CONFIGS` (`gameConfig.ts`):** `monopoly` (2–8), `catan` (3–4), `scotland-yard` (3–6), `night-of-the-ninja` (4–11), `cluedo` (2–6), `ticket-to-ride` (2–5), `splendor` (2–4), validated via own-property `isGameType()`.

### Implemented Game Engines
- **Monopoly (`@packages/monopoly-engine`, 2–8 players):**
  - **Lifecycle & Board:** Starts in `LOBBY` ($1500/player, `bankMoney: Infinity`, position `0`, shuffled 16-card `chanceDeck`/`chestDeck`) and transitions to `IN_PROGRESS` on first valid action; `BOARD_SPACES_MAP` provides O(1) lookups across all 40 spaces; shallow-cloned state updates run only after read-only turn/debt guards pass.
  - **Movement & Economy:** Passing `GO` awards $200; doubles grant re-rolls (3 consecutive doubles send to Jail); Income ($200) / Luxury ($100) taxes; `BUY_PROPERTY`; doubled base rent on full color groups; Chance Railroad (2x) and Utility (10x) multipliers; `BUY_HOUSE`/`SELL_HOUSE` (even-build/sell, 32 houses / 12 hotels); `MORTGAGE_PROPERTY`/`UNMORTGAGE_PROPERTY` (+10% interest).
  - **Jail, Trades & Debt:** Jail exit via `$50` fine, `USE_JAIL_CARD`, doubles, or forced fine on 3rd turn; `PROPOSE_TRADE`/`ACCEPT_TRADE`/`REJECT_TRADE`/`CANCEL_TRADE` re-validating solvency and charging 10% mortgage-transfer interest; `DEBT` liquidation & `DECLARE_BANKRUPTCY` (returning bank-forfeited jail cards to decks) until `<= 1` active player remains.
  - **System & Hidden Info:** `getStateForPlayer` masks `chanceDeck`/`chestDeck` (`hasSharedProjection: true`); supports `FORCE_END_TURN` (blocked during debt) and `RESTART_GAME`.
- **Catan (`@packages/catan-engine`, 3–4 players):**
  - **Board & Setup:** Generated 19-hex / 54-vertex / 72-edge board (`board.ts`) with lazy clone-on-mutate `ensureBoard()`. Starts in two-round snake setup (`INITIAL_PLACEMENT_1` forward -> `INITIAL_PLACEMENT_2` reverse, enforcing the distance rule and attached initial roads) before `MAIN_TURN`. Official starting resources: each round-2 initial settlement grants 1 resource per adjacent non-desert hex (including auto-placed settlements via `FORCE_SUBPHASE_STEP`); round-1 settlements grant nothing.
  - **Economy & Building:** `ROLL_DICE` (1x settlement / 2x city yields; `hasRolled` gates `END_TURN`), `BUILD_ROAD`/`BUILD_SETTLEMENT`/`UPGRADE_CITY` (15/5/4 piece limits), maritime `TRADE_BANK` (4:1 base, 3:1 generic port, 2:1 specialized port), and player trades (`activeTrade` cancelled on turn end).
  - **Robber, Dev Cards & Victory:** Rolling 7 triggers `DISCARD_RESOURCES` (>7 cards -> `DISCARD_PHASE`) then `ROBBER_PLACEMENT` (`MOVE_ROBBER` + optional steal). 25-card `devCardDeck` (`14 Knight, 5 VP, 2 Road Building, 2 Year of Plenty, 2 Monopoly`; 1 non-VP card/turn, not bought same turn). VP/award recomputation runs only on VP-affecting actions: Longest Road (`>= 5`, memoized DFS with tie/revoke rules) and Largest Army (`>= 3` Knights), winning at `>= 10` VPs.
  - **System & Hidden Info:** `getStateForPlayer` masks `devCardDeck` and opponents' `developmentCards` as `'HIDDEN'`, masks opponents' `resources` to zeros while preserving `resourceCount`, and omits the stolen resource type from public `STOLEN_RESOURCE` events; hot-seat play uses a privacy curtain plus `HOTSEAT_VIEWER` handoff. Supports `FORCE_END_TURN` (`MAIN_TURN`), `FORCE_SUBPHASE_STEP` (setup/discard/robber), and `RESTART_GAME`.
- **Scotland Yard (`@packages/scotland-yard-engine`, 3–6 players):**
  - **Graph & Setup:** 199-node London transit graph (`scotland-yard-data`) with `taxi`, `bus`, `underground`, and `secret`/water routes; starting nodes shuffled from 18 standard positions (`STARTING_POSITIONS`); seat 0 is Mr. X (`4 taxi, 3 bus, 3 underground, playerCount - 1 secret, 2 double`), detectives start with `10 taxi, 8 bus, 4 underground`.
  - **Movement & Ticket Economy:** Turn order rotates Mr. X -> Detectives (`currentTurn` increments on wrap). `MOVE` and Mr. X `DOUBLE_MOVE` consume tickets; every ticket spent by a detective transfers to Mr. X. Reveal turns `[3, 8, 13, 18, 24]` expose Mr. X's `targetNode` in `PLAYER_MOVED` and state.
  - **Win Checks, System & Projection:** Detectives win on capture or trapped Mr. X (`_mrXHasValidMove`); Mr. X wins after surviving 24 moves or when all detectives are ticket-stuck. `getStateForPlayer` scrubs Mr. X's `position` to `0` for non-Mr.-X viewers outside reveal turns / `FINISHED`. Supports `SKIP_TURN` and `RESTART_GAME`.
- **Night of the Ninja (`@packages/night-of-the-ninja-engine`, 4–11 players):**
  - **Decks & Setup:** Balanced `LOTUS`/`CRANE` House deck (ranks `1..floor(n/2)`) plus solo `RONIN` for odd player counts; 33-card `ALL_NINJA_CARDS` (`SPY`, `MYSTIC`, `TRICKSTER`, `BLIND_ASSASSIN`, `SHINOBI` 1–6 + `Mirror Monk`, `Martyr`, `Mastermind`); 35-token initial Honor pool (`15x2, 12x3, 8x4`) replenished with 5-token batches.
  - **Round Flow:** `DRAFT_PASS_1` (pick 1 of 3, pass 2 clockwise) -> `DRAFT_PASS_2` (pick 1 of 2 passed cards; index 0 locked; remaining discarded) -> `NIGHT_DECLARE` (simultaneous) -> `NIGHT_RESOLVE` (initiative-sorted across `SPY -> MYSTIC -> TRICKSTER -> BLIND_ASSASSIN -> SHINOBI` with 10 resolution sub-steps incl. `Shapeshifter`, `Grave Digger`, `Troublemaker`, `Spirit Merchant`, `Thief`, `Judge`) -> `REACT_WINDOW` (`Mirror Monk` reflect / `Martyr` +1 Honor) -> House Reveal (`Mastermind` override or lexicographic rank compare) & `ROUND_SUMMARY` (`NEXT_ROUND` per-player ready-check) until `>= 10` Honor points.
  - **System & Hidden Info:** `getStateForPlayer` scrubs opponent hands (`handCount` kept), unrevealed Houses (and own House when `knowsOwnHouse === false`), unpeeked opponent tokens (`honorTokenCount` kept), deck/discard piles, `GRAVE_DIGGER_PICK.options`, and others' `privateKnowledge`/`pending*`. Supports `FORCE_TIMEOUT_STEP` and `RESTART_GAME`.
- **Cluedo (`@packages/cluedo-engine`, 2–6 players):**
  - **Board & Setup:** 24×24 mansion grid (`board.ts`) with 9 rooms (`KITCHEN`, `DINING_ROOM`, `LIVING_ROOM`, `BATHROOM`, `BEDROOM`, `GAME_ROOM`, `GARAGE`, `COURTYARD`, `STUDY`), `CENTER` accusation space, Secret Passages (`KITCHEN <-> GARAGE`, `BEDROOM <-> LIVING_ROOM`), Joining Doors (`KITCHEN <-> DINING_ROOM`, `BEDROOM <-> BATHROOM`), and 10 Red Bonus (`?`) corridor spaces. All 6 suspects & 6 weapons start in `CENTER`; 21 Black Clue cards partition into 3 `caseFile` cards + dealt hands + `faceupLeftoverCards` (3–6p) or 4 facedown `twoPlayerSideCards` (2p).
  - **Turns, Disproof & Bonus Cards:** Roll 2d6 (`ROLL_DICE`) -> BFS `MOVE` (early stop on rooms/`CENTER`/`?` spaces), `USE_PASSAGE`, or `STAY_AND_SUGGEST` when pulled by a prior suggestion -> `MAKE_SUGGESTION` -> clockwise `DISPROVE` (`SHOW_CARD` or `TWO_PLAYER_PEEK` in 2p). Red Bonus cards (`MOVE_ANYWHERE`, `ADD_SIX`, `EXTRA_TURN`, `BONUS_QUESTION`, `REVEAL_CARD`, `SNEAKY_PEEK`) resolve immediately when enabled (disabled in 2p). `MAKE_ACCUSATION` requires reaching `CENTER` (eliminated accusers still disprove; all-eliminated ends `unsolved`).
  - **System & Hidden Info:** `getStateForPlayer` scrubs `caseFile`, opponent `hand` (`handCount` kept), `twoPlayerSideCards`, `redBonusDeck`/`redBonusDiscard`, and other players' `privateKnowledge`. Supports `FORCE_TIMEOUT_STEP` and `RESTART_GAME` (including optional classic mode).
- **Ticket to Ride (`@packages/ticket-to-ride-engine`, 2–5 players):**
  - **Map & Setup:** Official 2015 USA North America map (`map.ts`) with 36 cities, 100 routes (incl. 22 double-route pairs), 110 Train Car cards (12 each of 8 colors + 14 `LOCOMOTIVE` wilds), 30 Destination Tickets (`cards.ts`), and 45 trains per player. Starts in `INITIAL_TICKETS` (`pendingPlayers`, keep >= 2 of 3; unkept return to bottom of deck) and 5 face-up cards (with the 3-Locomotive wipe rule).
  - **Turns, Double Routes & Final Round:** Active player either draws 2 Train Car cards (face-up `LOCOMOTIVE` on 1st draw ends turn immediately; blocked on 2nd draw; blind deck `LOCOMOTIVE` counts as 1 draw; discard reshuffles on exhaustion), claims a route (`ROUTE_SCORE_TABLE` 1/2/4/7/10/15 pts; 2–3p closes parallel double-route track, 4–5p allows distinct players), or draws 3 Destination Tickets (`KEEP_TICKETS`, keep >= 1). Reaching `<= 2` trains at end of turn triggers one final turn for every player (including trigger).
  - **Scoring & Hidden Info:** Exact Longest Continuous Path (`computeLongestContinuousPath` in `graph.ts`, `+10` pts incl. ties), completed/incomplete Destination Ticket `+/-` scoring, and tie-breakers (score -> completed tickets -> longest path). `getStateForPlayer` scrubs secret decks (`trainDeck`, `trainDiscardPile`, `destinationDeck`) and opponent hands/tickets/pendingTickets while `IN_PROGRESS`. Supports `FORCE_TIMEOUT_STEP` and `RESTART_GAME`.
  - **Post-Game Reveal Policy (Rule 6):** Once `status === 'FINISHED'`, `getStateForPlayer` reveals player-held hidden information (hands, tickets, reserved cards, roles, case file, resources/development cards) for post-game review. Shuffle-order deck contents may stay redacted/empty at `FINISHED`: Catan, Cluedo, Night of the Ninja, Scotland Yard, and Splendor return the full finished state; Ticket to Ride reveals hands/tickets but returns empty train/destination decks; Monopoly masks chance/chest deck order under all statuses.
- **Splendor (`@packages/splendor-engine`, 2–4 players):**
  - **Components & Setup:** 90 symmetric Development Cards (`40` Tier 1, `30` Tier 2, `20` Tier 3) + 10 Noble tiles (`+3` VP) in `cards.ts`; 5 gem colors (`DIAMOND`, `SAPPHIRE`, `EMERALD`, `RUBY`, `ONYX`) scaled `4/5/7` for `2/3/4` players + `5` wild `GOLD` tokens; 4 face-up cards per tier + `playerCount + 1` face-up Nobles.
  - **Turns, Sub-Phases & Victory:** Active player executes `TAKE_TOKENS` (3 distinct colors, short-supply fallback when `< 3` piles remain, or 2 identical when `bank >= 4`), `RESERVE_CARD` (`<= 3` reserved, market or blind deck, `+1` Gold if available), `BUY_CARD` (permanent card `bonuses` discounts + `GOLD` shortfall coverage), or stuck-turn `PASS_TURN`. Exceeding 10 tokens triggers `DISCARD_TOKENS`; qualifying for `>= 2` Nobles triggers `SELECT_NOBLE` (auto-awards on 1; max 1 Noble/turn). Reaching `>= 15` VP triggers the final round so all players complete equal turns, breaking ties by fewest purchased cards.
  - **System & Hidden Info:** `getStateForPlayer` scrubs `decks[1..3]` (preserving `deckCounts`) and masks opponents' blind-reserved deck cards (`isBlind: true`, `card: null`) while `IN_PROGRESS`. Supports `FORCE_TIMEOUT_STEP` and `RESTART_GAME`.

---

## 3. AI (`@packages/ai`) & Scheduling (`BotController`)

- **Stateless Strategies (`IBotStrategy`):**
  - `MonopolyBot`: precomputes `COLOR_GROUP_SPACES`; trades -> debt ladder -> jail escape / roll -> buy (`$100` buffer) -> build (`$50` buffer) -> unmortgage -> end turn.
  - `CatanBot`: phase-driven placement (distance-rule legal scoring), most-abundant discards, VP-leader robber placement, and `MAIN_TURN` ladder (`ROLL_DICE` -> `UPGRADE_CITY` -> `BUILD_SETTLEMENT` -> `BUILD_ROAD` -> dev cards -> port-aware `TRADE_BANK` -> `END_TURN`).
  - `ScotlandYardBot`: lazily precomputes an all-pairs shortest-path `Uint8Array` matrix (`getApspMatrix`); Mr. X flees nearest detective (`DOUBLE_MOVE` only on meaningful gain and never through reveal turns); detectives chase revealed position or deduced transport-log region without stepping onto teammate nodes.
  - `NightOfTheNinjaBot`: drafts, declares Night cards, picks targets/decisions across all resolution sub-steps, and triggers `Mirror Monk`/`Martyr` reactions.
  - `CluedoBot`: tracks deduced Clue cards from hand, table leftovers, `seenCards`, and unanswered 3–6p suggestions; navigates via BFS toward uneliminated rooms (or `CENTER` once solved), handles Red Bonus cards & 2p peeks, and accuses only when certain.
  - `TicketToRideBot`: runs Dijkstra shortest-path planning over owned (`0` cost) and open (`route.length` cost) edges for incomplete Destination Tickets, collects matching Train Car cards, and claims priority routes using minimal Locomotives.
  - `SplendorBot`: scores affordable market/reserved cards by VP, permanent discount value, and Noble progress; plans target cards by gem deficit; collects 3-distinct or 2-same tokens; reserves high-value cards when needed; and handles `DISCARD_TOKENS` and `SELECT_NOBLE`.
- **Scheduling (`BotController` + `gameAdapters.ts`):**
  - `resolveBotCandidates()` identifies bot actors across `activeTrade`, `DISCARD_PHASE`, `pendingPlayers` (holding bots in `ROUND_SUMMARY` while humans remain pending), `activePlayerId`, and `currentPlayerIndex`.
  - Runs a 1s `setInterval` sweep (`tickIntervalMs`, clamped `>= 10ms`, `unref()`'d) **plus** fast 250ms event-driven wakeups (`scheduleRoom`) triggered via `roomManager.setOnBotActivity` after bot-room state changes.
  - Every candidate action is validated with `engine.isValidAction()` before `room.dispatch()`; `strategy.decide()` errors are isolated per room.

---

## 4. Server (`@packages/server`)

### Environment Variables
| Env | Default | Purpose |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Bind address |
| `PORT` | `3000` | HTTP & WebSocket port |
| `CORS_ORIGIN` | `http://localhost:5173,http://localhost:8080` | Comma-separated CORS allowlist |
| `TURN_TIME_LIMIT_MS` | `0` (disabled) | Auto-forfeit turn limit in ms |
| `REDIS_URL` | *(unset)* | `ioredis` URL; falls back to in-memory `Map` (production boot fails fast if configured but unreachable) |

### HTTP & WebSocket Surface (`server.ts`)
- **HTTP (`@fastify/rate-limit`: 100 req/min/IP via encapsulated plugin; override with `buildApp(logger, { rateLimitMax })` for tests):**
  - `GET /healthz` — Liveness probe (`200 { status: 'ok' }`), exempt from rate limiting (Rule 18).
  - `GET /readyz` — Readiness probe: pings Redis when `REDIS_URL` is set (`503` if unavailable), otherwise `200 { status: 'ok', redis: 'disabled' }`; exempt from rate limiting (Rule 18).
  - `POST /rooms` — Creates room (`gameType`, `playerCount`, `hotSeat`, `bots`, `isPublic`), issues UUID + 6-char unambiguous `roomCode` + `p1` token (bot seats are tail-assigned and excluded from `/join`).
  - `GET /rooms?gameType=` — Lists public rooms (`RoomManager.listPublicRooms()`), returning `400` on invalid `gameType`.
  - `POST /rooms/:roomId/join` — Resolves UUID or `roomCode` (`resolveRoom`), claims next non-bot unowned seat.
  - `POST /rooms/:roomId/spectate` — Resolves UUID or `roomCode`, issues in-memory `{ spectatorId, token }`.
- **WebSocket (`/rooms/:roomId/ws`):** Upgrade hardening validates `Origin` against `CORS_ORIGIN` (`verifyClient`; omitted `Origin` allowed, disallowed origin rejected `403`, `*` wildcard allowed) and enforces `maxPayload = 64 KB` (`WS_MAX_PAYLOAD_BYTES`, oversized frames close `1009`) (Rule 21). Authenticates `?playerId=` or `?spectatorId=` + `token=`, attaches 30s ping/pong heartbeat and per-socket token bucket (`20` burst, `10/s` refill), replays `CHAT_HISTORY`, restricts spectators to `CHAT` (`__spectator__` hidden projection), and allows hot-seat owners to send `HOTSEAT_VIEWER` or dispatch for local seats.
- **Boot & Shutdown (`start()`, `waitForRedisReady()`, `shutdown()`):** In production with `REDIS_URL` set, boot pings Redis with bounded retries (`waitForRedisReady`: 5 attempts × 2s timeout, 1s delay) and aborts (`exit 1`) if unreachable (Rule 20). `SIGTERM`/`SIGINT` run `shutdown()`: stop `BotController`, close Fastify HTTP/WS, `roomManager.destroy()` (closes sockets/turn timers and flushes pending snapshot writes), then disconnect Redis (Rule 17).

### `Room`, `RoomManager` & `gameAdapters`
- **`Room`:** Tracks `connections`, `spectatorConnections`, `sessionTokens`, `tokenIssuedAt` (cleared on `addConnection`), `disconnectedAt`, `chatHistory` (`MAX_CHAT_HISTORY = 50`), `recentChatIds` (Pub/Sub echo dedupe), `botSeats`, `isHotSeat`/`ownerPlayerId`/`hotSeatViewerId`, `isPublic`, `roomCode`, `turnStartedAt`/`turnTimeLimitMs`, monotonic `stateVersion` (+ per-player `lastClientSeq`), `initialSeed`, bounded `reproActions` ring buffer (`MAX_REPRO_ACTIONS = 50`, `getReproInfo()`), and queued re-entrant dispatch state. `safeSend()` isolates per-socket write errors; `removeConnection`/`removeSpectatorConnection` verify socket identity so stale closes never evict replacements. `saveState()` stamps `schemaVersion = 1` and tracks `pendingWrites`; `flushState()` awaits them.
- **`RoomManager`:** Caps rooms at `MAX_ROOMS = 10_000`; indexes UUIDs and uppercase `roomCode`s; runs 5-minute cleanup (30m idle eviction closing sockets + deleting Redis keys, 5m unredeemed-token expiry, 5m disconnect auto-forfeit via `gameAdapters.resolveTimeoutTargets`). `initFromRedis` validates snapshots through `migrateRoomSnapshot()` (legacy unversioned/`0` snapshots are upgraded and persisted; incompatible `schemaVersion`s are logged, deleted, and skipped—Rule 16) and seeds per-room RNG deterministically. `destroy()` closes connections, clears timers, flushes pending writes, and detaches Pub/Sub subscriptions.

### Wire Protocol Frames
| Frame | Direction | Payload |
| --- | --- | --- |
| `STATE_UPDATE` | Server -> Client | `{ type, state, timer: { turnStartedAt, turnTimeLimitMs }, spectatorCount, stateVersion }` |
| `EVENTS` | Server -> Client | `{ type, events }` |
| `CHAT_HISTORY` | Server -> New Client | `{ type, messages }` |
| `CHAT_MESSAGE` | Server -> Room | `{ type, message }` |
| `ACTION_REJECTED` | Server -> Actor/Owner | `{ type, error, code }` |
| `ERROR` | Server -> Client | `{ type, error, code }` |
| Action / `CHAT` / `HOTSEAT_VIEWER` | Client -> Server | Per-game Zod action with optional `expectedVersion` / `clientSeq`, `{ type: 'CHAT', text }`, or `{ type: 'HOTSEAT_VIEWER', playerId }` |

> Additive fields (`code`, `stateVersion`, `expectedVersion`, `clientSeq`) are backward-compatible extensions to the two-frame v1 wire contract (Rule 12); breaking merges remain deferred to a versioned protocol v2.

---

## 5. Persistence & Multi-Instance Pub/Sub

- **`RedisStore`:** Supports optional TTL (`set(key, value, ttlSeconds?)`), uses `SCAN` (`COUNT 200`) for `getKeys('room:*')`, exposes `ping()` / `disconnect()` for readiness and shutdown, and preserves `Infinity`/`-Infinity`/`NaN` via `redisReplacer`/`redisReviver` (`__JSON_INFINITY__`, etc.).
- **Coalesced Saves & Background Rehydration:** `Room.saveState()` writes immediately on first call per tick and coalesces burst writes via `queueMicrotask` (rehydration skips redundant write-back); snapshots embed `schemaVersion = 1`, `stateVersion`, `initialSeed`, and bounded `reproActions`. On boot, `start()` listens first and runs `roomManager.initFromRedis(ENGINES)` asynchronously in batches of 50 (`Promise.allSettled`), migrating legacy snapshots or discarding incompatible schema versions, restoring state/flags/tokens/seed/repro info, and minting missing legacy `roomCode`s with cryptographic RNG (`CryptoRandomProvider`).
- **`PubSubManager`:** Uses duplicated `ioredis` connections + `redisReplacer`/`redisReviver` over `ps:room:{id}`. Subscribes on first local connection (player or spectator) and unsubscribes on last close. `Room.dispatch` publishes a single combined `{ state, events, timer, stateVersion }` payload when events occur; remote rooms sync `stateVersion` so stale-action checks stay monotonic across instances.

---

## 6. Web Client (`packages/web-client`)

- **Code Splitting & Session Persistence (`App.tsx`, `vite.config.ts`):** `React.lazy` + `Suspense` splits `Lobby`, `GameRoom`, `CatanRoom`, `ScotlandYardRoom`, `NightOfTheNinjaRoom`, `CluedoRoom`, `TicketToRideRoom`, and `SplendorRoom` into separate chunks (`vendor-react` and `react-zoom-pan-pinch` isolated). Active room credentials persist in `sessionStorage` (`bgs_active_session`) across reloads until `Leave` (`?join=`/`?watch=` deep links take precedence).
- **Lobby (`Lobby.tsx`):** Polls `GET /rooms` every 5s (paused when `document.visibilityState === 'hidden'`), filters `visibleRooms` with game-type pills + `?gameType=`, displays inline dismissible `role="alert"` errors, supports Hot-Seat vs. Online creation, dynamic `GAME_CONFIGS` player counts, tail-seat `Computer Players` toggles, public-listing opt-in, and manual join/spectate by UUID or code.
- **Rooms, Shared Widgets & Boards:**
  - **Shared lifecycle/chrome (`useGameRoom` + `<RoomShell>`):** Every room consumes the same hook for authenticated WebSocket lifecycle, metadata (`timer`, `spectatorCount`, `botSeats`, `viewerPlayerId`), chat state, toasts, event log (capped at 60 newest-first), and dispatch helpers (`dispatch`, `sendAction`, `sendChat`). `<RoomShell>` renders the `"Reconnecting..."` banner, toast overlay, overlay/inline event log (`EventLog`), and `RoomChat` (500-char limit + quick-emoji chips) while each room preserves its own header, layout, hot-seat handoff, and E2E selector text (e.g., `Event Log`/`Hide Events`, `Log (n)`, `Investigation Log`).
  - **Auto-Reconnect (Rule 27):** `useGameRoom` reconnects unexpected drops (typically `1006`) with bounded exponential backoff (`MAX_RECONNECT_ATTEMPTS = 5`, 500ms base, 8s cap), keeping the current authoritative view mounted behind the non-destructive banner. On reconnect, `onReconnect` clears transient local locks and the next server `STATE_UPDATE` replaces state wholesale. Auth failure `1008` clears the stored session and stops; intentional `1000`/`1001` closes never retry (prevents superseded-tab loops).
  - `*Room` containers retain game-specific state/actions, SFX (`SoundEngine` + `AudioToggle`), `RoomInvite` (copy invite link with clipboard guard), `TurnTimer` countdown bar, `RulebookModal`, and `RESTART_GAME` "Play Again" rematch overlays plus per-game error alerts/toast tones.
  - **Game-specific UI:** `GameRoom` (`MonopolyBoard` + `BoardSpaces` + shared `ResizeObserver` `spaceCoords` sweep + `Dice3D` + `PropertyManager` + `TradeManager`); `CatanRoom` (`CatanBoard` memoized hex/vertex/edge nodes + `CatanTradeManager` + `CatanDevCardManager` + `CatanDiscardModal` + `CatanRobberVictimModal`); `ScotlandYardRoom` (`ScotlandYardBoard` `react-zoom-pan-pinch` fit-to-screen + `StaticGraph` + `MrXShadow` + Travel Log + `type="password"` Mr. X node input + clickable reachable-station targets from `getReachableMoveOptions` with an accessible transport-choice dialog for multi-ticket destinations, origin/waypoint markers, and two-click `DOUBLE_MOVE` routing—suppressed for spectators, inactive local seats, and privacy-curtain views); `NightOfTheNinjaRoom` (`NightOfTheNinjaBoard` + `NightOfTheNinjaResolution` 10 sub-steps + `NightOfTheNinjaCards` + `Private Intel` sidebar + `HOTSEAT_VIEWER` privacy handoff curtain + `ROUND_SUMMARY` ready-check); `CluedoRoom` (`CluedoBoard` 24×24 mansion grid + `CluedoNotepad` + suggestion/disproof & Red Bonus prompts + hot-seat handoff); `TicketToRideRoom` (`TicketToRideBoard` SVG USA map + Train Car bank/hand + Destination Ticket modal + hot-seat handoff); `SplendorRoom` (`SplendorBoard` Tier 1–3 market, Nobles, gem bank + `splendorStyles.ts` + 10-token discard & Noble selection modals + hot-seat handoff).

---

## 7. Containerization, CI & Testing

- **Docker (`docker-compose.yml`):** `redis:7-alpine` (AOF + healthcheck), `server` (`packages/server/Dockerfile` builds every workspace package to CommonJS `dist/` and runs compiled `node packages/server/dist/server.js`; exposes `/healthz` and `/readyz` probes, graceful `SIGTERM` shutdown, and production Redis boot check), and `client` (`packages/web-client/Dockerfile` building all 7 engine workspace packages + `nginx.conf` with gzip, `immutable` `/assets/` caching, `no-cache` `/index.html`, and SPA fallback). Compose runs a **single** `server` replica, matching Rule 19 single-writer semantics.
- **CI / Deployment (`.github/workflows/`):** `ci.yml` gates `main`/PRs on `typecheck`, root + client `oxlint`, `npm test`, and full workspace + client production builds. `deploy.yml` is gated on a successful `CI` `workflow_run` for `main` (or manual dispatch), syncs `main` to `/opt/board-game-server` on the VPS, and runs `docker compose up -d --build --remove-orphans`.
- **Testing & QA:** See [TESTING.md](./TESTING.md), [COVERAGE.md](../COVERAGE.md), and [FIXES.md](../FIXES.md).
