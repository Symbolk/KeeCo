import { resolve } from 'node:path';
import { apiOrigin, configPath, loadConfig } from '@keeco/config';
import { systemStatusSchema, monitorSnapshotSchema } from '@keeco/contracts';
import { createPool, migrate } from '@keeco/storage';
import { PgRunStore } from '@keeco/agent-runtime';
import { IdentityService, LoginThrottle, PgIdentityStore } from '@keeco/identity';
import { generateMasterKey } from '@keeco/secrets';
import { runsCommand } from './runs.js';
import { usersCommand } from './users.js';
import { migrateIdentityCommand } from './migrate-identity.js';
import { restoreLegacyPasswordsCommand } from './restore-legacy-passwords.js';
import { acpCommand } from './acp-command.js';
import { workerCommand } from './worker.js';

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.length === 0) {
    console.log(
      'KeeCo CLI\n  doctor [--config file]\n  monitor [--config file]\n  db migrate [--through NNNN] [--config file]  (apply a safe migration prefix without later data rewrites)\n  db migrate-identity [--apply] [--source-schema public] [--config file]  (legacy users → identity; dry-run by default)\n  db restore-legacy-passwords [--apply] [--source-schema public] [--config file]  (repair forced-reset hashes from legacy users; dry-run by default)\n  runs list|show|events [--config file]  (ledger observation; runs --help)\n  users list|create|reset-password [--config file]  (identity bootstrap; users --help)\n  worker [--once] [--trusted-local] [--config file]  (independent execution worker; SIGINT/SIGTERM drains)\n  acp serve|connect [--config file]  (ACP stdio agent / isolated peer; acp --help)\n  secrets generate-key  (print a fresh base64 master key for the secrets.masterKey setting)'
    );
    return;
  }
  // Key bootstrap must work before any configuration exists.
  if (args[0] === 'secrets' && args[1] === 'generate-key') {
    console.log(generateMasterKey());
    return;
  }
  const config = await loadConfig(configPath(args));
  if (args[0] === 'users') {
    if (!config.database) throw new Error('Configure database in YAML before managing users');
    const pool = createPool(config.database, () => console.error('Database connection lost'));
    try {
      const identity = new IdentityService({
        store: new PgIdentityStore(pool),
        tenantId: config.runtime.tenantId,
        sessionTtlMs: config.identity.sessionTtlMs,
        rememberMeTtlMs: config.identity.rememberMeTtlMs,
        throttle: new LoginThrottle({
          maxAttempts: config.identity.maxLoginAttempts,
          lockoutMs: config.identity.lockoutMs
        })
      });
      await usersCommand(args.slice(1), identity);
    } finally {
      await pool.end();
    }
    return;
  }
  if (args[0] === 'runs') {
    if (!config.database) throw new Error('Configure database in YAML before inspecting runs');
    const pool = createPool(config.database, () => console.error('Database connection lost'));
    try {
      await runsCommand(args.slice(1), new PgRunStore(pool), {
        tenantId: config.runtime.tenantId,
        workspaceId: config.runtime.workspaceId
      });
    } finally {
      await pool.end();
    }
    return;
  }
  if (args[0] === 'db' && args[1] === 'migrate') {
    if (!config.database) throw new Error('Configure database in YAML before migrating');
    const throughIndex = args.indexOf('--through');
    if (throughIndex !== args.lastIndexOf('--through'))
      throw new Error('Specify --through only once');
    const throughVersion = throughIndex < 0 ? undefined : args[throughIndex + 1];
    if (throughIndex >= 0 && (!throughVersion || throughVersion.startsWith('--')))
      throw new Error('--through requires a migration version');
    const pool = createPool(config.database, () => console.error('Database connection lost'));
    try {
      console.log(
        JSON.stringify(
          {
            applied: await migrate(pool, resolve('migrations'), config.database.schema, {
              ...(throughVersion ? { throughVersion } : {})
            })
          },
          null,
          2
        )
      );
    } finally {
      await pool.end();
    }
    return;
  }
  if (args[0] === 'db' && args[1] === 'migrate-identity') {
    if (!config.database) throw new Error('Configure database in YAML before migrating identity');
    const pool = createPool(config.database, () => console.error('Database connection lost'));
    try {
      await migrateIdentityCommand(args.slice(2), pool, config.runtime.tenantId);
    } finally {
      await pool.end();
    }
    return;
  }
  if (args[0] === 'db' && args[1] === 'restore-legacy-passwords') {
    if (!config.database) throw new Error('Configure database in YAML before restoring passwords');
    const pool = createPool(config.database, () => console.error('Database connection lost'));
    try {
      await restoreLegacyPasswordsCommand(args.slice(2), pool);
    } finally {
      await pool.end();
    }
    return;
  }
  if (args[0] === 'acp') {
    await acpCommand(args.slice(1), config);
    return;
  }
  if (args[0] === 'worker') {
    await workerCommand(args.slice(1), config);
    return;
  }
  if (args[0] !== 'doctor' && args[0] !== 'monitor') throw new Error('Unknown command; use --help');
  const response = await fetch(
    `${apiOrigin(config)}/api/v1/${args[0] === 'doctor' ? 'system' : 'monitor/events'}`,
    { signal: AbortSignal.timeout(5000) }
  );
  if (!response.ok) throw new Error(`API returned HTTP ${response.status}`);
  const data: unknown = await response.json();
  if (args[0] === 'doctor') {
    const status = systemStatusSchema.parse(data);
    console.log(JSON.stringify(status, null, 2));
    if (!status.ready) process.exitCode = 1;
  } else console.log(JSON.stringify(monitorSnapshotSchema.parse(data), null, 2));
}

main().catch(() => {
  console.error(
    'Command failed. Check command, YAML configuration and service availability. No credential values are logged.'
  );
  process.exitCode = 1;
});
