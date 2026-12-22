# Web Client UI Patterns & Best Practices

> **Mandatory Skill:** Always load [boardgame-web-client](../../.agents/skills/boardgame-web-client/SKILL.md) before making any changes here (or anywhere in the project) to enforce architecture, TypeScript strictness, SVG/zoom-pan isolation, QA checks, and companion-skill routing.

* **Room Shell / Presentational Board Split:** Room containers (`GameRoom.tsx`, `CatanRoom.tsx`, `ScotlandYardRoom.tsx`, `NightOfTheNinjaRoom.tsx`, `CluedoRoom.tsx`, `TicketToRideRoom.tsx`, `SplendorRoom.tsx`) own WebSocket sync, `RoomChat`, `TurnTimer`, `RoomInvite`, `useToasts`, `SoundEngine`, and `RESTART_GAME` rematches. Presentational boards (`MonopolyBoard`, `CatanBoard`, `ScotlandYardBoard`, `NightOfTheNinjaBoard`, `CluedoBoard`, `TicketToRideBoard`, `SplendorBoard`) are memoized (`React.memo`, `StaticGraph`, batched `ResizeObserver` sweeps) and accept HUD controls via `children` (e.g., Monopoly's center HUD) or props.
* **Session & Lobby Resilience:** `App.tsx` lazy-loads room chunks and persists active room credentials in `sessionStorage` (`bgs_active_session`) until `Leave` (deep links `?join=`/`?watch=` take precedence). `Lobby.tsx` pauses `GET /rooms` polling while `document.visibilityState === 'hidden'` and surfaces errors via inline dismissible `role="alert"` banners instead of `window.alert()`.

## Monopoly Board Rendering
* **Space Color Bars:** Properties use solid color bars; special spaces (Chance, Community Chest, Income/Luxury Tax) use multi-colored gradient bars; corner cells (`GO`, `Jail`, `Free Parking`, `Go to Jail`) have no bars.
* **Token Placement:** On spaces with color bars, tokens align parallel to the inner edge of the bar via shared `spaceCoords` measurements in `MonopolyBoard` to preserve text readability; corner cells keep tokens centered.
