# Web Client UI Patterns & Best Practices

> Load [boardgame-web-client](../../.agents/skills/boardgame-web-client/SKILL.md) before editing here (companion routing, state boundaries, SVG/zoom-pan performance, E2E conventions, troubleshooting). For implemented client components and widgets, see [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md#6-web-client-packagesweb-client).

- **Room Shell / Presentational Board Split:** Room containers (`*Room.tsx`) own WebSocket sync, chat/timer/invite/toast/SFX widgets, and `RESTART_GAME` rematches. Presentational boards (`*Board.tsx`) are memoized (`React.memo`, `StaticGraph`, batched `ResizeObserver` sweeps) and accept HUD controls via `children` (e.g., Monopoly's center HUD) or props.
- **Session & Lobby Resilience:** Keep `App.tsx` room chunks lazy-loaded with `bgs_active_session` persistence until `Leave` (deep links `?join=`/`?watch=` win). Pause `Lobby.tsx` `GET /rooms` polling while `document.visibilityState === 'hidden'` and show inline dismissible `role="alert"` banners instead of `window.alert()`.

## Monopoly Board Rendering
- **Space Color Bars:** Properties use solid color bars; special spaces (Chance, Community Chest, Income/Luxury Tax) use multi-colored gradient bars; corner cells (`GO`, `Jail`, `Free Parking`, `Go to Jail`) have no bars.
- **Token Placement:** On spaces with color bars, tokens align parallel to the inner edge of the bar via shared `spaceCoords` measurements in `MonopolyBoard` to preserve text readability; corner cells keep tokens centered.
