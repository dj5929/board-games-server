#!/usr/bin/env node
/**
 * Isolated QA mutation-testing harness.
 *
 * This script is test tooling only. It temporarily mutates hand-picked
 * production source files (one at a time), runs a targeted subset of the
 * passing test suite, and restores the exact original file bytes in a
 * `finally` block (plus SIGINT/SIGTERM handlers). It refuses to mutate files
 * that already carry uncommitted user changes and verifies SHA-256 hashes and
 * `git status` before/after to prove production integrity.
 *
 * Usage: node scripts/qa-mutation.mjs
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';

/** Targeted mutants: each `find` must occur exactly once in the target file. */
const MUTANTS = [
  {
    id: 'M01',
    label: 'isGameType accepts every string',
    file: 'packages/engine-core/src/gameConfig.ts',
    find: '  return Object.prototype.hasOwnProperty.call(GAME_CONFIGS, value);',
    replace: '  return value.length > 0;',
    tests: ['packages/engine-core/test/qa-core.test.ts'],
  },
  {
    id: 'M02',
    label: 'Catan minPlayers lowered 3 -> 2',
    file: 'packages/engine-core/src/gameConfig.ts',
    find: "    id: 'catan',\n    label: 'Catan',\n    minPlayers: 3,",
    replace: "    id: 'catan',\n    label: 'Catan',\n    minPlayers: 2,",
    tests: ['packages/engine-core/test/qa-core.test.ts'],
  },
  {
    id: 'M03',
    label: 'Monopoly maxPlayers lowered 8 -> 6',
    file: 'packages/engine-core/src/gameConfig.ts',
    find: "    id: 'monopoly',\n    label: 'Monopoly',\n    minPlayers: 2,\n    maxPlayers: 8",
    replace: "    id: 'monopoly',\n    label: 'Monopoly',\n    minPlayers: 2,\n    maxPlayers: 6",
    tests: ['packages/engine-core/test/qa-core.test.ts'],
  },
  {
    id: 'M04',
    label: 'Monopoly ROLL_DICE legality inverted',
    file: 'packages/monopoly-engine/src/MonopolyEngine.ts',
    find: "    if (action.type === 'ROLL_DICE') return !currentPlayer.hasRolled;",
    replace: "    if (action.type === 'ROLL_DICE') return currentPlayer.hasRolled;",
    tests: ['packages/monopoly-engine/test/qa-invariants.test.ts'],
  },
  {
    id: 'M05',
    label: 'Monopoly END_TURN allowed before rolling',
    file: 'packages/monopoly-engine/src/MonopolyEngine.ts',
    find: "    if (action.type === 'END_TURN') return currentPlayer.hasRolled;",
    replace: "    if (action.type === 'END_TURN') return true;",
    tests: ['packages/monopoly-engine/test/qa-invariants.test.ts'],
  },
  {
    id: 'M06',
    label: 'Catan projection leaks ordered devCardDeck',
    file: 'packages/catan-engine/src/CatanEngine.ts',
    find: "      devCardDeck: Array.from({ length: currentState.devCardDeck.length }, () => 'HIDDEN' as DevCardType),",
    replace: '      devCardDeck: [...currentState.devCardDeck],',
    tests: ['packages/catan-engine/__tests__/qa-invariants.test.ts'],
  },
  {
    id: 'M07',
    label: 'Catan projection leaks opponents developmentCards',
    file: 'packages/catan-engine/src/CatanEngine.ts',
    find: "          : { ...p, developmentCards: p.developmentCards.map(() => ({ id: 'HIDDEN', type: 'KNIGHT' as DevCardType, boughtThisTurn: false })) }",
    replace: '          : { ...p, developmentCards: p.developmentCards }',
    tests: ['packages/catan-engine/__tests__/qa-invariants.test.ts'],
  },
  {
    id: 'M08',
    label: 'Scotland Yard projection leaks Mr. X position',
    file: 'packages/scotland-yard-engine/src/ScotlandYardEngine.ts',
    find: "        p.role === 'MR_X' ? { ...p, position: 0 } : p",
    replace: '        p',
    tests: ['packages/scotland-yard-engine/__tests__/qa-invariants.test.ts'],
  },
  {
    id: 'M09',
    label: 'Scotland Yard trapped Mr. X win check disabled',
    file: 'packages/scotland-yard-engine/src/ScotlandYardEngine.ts',
    find: "\n        if (nextPlayerIndex === 0 && !_mrXHasValidMove(nextState)) {\n          nextState.status = 'FINISHED';",
    replace: "\n        if (false) {\n          nextState.status = 'FINISHED';",
    tests: ['packages/scotland-yard-engine/__tests__/qa-invariants.test.ts'],
  },
  {
    id: 'M10',
    label: 'Room removeConnection forgets disconnect timestamp',
    file: 'packages/server/src/Room.ts',
    find: '    this.disconnectedAt.set(playerId, Date.now());',
    replace: '    void playerId;',
    tests: ['packages/server/test/qa-rooms.test.ts'],
  },
  {
    id: 'M11',
    label: 'Chat history cap reduced 50 -> 40',
    file: 'packages/server/src/Room.ts',
    find: 'export const MAX_CHAT_HISTORY = 50;',
    replace: 'export const MAX_CHAT_HISTORY = 40;',
    tests: ['packages/server/test/qa-rooms.test.ts', 'packages/server/test/qa-http-ws.test.ts'],
  },
  {
    id: 'M12',
    label: 'Chat length validation drops MAX_CHAT_LENGTH check',
    file: 'packages/server/src/Room.ts',
    find: '  if (trimmed.length === 0 || trimmed.length > MAX_CHAT_LENGTH) return null;',
    replace: '  if (trimmed.length === 0) return null;',
    tests: ['packages/server/test/qa-rooms.test.ts'],
  },
  {
    id: 'M13',
    label: 'Spectator state uses raw unprojected state',
    file: 'packages/server/src/Room.ts',
    find: '    const spectatorState = this.engine.getStateForPlayer!(this.state, playerId(SPECTATOR_PLAYER_ID));',
    replace: '    const spectatorState = this.state;',
    tests: ['packages/server/test/qa-rooms.test.ts', 'packages/server/test/qa-http-ws.test.ts'],
  },
  {
    id: 'M14',
    label: 'RoomManager MAX_ROOMS lowered 10000 -> 5000',
    file: 'packages/server/src/RoomManager.ts',
    find: 'const MAX_ROOMS = 10000;',
    replace: 'const MAX_ROOMS = 5000;',
    tests: ['packages/server/test/qa-stress.test.ts'],
  },
  {
    id: 'M15',
    label: 'RoomManager resolveRoom ignores invite codes',
    file: 'packages/server/src/RoomManager.ts',
    find: '    return this.getRoom(idOrCode) ?? this.getRoomByCode(idOrCode);',
    replace: '    return this.getRoom(idOrCode);',
    tests: ['packages/server/test/qa-rooms.test.ts'],
  },
  {
    id: 'M16',
    label: 'Room directory includes private rooms',
    file: 'packages/server/src/RoomManager.ts',
    find: '      if (!room.isPublic) continue;',
    replace: '      if (false) continue;',
    tests: ['packages/server/test/qa-rooms.test.ts'],
  },
  {
    id: 'M17',
    label: 'POST /rooms accepts playerCount above maxPlayers',
    file: 'packages/server/src/server.ts',
    find: '        playerCount < config.minPlayers || playerCount > config.maxPlayers) {',
    replace: '        playerCount < config.minPlayers) {',
    tests: ['packages/server/test/qa-http-ws.test.ts'],
  },
  {
    id: 'M18',
    label: 'idSchema stops rejecting whitespace/blank and overlong IDs',
    file: 'packages/server/src/schemas.ts',
    find: "const idSchema = z.string().min(1).max(64).refine(s => s.trim().length > 0, 'ID must not be blank');",
    replace: 'const idSchema = z.string().min(1);',
    tests: ['packages/server/test/qa-schemas.test.ts'],
  },
  {
    id: 'M19',
    label: 'nonnegativeInt accepts negative integers',
    file: 'packages/server/src/schemas.ts',
    find: 'const nonnegativeInt = z.number().int().nonnegative();',
    replace: 'const nonnegativeInt = z.number().int();',
    tests: ['packages/server/test/qa-schemas.test.ts'],
  },
  {
    id: 'M20',
    label: 'redisReplacer loses Infinity tag',
    file: 'packages/server/src/RedisStore.ts',
    find: '    if (value === Infinity) return INFINITY_TAG;',
    replace: "    if (value === Infinity) return 'Infinity';",
    tests: ['packages/server/test/qa-redis.test.ts'],
  },
  {
    id: 'M21',
    label: 'redisReviver maps NaN tag to 0',
    file: 'packages/server/src/RedisStore.ts',
    find: '    if (value === NAN_TAG) return NaN;',
    replace: '    if (value === NAN_TAG) return 0;',
    tests: ['packages/server/test/qa-redis.test.ts'],
  },
  {
    id: 'M22',
    label: 'BotController tick interval clamp lowered 10 -> 1',
    file: 'packages/server/src/BotController.ts',
    find: '    this.tickIntervalMs = Number.isFinite(interval) && interval > 0 ? Math.max(10, interval) : 1000;',
    replace: '    this.tickIntervalMs = Number.isFinite(interval) && interval > 0 ? Math.max(1, interval) : 1000;',
    tests: ['packages/ai/test/qa-ai.test.ts'],
  },
  {
    id: 'M23',
    label: 'BotController ignores Catan discard blockers',
    file: 'packages/server/src/BotController.ts',
    find: "    if (state.turnPhase === 'DISCARD_PHASE' && state.pendingDiscards) {",
    replace: '    if (false) {',
    tests: ['packages/ai/test/qa-ai.test.ts', 'packages/server/test/BotController.test.ts'],
  },
  {
    id: 'M24',
    label: 'Catan bot never buys development cards',
    file: 'packages/ai/src/CatanBot.ts',
    find: '        this.pushIf(outcome, this.buyDevCard(state, player));',
    replace: '        void this.buyDevCard;',
    tests: ['packages/ai/test/qa-ai.test.ts'],
  },
];

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

