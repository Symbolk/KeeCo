#!/usr/bin/env node
/**
 * Edge-cloud acceptance matrix runner (A05, design E / delivery §101).
 *
 * The 101 I/H/S/R/U items and the OS/architecture/mobile/restricted-device
 * platform cases are mapped by A01 (owner, dependency, implementing case,
 * evidence, unverified conditions) into one matrix file. This runner executes
 * that mapping in an isolated batch and records per-item evidence; it never
 * invents a mapping and never turns a missing/blocked item into a pass.
 *
 * Usage:
 *   node scripts/acceptance/edge-cloud-matrix.mjs --matrix <file> [--only I01,H04]
 *        [--root <dir>] [--json <out>] [--strict] [--dry-run] [--self-check]
 *        [--require-complete] [--log-dir <dir>]
 *
 * `--log-dir` writes each executed item's COMPLETE stdout/stderr to
 * `<dir>/<item id>.log`. The verdict `detail` stays the last 4,000 characters
 * (the summary a reader needs); the full log exists because a truncated tail
 * made named failures unrecoverable in T1259 — three failing tests in one
 * file could not be returned to their owner. Logs are evidence for the run,
 * written 0600, and never change a verdict.
 *
 * `--require-complete` refuses a matrix that does not cover the published 101
 * base items (I01–I19, H01–H28, R01–R24, S01–S26, U01–U04) plus the 25
 * published platform supplements (E-DRV…E-DEP, listed in
 * EXPECTED_SUPPLEMENTS), so a partial mapping can never be reported as the
 * full acceptance run. Extras never compensate for a gap in either set.
 *
 * Matrix file (JSON):
 *   {
 *     "version": 1,
 *     "items": [
 *       {
 *         "id": "I01",
 *         "title": "…",
 *         "owner": "A01",
 *         "kind": "test" | "scenario" | "manual" | "blocked",
 *         "command": ["node", "scripts/…"],      // test/scenario
 *         "timeoutMs": 300000,                   // optional
 *         "requires": ["postgres"],              // optional environment gates
 *         "blocker": "…"                         // required for kind=blocked
 *       }
 *     ]
 *   }
 *
 * Statuses: passed | failed | blocked | manual | invalid | planned (dry-run).
 * Exit codes: 0 = nothing failed (blocked/manual are reported, not passed);
 * 1 = at least one failure, at least one test item that only skipped its
 * assertions, or any blocked/manual item with --strict;
 * 2 = matrix unusable.
 *
 * Skip is never a pass: a `test` item whose vitest output reports skipped
 * tests is recorded `blocked` with the skipped count, even though the process
 * exited 0, and such a run exits 1 even without --strict. A suite that
 * silently skips its assertions proves nothing (S16 / A03's personal-store
 * suite is the case that forced this rule), and an environment-gated item is
 * already `blocked` by `requires` before it runs.
 *
 * The report is evidence for one run, not another completion ledger: the
 * authoritative status stays in the existing delivery/runtime ledgers.
 */

import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_MATRIX = '.local/edge-cloud-agents/acceptance-matrix.json';
const KINDS = ['test', 'scenario', 'manual', 'blocked'];
const STATUS_ORDER = ['passed', 'failed', 'blocked', 'manual', 'invalid', 'planned'];
/**
 * ANSI escapes in vitest's summary lines would hide the counts. Declared
 * before the module's top-level `await main()`: anything initialized below
 * that await is still in its TDZ while main() runs its synchronous prefix
 * (the `--self-check` path calls the skip parser before its first yield).
 */
