---
name: boardgame-web-client
description: Master project and web-client skill for BoardGameServer (TypeScript strict mode, pure engine reducers, Fastify 5/WS/Redis, React 19, Vite 8, Tailwind CSS 4, Vitest 4, Puppeteer E2E). Consolidates project mission/tech stack, architectural golden rules, coding style, testing/QA matrix, SVG/zoom-pan performance, and companion skill routing. Load on every project change.
---

# BoardGameServer Master & Web Client Skill

Load this skill whenever making **any change in the project** (`packages/*`, `scripts/*`, `ui-tests/*`, or docs). It combines the repository's mission/tech stack, architectural rules, TypeScript coding style, and testing/QA matrix with `packages/web-client` guardrails and companion-skill routing.

---

## 1. Companion Skill Routing Matrix
Before writing or editing code, activate the matching companion skill(s) for the task at hand:

| Situation / Task Type | Skill to Activate | Why / Focus |
| :--- | :--- | :--- |
| **Any change anywhere in the project (Default)** | `boardgame-web-client` (This skill) | Enforces monorepo architecture, pure engines, strict TypeScript style, layered QA, and web-client boundaries. |
| **React 19 hooks, state, re-renders, or Vite 8 bundle splits** | `vercel-react-best-practices` | Eliminates waterfalls, prevents barrel-import bloat in Vite manual chunks, and stops unnecessary re-renders. |
| **Tailwind CSS 4 styling, `@theme` tokens, or responsive layouts** | `tailwind-design-system` | Enforces CSS-first Tailwind v4 conventions (no legacy `tailwind.config.js`) and consistent utility patterns. |
| **Visual hierarchy, SVG board overlays, HUD polish, or UI audits** | `impeccable` | Provides `/critique`, `/polish`, and `/audit` workflows to fix viewport clipping, spacing, and contrast on game boards. |
| **Writing or fixing unit/component tests (`*.test.ts` / `*.test.tsx`)** | `vitest` | Enforces Vitest 4 workspace project filters (`vitest.config.mts`), `jsdom`, and accessible `@testing-library/user-event` queries. |
| **Game engine rules, hidden info, or edge cases** | `<game>-engine` (e.g., `catan-engine`, `cluedo-engine`) | Provides authoritative rulesets, projections, and edge-case semantics for each game. |

---

## 2. Project Mission, Tech Stack & Monorepo Structure
A high-performance, browser-based multiplayer board game platform.

### Tech Stack
- **Language:** TypeScript (Strict Mode) / Node.js `>= 20`
- **Backend:** Fastify 5, `@fastify/websocket`, Redis (`ioredis`) with in-memory fallback
- **Core Engines:** Pure, immutable state-reducer functions (zero side effects)
- **AI:** Pluggable server-side bot strategies (`@packages/ai`)
- **Frontend:** React 19, Vite 8, Tailwind CSS 4, SVG/CSS boards (`typescript@~6.0.2` in `web-client`)
- **Validation:** Zod 4 (per-game WebSocket action schemas on server)
- **Testing & QA:** Vitest 4 + `@vitest/coverage-v8`, curated mutation harness (`scripts/qa-mutation.mjs`), live Redis smoke (`scripts/qa-live-redis.mjs`), Puppeteer E2E (`ui-tests/`)

### Monorepo Structure
```text
.
├── packages/
│   ├── engine-core/               # Shared interfaces, RNG contract, GAME_CONFIGS
│   ├── monopoly-engine/           # Monopoly state machine and rules (2–8)
│   ├── catan-engine/              # Catan state machine and rules (3–4)
│   ├── scotland-yard-engine/      # Scotland Yard state machine and 199-node graph (3–6)
│   ├── night-of-the-ninja-engine/ # Night of the Ninja state machine and cards (4–11)
│   ├── cluedo-engine/             # Cluedo state machine and 24×24 mansion grid (2–6)
│   ├── ticket-to-ride-engine/     # Ticket to Ride USA map, tickets & routes (2–5)
│   ├── splendor-engine/           # Splendor state machine, 90 cards & 10 nobles (2–4)
│   ├── ai/                        # Bot strategies (Monopoly, Catan, Scotland Yard, Night of the Ninja, Cluedo, Ticket to Ride, Splendor)
│   ├── server/                    # Fastify + WS server, rooms, gameAdapters, persistence, BotController
│   └── web-client/                # React UI, Lobby, and Game Rooms
├── scripts/                       # QA & dev tooling (qa-mutation.mjs, qa-live-redis.mjs, restart-servers.mjs)
└── ui-tests/                      # Puppeteer E2E browser scripts
```

---

## 3. Architectural Golden Rules & State Boundaries

