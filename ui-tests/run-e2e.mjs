/**
 * Self-contained E2E runner: starts `@packages/server` (:3000) and `web-client` (:5173),
 * waits until both respond, executes one or more `ui-tests/*.e2e.mjs` scripts
 * sequentially, and tears down both dev servers cleanly in `finally`.
 *
 * Usage:
 *   node ui-tests/run-e2e.mjs monopoly
 *   node ui-tests/run-e2e.mjs all
 */
import { spawn, execSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function killProcess(child) {
  if (!child || child.killed) return;
  try {
    child.stdout?.destroy();
    child.stderr?.destroy();
    child.kill('SIGTERM');
    if (process.platform === 'win32' && child.pid) {
      execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' });
    }
  } catch {
    // already exited
  }
}

async function waitForUrl(url, label, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // keep polling
    }
    await sleep(350);
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

function runSuite(scriptPath) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath], {
      stdio: 'inherit',
      env: process.env,
    });
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

async function resolveSuites(args) {
  if (args.length === 0 || args[0] === 'all') {
    const entries = await readdir('ui-tests');
    const ordered = [
      'rooms-browser.e2e.mjs',
      'ai-bots.e2e.mjs',
      'monopoly.e2e.mjs',
      'catan.e2e.mjs',
      'scotland-yard.e2e.mjs',
      'night-of-the-ninja.e2e.mjs',
      'cluedo.e2e.mjs',
      'ticket-to-ride.e2e.mjs',
      'splendor.e2e.mjs',
    ];
    const extras = entries.filter((f) => f.endsWith('.e2e.mjs') && !ordered.includes(f));
    return [...ordered.filter((f) => entries.includes(f)), ...extras].map((f) =>
      path.join('ui-tests', f)
    );
  }

  return args.map((arg) =>
    arg.endsWith('.mjs') ? arg : path.join('ui-tests', `${arg}.e2e.mjs`)
  );
}

async function main() {
  const suites = await resolveSuites(process.argv.slice(2));
  console.log(`Running E2E suites: ${suites.join(', ')}`);

  const tsxCli = path.resolve('node_modules/tsx/dist/cli.mjs');
  const viteCli = path.resolve('node_modules/vite/bin/vite.js');

  const server = spawn(process.execPath, [tsxCli, 'src/server.ts'], {
    cwd: path.resolve('packages/server'),
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const client = spawn(process.execPath, [viteCli, '--port', '5173'], {
    cwd: path.resolve('packages/web-client'),
    stdio: ['ignore', 'ignore', 'pipe'],
  });

  server.stderr?.on('data', (d) => process.stderr.write(`[server] ${d}`));
  client.stderr?.on('data', (d) => process.stderr.write(`[client] ${d}`));

  let exitCode = 0;
  try {
    await Promise.all([
      waitForUrl('http://127.0.0.1:3000/rooms', '@packages/server'),
      waitForUrl('http://localhost:5173', 'web-client'),
    ]);
    console.log('Both dev servers are up.\n');

    for (const suite of suites) {
      console.log(`\n==================== ${suite} ====================`);
      const code = await runSuite(suite);
      if (code !== 0) {
        exitCode = code;
        throw new Error(`Suite failed with exit code ${code}: ${suite}`);
      }
    }
    console.log('\nALL REQUESTED E2E SUITES PASSED!');
  } catch (err) {
    console.error(err.message);
    exitCode = exitCode || 1;
  } finally {
    killProcess(server);
    killProcess(client);
    process.exit(exitCode);
  }
}

main();
