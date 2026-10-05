import { spawn } from 'node:child_process';
import { mkdir, cp, writeFile, chmod, stat } from 'node:fs/promises';
import { resolve, relative, isAbsolute, join } from 'node:path';
import { loadConfig } from '@keeco/config';
import {
  acquireRuntimeAdmission,
  assertTrialEntrypoint,
  createPool,
  migrate
} from '@keeco/storage';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0 || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Missing ${name}`);
  return args[i + 1];
};
function run(command, argv, env = process.env) {
  return new Promise((yes, no) => {
    const child = spawn(command, argv, { env, stdio: ['ignore', 'ignore', 'pipe'] });
    // Never emit tool stderr: connection errors can include operator credentials.
    child.stderr.resume();
    child.once('error', () => no(new Error('Database backup tool could not start')));
    child.once('exit', (code) =>
      code === 0 ? yes() : no(new Error('Database backup tool failed'))
    );
  });
}
async function main() {
  const configFile = resolve(flag('--config'));
  const config = await loadConfig(configFile);
  assertTrialEntrypoint(config, 'api');
  if (config.runtime.deploymentMode !== 'single-process-trial')
    throw new Error('Explicit trial configuration required');
  const backup = resolve(flag('--backup-directory'));
  const artifacts = resolve(config.artifacts.directory);
  const inside = (parent, child) => {
    const r = relative(parent, child);
    return r === '' || (!r.startsWith('..') && !isAbsolute(r));
  };
  if (inside(artifacts, backup) || inside(backup, artifacts))
    throw new Error('Backup and artifact directories must be separate');
  const binIndex = args.indexOf('--pg-bin');
  const binary = (name) => (binIndex < 0 ? name : join(resolve(flag('--pg-bin')), name));
  const admission = await acquireRuntimeAdmission(config.database, true, () => process.exit(1));
  const pool = createPool(config.database, () => {});
  try {
    const writers = await pool.query(
      "SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'keeco' AND pid <> pg_backend_pid()"
    );
    if (writers.rows[0]?.count !== 0)
      throw new Error('Existing KeeCo connections must drain before cutover');
    await mkdir(backup, { mode: 0o700 }); // Refuse overwriting an earlier backup.
    const url = new URL(config.database.connectionString);
    const password = decodeURIComponent(url.password);
    url.password = '';
    const archive = join(backup, 'database.dump');
    await run(
      binary('pg_dump'),
      [
        '--dbname',
        url.toString(),
        '--schema',
        config.database.schema,
        '--format=custom',
        '--file',
        archive,
        '--no-password'
      ],
      {
        ...process.env,
        PGPASSWORD: password
      }
    );
    await chmod(archive, 0o600);
    if ((await stat(archive)).size === 0) throw new Error('Empty database backup');
    await run(binary('pg_restore'), ['--list', archive]);
    await cp(artifacts, join(backup, 'artifacts'), {
      recursive: true,
      errorOnExist: true,
      force: false
    });
    const record = {
      phase: 'backup-complete',
      schema: config.database.schema,
      archive: 'database.dump',
      artifacts: 'artifacts',
      restoreVerified: 'archive-list-only',
      applied: []
    };
    const recordFile = join(backup, 'deployment.json');
    await writeFile(recordFile, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
    const applied = await migrate(pool, resolve('migrations'), config.database.schema, {
      ...(args.includes('--allow-runtime-identity-rename')
        ? { allowRuntimeIdentityRename: true }
        : {})
    });
    await writeFile(
      recordFile,
      `${JSON.stringify({ ...record, phase: 'migrated', applied, completedAt: new Date().toISOString() }, null, 2)}\n`,
      { mode: 0o600 }
    );
    console.log(
      JSON.stringify({
        phase: 'migrated',
        schema: config.database.schema,
        applied,
        backupDirectory: backup
      })
    );
  } finally {
    try {
      await pool.end();
    } finally {
      await admission.release();
    }
  }
}
main().catch(() => {
  console.error(
    'Trial deployment stopped. Check stopped writers, backup tools, configuration and migration gates; credentials are not logged.'
  );
  process.exitCode = 1;
});