### Backend & Engine Architecture
- **Rule 1 — The Core is Pure:** Game engines (`@packages/*-engine` and `@packages/engine-core`) must NEVER import networking, database, or UI libraries. Each engine is a purely deterministic state machine: `(currentState, playerAction, rng) => Result<{ nextState, events }, string>`.
- **Rule 2 — Modular Game Interface:** Every board game implements `IGameEngine` (including optional `getStateForPlayer` for hidden information). The WebSocket server routes standard actions without embedding game rules; phase/timeout routing lives in `packages/server/src/gameAdapters.ts`.
- **Rule 3 — Immutability:** Never mutate the input `state` object in place. Return a fresh state via shallow/structural-sharing clones (e.g., Monopoly shallow cloning, Catan lazy `ensureBoard()`) or `structuredClone`, and enforce compile-time immutability with TypeScript's `readonly` modifiers.
- **Rule 4 — Invert Randomness:** Dice rolls, card shuffles, and ID generation inside engines must use the injected `IRandomProvider` (`rng`), never `Math.random()`, so all game logic is deterministically testable.
- **Rule 5 — Documentation First for New Games:** When starting any new game, create its rules skill (`.agents/skills/<game>-engine/SKILL.md`) and update `PROJECT_TRACKER.md`, `AGENTS.md`, `.agents/rules/mission-and-tech.md`, and this skill **before** beginning engine, AI, server, or UI stages.

### Web Client State Boundaries (`packages/web-client`)
- **Zero Game Logic in UI:** Never compute legal moves, dice/RNG outcomes, win conditions, or hidden-info filtering in `packages/web-client`. Render strictly from the player-projected `IGameState` (`getStateForPlayer`) received from `@packages/server` and dispatch Zod-validated actions over WebSocket.
- **Shared Contracts Only:** Import game types, constants (`GAME_CONFIGS`), and action schemas from `@packages/engine-core` or the specific `@packages/*-engine` package—never duplicate game constants in the client.

---

