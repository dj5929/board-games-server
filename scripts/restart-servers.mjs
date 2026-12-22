/**
 * Restart dev servers command: terminates any processes listening on ports
 * 3000 (@packages/server) and 5173 (web-client), then spawns fresh detached
 * dev servers and waits until both respond over HTTP.
 *
 * Usage:
 *   npm run restart:servers
 *   node scripts/restart-servers.mjs [--kill-only]
 */
import { execSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORTS = [3000, 5173];
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getListeningPids(ports) {
  const pids = new Set();
  if (process.platform === 'win32') {
    const portList = ports.join(',');
    try {
      const out = execSync(
        `powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort ${portList} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess"`,
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      );
      for (const line of out.split(/\r?\n/)) {
        const pid = Number.parseInt(line.trim(), 10);
        if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
          pids.add(pid);
        }
      }
    } catch {
      // No listening sockets found
    }
    return [...pids];
  }

  for (const port of ports) {
    try {
      const out = execSync(`lsof -ti :${port}`, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      for (const line of out.split(/\r?\n/)) {
        const pid = Number.parseInt(line.trim(), 10);
        if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
          pids.add(pid);
        }
      }
    } catch {
      // No listening sockets on this port
    }
  }
  return [...pids];
}

function killPidTree(pid) {
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch {
    // Process may have already exited
  }
}

async function stopExistingServers() {
  const pids = getListeningPids(PORTS);
  if (pids.length === 0) {
    console.log('No existing servers found on ports 3000 or 5173.');
    return;
  }
  console.log(`Stopping processes on ports 3000/5173 (PIDs: ${pids.join(', ')})...`);
  for (const pid of pids) {
    killPidTree(pid);
  }
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && getListeningPids(PORTS).length > 0) {
    await sleep(150);
  }
}

async function waitForUrl(url, label, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still starting
    }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

function spawnDetached(args, cwd) {
  const child = spawn(process.execPath, args, {
    cwd,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  return child;
}

async function main() {
  const killOnly = process.argv.includes('--kill-only');
  await stopExistingServers();

  if (killOnly) {
    console.log('Stopped existing servers (--kill-only).');
    return;
  }

  const tsxCli = path.join(ROOT_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const viteCli = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');

  const serverChild = spawnDetached(
    [tsxCli, 'watch', 'src/server.ts'],
    path.join(ROOT_DIR, 'packages', 'server')
  );
  const clientChild = spawnDetached(
    [viteCli, '--port', '5173'],
    path.join(ROOT_DIR, 'packages', 'web-client')
  );

  try {
    await Promise.all([
      waitForUrl('http://127.0.0.1:3000/rooms', '@packages/server'),
      waitForUrl('http://localhost:5173', 'web-client'),
    ]);
  } catch (err) {
    if (serverChild.pid) killPidTree(serverChild.pid);
    if (clientChild.pid) killPidTree(clientChild.pid);
    throw err;
  }

  console.log(
    `Restarted servers:\n` +
      `  Backend  (PID ${serverChild.pid ?? 'unknown'}): http://localhost:3000\n` +
      `  Frontend (PID ${clientChild.pid ?? 'unknown'}): http://localhost:5173`
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
