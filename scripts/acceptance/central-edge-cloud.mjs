#!/usr/bin/env node
// One immutable source copy, a disposable TEST database and private HOME per round.
import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  writeFile,
  copyFile,
  rm,
  lstat
} from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
if (!process.argv.includes('--execute')) throw new Error('Explicit --execute required');
const round = `central_${Date.now()}_${randomBytes(4).toString('hex')}`;
const evidence = join(src, '.local/edge-cloud-agents/acceptance-evidence', round);
const sandbox = join('/Users/zhpeng/workspace/ai-native/claude-code/sandbox', round);
// macOS Unix socket paths are limited to 104 bytes, including test subdirectories.
const home = await mkdtemp('/tmp/kc-');
const database = `keeco_${round}`;
const admin = 'postgresql://keeco:keeco_dev_only@127.0.0.1:55433/postgres';
const connection = admin.replace('/postgres', `/${database}`);
const hash = (data) => createHash('sha256').update(data).digest('hex');
const excluded = new Set([
  '.git',
  '.local',
  '.worktree',
  '.codegraph',
  '.cache',
  'node_modules',
  'dist',
  '.isolated-home'
]);
const rows = [];
let dbCreated = false;
let active;
let interrupted = false;
let currentStage = 'snapshot';
let failure;
const env = {
  PATH: `${dirname(process.execPath)}:${process.env.PATH}`,
  HOME: home,
  TMPDIR: join(home, 'tmp'),
  CI: '1',
  NO_COLOR: '1',
  FORCE_COLOR: '0',
  npm_config_cache: join(home, 'npm-cache'),
  PLAYWRIGHT_BROWSERS_PATH: '/Users/zhpeng/Library/Caches/ms-playwright'
};