## 4. TypeScript Coding Style & Strictness
- **Functional Style:** Prefer functional programming paradigms over heavy Object-Oriented class hierarchies.
- **Interfaces:** Export TypeScript interfaces with an `I` prefix (e.g., `IGameEngine`, `IPlayer`).
- **Discriminated Unions & Exhaustiveness:** Use explicitly discriminated unions for Actions and Events (e.g., `type PlayerAction = { type: 'ROLL_DICE' } | { type: 'BUY_PROPERTY', propertyId: string }`), and use a `never` fallback in `switch` statements so all variants are exhaustively handled.
- **No `any`:** Avoid using `any` under any circumstances. If unknown, use `unknown` and validate with Zod.
- **Branded Types:** Use branded types (e.g., `PlayerId`, `PropertyId`) instead of `string` for unique identifiers to prevent accidental ID mixing.
- **Result Pattern:** Return a `Result` union (`{ success: true, data: T } | { success: false, error: E }`) instead of silently ignoring invalid actions or throwing exceptions.
- **Immutability:** Use `readonly` for arrays and objects to enforce compile-time immutability.
- **Strict TSConfig (`noUncheckedIndexedAccess` & `exactOptionalPropertyTypes`):**
  - Always guard indexed array and `Record` lookups (`boardSpaces[index]?.ownerId`).
  - With `exactOptionalPropertyTypes` (enforced across strict TSConfig and `web-client`'s `typescript@~6.0.2`), omit optional props or conditionally spread them (`...(prop !== undefined ? { prop } : {})`) rather than passing `undefined`.

---

## 5. Web Client SVG Boards & `react-zoom-pan-pinch` Performance
- **Isolate Transform Layers:** Keep `TransformWrapper` and `TransformComponent` (`react-zoom-pan-pinch`) completely decoupled from rapidly updating HUD overlays (turn timers, chat, dice rolls, action logs) so panning/zooming never triggers HUD re-renders.
- **Separate Static vs. Dynamic SVG Layers:** Memoize static board geometry (tiles, routes, hex grids, SVG paths) in a `React.memo` layer separate from dynamic player tokens, pieces, and hover highlights.
- **Game-Specific Board Patterns:**
  - *Map/Graph boards* (`scotland-yard`, `ticket-to-ride`, `catan`): Keep node/edge coordinate lookup maps static outside the render cycle.
  - *Grid/Card boards* (`monopoly`, `cluedo`, `splendor`, `night-of-the-ninja`): Use CSS Grid/Flex with Tailwind v4 utilities rather than heavy SVG DOM nodes where possible.

---

## 6. Testing, QA Rules & Verification Loop
See `docs/TESTING.md` for the complete testing guide and `COVERAGE.md` for V8 coverage metrics.

### Project-Wide Testing & QA Rules
- **Unit Testing First:** Write unit tests first (TDD).
- **Test Edge Cases & Hidden Info:** Cross-reference `.agents/skills/*-engine/SKILL.md` for edge conditions (Monopoly rent/debt/even-build, Catan initial placement/longest-road ties/robber, Scotland Yard hidden movement/trapped win, Night of the Ninja 2-pass draft/abilities/reactions/house reveal, Cluedo 24×24 mansion/Red Bonus/2p variant, Ticket to Ride USA double routes/longest path, Splendor 10-token limit/nobles/15-VP final round).
- **Layered QA Suite (`77 files / 884 tests`):** Baseline package tests (`55/609`) live alongside `qa-*.test.ts`/`qa-*.test.tsx` (`22/275`) covering deterministic invariants, deep-freeze immutability, prototype-key/malformed inputs, hidden-info projection matrices, HTTP/WS integration, schemas, Redis/PubSub, stress/fault injection, and RTL components. Always use seeded RNG and avoid brittle timing thresholds in assertions.
- **Known-Defect Policy:** Capture newly discovered bugs as failing tests in `qa-known-defects.test.ts` (never use `.skip`, `.todo`, `test.fails`, or weakened assertions). All resolved defects (`BUG-001`–`BUG-011`, 27 regression tests) are passing; `npm test` exits `0`.
- **Keep Coverage & Docs Synced:** Run `npm run test:cov` and update `COVERAGE.md`, `docs/TESTING.md`, `README.md`, and `AGENTS.md` after adding/modifying tests.
- **Mutation & Live Redis Checks:** Run `node scripts/qa-mutation.mjs` after changing guarded rules/validators (requires clean target files); run `npx tsx scripts/qa-live-redis.mjs` after changing `RedisStore`/`PubSubManager` (requires `redis-server` on PATH).
- **E2E UI Verification (`ui-tests/` & `puppeteer-core`):**
  - **Prerequisites:** `puppeteer-core` targets local Chrome (`C:/Program Files/Google/Chrome/Application/chrome.exe`) or Edge (`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`). Either run `node ui-tests/run-e2e.mjs all` (or `<suite>`, which self-manages `:3000` + `:5173`), or boot both dev servers (`:3000` / `:5173`) and run suites individually: `rooms-browser`, `ai-bots`, `monopoly`, `catan`, `scotland-yard`, `night-of-the-ninja`, `cluedo`, `ticket-to-ride`, `splendor`.
  - **E2E Authoring Conventions:** Verify `:5173` and `:3000` are listening (`Test-NetConnection`), launch headless Chrome with `--no-sandbox` and `--disable-setuid-sandbox`, and fail on unexpected `console` (`error`), `pageerror`, `requestfailed`, or `response` (`status >= 400`) events. Room navigation is React state (`App.tsx`), not URL routing (extract UUIDs via `/Room:\s*([0-9a-f-]{36})/`), click buttons by text via `page.$$eval('button', ...)` instead of Playwright `:has-text`, normalize CSS-uppercased headings (e.g. `P1'S TURN`), and note Monopoly transitions `LOBBY -> IN_PROGRESS` on the human's first valid action.

### Troubleshooting & Known Workarounds
- **React Strict Mode WebSockets:** Dev double-mount causes `useEffect` WS hooks to connect/close/reconnect and fire `ws.onclose` errors. Track an `isActive` boolean flag inside `useEffect` and ignore events after cleanup.
- **Fastify 5 CORS Compatibility:** Vite (`:5173`) and Fastify (`:3000`) run on separate dev origins; Fastify 5 requires `@fastify/cors` (`^11.3.0`) configured with `CORS_ORIGIN`.
- **Tailwind CSS v4 Vite Integration:** Uses `@tailwindcss/postcss` in `postcss.config.js` and `@import "tailwindcss";` in `index.css` instead of v3 `@tailwind` directives.
- **Orphaned `EADDRINUSE` Processes (`:3000` / `:5173`):** Crashed dev processes can hold ports `3000`/`5173`. Run `npm run restart:servers` (or `node scripts/restart-servers.mjs --kill-only`) to clean up port listeners.
- **Stale Compiled `.js` Artifacts:** Leaving `.js` files inside `packages/*/{src,test,__tests__}` (e.g. `tsc` without `noEmit`) causes Vitest to execute stale JS alongside `.ts`. Clean generated artifacts and ensure `.gitignore` excludes them.

### Pre-Completion Verification Checklist
Before marking any task complete:
1. **Lint & Relint:** Run `npx oxlint` on all modified files (and root/client lint checks); after fixing any lint errors, always re-run the lint check until it passes with zero errors and warnings.
2. **Typecheck:** Ensure `tsc --noEmit` / root `typecheck` passes under strict flags (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
3. **Unit & Component Tests:** Run `npx vitest run` for affected tests (and `@testing-library/react` + `user-event` for `packages/web-client` components/hooks) or full `npm test`.
4. **E2E Sanity:** If modifying WebSocket connection flows, board clicks, or zoom/pan controls, verify against `ui-tests/run-e2e.mjs`.
