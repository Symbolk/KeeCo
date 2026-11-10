// Isolated copy of the legacy modelhub four tables into an owned target schema.
// Default is dry-run. --config, --source and --target are required; there is
// no implicit YAML path, environment-variable configuration, or implicit apply.
// Credential ciphertext is copied byte-identically and never printed.
import {
  LegacyImportError,
  importLegacyModelCatalog,
  parseLegacyImportCliArgs
} from '../packages/model-gateway/dist/index.js';
import { loadConfig } from '../packages/config/dist/index.js';
import { createPool } from '../packages/storage/dist/index.js';

const argv = process.argv.slice(2);
try {
  const args = parseLegacyImportCliArgs(argv);
  const config = await loadConfig(args.config);
  if (!config.database) {
    throw new Error('database is not configured in the supplied YAML');
  }
  const pool = createPool(config.database, () => {});
  try {
    const report = await importLegacyModelCatalog(
      pool,
      args.apply
        ? {
            sourceSchema: args.source,
            targetSchema: args.target,
            mode: 'apply',
            planDigest: args.planDigest
          }
        : {
            sourceSchema: args.source,
            targetSchema: args.target,
            mode: 'dry-run'
          }
    );
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await pool.end();
  }
} catch (error) {
  const message =
    error instanceof LegacyImportError || error instanceof Error ? error.message : 'import failed';
  console.error(message);
  process.exitCode = 1;
}
