import {
  applyDomainMigrations,
  type SqliteDriverPort,
  type SqliteDriverStatement,
  type SqliteDriverValue
} from '@keeco/storage/driver';
type SqliteDatabase = Pick<SqliteDriverPort, 'query' | 'transaction' | 'coordinate' | 'migrate'>;
type SqliteStatement = Omit<SqliteDriverStatement, 'params'> & {
  params?: SqliteDriverValue[];
  repeatableRead?: true;
};
import {
  pluginOwnerKey,
  pluginOwnerSchema,
  pluginComponentBindingSchema,
  type PluginOwner
} from '@keeco/contracts';
import {
  emptyStandardState,
  StandardPluginError,
  type StandardAssetRecord,
  type StandardPluginStore,
  type StandardState
} from './standard-types.js';
import type { PluginComponentBinding } from './standard-types.js';

/** Keep unchanged package history in SQLite. Only changed array entries cross the
 * worker boundary; the revision check and the serving projection share one transaction. */
function updateStandardState(
  owner: string,
  revision: number,
  previous: StandardState,
  next: StandardState
): SqliteStatement[] {
  const statements: SqliteStatement[] = [
    {
      sql: 'UPDATE standard_plugin_state SET revision=revision+1 WHERE owner_key=? AND revision=? RETURNING revision',
      params: [owner, revision],
      expectRows: 1
    }
  ];
  for (const field of Object.keys(next) as (keyof StandardState)[]) {
    const before = previous[field];
    const after = next[field];
    const edits: Record<string, unknown> = {};
    for (const [index, entry] of after.entries()) {
      if (index >= before.length || JSON.stringify(entry) !== JSON.stringify(before[index]))
        edits[index] = entry;
    }
    if (before.length === after.length && !Object.keys(edits).length) continue;
    const path = '$.' + field;
    statements.push({
      sql: `WITH edits AS MATERIALIZED (SELECT CAST(key AS INTEGER) AS i,value FROM json_each(?))
        UPDATE standard_plugin_state SET state=json_set(state,?,json((
          SELECT json_group_array(json(value)) FROM (
            SELECT old.key AS i,old.value FROM json_each(state,?) old
            WHERE old.key < ? AND old.key NOT IN (SELECT i FROM edits)
            UNION ALL SELECT i,value FROM edits ORDER BY i
          )
        ))) WHERE owner_key=?`,
      params: [JSON.stringify(edits), path, path, after.length, owner]
    });
  }
  return statements;
}

/** Personal-local adapter. The database's OS lock excludes other processes;
 * all service instances share its coordination locks. Owner IO never holds a SQL transaction. */
