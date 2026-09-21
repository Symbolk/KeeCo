import type { Pool } from 'pg';
import { migrateLegacyIdentity } from '@keeco/identity';

/**
 * `db migrate-identity`: reconcile the old system's users into the KeeCo
 * identity schema. Dry-run by default — prints the reconciliation report and
 * writes nothing; --apply performs the migration inside one transaction.
 * The legacy public schema is only ever read. Secrets never print.
 */
export async function migrateIdentityCommand(
  args: string[],
  pool: Pool,
  tenantId: string
): Promise<void> {
  const apply = args.includes('--apply');
  const schemaFlag = args.indexOf('--source-schema');
  const sourceSchema = schemaFlag >= 0 ? args[schemaFlag + 1] : undefined;
  const report = await migrateLegacyIdentity(pool, {
    tenantId,
    apply,
    ...(sourceSchema ? { sourceSchema } : {})
  });
  const summary = {
    mode: report.apply ? 'apply' : 'dry-run (pass --apply to write)',
    source: `${report.sourceSchema}.users`,
    tenantId: report.tenantId,
    scanned: report.scanned,
    migrated: report.migrated,
    skippedDuplicate: report.skippedDuplicate,
    skippedDeleted: report.skippedDeleted,
    alreadyMapped: report.alreadyMapped,
    pbkdf2Preserved: report.pbkdf2Preserved,
    forcedReset: report.forcedReset,
    externalIdentitiesPreserved: report.externalIdentitiesPreserved,
    hashValidation: report.hashValidation
  };
  console.log(JSON.stringify(summary, null, 2));
  for (const row of report.rows) {
    console.log(
      [
        row.action.padEnd(17),
        row.email,
        row.action === 'migrated' ? `→ ${row.identityUserId}` : '',
        `password:${row.password}`,
        row.roles.length ? `roles:${row.roles.join('+')}` : '',
        row.externalIdentities ? `external:${row.externalIdentities}` : '',
        row.reason ? `(${row.reason})` : ''
      ]
        .filter(Boolean)
        .join('  ')
    );
  }
  if (!apply && report.migrated > 0)
    console.log('\nDry run only. Re-run with --apply to perform the migration.');
}