function git(args) {
  const res = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  if (res.error) throw res.error;
  return res.stdout ?? '';
}

function isGitDirtyFor(file) {
  // Untracked or modified relative to HEAD is treated as user-owned and off-limits.
  const rel = file.replace(/\\/g, '/');
  const status = git(['status', '--porcelain', '--', rel]).trim();
  return status.length > 0;
}

function applyMutation(content, find, replace) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const f = find.replace(/\r?\n/g, eol);
  const r = replace.replace(/\r?\n/g, eol);
  const first = content.indexOf(f);
  if (first === -1) throw new Error('find snippet not found');
  if (content.indexOf(f, first + 1) !== -1) throw new Error('find snippet matched more than once');
  return content.slice(0, first) + r + content.slice(first + f.length);
}

function runVitest(tests) {
  const res = spawnSync(NPX, ['vitest', 'run', ...tests], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 240_000,
    shell: process.platform === 'win32',
  });
  const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
  const summary = output
    .split(/\r?\n/)
    .filter((line) => /Test Files|Tests\s+\d|FAIL\s|AssertionError|Error:/.test(line))
    .slice(0, 6);
  return { status: res.status, signal: res.signal, summary };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 1. Integrity pre-checks.
const targets = new Map(); // file -> { buffer, hash, eol }
for (const m of MUTANTS) {
  if (targets.has(m.file)) continue;
  if (isGitDirtyFor(m.file)) {
    throw new Error(`Refusing to mutate uncommitted user file: ${m.file}`);
  }
  const abs = path.join(ROOT, m.file);
  const buffer = fs.readFileSync(abs);
  targets.set(m.file, { buffer, hash: sha256(buffer) });
}
const gitStatusBefore = git(['status', '--porcelain']);

