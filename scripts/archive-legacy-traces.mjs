// Legacy request-trace cold-archive: copies the old system's
// gateway_request_traces (read-only) into object storage as gzipped JSON
// envelopes plus trace_archive_ledger rows. Default is dry-run. --config and
// --source are required; there is no implicit YAML path, environment-variable
// configuration, or implicit apply. The object store comes from
// config.traces.archive (RustFS / OSS); the source table is never modified.
import {
  LegacyTraceArchiveError,
  archiveLegacyTraces,
  parseLegacyArchiveCliArgs
} from '../packages/traces/dist/index.js';
import { loadConfig } from '../packages/config/dist/index.js';
import { createPool, S3ObjectStore } from '../packages/storage/dist/index.js';

const argv = process.argv.slice(2);
try {
  const args = parseLegacyArchiveCliArgs(argv);
  const config = await loadConfig(args.config);
  if (!config.database) {
    throw new Error('database is not configured in the supplied YAML');
  }
  if (!config.traces.archive) {
    throw new Error('traces.archive is not configured in the supplied YAML');
  }
  const pool = createPool(config.database, () => {});
  const store = new S3ObjectStore(config.traces.archive);
  try {
    const report = await archiveLegacyTraces(pool, store, {
      sourceSchema: args.source,
      tenantId: args.tenant ?? config.runtime?.tenantId ?? 'local',
      ...(args.apply ? { mode: 'apply', planDigest: args.planDigest } : { mode: 'dry-run' })
    });
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await pool.end();
  }
} catch (error) {
  const message =
    error instanceof LegacyTraceArchiveError || error instanceof Error
      ? error.message
      : 'archive failed';
  console.error(message);
  process.exitCode = 1;
}
