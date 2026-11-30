import { SqliteOwnerError } from '@keeco/storage';
import type { DomainMigrationDatabase } from '@keeco/storage/driver';

/**
 * Drops Kee workspace triggers left on personal SQLite databases.
 * Versions 1–12 of `kee-workspace` already have recorded checksums, so this
 * appends the same drop as each missing version through 13 instead of
 * replaying the historical schema. A database that never opened the workspace
 * or the conversation-authority domain is left untouched.
 */
const KEE_WORKSPACE_RETIREMENT_VERSION = 13;
const KEE_CONVERSATION_RETIREMENT_VERSION = 3;

const KEE_TRIGGER_NAMES = [
  'kee_receive_decision',
  'kee_receive_correction',
  'kee_receive_restored_decision',
  'kee_record_attempt',
  'kee_stop_dismissed_attention',
  'kee_observe_note',
  'kee_close_attention_version',
  'kee_reconsider_sources',
  'kee_bind_event_identity',
  'kee_observation_time',
  'kee_instruction_grant_insert',
  'kee_instruction_grant_update',
  'kee_record_delivery',
  'kee_bind_conversation_run'
] as const;

const dropKeeTriggers = KEE_TRIGGER_NAMES.map((name) => ({
  sql: `DROP TRIGGER IF EXISTS ${name}`
}));

const dropConversationTrigger = [{ sql: 'DROP TRIGGER IF EXISTS kee_bind_conversation_run' }];

async function domainVersion(db: DomainMigrationDatabase, domain: string) {
  const recorded = await db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
    domain
  ]);
  return Number(recorded.rows[0]?.version ?? 0);
}

async function retireDomain(
  db: DomainMigrationDatabase,
  domain: string,
  current: number,
  target: number,
  statements: readonly { sql: string }[]
) {
  if (current > target) throw new SqliteOwnerError('sqlite_domain_schema_newer_than_runtime');
  if (current === 0) return;
  for (let version = current + 1; version <= target; version += 1)
    await db.migrate(domain, version, statements);
  if (current >= target) await db.migrate(domain, target, statements);
}

export async function retireKeeWorkspace(db: DomainMigrationDatabase) {
  const workspace = await domainVersion(db, 'kee-workspace');
  const conversation = await domainVersion(db, 'kee-conversation-authority');
  if (workspace === 0 && conversation === 0) return;
  await retireDomain(
    db,
    'kee-workspace',
    workspace,
    KEE_WORKSPACE_RETIREMENT_VERSION,
    dropKeeTriggers
  );
  if (workspace === 0)
    await retireDomain(
      db,
      'kee-conversation-authority',
      conversation,
      KEE_CONVERSATION_RETIREMENT_VERSION,
      dropConversationTrigger
    );
}