let activeFile = null;
let activeOriginal = null;
function restoreActive() {
  if (!activeFile || !activeOriginal) return;
  try {
    fs.writeFileSync(path.join(ROOT, activeFile), activeOriginal);
  } finally {
    activeFile = null;
    activeOriginal = null;
  }
}
const emergencyRestore = () => {
  restoreActive();
  process.exit(130);
};
process.on('SIGINT', emergencyRestore);
process.on('SIGTERM', emergencyRestore);

const results = [];
let aborted = false;
try {
  for (const m of MUTANTS) {
    const abs = path.join(ROOT, m.file);
    const original = targets.get(m.file);
    if (!original) throw new Error(`No backup for ${m.file}`);
    const currentHash = sha256(fs.readFileSync(abs));
    if (currentHash !== original.hash) {
      throw new Error(`Pre-mutation hash mismatch for ${m.file}; refusing to continue`);
    }

    const text = original.buffer.toString('utf8');
    let mutated;
    try {
      mutated = applyMutation(text, m.find, m.replace);
    } catch (err) {
      results.push({ ...m, status: 'invalid-mutant', error: err instanceof Error ? err.message : String(err) });
      console.error(`[${m.id}] INVALID MUTANT (${m.label}): ${err instanceof Error ? err.message : err}`);
      continue;
    }

    activeFile = m.file;
    activeOriginal = original.buffer;
    let run;
    try {
      fs.writeFileSync(abs, mutated, 'utf8');
      const start = Date.now();
      run = runVitest(m.tests);
      if (run.status === 0) {
        // Re-run once to rule out a flaky green before declaring a survivor.
        run = { ...runVitest(m.tests), retried: true };
      }
      run.durationMs = Date.now() - start;
    } finally {
      restoreActive();
    }

    const restoredHash = sha256(fs.readFileSync(abs));
    if (restoredHash !== original.hash) {
      throw new Error(`RESTORE FAILED for ${m.file}! Expected ${original.hash}, got ${restoredHash}`);
    }

    const killed = run.status !== 0 && run.status !== null;
    results.push({
      id: m.id,
      label: m.label,
      file: m.file,
      tests: m.tests,
      status: killed ? 'killed' : 'survived',
      exitCode: run.status,
      durationMs: run.durationMs,
      summary: run.summary,
    });
    console.log(
      `[${m.id}] ${killed ? 'KILLED  ' : 'SURVIVED'} (${run.durationMs}ms) ${m.label} :: ${m.file}`
    );
    if (run.status === null) {
      aborted = true;
      console.error(`  Test run timed out or failed to spawn (signal=${run.signal}).`);
    }
  }
} finally {
  restoreActive();
}

