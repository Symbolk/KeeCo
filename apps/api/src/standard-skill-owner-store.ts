import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type { SqliteDatabase } from '@keeco/storage';
import type { StandardResourceContext } from '@keeco/plugin-platform';

type State = 'preparing' | 'active' | 'releasing' | 'released';
interface OwnerRow extends QueryResultRow {
  fingerprint: string;
  skill_key: string;
  skill_id: string | null;
  revision_id: string | null;
  manifest_digest: string | null;
  publication_digest: string | null;
  state: State;
}
type Patch = Partial<
  Pick<OwnerRow, 'state' | 'skill_id' | 'revision_id' | 'manifest_digest' | 'publication_digest'>
>;
interface OwnerOperations {
  ensure(
    context: StandardResourceContext,
    fingerprint: string,
    key: string,
    initial: 'preparing' | 'released'
  ): Promise<OwnerRow>;
  update(context: StandardResourceContext, expected: State, patch: Patch): Promise<void>;
  activeRun(tenantId: string, revisionId: string): Promise<{ id: string } | null>;
}
export interface StandardSkillOwnerStore {
  withKey<T>(
    context: StandardResourceContext,
    operation: (store: OwnerOperations) => Promise<T>
  ): Promise<T>;
  publicationOf(tenantId: string, key: string): Promise<string | null>;
}
function check(row: OwnerRow | undefined, fingerprint: string, key: string): OwnerRow {
  if (!row || row.fingerprint !== fingerprint || row.skill_key !== key)
    throw new Error('Standard skill acquisition identity changed');
  return row;
}
const columns = ['state', 'skill_id', 'revision_id', 'manifest_digest', 'publication_digest'];
function entries(patch: Patch) {
  return Object.entries(patch).map(([key, value]) => {
    if (!columns.includes(key)) throw new Error('Invalid skill owner update');
    return [key, value] as const;
  });
}
export class PgStandardSkillOwnerStore implements StandardSkillOwnerStore {
  constructor(private readonly pool: Pool) {}
  async publicationOf(tenantId: string, key: string) {
    return (
      (
        await this.pool.query<{ publication_digest: string }>(
          "SELECT publication_digest FROM standard_skill_owners WHERE tenant_id=$1 AND acquisition_key=$2 AND state='active'",
          [tenantId, key]
        )
      ).rows[0]?.publication_digest ?? null
    );
  }
  async withKey<T>(
    context: StandardResourceContext,
    operation: (store: OwnerOperations) => Promise<T>
  ) {
    const client = await this.pool.connect();
    const lock = `standard-skill:${context.actor.tenantId}:${context.acquisitionKey}`;
    try {
      await client.query('SELECT pg_advisory_lock(hashtextextended($1::text, 0))', [lock]);
      try {
        return await operation(this.operations(client));
      } finally {
        await client.query('SELECT pg_advisory_unlock(hashtextextended($1::text, 0))', [lock]);
      }
    } finally {
      client.release();
    }
  }
  private operations(client: PoolClient): OwnerOperations {
    return {
      ensure: async (context, fingerprint, key, initial) => {
        await client.query(
          `INSERT INTO standard_skill_owners
          (tenant_id,acquisition_key,installation_id,fingerprint,skill_key,state,released_at)
          VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $6='released' THEN now() ELSE NULL END)
          ON CONFLICT(tenant_id,acquisition_key) DO NOTHING`,
          [
            context.actor.tenantId,
            context.acquisitionKey,
            context.installationId,
            fingerprint,
            key,
            initial
          ]
        );
        const row = (
          await client.query<OwnerRow>(
            'SELECT * FROM standard_skill_owners WHERE tenant_id=$1 AND acquisition_key=$2',
            [context.actor.tenantId, context.acquisitionKey]
          )
        ).rows[0];
        return check(row, fingerprint, key);
      },
      update: async (context, expected, patch) => {
        const fields = entries(patch);
        const result = await client.query(
          `UPDATE standard_skill_owners SET ${fields.map(([key], i) => `${key}=$${i + 4}`).join(',')},updated_at=now()${patch.state === 'released' ? ',released_at=now()' : ''} WHERE tenant_id=$1 AND acquisition_key=$2 AND state=$3`,
          [
            context.actor.tenantId,
            context.acquisitionKey,
            expected,
            ...fields.map(([, value]) => value)
          ]
        );
        if (result.rowCount !== 1) throw new Error('Standard skill owner changed');
      },
      activeRun: async (tenantId, revisionId) =>
        (
          await client.query<{ id: string }>(
            "SELECT id FROM agent_runs WHERE tenant_id=$1 AND status IN ('pending','running','canceling') AND binding @> $2::jsonb LIMIT 1",
            [tenantId, JSON.stringify({ skills: [{ revisionId }] })]
          )
        ).rows[0] ?? null
    };
  }
}

/** The SQLite owner excludes other processes; coordination covers asynchronous artifact IO.
 * SQL triggers serialize run admission with lifecycle state, including writes through other services. */
