# Coding Style Guide

Maps repository coding conventions directly to the companion skills in `.agents/skills/` and summarizes the actionable details from each. Always read the linked skill's full reference when working deeply in that area.

## Skill Mapping

| Area / Concern | Authoritative Skill(s) |
| --- | --- |
| **Repo-wide TS, web-client boundaries, SVG/zoom-pan, workarounds** | [boardgame-web-client](../skills/boardgame-web-client/SKILL.md) · [packages/web-client/AGENTS.md](../../packages/web-client/AGENTS.md) |
| **React 19 hooks, re-renders, Vite 8 bundle splits, JS perf** | [vercel-react-best-practices](../skills/vercel-react-best-practices/SKILL.md) |
| **Tailwind CSS v4, `@theme` tokens, component variants** | [tailwind-design-system](../skills/tailwind-design-system/SKILL.md) ([details](../skills/tailwind-design-system/references/details.md)) |
| **Visual hierarchy, UX, accessibility, responsive polish** | [impeccable](../skills/impeccable/SKILL.md) ([craft-floor](../skills/impeccable/reference/craft-floor.md)) |
| **Unit/component/type tests, mocking, coverage** | [vitest](../skills/vitest/SKILL.md) · [testing.md](./testing.md) |
| **Engine purity, immutability, RNG** | [architecture.md](./architecture.md) |
| **Game rulesets, state shapes & hidden-info projections** | [monopoly](../skills/monopoly-engine/SKILL.md) · [catan](../skills/catan-engine/SKILL.md) · [scotland-yard](../skills/scotland-yard-engine/SKILL.md) · [night-of-the-ninja](../skills/night-of-the-ninja-engine/SKILL.md) · [cluedo](../skills/cluedo-engine/SKILL.md) · [ticket-to-ride](../skills/ticket-to-ride-engine/SKILL.md) · [splendor](../skills/splendor-engine/SKILL.md) |

---

## 1. Core TypeScript Style (All Packages)

- **Functional Style:** Prefer functional programming paradigms over heavy OOP class hierarchies.
- **Interfaces:** Export TypeScript interfaces with an `I` prefix (e.g., `IGameEngine`, `IPlayer`).
- **Discriminated Unions & Exhaustiveness:** Use explicitly discriminated unions for Actions and Events (e.g., `type PlayerAction = { type: 'ROLL_DICE' } | { type: 'BUY_PROPERTY'; propertyId: PropertyId }`), with a `never` fallback in `switch` statements so all variants are exhaustively handled.
- **No `any`:** Avoid `any` under any circumstances. If unknown, use `unknown` and validate with Zod.
- **Branded Types:** Use branded types (e.g., `PlayerId`, `PropertyId`) instead of raw `string` for unique identifiers to prevent accidental ID mixing.
- **Result Pattern:** Return a `Result` union (`{ success: true, data: T } | { success: false, error: E }`) instead of silently ignoring invalid actions or throwing exceptions.
- **Immutability:** Use `readonly` for arrays and objects to enforce compile-time immutability. Prefer immutable helpers such as `toSorted()` (`js-tosorted-immutable`) over in-place mutation.
- **Strict TSConfig:**
  - Root `tsconfig.json` (engines, `@packages/ai`, `@packages/server`): `strict: true`, `noUncheckedIndexedAccess: true` (always guard indexed array and `Record` lookups, e.g., `boardSpaces[index]?.ownerId`), and `exactOptionalPropertyTypes: true` (omit optional props or conditionally spread `...(prop !== undefined ? { prop } : {})` rather than passing `undefined`).
  - `packages/web-client/tsconfig.app.json` (`typescript@~6.0.3`): `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`, `verbatimModuleSyntax: true` (use `import type` for type-only imports), `erasableSyntaxOnly: true` (avoid runtime TS-only syntax like `enum` or constructor parameter properties), `noUnusedLocals`, `noUnusedParameters`, and `noFallthroughCasesInSwitch`.

---

## 2. React 19, Vite 8 & JS Performance (`vercel-react-best-practices` + `boardgame-web-client`)

- **Async & Waterfalls (`async-`):** Check cheap sync conditions before `await` (`async-cheap-condition-before-await`), move `await` into branches where used (`async-defer-await`), and run independent work with `Promise.all()` (`async-parallel`).
- **Bundle Size (`bundle-`):** Avoid barrel-import bloat in Vite manual chunks (`vendor-react`, `vendor-zoom`) by importing directly (`bundle-barrel-imports`), keep import paths statically analyzable (`bundle-analyzable-paths`), and lazy-load heavy rooms/features (`bundle-dynamic-imports`, `bundle-conditional`).
- **Re-renders (`rerender-`):**
  - Extract expensive UI/boards into `React.memo` components (`rerender-memo`) and hoist default non-primitive props (`rerender-memo-with-default-value`).
  - Derive state during render rather than inside `useEffect` (`rerender-derived-state-no-effect`); put interaction logic in event handlers (`rerender-move-effect-to-event`); split hooks with independent deps (`rerender-split-combined-hooks`); use primitive deps (`rerender-dependencies`).
  - Use functional `setState` for stable callbacks (`rerender-functional-setstate`), lazy `useState(() => ...)` initializers (`rerender-lazy-state-init`), refs for transient high-frequency values (`rerender-use-ref-transient-values`), and `startTransition` / `useDeferredValue` for non-urgent updates.
  - Never define components inline inside another component (`rerender-no-inline-components`), and don't subscribe to state used only inside callbacks (`rerender-defer-reads`).