export class SqliteStandardPluginStore implements StandardPluginStore {
  readonly standardDurability = 'sqlite' as const;
  private readonly standardStateCache = new Map<
    string,
    { tenantId: string; revision: number; state: StandardState }
  >();
  private constructor(
    private readonly db: SqliteDatabase,
    readonly ownerOf: (tenantId: string) => Promise<PluginOwner>
  ) {}
  static async open(db: SqliteDatabase, ownerOf: (tenantId: string) => Promise<PluginOwner>) {
    const domain = 'standard-plugins';
    // The tenant-keyed development schema and the owner-keyed schema shipped
    // with different v1/v2 receipts. Replay each recorded lineage unchanged.
    const initialReceipt = (
      await db.query('SELECT checksum FROM keeco_domain_migrations WHERE domain=? AND version=1', [
        domain
      ])
    ).rows[0]?.checksum;
    const admissions = {
      sql: `CREATE TABLE plugin_component_admissions (
          owner_key TEXT NOT NULL REFERENCES standard_plugin_state(owner_key) ON DELETE CASCADE,
          tenant_id TEXT NOT NULL, installation_id TEXT NOT NULL, component_id TEXT NOT NULL,
          package_id TEXT NOT NULL, package_key TEXT NOT NULL, package_digest TEXT NOT NULL,
          control_version INTEGER NOT NULL, resource_id TEXT NOT NULL,
          requires_code_approval INTEGER NOT NULL, code_approved INTEGER NOT NULL,
          PRIMARY KEY(owner_key,installation_id,component_id))`
    };
    const projection = [
      { sql: 'ALTER TABLE plugin_component_admissions ADD COLUMN user_scope_id TEXT' },
      { sql: 'ALTER TABLE plugin_component_admissions ADD COLUMN assets TEXT' },
      {
        sql: `UPDATE plugin_component_admissions AS a SET (user_scope_id, assets) = (
              SELECT json_extract(i.value,'$.scopeId'), (
                SELECT json_group_array(json(asset.value)) FROM json_each(r.value,'$.assets') asset
                WHERE json_extract(asset.value,'$.path') IN (SELECT value FROM json_each(c.value,'$.assetPaths'))
              )
              FROM standard_plugin_state s, json_each(s.state,'$.installations') i,
                json_each(s.state,'$.revisions') r, json_each(r.value,'$.components') c
              WHERE s.owner_key=a.owner_key AND s.tenant_id=a.tenant_id
                AND json_extract(i.value,'$.id')=a.installation_id AND json_extract(i.value,'$.scopeKind')='user'
                AND json_extract(r.value,'$.packageId')=a.package_id AND json_extract(r.value,'$.digest')=a.package_digest
                AND json_extract(c.value,'$.id')=a.component_id
            )`
      }
    ];
    // The retired app-store fence domain left ABORT triggers on this table in
    // databases created before it was removed from the codebase. They require
    // EVERY update to raise the revision, which the split transaction below
    // (one revision bump plus per-field state edits) cannot honour. Integrity
    // now rests on the optimistic revision guard and the transactStandard
    // invariants, matching the fresh-database schema which never had them.
    const retireFenceTriggers = [
      'app_store_standard_state_insert',
      'app_store_standard_state_update',
      'app_store_standard_state_delete'
    ].map((name) => ({ sql: `DROP TRIGGER IF EXISTS ${name}` }));
    if (initialReceipt === 'eef7aa62cfc8132697173854a4c3488f4c3132b941b047dd29de83ff02c71583') {
      const legacyVersion1 = {
        version: 1,
        statements: [
          {
            sql: 'CREATE TABLE standard_plugin_state(tenant_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, state TEXT NOT NULL)'
          }
        ]
      };
      const legacyVersion2 = {
        version: 2,
        statements: [
          { sql: 'ALTER TABLE standard_plugin_state ADD COLUMN owner_key TEXT' },
          { sql: 'ALTER TABLE standard_plugin_state ADD COLUMN owner TEXT' },
          {
            sql: 'CREATE UNIQUE INDEX standard_plugin_state_owner ON standard_plugin_state(owner_key)'
          },
          admissions
        ]
      };
      // Never infer ownership for rows from a host that did not finish adopting its data.
      const legacyVersion3 = {
        version: 3,
        statements: [
          {
            sql: `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM standard_plugin_state
                WHERE owner IS NULL OR owner_key IS NULL OR json_valid(owner) <> 1
                OR owner_key IS NOT (json_extract(owner,'$.kind') || ':' || json_extract(owner,'$.id')))`,
            expectRows: 1
          },
          ...projection
        ]
      };
      const legacyVersion4 = { version: 4, statements: retireFenceTriggers };
      const current = Number(
        (await db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [domain]))
          .rows[0]?.['version'] ?? 0
      );
      if (current < 3) {
        await applyDomainMigrations(db, domain, [legacyVersion1, legacyVersion2]);
        await adoptTenantKeyedRows(db, ownerOf);
      }
      await applyDomainMigrations(db, domain, [
        legacyVersion1,
        legacyVersion2,
        legacyVersion3,
        legacyVersion4
      ]);
    } else {
      await applyDomainMigrations(db, domain, [
        {
          version: 1,
          statements: [
            {
              sql: `CREATE TABLE standard_plugin_state(
          owner_key TEXT PRIMARY KEY, owner TEXT NOT NULL,
          tenant_id TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL, state TEXT NOT NULL)`
            },
            admissions
          ]
        },
        { version: 2, statements: projection },
        { version: 3, statements: retireFenceTriggers }
      ]);
    }
    return new SqliteStandardPluginStore(db, async (tenantId) =>
      pluginOwnerSchema.parse(await ownerOf(tenantId))
    );
  }
  async transactStandard<T>(tenantId: string, mutate: (state: StandardState) => T): Promise<T> {
    const owner = await this.ownerOf(tenantId);
    const ownerKey = pluginOwnerKey(owner);
    return this.db.coordinate(`standard-state:${ownerKey}`, async () => {
      const row = (
        await this.db.query(
          'SELECT owner,tenant_id,revision,state FROM standard_plugin_state WHERE owner_key=?',
          [ownerKey]
        )
      ).rows[0];
      if (
        row &&
        (row.tenant_id !== tenantId || pluginOwnerKey(JSON.parse(String(row.owner))) !== ownerKey)
      )
        throw new StandardPluginError('conflict', 'Plugin owner partition changed');
      const state: StandardState = row ? JSON.parse(String(row.state)) : emptyStandardState();
      const result = structuredClone(mutate(state));
      for (const values of Object.values(state)) {
        if (values.some((value: { tenantId: string }) => value.tenantId !== tenantId))
          throw new StandardPluginError('conflict', 'Cross-partition standard state');
      }
      for (const field of ['packages', 'installations', 'revisions'] as const)
        if (
          state[field].some((record) => !record.owner || pluginOwnerKey(record.owner) !== ownerKey)
        )
          throw new StandardPluginError('conflict', 'Cross-owner plugin record');
      for (const field of ['packages', 'installations', 'imports', 'audits'] as const) {
        if (new Set(state[field].map((r) => r.id)).size !== state[field].length)
          throw new StandardPluginError('conflict', 'Duplicate standard identity');
      }
      for (const field of ['installations', 'imports'] as const) {
        if (new Set(state[field].map((r) => r.idempotencyKey)).size !== state[field].length)
          throw new StandardPluginError('conflict', 'Duplicate idempotency key');
      }
      const serialized = JSON.stringify(state);
      // Discovery and invocation revalidation must not write the whole owner
      // document. The coordination lock still serializes real mutations.
      if (row && serialized === row.state) return result;
      // This indexed serving projection is derived in the SAME state transaction.
      // Domain SQL checks it without reparsing every package/audit on every row read.
      const admissions = componentAdmissions(ownerKey, tenantId, state);
      await this.db.transaction([
        ...(row
          ? updateStandardState(
              ownerKey,
              Number(row.revision),
              JSON.parse(String(row.state)),
              state
            )
          : [
              {
                sql: 'INSERT INTO standard_plugin_state(owner_key,owner,tenant_id,revision,state) VALUES(?,?,?,1,?)',
                params: [ownerKey, JSON.stringify(owner), tenantId, serialized]
              }
            ]),
        ...admissions
      ]);
      return result;
    });
  }
  /** Read-only snapshot. The revision cache avoids reparsing the owner document; every
   * mutation advances the stored revision inside its own transaction. */
  async readStandard<T>(tenantId: string, read: (state: StandardState) => T): Promise<T> {
    const ownerKey = pluginOwnerKey(await this.ownerOf(tenantId));
    const meta = (
      await this.db.query('SELECT revision FROM standard_plugin_state WHERE owner_key=?', [ownerKey])
    ).rows[0];
    if (!meta) return structuredClone(read(emptyStandardState()));
    const cached = this.standardStateCache.get(ownerKey);
    if (cached && cached.tenantId === tenantId && cached.revision === Number(meta.revision))
      return structuredClone(read(cached.state));
    const row = (
      await this.db.query(
        'SELECT owner,tenant_id,revision,state FROM standard_plugin_state WHERE owner_key=?',
        [ownerKey]
      )
    ).rows[0];
    if (!row) return structuredClone(read(emptyStandardState()));
    if (row.tenant_id !== tenantId || pluginOwnerKey(JSON.parse(String(row.owner))) !== ownerKey)
      throw new StandardPluginError('conflict', 'Plugin owner partition changed');
    const state: StandardState = JSON.parse(String(row.state));
    this.standardStateCache.set(ownerKey, {
      tenantId,
      revision: Number(row.revision),
      state
    });
    return structuredClone(read(state));
  }
  /** Owner and parsed state for authorization lookups. Only the revision counter is read
   * while the parsed owner document is cached. */
  private async authorizationState(
    tenantId: string
  ): Promise<{ owner: PluginOwner; state: StandardState } | null> {
    const owner = await this.ownerOf(tenantId);
    const ownerKey = pluginOwnerKey(owner);
    const meta = (
      await this.db.query('SELECT revision FROM standard_plugin_state WHERE owner_key=?', [ownerKey])
    ).rows[0];
    if (!meta) return null;
    const cached = this.standardStateCache.get(ownerKey);
    if (cached && cached.tenantId === tenantId && cached.revision === Number(meta.revision))
      return { owner, state: cached.state };
    const row = (
      await this.db.query(
        'SELECT owner,tenant_id,revision,state FROM standard_plugin_state WHERE owner_key=?',
        [ownerKey]
      )
    ).rows[0];
    if (!row) return null;
    if (row.tenant_id !== tenantId || pluginOwnerKey(JSON.parse(String(row.owner))) !== ownerKey)
      throw new StandardPluginError('conflict', 'Plugin owner partition changed');
    const state: StandardState = JSON.parse(String(row.state));
    this.standardStateCache.set(ownerKey, {
      tenantId,
      revision: Number(row.revision),
      state
    });
    return { owner, state };
  }
  /** Row filters mirror the serving projection predicate. */
  private installationScopeOf(
    owner: PluginOwner,
    state: StandardState,
    tenantId: string,
    installationId: string
  ) {
    const matches = state.installations.filter(
      (installation) =>
        installation.id === installationId &&
        installation.tenantId === tenantId &&
        installation.owner?.kind === owner.kind &&
        installation.owner?.id === owner.id &&
        typeof installation.scopeKind === 'string'
    );
    if (matches.length !== 1) return null;
    const installation = matches[0];
    if (!installation) return null;
    return {
      scopeKind: installation.scopeKind,
      scopeId: installation.scopeId === null ? null : String(installation.scopeId)
    };
  }
  /** Scope lookup for authorization. */
  async installationScope(tenantId: string, installationId: string) {
    const snapshot = await this.authorizationState(tenantId);
    if (!snapshot) return null;
    return this.installationScopeOf(snapshot.owner, snapshot.state, tenantId, installationId);
  }
  /** Batch scope lookup: one owner/revision read serves every installation id. */
  async installationScopes(tenantId: string, installationIds: readonly string[]) {
    const scopes = new Map<string, { scopeKind: string; scopeId: string | null }>();
    if (!installationIds.length) return scopes;
    const snapshot = await this.authorizationState(tenantId);
    if (!snapshot) return scopes;
    for (const installationId of new Set(installationIds)) {
      const scope = this.installationScopeOf(
        snapshot.owner,
        snapshot.state,
        tenantId,
        installationId
      );
      if (scope) scopes.set(installationId, scope);
    }
    return scopes;
  }
  /** Repeated by the original domain DB at each read/write and before disclosure.
   * A management request may revoke intent while a consumer awaits network IO. */
  async componentUseGuard(
    tenantId: string,
    binding: PluginComponentBinding
  ): Promise<SqliteStatement> {
    const owner = pluginOwnerKey(await this.ownerOf(tenantId));
    return {
      sql: `SELECT 1 FROM plugin_component_admissions WHERE owner_key=? AND tenant_id=?
        AND installation_id=? AND package_id=? AND control_version=? AND component_id=? AND resource_id=?
        AND package_key=? AND package_digest=? AND (requires_code_approval=0 OR code_approved=1)`,
      params: [
        owner,
        tenantId,
        binding.installationId,
        binding.packageId,
        binding.controlVersion,
        binding.componentId,
        binding.resourceId,
        binding.packageKey,
        binding.packageDigest
      ],
      expectRows: 1,
      repeatableRead: true
    };
  }
  /** Read the atomically maintained serving projection without copying package bytes or audit history. */
  async resolveUserComponent(
    tenantId: string,
    subjectId: string,
    packageKey: string,
    componentId: string,
    installationId?: string,
    owner?: PluginOwner
  ): Promise<{ binding: PluginComponentBinding; assets: StandardAssetRecord[] } | null> {
    const ownerKey = pluginOwnerKey(owner ?? (await this.ownerOf(tenantId)));
    const rows = (
      await this.db.query(
        `SELECT a.installation_id AS installationId,a.package_id AS packageId,
        a.package_key AS packageKey,a.package_digest AS packageDigest,
        a.control_version AS controlVersion,a.component_id AS componentId,a.resource_id AS resourceId,
        a.assets
       FROM plugin_component_admissions a
       WHERE a.owner_key=? AND a.tenant_id=? AND a.package_key=? AND a.component_id=?
         AND a.user_scope_id=? AND a.assets IS NOT NULL
         AND (a.requires_code_approval=0 OR a.code_approved=1)
         ${installationId ? 'AND a.installation_id=?' : ''}`,
        [
          ownerKey,
          tenantId,
          packageKey,
          componentId,
          subjectId,
          ...(installationId ? [installationId] : [])
        ]
      )
    ).rows;
    if (rows.length > 1) throw new StandardPluginError('conflict', 'Ambiguous plugin contribution');
    const row = rows[0];
    if (!row) return null;
    const { assets, ...binding } = row;
    return {
      binding: pluginComponentBindingSchema.parse(binding),
      assets: JSON.parse(String(assets)) as StandardAssetRecord[]
    };
  }
  withStandardTransitionLock<T>(
    tenantId: string,
    installationId: string,
    run: () => Promise<T>
  ): Promise<T> {
    return this.db.coordinate(`standard-transition:${tenantId}:${installationId}`, run);
  }
  async pendingStandardTransitions(
    limit: number,
    after?: { tenantId: string; installationId: string }
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
      throw new RangeError('Invalid transition scan limit');
    const query = `SELECT s.tenant_id AS tenantId,json_extract(c.value,'$.installationId') AS installationId
      FROM standard_plugin_state s,json_each(s.state,'$.controls') c
      WHERE json_extract(c.value,'$.phase') IN ('activating','activation_failed','releasing')`;
    const read = (cursor?: typeof after) =>
      this.db.query(
        query +
          (cursor
            ? ` AND (s.tenant_id>? OR (s.tenant_id=? AND json_extract(c.value,'$.installationId')>?))`
            : '') +
          ' ORDER BY tenantId,installationId LIMIT ?',
        cursor ? [cursor.tenantId, cursor.tenantId, cursor.installationId, limit] : [limit]
      );
    let rows = (await read(after)).rows;
    if (after && !rows.length) rows = (await read()).rows;
    return rows.map((r) => ({
      tenantId: String(r.tenantId),
      installationId: String(r.installationId)
    }));
  }
  async activeStandardInstallations(
    limit: number,
    after?: { tenantId: string; installationId: string }
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
      throw new RangeError('Invalid scan limit');
    const result = await this.db.query(
      `SELECT s.tenant_id AS tenantId,json_extract(i.value,'$.id') AS installationId
      FROM standard_plugin_state s,json_each(s.state,'$.installations') i
      WHERE json_extract(i.value,'$.desiredState')='enabled' AND json_extract(i.value,'$.observedState') IN ('active','partially_active')
      ${after ? "AND (s.tenant_id>? OR (s.tenant_id=? AND json_extract(i.value,'$.id')>?))" : ''}
      ORDER BY tenantId,installationId LIMIT ?`,
      after ? [after.tenantId, after.tenantId, after.installationId, limit] : [limit]
    );
    return result.rows.map((row) => ({
      tenantId: String(row.tenantId),
      installationId: String(row.installationId)
    }));
  }
}