export class SqliteStandardSkillOwnerStore implements StandardSkillOwnerStore, OwnerOperations {
  private constructor(private readonly db: SqliteDatabase) {}
  static async open(db: SqliteDatabase) {
    const fence = `WHEN NEW.binding IS NOT NULL AND EXISTS (
      SELECT 1 FROM json_each(NEW.binding,'$.skills') pin
      JOIN standard_skill_owners owner ON owner.tenant_id=NEW.tenant_id AND owner.revision_id=json_extract(pin.value,'$.revisionId')
      WHERE owner.state<>'active' OR NOT EXISTS (
        SELECT 1 FROM standard_plugin_state s,json_each(s.state,'$.installations') installation
        WHERE s.tenant_id=owner.tenant_id AND json_extract(installation.value,'$.id')=owner.installation_id
        AND json_extract(installation.value,'$.desiredState')='enabled'
        AND json_extract(installation.value,'$.observedState')='active'))
      BEGIN SELECT RAISE(ABORT,'standard skill revision is not accepting new runs'); END`;
    const fencePartiallyActive = `WHEN NEW.binding IS NOT NULL AND EXISTS (
      SELECT 1 FROM json_each(NEW.binding,'$.skills') pin
      JOIN standard_skill_owners owner ON owner.tenant_id=NEW.tenant_id AND owner.revision_id=json_extract(pin.value,'$.revisionId')
      WHERE owner.state<>'active' OR NOT EXISTS (
        SELECT 1 FROM standard_plugin_state s,json_each(s.state,'$.installations') installation
        WHERE s.tenant_id=owner.tenant_id AND json_extract(installation.value,'$.id')=owner.installation_id
        AND json_extract(installation.value,'$.desiredState')='enabled'
        AND json_extract(installation.value,'$.observedState') IN ('active','partially_active')))
      BEGIN SELECT RAISE(ABORT,'standard skill revision is not accepting new runs'); END`;
    const recorded = (
      await db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
        'standard-skill-owners'
      ])
    ).rows[0];
    const version = Number(recorded?.['version'] ?? 0);
    if (version <= 1)
      await db.migrate('standard-skill-owners', 1, [
        {
          sql: `
      CREATE TABLE standard_skill_owners(
        tenant_id TEXT NOT NULL,acquisition_key TEXT NOT NULL,installation_id TEXT NOT NULL,
        fingerprint TEXT NOT NULL,skill_key TEXT NOT NULL,skill_id TEXT,revision_id TEXT,
        manifest_digest TEXT,publication_digest TEXT,state TEXT NOT NULL CHECK(state IN ('preparing','active','releasing','released')),
        PRIMARY KEY(tenant_id,acquisition_key),UNIQUE(tenant_id,skill_key));
      CREATE UNIQUE INDEX standard_skill_owner_revision ON standard_skill_owners(tenant_id,revision_id) WHERE revision_id IS NOT NULL;
      CREATE TRIGGER standard_skill_run_insert BEFORE INSERT ON agent_runs ${fence};
      CREATE TRIGGER standard_skill_run_update BEFORE UPDATE OF binding ON agent_runs ${fence};
    `,
          script: true
        }
      ]);
    await db.migrate('standard-skill-owners', 2, [
      {
        sql: `
      DROP TRIGGER standard_skill_run_insert;
      DROP TRIGGER standard_skill_run_update;
      CREATE TRIGGER standard_skill_run_insert BEFORE INSERT ON agent_runs ${fencePartiallyActive};
      CREATE TRIGGER standard_skill_run_update BEFORE UPDATE OF binding ON agent_runs ${fencePartiallyActive};
    `,
        script: true
      }
    ]);
    return new SqliteStandardSkillOwnerStore(db);
  }
  withKey<T>(context: StandardResourceContext, operation: (store: OwnerOperations) => Promise<T>) {
    return this.db.coordinate(
      `standard-skill:${context.actor.tenantId}:${context.acquisitionKey}`,
      () => operation(this)
    );
  }
  async publicationOf(tenantId: string, key: string) {
    const row = (
      await this.db.query(
        "SELECT publication_digest FROM standard_skill_owners WHERE tenant_id=? AND acquisition_key=? AND state='active'",
        [tenantId, key]
      )
    ).rows[0];
    return row?.publication_digest ? String(row.publication_digest) : null;
  }
  async ensure(
    context: StandardResourceContext,
    fingerprint: string,
    key: string,
    initial: 'preparing' | 'released'
  ) {
    await this.db.query(
      'INSERT INTO standard_skill_owners(tenant_id,acquisition_key,installation_id,fingerprint,skill_key,state) VALUES(?,?,?,?,?,?) ON CONFLICT(tenant_id,acquisition_key) DO NOTHING',
      [
        context.actor.tenantId,
        context.acquisitionKey,
        context.installationId,
        fingerprint,
        key,
        initial
      ]
    );
    const row = (
      await this.db.query(
        'SELECT * FROM standard_skill_owners WHERE tenant_id=? AND acquisition_key=?',
        [context.actor.tenantId, context.acquisitionKey]
      )
    ).rows[0] as OwnerRow | undefined;
    return check(row, fingerprint, key);
  }
  async update(context: StandardResourceContext, expected: State, patch: Patch) {
    const fields = entries(patch);
    const result = await this.db.query(
      `UPDATE standard_skill_owners SET ${fields.map(([key]) => `${key}=?`).join(',')} WHERE tenant_id=? AND acquisition_key=? AND state=?`,
      [
        ...fields.map(([, value]) => value),
        context.actor.tenantId,
        context.acquisitionKey,
        expected
      ]
    );
    if (result.changes !== 1) throw new Error('Standard skill owner changed');
  }
  async activeRun(tenantId: string, revisionId: string) {
    const row = (
      await this.db.query(
        "SELECT id FROM agent_runs WHERE tenant_id=? AND status IN ('pending','running','canceling') AND EXISTS(SELECT 1 FROM json_each(binding,'$.skills') WHERE json_extract(value,'$.revisionId')=?) LIMIT 1",
        [tenantId, revisionId]
      )
    ).rows[0];
    return row ? { id: String(row.id) } : null;
  }
}