// The control character is the point: SGR escapes are what this strip removes.
// eslint-disable-next-line no-control-regex -- ANSI SGR sequences are the target
const ANSI = /\u001b\[[0-9;]*m/gu;
/**
 * Published acceptance groups (delivery design §5): 19 I + 28 H + 24 R +
 * 26 S + 4 U = 101 items. The mapping is A01's; the counts are fixed here so
 * completeness is checkable without copying per-item text.
 */
const EXPECTED_GROUPS = { I: 19, H: 28, R: 24, S: 26, U: 4 };
/**
 * Published supplements appended to the base matrix (160 = 101 + 32 + 27).
 * They are part of the acceptance surface, so completeness checks them too;
 * a matrix that silently drops one is incomplete even if the base 101 remain.
 * Supplement ids are added here by their owner as the matrix publishes them —
 * eight (E-SESS, E-ADM, E-RES, E-MCAT, E-MREV, E-SADP, E-CVIEW, E-PKG) were
 * published after this list was first written and were not guarded until now,
 * and E-MBIND (A01 model target binding) / E-ICLAIM (A01 identity-claim read
 * route) / E-DEP (A02 device endpoint registration) / E-BRIDGE (A01 bridge
 * composition, real startPersonalLocal) / E-BILL (A01 delegation billing
 * bridge) / E-DIR (A01 host delegation directory) / E-HOSTID (A01 trusted
 * host identity composition) arrived with the current matrix, E-SELANE
 * (A01 A2 session execution lane) with the next, E-OCRED (A01 03b
 * outbound delegation credentials, two real hosts) with the one after it,
 * and E-OCRED-STORE (A02 durable enrollment store, SQLite-only v7) with the
 * current one.
 */
const EXPECTED_SUPPLEMENTS = [
  'E-DRV',
  'E-SEC',
  'E-IDH',
  'E-HID',
  'E-VER',
  'E-MIG',
  'E-CLA',
  'E-DUR',
  'E-CAP',
  'E-HGOV',
  'E-CEIL',
  'E-DVIEW',
  'E-MDRV',
  'E-DHOST',
  'E-SESS',
  'E-ADM',
  'E-RES',
  'E-MCAT',
  'E-MREV',
  'E-SADP',
  'E-CVIEW',
  'E-PKG',
  'E-MBIND',
  'E-ICLAIM',
  'E-DEP',
  'E-BRIDGE',
  'E-BILL',
  'E-DIR',
  'E-HOSTID',
  'E-SELANE',
  'E-OCRED',
  'E-OCRED-STORE',
  ...Array.from({ length: 27 }, (_, index) => `R${index + 25}`)
];

const isMain =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await main();

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const matrixPath = resolve(process.cwd(), args.matrix ?? DEFAULT_MATRIX);
  // Commands in the matrix are repo-relative; --root only relocates the run.
  const root = resolve(process.cwd(), args.root ?? '.');

  const loaded = await loadMatrix(matrixPath);
  if (loaded.error !== null) {
    console.error(`matrix unusable: ${loaded.error}`);
    process.exit(2);
  }
  const problems = validateMatrix(loaded.matrix);
  if (problems.length > 0) {
    console.error('matrix invalid:');
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(2);
  }

  const missingIds = missingAcceptanceIds(loaded.matrix.items);
  const missingSupplements = missingSupplementIds(loaded.matrix.items);
  if (args.requireComplete && (missingIds.length > 0 || missingSupplements.length > 0)) {
    const parts = [];
    if (missingIds.length > 0)
      parts.push(`${missingIds.length} of 101 base items missing (${missingIds.join(', ')})`);
    if (missingSupplements.length > 0)
      parts.push(
        `${missingSupplements.length} of ${EXPECTED_SUPPLEMENTS.length} supplements missing (${missingSupplements.join(', ')})`
      );
    console.error(
      `matrix incomplete: ${parts.join('; ')}; a partial mapping is not the full acceptance run`
    );
    process.exit(2);
  }

  const selected = selectItems(loaded.matrix.items, args.only);
  if (selected.length === 0) {
    console.error(`no items selected (--only ${args.only?.join(',') ?? '<all>'})`);
    process.exit(2);
  }
  if (args.selfCheck) {
    assertSkipParser();
    console.log(
      `matrix ok: ${loaded.matrix.items.length} items, ${selected.length} selected, sha256 ${loaded.digest}`
    );
    console.log(
      `coverage: base ${101 - missingIds.length}/101${missingIds.length > 0 ? ` (missing ${missingIds.join(', ')})` : ''}; ` +
        `supplements ${EXPECTED_SUPPLEMENTS.length - missingSupplements.length}/${EXPECTED_SUPPLEMENTS.length}` +
        `${missingSupplements.length > 0 ? ` (missing ${missingSupplements.join(', ')})` : ''}`
    );
    // Not a failure — an owner may publish a supplement before this list learns
    // it — but it must be visible: an unguarded supplement can be dropped from
    // the matrix without the completeness check noticing.
    const unguarded = unguardedSupplementIds(loaded.matrix.items);
    if (unguarded.length > 0) {
      console.log(
        `note: ${unguarded.length} supplement(s) present but not guarded here (${unguarded.join(', ')}); add them to EXPECTED_SUPPLEMENTS`
      );
    }
    for (const item of selected)
      console.log(`  ${item.id.padEnd(6)} ${item.kind.padEnd(9)} ${item.owner}  ${item.title}`);
    process.exit(0);
  }

  // Created before the first item so a missing directory is a startup error,
  // not a silent loss of the logs for the whole run.
  if (args.logDir !== null) await mkdir(args.logDir, { recursive: true });

  const report = {
    version: 1,
    matrix: matrixPath,
    matrixSha256: loaded.digest,
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    strict: args.strict,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    items: []
  };

  for (const item of selected) {
    const result = await runItem(item, root, args);
    report.items.push(result);
    console.log(
      `${result.status.toUpperCase().padEnd(9)} ${item.id.padEnd(6)} ${item.kind.padEnd(9)} ${item.title}`
    );
    if (result.detail)
      console.log(`          ${result.detail.split('\n').slice(-3).join('\n          ')}`);
  }
  report.finishedAt = new Date().toISOString();

  const counts = Object.fromEntries(STATUS_ORDER.map((status) => [status, 0]));
  for (const item of report.items) counts[item.status] += 1;
  console.log(
    JSON.stringify({ matrixSha256: loaded.digest, counts, finishedAt: report.finishedAt }, null, 2)
  );

  if (args.json !== null) {
    await writeFile(args.json, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
    console.log(`report written to ${args.json}`);
  }

  const failed = counts.failed > 0 || counts.invalid > 0;
  const gated = counts.blocked > 0 || counts.manual > 0;
  // A skip-only run is not a clean batch even when nothing "failed".
  const skippedOnly = report.items.some((item) => item.skipIsNotPass === true);
  process.exit(failed || skippedOnly || (args.strict && gated) ? 1 : 0);
}

/* -------------------------------------------------------------------------- */

function parseArgs(argv) {
  const parsed = {
    matrix: null,
    only: null,
    root: null,
    json: null,
    strict: false,
    dryRun: false,
    selfCheck: false,
    requireComplete: false,
    logDir: null
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--matrix') parsed.matrix = argv[++index] ?? null;
    else if (arg === '--only')
      parsed.only = (argv[++index] ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
    else if (arg === '--root') parsed.root = argv[++index] ?? null;
    else if (arg === '--json') parsed.json = argv[++index] ?? null;
    else if (arg === '--strict') parsed.strict = true;
    else if (arg === '--dry-run') parsed.dryRun = true;
    else if (arg === '--self-check') parsed.selfCheck = true;
    else if (arg === '--require-complete') parsed.requireComplete = true;
    else if (arg === '--log-dir') {
      const value = argv[++index];
      if (!value) {
        console.error('--log-dir requires a directory');
        process.exit(2);
      }
      parsed.logDir = value;
    } else {
      console.error(`unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  if (parsed.json === null) parsed.json = null;
  return parsed;
}

async function loadMatrix(path) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    return { error: `cannot read ${path}: ${error.message}`, matrix: null, digest: null };
  }
  let matrix;
  try {
    matrix = JSON.parse(text);
  } catch (error) {
    return { error: `${path} is not valid JSON: ${error.message}`, matrix: null, digest: null };
  }
  return { error: null, matrix, digest: createHash('sha256').update(text).digest('hex') };
}

export function validateMatrix(matrix) {
  const problems = [];
  if (matrix === null || typeof matrix !== 'object' || Array.isArray(matrix)) {
    return ['the matrix must be a JSON object'];
  }
  if (matrix.version !== 1) problems.push('version must be 1');
  if (!Array.isArray(matrix.items) || matrix.items.length === 0) {
    problems.push('items must be a non-empty array');
    return problems;
  }
  const seen = new Set();
  for (const [index, item] of matrix.items.entries()) {
    const where = `items[${index}]${item && typeof item === 'object' && item.id ? ` (${item.id})` : ''}`;
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      problems.push(`${where} must be an object`);
      continue;
    }
    if (typeof item.id !== 'string' || !/^[A-Z][A-Z0-9_-]{0,23}$/u.test(item.id)) {
      problems.push(`${where}.id must be an upper-case id (e.g. I01)`);
    } else if (seen.has(item.id)) {
      problems.push(`${where}.id is duplicated`);
    } else {
      seen.add(item.id);
    }
    if (typeof item.title !== 'string' || item.title.length === 0)
      problems.push(`${where}.title is required`);
    if (typeof item.owner !== 'string' || !/^A0[1-5]$/u.test(item.owner)) {
      problems.push(`${where}.owner must be A01..A05`);
    }
    if (!KINDS.includes(item.kind)) {
      problems.push(`${where}.kind must be one of ${KINDS.join('|')}`);
      continue;
    }
    if ((item.kind === 'test' || item.kind === 'scenario') && !isCommand(item.command)) {
      problems.push(`${where}.command must be a non-empty array of strings`);
    }
    if (item.kind === 'test' || item.kind === 'scenario') {
      const timeout = item.timeoutMs ?? 300_000;
      if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 3_600_000) {
        problems.push(`${where}.timeoutMs must be between 1 and 3600000`);
      }
    }
    if (
      item.kind === 'blocked' &&
      (typeof item.blocker !== 'string' || item.blocker.length === 0)
    ) {
      problems.push(`${where}.blocker is required for kind=blocked`);
    }
    if (
      item.requires !== undefined &&
      (!Array.isArray(item.requires) || item.requires.some((name) => typeof name !== 'string'))
    ) {
      problems.push(`${where}.requires must be an array of strings`);
    }
  }
  return problems;
}

function isCommand(command) {
  return (
    Array.isArray(command) &&
    command.length > 0 &&
    command.every((part) => typeof part === 'string' && part.length > 0)
  );
}

/** The published 101 acceptance ids from delivery design §5. */
export function expectedAcceptanceIds() {
  const ids = [];
  for (const [prefix, count] of Object.entries(EXPECTED_GROUPS)) {
    for (let index = 1; index <= count; index += 1) {
      ids.push(`${prefix}${String(index).padStart(2, '0')}`);
    }
  }
  return ids;
}

/** Ids the matrix does not cover; an extra id never compensates for a gap. */
export function missingAcceptanceIds(items) {
  const present = new Set(items.map((item) => item?.id));
  return expectedAcceptanceIds().filter((id) => !present.has(id));
}

/** Published platform supplements absent from the matrix (same no-compensation rule). */
export function missingSupplementIds(items) {
  const present = new Set(items.map((item) => item?.id));
  return EXPECTED_SUPPLEMENTS.filter((id) => !present.has(id));
}

/**
 * Supplement ids the matrix carries that this list does not guard yet. Reported
 * by `--self-check`, never fatal: the matrix owner may publish a supplement
 * first. Until it is listed here its removal would go unnoticed.
 */
export function unguardedSupplementIds(items) {
  const guarded = new Set(EXPECTED_SUPPLEMENTS);
  const base = new Set(expectedAcceptanceIds());
  const extras = new Set();
  for (const item of items) {
    const id = item?.id;
    if (typeof id !== 'string' || base.has(id) || guarded.has(id)) continue;
    extras.add(id);
  }
  return [...extras];
}

export function selectItems(items, only) {
  if (only === null) return items;
  const wanted = new Set(only);
  return items.filter((item) => wanted.has(item.id));
}

async function runItem(item, root, options) {
  const base = { id: item.id, title: item.title, owner: item.owner, kind: item.kind };
  if (item.kind === 'blocked') {
    return { ...base, status: 'blocked', detail: item.blocker };
  }
  if (item.kind === 'manual') {
    return {
      ...base,
      status: 'manual',
      detail: 'manual evidence required; not executed by this runner'
    };
  }
  const missing = await missingGates(item.requires ?? [], root);
  if (missing.length > 0) {
    return { ...base, status: 'blocked', detail: `missing environment: ${missing.join(', ')}` };
  }
  if (options.dryRun) {
    return { ...base, status: 'planned', detail: item.command.join(' ') };
  }
  const outcome = await exec(item.command, {
    cwd: root,
    timeoutMs: item.timeoutMs ?? 300_000,
    env: { ...process.env, KEECO_ACCEPTANCE_ITEM: item.id },
    logPath: options.logDir === null ? null : join(options.logDir, `${item.id}.log`)
  });
  const base_result = {
    ...base,
    exitCode: outcome.code,
    signal: outcome.signal,
    durationMs: outcome.durationMs,
    command: item.command,
    detail: outcome.detail,
    ...(outcome.logPath === null || outcome.logPath === undefined
      ? {}
      : { logPath: outcome.logPath }),
    ...(outcome.logError === undefined ? {} : { logError: outcome.logError })
  };
  if (outcome.code !== 0) return { ...base_result, status: 'failed' };
  if (item.kind === 'test') {
    const skipped = skippedTestCount(outcome.detail);
    if (skipped > 0) {
      return {
        ...base_result,
        status: 'blocked',
        skipIsNotPass: true,
        detail: `skip is not a pass: vitest reported ${skipped} skipped test(s) while exiting 0\n${outcome.detail}`
      };
    }
  }
  return { ...base_result, status: 'passed' };
}

/**
 * Skipped tests vitest reported for this run (0 when the summary is absent).
 * Matches the summary line shape `Tests  2 failed | 3 skipped | 9 passed (14)`
 * as well as `Tests  12 skipped (12)`.
 */
export function skippedTestCount(output) {
  if (typeof output !== 'string') return 0;
  let skipped = 0;
  for (const line of output.replace(ANSI, '').split('\n')) {
    if (!/^\s*Tests\s/u.test(line)) continue;
    const match = /(\d+)\s+skipped\b/u.exec(line);
    if (match !== null) skipped += Number(match[1]);
  }
  return skipped;
}

/**
 * `--self-check` runs this too: the skip parser decides pass vs blocked, so a
 * silent regression here would turn skipped assertions into a green batch.
 */
function assertSkipParser() {
  const samples = [
    ['Tests  12 skipped (12)', 12],
    ['      Tests  1 failed | 2 skipped | 10 passed (13)', 2],
    ['\u001b[31mTests\u001b[0m  \u001b[33m3 skipped\u001b[0m (3)', 3],
    ['Test Files  1 skipped (1)', 0],
    ['Tests  9 passed (9)', 0]
  ];
  for (const [sample, wanted] of samples) {
    const got = skippedTestCount(sample);
    if (got !== wanted) {
      console.error(`skip parser self-check failed: expected ${wanted}, got ${got} — ${sample}`);
      process.exit(2);
    }
  }
}

async function missingGates(gates, root) {
  const missing = [];
  for (const gate of gates) {
    if (gate === 'postgres') {
      if (!(await exists(resolve(root, '.local/test-database.yaml')))) {
        missing.push('postgres (.local/test-database.yaml)');
      }
      continue;
    }
    if (gate === 'sqlite') {
      // node:sqlite is available in the bundled/selected Node 24 runtime.
      if (!process.versions.node.startsWith('24.')) missing.push('sqlite (Node 24 runtime)');
      continue;
    }
    missing.push(`unknown gate "${gate}"`);
  }
  return missing;
}

async function exists(path) {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function exec(command, { cwd, timeoutMs, env, logPath = null }) {
  return new Promise((resolvePromise) => {
    const started = Date.now();
    // POSIX: run in its own process group so a timeout also reaps grandchildren
    // (test servers, fixtures). Windows has no group kill here; taskkill /T
    // would be a separate path and is left to the Windows gate.
    const grouped = process.platform !== 'win32';
    const child = spawn(command[0], command.slice(1), {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: grouped
    });
    const terminate = () => {
      if (grouped && child.pid !== undefined) {
        try {
          process.kill(-child.pid, 'SIGKILL');
          return;
        } catch {
          // Fall through to the direct kill when the group is already gone.
        }
      }
      child.kill('SIGKILL');
    };
    // Tests have their own process groups. Reap that group before the outer
    // orchestrator removes the isolated HOME or database on interruption.
    let interruptedSignal = null;
    const interrupt = (signal) => {
      interruptedSignal = signal;
      terminate();
    };
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', interrupt);
    const detachSignals = () => {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', interrupt);
    };
    let stdout = '';
    let stderr = '';
    // Full, un-truncated captures for --log-dir. The verdict detail stays the
    // bounded tail: the log is for recovering named failures, not for reading.
    const fullStdout = logPath === null ? null : [];
    const fullStderr = logPath === null ? null : [];
    const keep = (text, chunk) => (text + chunk).slice(-16_384);
    child.stdout.on('data', (chunk) => {
      const text = String(chunk);
      stdout = keep(stdout, text);
      fullStdout?.push(text);
    });
    child.stderr.on('data', (chunk) => {
      const text = String(chunk);
      stderr = keep(stderr, text);
      fullStderr?.push(text);
    });
    const timer = setTimeout(() => {
      terminate();
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      detachSignals();
      resolvePromise({
        code: 1,
        signal: null,
        durationMs: Date.now() - started,
        detail: `spawn failed: ${error.message}`
      });
    });
    child.on('close', async (code, signal) => {
      clearTimeout(timer);
      detachSignals();
      const detail = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n').slice(-4000);
      let written = null;
      let logError;
      if (logPath !== null) {
        try {
          const body = [
            `# ${command.join(' ')}`,
            `# exit=${code ?? 'null'} signal=${signal ?? 'none'}`,
            '',
            '----- stdout -----',
            fullStdout.join(''),
            '----- stderr -----',
            fullStderr.join('')
          ].join('\n');
          await writeFile(logPath, body, { mode: 0o600 });
          written = logPath;
        } catch (error) {
          // Never silently lose the log: the item result names the failure.
          logError = String(error instanceof Error ? error.message : error);
        }
      }
      if (interruptedSignal !== null) process.exit(interruptedSignal === 'SIGINT' ? 130 : 143);
      resolvePromise({
        code: code ?? 1,
        signal,
        durationMs: Date.now() - started,
        detail:
          signal === 'SIGKILL' && code === null
            ? `timeout after ${timeoutMs}ms\n${detail}`
            : detail,
        logPath: written,
        ...(logError === undefined ? {} : { logError })
      });
    });
  });
}
