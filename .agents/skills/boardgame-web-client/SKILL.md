---
name: boardgame-web-client
description: Master routing and web-client skill for BoardGameServer (companion skill routing, React/SVG/zoom-pan guardrails, E2E authoring conventions, troubleshooting workarounds). Load on every project change alongside .agents/rules/*.md.
---

# BoardGameServer Master & Web Client Skill

Load this skill whenever making **any change in the project** (`packages/*`, `scripts/*`, `ui-tests/*`, or docs). It routes you to companion skills and holds web-client guardrails, E2E authoring conventions, and known workarounds.

> **Repo-wide rules live in `.agents/rules/` (do not skip):**
> - [mission-and-tech.md](../../rules/mission-and-tech.md) — Mission, pillars, non-goals, tech stack (`Node.js >= 24`), & scale envelopes
> - [architecture.md](../../rules/architecture.md) — Architectural rules & boundaries (`Rules 1–28`, DAG, new-game checklist)
> - [coding-style.md](../../rules/coding-style.md) — Coding style, skill mapping & strict TSConfig (root + `web-client`)
> - [testing.md](../../rules/testing.md) — TDD, QA policy, mutation/live-Redis gates & Pre-Completion Verification Checklist

---

## 1. Companion Skill Routing Matrix
Before writing or editing code, activate the matching companion skill(s) for the task at hand:

| Situation / Task Type | Skill to Activate | Why / Focus |
| :--- | :--- | :--- |
| **Any change anywhere in the project (Default)** | `boardgame-web-client` (This skill) | Enforces web-client boundaries, companion routing, E2E conventions, and repo-wide `.agents/rules/*.md`. |
| **React 19 hooks, state, re-renders, or Vite 8 bundle splits** | `vercel-react-best-practices` | Eliminates waterfalls, prevents barrel-import bloat in Vite manual chunks, and stops unnecessary re-renders. |
| **Tailwind CSS 4 styling, `@theme` tokens, or responsive layouts** | `tailwind-design-system` | Enforces CSS-first Tailwind v4 conventions (no legacy `tailwind.config.js`) and consistent utility patterns. |
| **Visual hierarchy, SVG board overlays, HUD polish, or UI audits** | `impeccable` | Provides `/critique`, `/polish`, and `/audit` workflows to fix viewport clipping, spacing, and contrast on game boards. |
| **Writing or fixing unit/component tests (`*.test.ts` / `*.test.tsx`)** | `vitest` | Enforces Vitest 4 workspace project filters (`vitest.config.mts`), `jsdom`, and accessible `@testing-library/user-event` queries. |
| **Game engine rules, hidden info, or edge cases** | `<game>-engine` (e.g., `catan-engine`, `cluedo-engine`) | Provides authoritative rulesets, projections, and edge-case semantics for each game. |

---

## 2. Web Client State Boundaries (`packages/web-client`)
For UI component patterns (Room Shell/Board split, session/Lobby resilience, Monopoly board bars & tokens), also follow [packages/web-client/AGENTS.md](../../../packages/web-client/AGENTS.md).

- **Zero Game Logic in UI:** Never compute legal moves, dice/RNG outcomes, win conditions, or hidden-info filtering in `packages/web-client`. Render strictly from the player-projected `IGameState` (`getStateForPlayer`) received from `@packages/server` and dispatch Zod-validated actions over WebSocket.
- **Shared Contracts Only:** Import game types, constants (`GAME_CONFIGS`), and action schemas from `@packages/engine-core` or the specific `@packages/*-engine` package—never duplicate game constants in the client.

---

## 3. Web Client SVG Boards & `react-zoom-pan-pinch` Performance
- **Isolate Transform Layers:** Keep `TransformWrapper` and `TransformComponent` (`react-zoom-pan-pinch`) completely decoupled from rapidly updating HUD overlays (turn timers, chat, dice rolls, action logs) so panning/zooming never triggers HUD re-renders.
- **Separate Static vs. Dynamic SVG Layers:** Memoize static board geometry (tiles, routes, hex grids, SVG paths) in a `React.memo` layer separate from dynamic player tokens, pieces, and hover highlights.
- **Game-Specific Board Patterns:**
  - *Map/Graph boards* (`scotland-yard`, `ticket-to-ride`, `catan`): Keep node/edge coordinate lookup maps static outside the render cycle.
  - *Grid/Card boards* (`monopoly`, `cluedo`, `splendor`, `night-of-the-ninja`): Use CSS Grid/Flex with Tailwind v4 utilities rather than heavy SVG DOM nodes where possible.

---

## 4. E2E Authoring Conventions (`ui-tests/`)
For suite names, prerequisites, and run commands, see [docs/TESTING.md](../../../docs/TESTING.md#2-commands).

- **Browser target:** `puppeteer-core` targets local Chrome (`C:/Program Files/Google/Chrome/Application/chrome.exe`) or Edge (`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`).
- **Assertions & setup:** Verify `:5173` and `:3000` are listening (`Test-NetConnection`), launch headless Chrome with `--no-sandbox` and `--disable-setuid-sandbox`, and fail on unexpected `console` (`error`), `pageerror`, `requestfailed`, or `response` (`status >= 400`) events.
- **Navigation & selectors:** Room navigation is React state (`App.tsx`), not URL routing (extract UUIDs via `/Room:\s*([0-9a-f-]{36})/`). Click buttons by text via `page.$$eval('button', ...)` instead of Playwright `:has-text`, normalize CSS-uppercased headings (e.g. `P1'S TURN`), and note Monopoly transitions `LOBBY -> IN_PROGRESS` on the human's first valid action.

---

## 5. Troubleshooting & Known Workarounds
- **React Strict Mode WebSockets:** Dev double-mount causes `useEffect` WS hooks to connect/close/reconnect and fire `ws.onclose` errors. Track an `isActive` boolean flag inside `useEffect` and ignore events after cleanup.
- **Fastify 5 CORS Compatibility:** Vite (`:5173`) and Fastify (`:3000`) run on separate dev origins; Fastify 5 requires `@fastify/cors` (`^11.3.0`) configured with `CORS_ORIGIN`.
- **Tailwind CSS v4 Vite Integration:** Uses `@tailwindcss/postcss` in `postcss.config.js` and `@import "tailwindcss";` in `index.css` instead of v3 `@tailwind` directives.
- **Orphaned `EADDRINUSE` Processes (`:3000` / `:5173`):** Crashed dev processes can hold ports `3000`/`5173`. Run `npm run restart:servers` (or `node scripts/restart-servers.mjs --kill-only`) to clean up port listeners.
- **Stale Compiled `.js` Artifacts:** Leaving `.js` files inside `packages/*/{src,test,__tests__}` (e.g. `tsc` without `noEmit`) causes Vitest to execute stale JS alongside `.ts`. Clean generated artifacts and ensure `.gitignore` excludes them.

---

Before finishing any task, complete the [Pre-Completion Verification Checklist](../../rules/testing.md#pre-completion-verification-checklist).
