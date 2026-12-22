---
name: start-servers
description: >-
  Use this skill when the user asks to start the servers, boot the app, or run the backend and frontend dev servers to run the program.
---

# Start Servers

This skill guides you through starting the `@packages/server` backend and `web-client` frontend dev servers cleanly so the application can run locally.

> If servers are already running and need to be recycled, run `npm run restart:servers` instead.

## Prerequisites

- **Dependencies installed:** Ensure `npm install` has been run at the repository root.
- **Optional Redis persistence:** By default, the server falls back to an in-memory `Map`. To enable Redis persistence/PubSub locally:
  ```powershell
  docker run -d --name redis -p 6379:6379 redis:alpine
  ```
  and set `REDIS_URL=redis://127.0.0.1:6379` before starting the backend.

## Steps

1. **Check for already-running servers** before spawning duplicates:
   - Call `manage_task` with `Action: "list"` to inspect active background tasks.
   - Check if ports `3000` or `5173` are already listening:
     ```powershell
     Get-NetTCPConnection -LocalPort 3000,5173 -State Listen -ErrorAction SilentlyContinue
     ```
   - If a server is already running and healthy, reuse it; if it is stale or wedged, run `npm run restart:servers` (or `node scripts/restart-servers.mjs`).

2. **Choose sandbox mode based on who needs access:**
   - On Windows, if the **user** plans to open `http://localhost:5173` in their own browser, start the daemon commands with `BypassSandbox: true` (servers started inside the sandbox are only reachable from the command that started them).
   - Otherwise (for isolated checks within the same command), keep `BypassSandbox: false`.

3. **Start the Backend Server (`@packages/server` -> `:3000`):**
   - Call `run_command`:
     - `CommandLine`: `npm run dev --workspace @packages/server`
     - `IsDaemon`: `true`
     - `WaitMsBeforeAsync`: `500`
     - `toolSummary`: `Start backend server`
   - Runs `tsx watch src/server.ts` on `http://localhost:3000` (WS on `ws://localhost:3000`).

4. **Start the Web Client (`web-client` -> `:5173`):**
   - Call `run_command`:
     - `CommandLine`: `npm run dev --workspace web-client`
     - `IsDaemon`: `true`
     - `WaitMsBeforeAsync`: `500`
     - `toolSummary`: `Start web client dev server`
   - Runs `vite` on `http://localhost:5173`.

5. **Verify both servers are up:**
   - Inspect daemon logs via `manage_task` (`Action: "status"`) to confirm Fastify is listening on `:3000` and Vite is ready on `:5173`.
   - When running outside the sandbox (`BypassSandbox: true`), you can also verify HTTP readiness directly:
     ```powershell
     Invoke-WebRequest -UseBasicParsing http://127.0.0.1:3000/rooms | Select-Object -ExpandProperty StatusCode
     Invoke-WebRequest -UseBasicParsing http://localhost:5173 | Select-Object -ExpandProperty StatusCode
     ```

6. **Report to the user** with the live URLs (`http://localhost:5173` for the web client and `http://localhost:3000` for the API/WebSocket server).