// 2. Integrity post-checks.
let integrityOk = true;
for (const [file, original] of targets) {
  const abs = path.join(ROOT, file);
  const nowHash = sha256(fs.readFileSync(abs));
  if (nowHash !== original.hash) {
    integrityOk = false;
    console.error(`INTEGRITY FAILURE: ${file} was not restored byte-for-byte`);
  }
}
const gitStatusAfter = git(['status', '--porcelain']);
if (gitStatusAfter !== gitStatusBefore) {
  integrityOk = false;
  console.error('INTEGRITY FAILURE: git status changed after mutation run');
}

const valid = results.filter((r) => r.status === 'killed' || r.status === 'survived');
const killed = valid.filter((r) => r.status === 'killed').length;
const survived = valid.filter((r) => r.status === 'survived').length;
const score = valid.length > 0 ? Number(((killed / valid.length) * 100).toFixed(1)) : 0;

const report = {
  generatedAt: new Date().toISOString(),
  tooling: 'scripts/qa-mutation.mjs (custom isolated harness; Stryker not installed)',
  scopedToPassingTestsOnly: true,
  targetedFiles: Array.from(targets.keys()),
  totalMutants: MUTANTS.length,
  validMutants: valid.length,
  invalidMutants: results.filter((r) => r.status === 'invalid-mutant').length,
  killed,
  survived,
  mutationScorePercent: score,
  integrityVerified: integrityOk,
  aborted,
  results,
};

const outDir = path.join(process.env.TEMP ?? process.env.TMP ?? '.', 'opencode');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'qa-mutation-results.json');
fs.writeFileSync(outFile, JSON.stringify(report, null, 2));

console.log('\n=== Mutation summary ===');
console.log(`valid=${valid.length} killed=${killed} survived=${survived} score=${score}% integrity=${integrityOk}`);
console.log(`report: ${outFile}`);
for (const r of results.filter((x) => x.status === 'survived')) {
  console.log(`SURVIVOR ${r.id}: ${r.label} (${r.file})`);
}
process.exitCode = integrityOk && !aborted ? 0 : 1;