await mkdir(evidence, { recursive: true });
await mkdir(env.TMPDIR, { recursive: true });
console.log(`EVIDENCE ${evidence}\nSANDBOX ${sandbox}`);
const psql = (sql, capture = false) => {
  const result = spawnSync('psql', [admin, '-X', '-v', 'ON_ERROR_STOP=1', '-Atc', sql], {
    env,
    encoding: 'utf8'
  });
  if (result.status !== 0)
    throw new Error(`Isolated PostgreSQL operation failed: ${result.stderr}`);
  return capture ? result.stdout.trim() : undefined;
};
async function snapshot(directory = src, relative = '', verify = false, found = []) {
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name)
  )) {
    if (
      excluded.has(entry.name) ||
      entry.name.endsWith('.tsbuildinfo') ||
      entry.name.startsWith('.env')
    )
      continue;
    const path = join(directory, entry.name);
    const rel = join(relative, entry.name);
    // User research recordings are not build or test inputs; do not copy personal media.
    if (rel === 'docs/sucai') continue;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      await snapshot(path, rel, verify, found);
      continue;
    }
    if (!entry.isFile()) continue;
    const data = await readFile(path);
    if (verify) {
      found.push({ path: rel, sha256: hash(data) });
      continue;
    }
    const dest = join(sandbox, rel);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(path, dest);
    if (hash(await readFile(dest)) !== hash(data))
      throw new Error(`Concurrent write during copy: ${rel}`);
    rows.push({ path: rel, sha256: hash(data) });
  }
  return found;
}
async function verifySourceFreeze() {
  const current = await snapshot(src, '', true);
  current.sort((a, b) => a.path.localeCompare(b.path));
  if (JSON.stringify(current) !== JSON.stringify(rows))
    throw new Error('Source inventory or contents changed after freeze');
  if (
    hash(await readFile(join(src, '.local/edge-cloud-agents/acceptance-matrix.json'))) !==
    matrixHash
  )
    throw new Error('Matrix changed after freeze');
}
let matrixHash;
function run(stage, command, args, allowFailure = false) {
  if (interrupted) throw new Error('Interrupted');
  currentStage = stage;
  console.log(`START ${stage}`);
  return new Promise((resolveRun, reject) => {
    const log = createWriteStream(join(evidence, `${stage}.log`), { mode: 0o600 });
    active = spawn(command, args, {
      cwd: sandbox,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    active.stdout.pipe(log, { end: false });
    active.stderr.pipe(log, { end: false });
    active.once('error', reject);
    active.once('close', (code, signal) => {
      active = undefined;
      log.end();
      console.log(`END ${stage} code=${code} signal=${signal ?? ''}`);
      if ((code !== 0 || signal) && !allowFailure)
        reject(new Error(`${stage} failed (${code ?? signal})`));
      else resolveRun(code);
    });
  });
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    interrupted = true;
    if (active?.pid) process.kill(-active.pid, 'SIGTERM');
  });

try {
  await snapshot();
  rows.sort((a, b) => a.path.localeCompare(b.path));
  await writeFile(join(evidence, 'manifest.json'), JSON.stringify(rows, null, 2));
  const matrixSource = join(src, '.local/edge-cloud-agents/acceptance-matrix.json');
  const matrix = await readFile(matrixSource);
  matrixHash = hash(matrix);
  if (JSON.parse(matrix).items.length !== 160) throw new Error('Expected exactly 160 matrix items');
  await mkdir(join(sandbox, '.local/edge-cloud-agents'), { recursive: true });
  await writeFile(join(sandbox, '.local/edge-cloud-agents/acceptance-matrix.json'), matrix);
  await writeFile(
    join(evidence, 'pins.json'),
    JSON.stringify(
      {
        round,
        database,
        matrix: hash(matrix),
        manifest: hash(JSON.stringify(rows)),
        files: rows.length,
        runner: hash(await readFile(join(sandbox, 'scripts/acceptance/edge-cloud-matrix.mjs')))
      },
      null,
      2
    )
  );
  // Refuse an existing database; CREATE DATABASE itself is atomic. Never touch daily PostgreSQL.
  if (psql(`SELECT datname FROM pg_database WHERE datname='${database}'`, true))
    throw new Error('Database exists');
  psql(`CREATE DATABASE "${database}"`);
  dbCreated = true;
  const configuration = {
    database: { connectionString: connection, schema: 'verify_cloud', maxConnections: 4 },
    identity: { cookieName: round },
    artifacts: { directory: join(home, 'attachments') },
    logging: { level: 'silent' }
  };
  await writeFile(join(sandbox, '.local/isolated-cloud.yaml'), JSON.stringify(configuration));
  await writeFile(
    join(sandbox, '.local/test-database.yaml'),
    JSON.stringify({
      ...configuration,
      database: { ...configuration.database, schema: 'verify_test' }
    })
  );
  // The daily absolute symlink was never copied. Default config reads remain in this disposable database.
  const localConfig = join(sandbox, 'config/local.yaml');
  if ((await lstat(localConfig).catch(() => null))?.isSymbolicLink())
    throw new Error('Unsafe config symlink');
  await writeFile(localConfig, JSON.stringify(configuration));
  await run('npm-ci', 'npm', ['ci', '--no-audit', '--no-fund']);
  await run('build-server', 'npm', ['run', 'build:server']);
  await run('build-client', 'npm', ['run', 'build:client']);
  await run('claim-preflight', process.execPath, [
    'node_modules/vitest/vitest.mjs',
    'run',
    'tests/remote-account-claim.test.ts',
    'tests/personal-local-interaction-lifecycle.test.ts',
    'tests/personal-local-delegation-initiator.test.ts',
    'tests/sync-selection-transport.test.ts'
  ]);
  await run('office-preflight', process.execPath, [
    'node_modules/vitest/vitest.mjs',
    'run',
    'tests/collaboration-office-target.test.ts',
    'tests/office/office-service.test.ts',
    'tests/office/office-xlsx-service.test.ts',
    'tests/office/office-cordis-plugin.test.ts'
  ]);
  await run('identity-preflight', process.execPath, [
    'node_modules/vitest/vitest.mjs',
    'run',
    'tests/plugin-composition.test.ts',
    'tests/identity-mainline-isolated.pg.test.ts',
    'tests/feishu-oauth-isolated.pg.test.ts'
  ]);
  await run('claim-browser', process.execPath, [
    'scripts/acceptance/account-claim-browser.mjs',
    join(evidence, 'claim-browser')
  ]);
  await run('plugin-browser', process.execPath, ['scripts/acceptance/local-plugin-execution.mjs']);
  const pluginReport = await readFile(join(sandbox, '.local/local-plugin-acceptance/report.json'));
  await writeFile(join(evidence, 'plugin-browser.json'), pluginReport);
  if (!JSON.parse(pluginReport).cleaned) throw new Error('Plugin browser cleanup not confirmed');
  for (const name of ['plugin-authorizations.png', 'completed-local-plugin-task.png']) {
    await copyFile(join(sandbox, '.local/local-plugin-acceptance', name), join(evidence, name));
  }
  await run('migrate', 'npm', [
    'run',
    'cli',
    '--',
    'db',
    'migrate',
    '--config',
    '.local/isolated-cloud.yaml'
  ]);
  await run(
    'matrix',
    process.execPath,
    [
      'scripts/acceptance/edge-cloud-matrix.mjs',
      '--require-complete',
      '--matrix',
      '.local/edge-cloud-agents/acceptance-matrix.json',
      '--json',
      join(evidence, 'matrix.json'),
      '--log-dir',
      join(evidence, 'item-logs')
    ],
    true
  );
  const verdict = JSON.parse(await readFile(join(evidence, 'matrix.json')));
  const counts = {};
  for (const item of verdict.items) counts[item.status] = (counts[item.status] ?? 0) + 1;
  await writeFile(
    join(evidence, 'summary.json'),
    JSON.stringify(
      {
        counts,
        unresolved: verdict.items
          .filter((i) => i.status !== 'passed')
          .map(({ id, status, title }) => ({ id, status, title }))
      },
      null,
      2
    )
  );
  console.log(`COUNTS ${JSON.stringify(counts)}`);
  if (verdict.items.length !== 160 || counts.failed || counts.invalid || counts.planned)
    throw new Error('Matrix has unresolved execution failures');
  await verifySourceFreeze();
} catch (error) {
  failure = error instanceof Error ? error.message : String(error);
  console.error(failure);
  process.exitCode = 1;
} finally {
  let cleaned = false;
  try {
    if (dbCreated) psql(`DROP DATABASE "${database}" WITH (FORCE)`);
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    await rm(join(sandbox, '.local'), { recursive: true, force: true });
    await rm(join(sandbox, 'config/local.yaml'), { force: true });
    cleaned = true;
  } catch (error) {
    console.error(`Cleanup failed: ${error}`);
    process.exitCode = 1;
  }
  await writeFile(
    join(evidence, 'outcome.json'),
    JSON.stringify(
      {
        currentStage,
        failure: failure ?? null,
        cleaned,
        interrupted,
        database,
        sandbox,
        dailyEnvironmentTouched: false
      },
      null,
      2
    )
  );
  console.log(`CLEANED ${cleaned}`);
}