/** The tenant-keyed lineage never persisted an owner, and no shipped host
 * recorded one between versions 2 and 3. The trusted host adopts each
 * unclaimed row through ownerOf — the same authority that owns every new
 * write — so ownership is asserted by the host, never inferred from the data. */
async function adoptTenantKeyedRows(
  db: SqliteDatabase,
  ownerOf: (tenantId: string) => Promise<PluginOwner>
) {
  const rows = (
    await db.query(
      'SELECT tenant_id,state FROM standard_plugin_state WHERE owner IS NULL AND owner_key IS NULL'
    )
  ).rows;
  for (const row of rows) {
    const tenantId = String(row.tenant_id);
    const owner = pluginOwnerSchema.parse(await ownerOf(tenantId));
    const state = JSON.parse(String(row.state)) as StandardState;
    for (const values of [state.packages ?? [], state.installations ?? [], state.revisions ?? []])
      if (values.some((record) => record.tenantId !== tenantId))
        throw new StandardPluginError('conflict', 'Cross-partition standard state');
    state.packages = (state.packages ?? []).map((record) => ({ ...record, owner }));
    state.installations = (state.installations ?? []).map((record) => ({ ...record, owner }));
    state.revisions = (state.revisions ?? []).map((record) => ({ ...record, owner }));
    await db.coordinate(`standard-state:${pluginOwnerKey(owner)}`, async () => {
      await db.transaction([
        {
          // The app-store data-scope triggers require every update to advance
          // the revision by exactly one and never reassign tenant or rowid.
          sql: 'UPDATE standard_plugin_state SET owner=?,owner_key=?,state=?,revision=revision+1 WHERE tenant_id=? AND owner IS NULL AND owner_key IS NULL',
          params: [JSON.stringify(owner), pluginOwnerKey(owner), JSON.stringify(state), tenantId],
          expectRows: 1
        }
      ]);
    });
  }
}

