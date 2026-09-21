import type { Pool } from 'pg';
import { restoreLegacyPasswordHashes } from '@keeco/identity';

/**
 * `db restore-legacy-passwords`: repair the forced-reset identity migration
 * by restoring original legacy password hashes from the old system's users
 * table (read-only on the legacy side) for exactly the mapped rows that were
 * force-reset. Dry-run by default — prints the reconciliation report and
 * writes nothing; --apply performs the repair inside one transaction.
 */
export async function restoreLegacyPasswordsCommand(args: string[], pool: Pool): Promise<void> {
  const apply = args.includes('--apply');
  const schemaFlag = args.indexOf('--source-schema');
  const sourceSchema = schemaFlag >= 0 ? args[schemaFlag + 1] : undefined;
  const report = await restoreLegacyPasswordHashes(pool, {
    ...(sourceSchema ? { sourceSchema } : {}),
    apply
  });
  const summary = {
    mode: report.apply ? 'apply' : 'dry-run (pass --apply to write)',
    source: `${report.sourceSchema}.users`,
    scanned: report.scanned,
    restored: report.restored,
    alreadyRestored: report.alreadyRestored,
    alreadyUpgraded: report.alreadyUpgraded,
    skippedMissingLegacyRow: report.skippedMissingLegacyRow,
    skippedInvalidLegacyHash: report.skippedInvalidLegacyHash,
    seedAnchor: report.seedAnchor
  };
  console.log(JSON.stringify(summary, null, 2));
  for (const row of report.rows) {
    console.log(
      [row.outcome.padEnd(28), row.email, row.legacyUserId, `→ ${row.identityUserId}`].join('  ')
    );
  }
  if (!apply && report.restored > 0)
    console.log('\nDry run only. Re-run with --apply to perform the repair.');
}
