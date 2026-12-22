---
name: ui-testing
description: >-
  Use this skill to spawn a Chrome browser and run automated testing on the user interface. Use this when the user asks to test the UI visually or interactively.
---

# UI Testing Skill

Automated headless Chrome verification against the live client and server using `puppeteer-core`.

## Prerequisites

- Start both processes from the repo root:
  - **Server:** `npm run dev --workspace @packages/server` (Fastify on `:3000`, WS on `ws://localhost:3000`)
  - **Client:** `npm run dev --workspace web-client` (Vite on `:5173`)
  - Optional persistence: `docker run -d --name redis -p 6379:6379 redis:alpine` with `REDIS_URL=redis://127.0.0.1:6379` (in-memory fallback is used otherwise).
- `puppeteer-core` is installed at root (`package.json`) and targets local Chrome (`C:/Program Files/Google/Chrome/Application/chrome.exe`) or Edge (`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`).

## Existing Suites (`ui-tests/`)

- `node ui-tests/run-e2e.mjs all` (or `<suite>` names) — Self-contained runner that boots `:3000` and `:5173`, runs the requested suites sequentially, and tears down both dev servers cleanly.
- `node ui-tests/rooms-browser.e2e.mjs` — Public directory create/list/join, live chat + quick emoji + history replay, spectator on full room, private room hidden, `?gameType=` filter.
- `node ui-tests/ai-bots.e2e.mjs` — Bot selector, `bots:["p2"]` POST, bot seat excluded from `/join`, autonomous `BotController` turn after human roll.
- `node ui-tests/monopoly.e2e.mjs` — 40-space board, online 2P + spectator, Roll/Buy, `PropertyManager` build guard + mortgage/unmortgage, `TradeManager`/`TradeNotification`, `Restart` modal, shared HUD modals/chat.
- `node ui-tests/catan.e2e.mjs` — 19-hex SVG + coastal ports, 2-round initial placement + invalid-road rejection, `MAIN_TURN` roll/end-turn guard, `CatanTradeManager`, `CatanDevCardManager`, bot round, spectator, shared HUD modals/chat.
- `node ui-tests/scotland-yard.e2e.mjs` — 199-node SVG + zoom/reset, Mr. X hidden location masking vs Turn 3 reveal, invalid node toast, Double Move, detective bots, hot-seat Mr. X privacy curtain, shared HUD/chat.
- `node ui-tests/night-of-the-ninja.e2e.mjs` — 4-player (1 human + 3 bots) full match to 10+ Honor Game Over, phase stepper, draft guard, `Hide/Show House`, Play Again rematch, spectator masking, 4-human hot-seat handoff + `Lock Hand`, shared HUD modals/chat.
- `node ui-tests/cluedo.e2e.mjs` — 24x24 mansion grid, `CluedoNotepad` interactive cycle, Red Bonus/Suggest/Disprove, wrong-accusation elimination + bot Case File solve + Play Again, 2P hot-seat curtain, spectator masking, shared HUD modals/chat.
- `node ui-tests/ticket-to-ride.e2e.mjs` — 100-route SVG, initial/mid-game ticket guards, 2nd-draw Locomotive restriction, route claiming, full match to Final Standings + Play Again, 2P hot-seat curtain, spectator masking, shared HUD modals/chat.
- `node ui-tests/splendor.e2e.mjs` — 12-card market + Nobles + Bank, `Take Gems` guard, blind reserve + spectator masking, 10-token discard prompt, full match to >=15 VP Winner + Play Again, 2P hot-seat curtain, shared HUD modals/chat.

## Authoring Conventions

1. Verify ports `:5173` and `:3000` are listening (`Test-NetConnection`).
2. Launch Chrome headless with `--no-sandbox` and `--disable-setuid-sandbox`, and attach `console` (`error`), `pageerror`, `requestfailed`, and `response` (`status >= 400`) failure collectors; assert zero unexpected errors at exit.
3. Practical DOM notes:
   - Room navigation is React state (`App.tsx`), not URL routing; read UUIDs from `document.body.innerText.match(/Room:\s*([0-9a-f-]{36})/)`.
   - Find buttons by text via `page.$$eval('button', (btns, t) => btns.find(b => b.textContent.trim().includes(t))?.click(), text)` (not Playwright `:has-text`).
   - Normalize CSS-uppercased headings (e.g. `P1'S TURN`) before string assertions.
   - Monopoly starts in `LOBBY` and enters `IN_PROGRESS` on the human's first valid action, so roll once before waiting for bot turns.
