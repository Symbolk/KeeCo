// Legacy usage-ledger import into the owned usage_events table (or an
// isolated rehearsal schema cloned from it). Default is dry-run. --config,
// --source and --target are required; there is no implicit YAML path,
// environment-variable configuration, or implicit apply.
import {
  LegacyUsageImportError,
  importLegacyUsage,
  parseLegacyUsageImportCliArgs
} from '../packages/usage/dist/index.js';
import { loadConfig } from '../packages/config/dist/index.js';
import { createPool } from '../packages/storage/dist/index.js';

const argv = process.argv.slice(2);
try {
  const args = parseLegacyUsageImportCliArgs(argv);
  const config = await loadConfig(args.config);
  if (!config.database) {
    throw new Error('database is not configured in the supplied YAML');
  }
  const pool = createPool(config.database, () => {});
  try {
    const report = await importLegacyUsage(pool, {
      sourceSchema: args.source,
      targetSchema: args.target,
      ...(args.reference ? { referenceSchema: args.reference } : {}),
      tenantId: args.tenant ?? config.runtime?.tenantId ?? 'local',
      ...(args.apply ? { mode: 'apply', planDigest: args.planDigest } : { mode: 'dry-run' })
    });
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await pool.end();
  }
} catch (error) {
  const message =
    error instanceof LegacyUsageImportError || error instanceof Error
      ? error.message
      : 'import failed';
  console.error(message);
  process.exitCode = 1;
}