/** Serving authorization is committed atomically with the installation state. */
function componentAdmissions(
  ownerKey: string,
  tenantId: string,
  state: StandardState
): SqliteStatement[] {
  const admissions: SqliteStatement[] = [
    { sql: 'DELETE FROM plugin_component_admissions WHERE owner_key=?', params: [ownerKey] }
  ];
  for (const installation of state.installations) {
    const control = state.controls.find((entry) => entry.installationId === installation.id);
    const revision = state.revisions.find((entry) => entry.packageId === installation.packageId);
    const pkg = state.packages.find((entry) => entry.id === installation.packageId);
    if (
      installation.desiredState !== 'enabled' ||
      !['active', 'partially_active'].includes(installation.observedState) ||
      control?.phase !== 'idle' ||
      !revision ||
      pkg?.status !== 'available'
    )
      continue;
    const approved =
      state.audits.findLast(
        (audit) =>
          ['code_approved', 'code_revoked'].includes(audit.action) &&
          audit.detail.packageId === pkg.id &&
          audit.detail.digest === revision.digest
      )?.action === 'code_approved';
    for (const acquisition of control.acquisitions) {
      const component = revision.components.find((entry) => entry.id === acquisition.componentId);
      if (
        !component ||
        acquisition.released ||
        !acquisition.resourceId ||
        acquisition.failure ||
        acquisition.controlVersion !== installation.controlVersion ||
        acquisition.packageId !== pkg.id
      )
        continue;
      admissions.push({
        sql: `INSERT INTO plugin_component_admissions
            (owner_key,tenant_id,installation_id,component_id,package_id,package_key,package_digest,control_version,resource_id,requires_code_approval,code_approved,user_scope_id,assets)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        params: [
          ownerKey,
          tenantId,
          installation.id,
          component.id,
          pkg.id,
          pkg.packageKey,
          revision.digest,
          installation.controlVersion,
          acquisition.resourceId,
          ['bundle-host', 'client-module'].includes(component.kind) ? 1 : 0,
          approved ? 1 : 0,
          installation.scopeKind === 'user' ? installation.scopeId : null,
          JSON.stringify(
            revision.assets.filter((asset) => component.assetPaths.includes(asset.path))
          )
        ]
      });
    }
  }
  return admissions;
}