- **Rendering (`rendering-`):** Use ternary (`? ... : null`) instead of `&&` for conditionals (`rendering-conditional-render`), hoist static JSX outside components (`rendering-hoist-jsx`), animate a wrapper `div` rather than an SVG element directly (`rendering-animate-svg-wrapper`), reduce SVG coordinate precision (`rendering-svg-precision`), and use `content-visibility` for long lists (`rendering-content-visibility`).
- **JS Hot Paths (`js-`):** Use `Map`/`Set` for O(1) lookups (`js-set-map-lookups`, `js-index-maps`), combine chained `.filter`/`.map` passes or use `flatMap` (`js-combine-iterations`, `js-flatmap-filter`), check array length before expensive checks (`js-length-check-first`), return early (`js-early-exit`), hoist `RegExp` outside loops (`js-hoist-regexp`), use loops instead of `sort` for min/max (`js-min-max-loop`), and cache storage/function lookups (`js-cache-storage`, `js-cache-function-results`).
- **Client & Advanced (`client-`, `advanced-`):** Deduplicate global listeners (`client-event-listeners`), use passive scroll listeners (`client-passive-event-listeners`), version/minimize `sessionStorage`/`localStorage` payloads (`client-localstorage-schema`), and keep handlers/latest callbacks stable via refs when needed (`advanced-event-handler-refs`, `advanced-use-latest`).
- **Web Client Boundaries & Strict Mode (`boardgame-web-client`):**
  - Zero game logic in `packages/web-client`; import shared contracts/schemas/`GAME_CONFIGS` only from `@packages/engine-core` or `@packages/*-engine`.
  - Isolate `TransformWrapper`/`TransformComponent` (`react-zoom-pan-pinch`) from HUD overlays; separate memoized static SVG geometry from dynamic tokens/highlights; keep graph coord maps static outside render; prefer CSS Grid/Flex over heavy SVG nodes for grid/card boards.
  - Guard `useEffect` WebSocket hooks against React Strict Mode double-mount with an `isActive` flag so cleanup ignores stale events.

---

## 3. Tailwind CSS v4 & Design Tokens (`tailwind-design-system`)

- **CSS-First Configuration:** Use `@import "tailwindcss";` (with `@tailwindcss/postcss` in `postcss.config.js`), `@theme` CSS tokens (prefer `OKLCH`), `@custom-variant dark (&:where(.dark, .dark *));`, and CSS `@keyframes` inside `@theme` (+ `@starting-style` for entry animations). Do **not** introduce legacy `tailwind.config.js`/`tailwind.config.ts`, v3 `@tailwind base/components/utilities` directives, or `tailwindcss-animate`.
- **Token Hierarchy:** `Brand Tokens (abstract) -> Semantic Tokens (purpose) -> Component Tokens (specific)` (e.g., `oklch(...) -> --color-primary -> bg-primary`).
- **Component Style Ordering:** `Base styles -> Variants -> Sizes -> States -> Overrides`.

---

## 4. UI Craft, UX & Visual Polish (`impeccable`)

- **Before Any UI Edit:** Read [reference/craft-floor.md](../skills/impeccable/reference/craft-floor.md) (skip for planning-only work).
- **Scale Ambition to Surface Mode:** Rooms, lobby, and HUD follow `Operate` (scannability, consistency, precision, restraint); immersive game boards lean `Experience` (the board leads, chrome recedes); rulebooks/docs follow `Read` (comprehension first); marketing/landing views follow `Persuade`.
- **Core Craft Rules:** Honor pinned aesthetics/briefs; preserve incumbent identity, behavior, and copy during refinement (ask before replacing factual copy); verify rendered pages at shipped sizes across viewports; batch fixes. Use the matching playbook (`audit`, `polish`, `layout`, `typeset`, `colorize`, `harden`, `adapt`, `optimize`, `clarify`, etc.) from [impeccable/SKILL.md](../skills/impeccable/SKILL.md).

---

## 5. Testing Style (`vitest` + `testing.md`)

- **Workspace Setup & Version Alignment:** See [testing.md §1](./testing.md#1-vitest-workspace--version-alignment-vitest) (`vitest@^4.1.11`, `projects: ['packages/*']`, `jsdom` + `@testing-library/jest-dom`).
- **APIs & Patterns:** Group tests cleanly with `describe`/`it` and hooks (`beforeEach`/`afterEach`), use `vi` helpers for mocks/spies/fake timers (preserving `process.hrtime` where needed), use accessible `@testing-library/react` + `@testing-library/user-event` queries in `web-client` tests, and use `expectTypeOf`/`assertType` for type-level tests (`advanced-type-testing`).
- **Deterministic & Honest Assertions:** Follow [testing.md §2](./testing.md#2-project-wide-testing--qa-rules) — seeded RNG, no brittle timing thresholds, capture newly discovered bugs as failing tests in `qa-known-defects.test.ts` (never `.skip`, `.todo`, `test.fails`, or weakened assertions).
