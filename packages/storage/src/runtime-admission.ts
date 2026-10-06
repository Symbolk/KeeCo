import pg from 'pg';
import type { AppConfig, DatabaseConfig } from '@keeco/config';

export class RuntimeAdmissionError extends Error {
  constructor(
    readonly code:
      | 'runtime_owner_present'
      | 'trial_configuration_invalid'
      | 'trial_api_only'
      | 'trial_migration_required'
  ) {
    super(code);
  }
}

const REQUIRED_TRIAL_MIGRATIONS = [
  '0161_runtime_input_processing_evidence.sql',
  '0162_workflow_runtime_interactions.sql',
  '0163_cordis_versions_and_assistant_bindings.sql',
  '0164_unified_sessions.sql',
  '0165_session_delegations.sql',
  '0166_collaboration_session_binding.sql',
  '0167_session_resources_surfaces_delivery.sql',
  '0168_session_dispatch_control.sql',
  '0169_session_goal_authorization.sql',
  '0170_session_surface_provenance.sql',
  '0171_native_tool_dispatch_intents.sql',
  '0172_session_resource_provenance.sql',
  '0173_session_question_provenance.sql',
  '0174_session_control_intents.sql',
  '0175_session_fork_origin.sql',
  '0176_session_delivery_provenance.sql',
  '0177_skill_upgrade_session_identity.sql',
  '0178_session_agent_message_identity.sql',
  '0179_session_historical_timeline.sql',
  '0180_session_retired_alias_guard.sql',
  '0181_session_question_dispatch_gate.sql',
  '0182_retired_product_write_guard.sql',
  '0183_session_question_answer_recovery.sql'
];

/** Trial startup requires the new persistence protocols before any writer mounts. */
export async function assertTrialSchema(database: DatabaseConfig): Promise<void> {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(database.schema))
    throw new RuntimeAdmissionError('trial_configuration_invalid');
  const client = new pg.Client({
    connectionString: database.connectionString,
    connectionTimeoutMillis: 5000
  });
  try {
    await client.connect();
    const result = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM "${database.schema}".keeco_schema_migrations WHERE name = ANY($1::text[])`,
      [REQUIRED_TRIAL_MIGRATIONS]
    );
    if (result.rows[0]?.count !== REQUIRED_TRIAL_MIGRATIONS.length)
      throw new RuntimeAdmissionError('trial_migration_required');
  } finally {
    await client.end();
  }
}

/** A deployment guard, not a Run lease or another execution authority.
 * All entrypoints share the schema lock; trial API and migrations are exclusive.
 * Older binaries do not participate: operators must stop them before cutover. */
export async function acquireRuntimeAdmission(
  database: DatabaseConfig,
  exclusive: boolean,
  onLost: () => void,
  executionAuthority?: string
): Promise<{ release(): Promise<void> }> {
  const client = new pg.Client({
    connectionString: database.connectionString,
    connectionTimeoutMillis: 5000,
    application_name: 'keeco-runtime-admission',
    keepAlive: true,
    keepAliveInitialDelayMillis: 1000
  });
  let releasing = false;
  let lost = false;
  const fail = () => {
    if (releasing || lost) return;
    lost = true;
    onLost();
  };
  client.on('error', fail);
  client.on('end', fail);
  try {
    await client.connect();
    const fn = exclusive ? 'pg_try_advisory_lock' : 'pg_try_advisory_lock_shared';
    const result = await client.query<{ acquired: boolean }>(
      `SELECT ${fn}(hashtext('keeco:runtime-admission'), hashtext($1)) AS acquired`,
      [database.schema]
    );
    if (!result.rows[0]?.acquired) throw new RuntimeAdmissionError('runtime_owner_present');
    if (executionAuthority !== undefined) {
      const owner = await client.query<{ acquired: boolean }>(
        "SELECT pg_try_advisory_lock(hashtext('keeco:execution-owner'),hashtext($1)) AS acquired",
        [JSON.stringify([database.schema, executionAuthority])]
      );
      if (!owner.rows[0]?.acquired) throw new RuntimeAdmissionError('runtime_owner_present');
    }
  } catch (error) {
    releasing = true;
    await client.end().catch(() => {});
    throw error;
  }
  return {
    async release() {
      if (releasing) return;
      releasing = true;
      await client.end();
    }
  };
}

export function assertTrialEntrypoint(config: AppConfig, role: 'api' | 'worker' | 'acp'): void {
  if (config.runtime.deploymentMode !== 'single-process-trial') return;
  if (role !== 'api') throw new RuntimeAdmissionError('trial_api_only');
  if (
    !config.database ||
    !config.artifacts?.directory ||
    config.runtime.maxConcurrentAttempts !== 1
  )
    throw new RuntimeAdmissionError('trial_configuration_invalid');
}
