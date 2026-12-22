---
name: troubleshooting
description: Known Bugs & Workarounds. Use this skill when you encounter strange errors or want to see past bugfixes.
---
# Known Bugs & Troubleshooting History

* **React Strict Mode WebSockets:** In dev mode, React Strict Mode mounts components twice, causing room WebSocket `useEffect` hooks to connect, close, and reconnect. The first close can trigger `ws.onclose` error state and tear down the UI. **Fix:** Track an `isActive` boolean flag inside `useEffect` and ignore events after cleanup.
* **Fastify CORS Compatibility:** Vite (`:5173`) and Fastify (`:3000`) run on separate origins in dev. Fastify 5 requires `@fastify/cors` (`^11.3.0`) configured with `CORS_ORIGIN`. (Historical note: older Fastify v4 setups required `@fastify/cors@8`.)
* **Tailwind CSS v4 Vite Integration:** Tailwind v4 uses `@tailwindcss/postcss` in `postcss.config.js` and `@import "tailwindcss";` in `index.css` instead of v3 `@tailwind` directives.
* **Orphaned `EADDRINUSE` Processes:** Crashed Fastify dev processes can leave a Node process holding port `3000`. **Fix:** Inspect and kill with PowerShell `Get-NetTCPConnection -LocalPort 3000` / `Stop-Process`.
* **Stale Compiled `.js` Artifacts in Engine/Test Folders:** Running `tsc` without `noEmit` or leaving `.js` files inside `packages/*/{src,test,__tests__}` causes Vitest to execute stale JS alongside `.ts`. Clean generated artifacts and verify `.gitignore` excludes them.
