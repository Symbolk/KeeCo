/**
 * Desktop-lite resource/surface/delivery stores (US09 twin of
 * `PgSessionResourceStore`). Relations live here; bytes never do —
 * (resourceId, versionRef) reference the artifacts/document authorities.
 *
 * Execution ownership: the PG twin gates delivery on
 * `keeco_owns_execution(execution_scope)`. With a single SQLite owner there is
 * no per-node predicate to evaluate, so the row carries an explicit
 * `execution_scope` written by the run-binding path (A04); only `local` rows
 * are executable here. A cloud-authority row replicating into this database
 * therefore stays read-only instead of being silently delivered.
 */

import type {
  DeliveryManifest,
  SessionResourceLink,
  SessionResourceRelation
} from '@keeco/contracts';
import { canonicalJson } from './canonical-json.js';
import type { SessionTenantScope } from './ports.js';
import type {
  ResourceLinkInput,
  SessionResourceStore,
  ValidationSnapshotEntry
} from './resources.js';
import type { SessionDeliveryStore } from './delivery.js';
import type { SessionSqlValue, SessionSqliteDatabase } from './sqlite.js';

interface LinkRow {
  id: string;
  session_id: string;
  relation: SessionResourceRelation;
  resource_id: string;
  version_ref: string;
  source_ref: string;
  audience: SessionResourceLink['audience'];
  source_input_seq: SessionSqlValue;
  answering_input_seq: SessionSqlValue;
  linked_at: SessionSqlValue;
  unlinked_at: SessionSqlValue;
}

const toLink = (row: LinkRow): SessionResourceLink => ({
  linkId: String(row.id),
  sessionId: String(row.session_id),
  relation: row.relation,
  resourceId: String(row.resource_id),
  versionRef: String(row.version_ref),
  sourceRef: String(row.source_ref),
  audience: row.audience,
  ...(row.source_input_seq !== null && row.source_input_seq !== undefined
    ? { sourceInputSeq: Number(row.source_input_seq) }
    : {}),
  ...(row.answering_input_seq !== null && row.answering_input_seq !== undefined
    ? { answeringInputSeq: Number(row.answering_input_seq) }
    : {}),
  linkedAt: new Date(Number(row.linked_at)).toISOString(),
  unlinkedAt:
    row.unlinked_at === null || row.unlinked_at === undefined
      ? null
      : new Date(Number(row.unlinked_at)).toISOString()
});

interface ManifestRow {
  tenant_id: string;
  source_input_seq: SessionSqlValue;
  answering_input_seq: SessionSqlValue;
  approved_by: string | null;
  id: string;
  session_id: string;
  items: string;
  targets: string;
  status: DeliveryManifest['status'];
  receipts: string;
  executing_targets: string;
  execution_scope: string;
}

const toManifest = (row: ManifestRow): DeliveryManifest => ({
  sourceInputSeq:
    row.source_input_seq === null || row.source_input_seq === undefined
      ? null
      : Number(row.source_input_seq),
  answeringInputSeq:
    row.answering_input_seq === null || row.answering_input_seq === undefined
      ? null
      : Number(row.answering_input_seq),
  manifestId: row.id,
  approvedBy: row.approved_by,
  sessionId: row.session_id,
  items: JSON.parse(row.items) as DeliveryManifest['items'],
  targets: JSON.parse(row.targets) as DeliveryManifest['targets'],
  status: row.status,
  receipts: JSON.parse(row.receipts) as DeliveryManifest['receipts']
});

export class SqliteSessionResourceStore implements SessionResourceStore, SessionDeliveryStore {
  constructor(private readonly database: SessionSqliteDatabase) {}

  /** Idempotent; a separate migration domain so v1 sessions stays frozen. */
  async initialize(): Promise<void> {
    await this.database.migrate('session-resources', 1, [
      {
        sql: `CREATE TABLE IF NOT EXISTS session_resource_links (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          relation TEXT NOT NULL,
          resource_id TEXT NOT NULL,
          version_ref TEXT NOT NULL,
          source_ref TEXT NOT NULL,
          audience TEXT NOT NULL,
          source_input_seq INTEGER,
          answering_input_seq INTEGER,
          linked_at INTEGER NOT NULL,
          unlinked_at INTEGER,
          UNIQUE (session_id, relation, resource_id, version_ref, source_ref))`
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS artifact_validations (
          tenant_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          resource_id TEXT NOT NULL,
          version_ref TEXT NOT NULL,
          state TEXT NOT NULL,
          validated_against TEXT NOT NULL DEFAULT '[]',
          failure TEXT,
          validated_by TEXT NOT NULL,
          validated_at INTEGER NOT NULL,
          PRIMARY KEY (session_id, resource_id, version_ref))`
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS session_delivery_manifests (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          items TEXT NOT NULL,
          targets TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'draft',
          receipts TEXT NOT NULL DEFAULT '[]',
          executing_targets TEXT NOT NULL DEFAULT '[]',
          execution_scope TEXT NOT NULL DEFAULT 'local',
          source_input_seq INTEGER,
          answering_input_seq INTEGER,
          approved_by TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL)`
      },
      {
        sql: 'CREATE INDEX IF NOT EXISTS session_resource_links_scope_idx ON session_resource_links(tenant_id,session_id,linked_at)'
      }
    ]);
  }

  // ---- resource links -----------------------------------------------------------------

  async insertLink(
    scope: SessionTenantScope,
    input: ResourceLinkInput & { sessionId: string; linkId: string; now: Date }
  ): Promise<{ outcome: 'linked' | 'duplicate'; link: SessionResourceLink }> {
    const inserted = await this.database.query(
      `INSERT INTO session_resource_links
         (id, tenant_id, session_id, relation, resource_id, version_ref, source_ref, audience,
          linked_at, source_input_seq, answering_input_seq)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT (session_id, relation, resource_id, version_ref, source_ref) DO NOTHING
       RETURNING *`,
      [
        input.linkId,
        scope.tenantId,
        input.sessionId,
        input.relation,
        input.resourceId,
        input.versionRef,
        input.sourceRef,
        input.audience,
        input.now.getTime(),
        input.sourceInputSeq ?? null,
        input.answeringInputSeq ?? null
      ]
    );
    if (inserted.rows.length === 1)
      return { outcome: 'linked', link: toLink(inserted.rows[0] as unknown as LinkRow) };
    const existing = await this.database.query(
      `SELECT * FROM session_resource_links
        WHERE session_id=? AND relation=? AND resource_id=? AND version_ref=? AND source_ref=?
          AND tenant_id=?`,
      [
        input.sessionId,
        input.relation,
        input.resourceId,
        input.versionRef,
        input.sourceRef,
        scope.tenantId
      ]
    );
    // The unique key is the identity: a concurrent inserter won, and the
    // duplicate branch must return that exact stored row.
    return {
      outcome: 'duplicate',
      link: toLink(existing.rows[0] as unknown as LinkRow)
    };
  }

  async unlinkLink(
    scope: SessionTenantScope,
    sessionId: string,
    linkId: string,
    now: Date
  ): Promise<SessionResourceLink | null> {
    const updated = await this.database.query(
      `UPDATE session_resource_links SET unlinked_at=?
        WHERE id=? AND session_id=? AND tenant_id=? AND unlinked_at IS NULL RETURNING *`,
      [now.getTime(), linkId, sessionId, scope.tenantId]
    );
    return updated.rows.length === 1 ? toLink(updated.rows[0] as unknown as LinkRow) : null;
  }

  async listLinks(
    scope: SessionTenantScope,
    sessionId: string,
    filter?: { relation?: SessionResourceRelation; activeOnly?: boolean }
  ): Promise<SessionResourceLink[]> {
    const result = await this.database.query(
      `SELECT * FROM session_resource_links WHERE session_id=? AND tenant_id=?
         AND (? IS NULL OR relation=?)
         AND (NOT ? OR unlinked_at IS NULL)
       ORDER BY linked_at, id`,
      [
        sessionId,
        scope.tenantId,
        filter?.relation ?? null,
        filter?.relation ?? null,
        filter?.activeOnly ? 1 : 0
      ]
    );
    return result.rows.map((row) => toLink(row as unknown as LinkRow));
  }

  async isResourceLinked(tenantId: string, resourceIds: readonly string[]): Promise<boolean> {
    const ids = [...new Set(resourceIds)].slice(0, 64);
    if (!ids.length) return false;
    const result = await this.database.query(
      `SELECT 1 FROM session_resource_links
        WHERE tenant_id=? AND unlinked_at IS NULL
          AND resource_id IN (${ids.map(() => '?').join(',')}) LIMIT 1`,
      [tenantId, ...ids]
    );
    return result.rows.length > 0;
  }

  async upsertValidation(input: {
    tenantId: string;
    sessionId: string;
    resourceId: string;
    versionRef: string;
    state: 'unverified' | 'verified' | 'stale' | 'failed';
    validatedAgainst: readonly ValidationSnapshotEntry[];
    failure?: string;
    validatedBy: string;
    now: Date;
  }): Promise<void> {
    await this.database.transaction([
      {
        sql: `INSERT INTO artifact_validations
          (tenant_id, session_id, resource_id, version_ref, state, validated_against, failure, validated_by, validated_at)
          VALUES (?,?,?,?,?,?,?,?,?)
          ON CONFLICT (session_id, resource_id, version_ref) DO UPDATE SET
            state=excluded.state, validated_against=excluded.validated_against,
            failure=excluded.failure, validated_by=excluded.validated_by, validated_at=excluded.validated_at`,
        params: [
          input.tenantId,
          input.sessionId,
          input.resourceId,
          input.versionRef,
          input.state,
          JSON.stringify(input.validatedAgainst),
          input.failure ?? null,
          input.validatedBy,
          input.now.getTime()
        ]
      }
    ]);
  }

  async getValidation(
    scope: SessionTenantScope,
    sessionId: string,
    resourceId: string,
    versionRef: string
  ): Promise<{
    state: 'unverified' | 'verified' | 'stale' | 'failed';
    validatedAgainst: readonly ValidationSnapshotEntry[];
  } | null> {
    const row = (
      await this.database.query(
        `SELECT state, validated_against FROM artifact_validations
          WHERE session_id=? AND resource_id=? AND version_ref=? AND tenant_id=?`,
        [sessionId, resourceId, versionRef, scope.tenantId]
      )
    ).rows[0];
    if (!row) return null;
    return {
      state: String(row['state']) as 'unverified' | 'verified' | 'stale' | 'failed',
      validatedAgainst: row['validated_against']
        ? (JSON.parse(String(row['validated_against'])) as ValidationSnapshotEntry[])
        : []
    };
  }

  async staleDependents(
    scope: SessionTenantScope,
    sessionId: string,
    toContentRef: string,
    now: Date
  ): Promise<number> {
    // Same predicate as `validated_against @> [{toContentRef}]`: membership of
    // one object in the pinned dependency snapshot, not substring matching.
    const updated = await this.database.query(
      `UPDATE artifact_validations SET state='stale', validated_at=?
        WHERE session_id=? AND tenant_id=? AND state='verified'
          AND EXISTS (SELECT 1 FROM json_each(artifact_validations.validated_against) v
            WHERE json_extract(v.value,'$.toContentRef')=?)`,
      [now.getTime(), sessionId, scope.tenantId, toContentRef]
    );
    return updated.changes;
  }

  // ---- delivery ---------------------------------------------------------------------------

  async insertManifest(row: {
    manifestId: string;
    tenantId: string;
    sessionId: string;
    items: DeliveryManifest['items'];
    targets: DeliveryManifest['targets'];
    sourceInputSeq?: number | null;
    answeringInputSeq?: number | null;
    now: Date;
  }): Promise<DeliveryManifest> {
    await this.database.transaction([
      {
        sql: `INSERT INTO session_delivery_manifests
          (id, tenant_id, session_id, items, targets, status, receipts, executing_targets,
           execution_scope, created_at, updated_at, source_input_seq, answering_input_seq)
          VALUES (?,?,?,?,?,'draft','[]','[]','local',?,?,?,?)
          ON CONFLICT (id) DO NOTHING`,
        params: [
          row.manifestId,
          row.tenantId,
          row.sessionId,
          JSON.stringify(row.items),
          JSON.stringify(row.targets),
          row.now.getTime(),
          row.now.getTime(),
          row.sourceInputSeq ?? null,
          row.answeringInputSeq ?? null
        ]
      }
    ]);
    const saved = (
      await this.database.query(
        'SELECT * FROM session_delivery_manifests WHERE id=? AND tenant_id=?',
        [row.manifestId, row.tenantId]
      )
    ).rows[0] as unknown as ManifestRow | undefined;
    if (
      !saved ||
      saved.session_id !== row.sessionId ||
      canonicalJson(JSON.parse(saved.items)) !== canonicalJson(row.items) ||
      canonicalJson(JSON.parse(saved.targets)) !== canonicalJson(row.targets)
    )
      throw new Error('manifest_identity_conflict');
    return toManifest(saved);
  }

  async pendingTargets(
    limit: number
  ): Promise<Array<{ tenantId: string; manifestId: string; targetId: string }>> {
    // Single owner: only `local` manifests are this process's to execute.
    const rows = (
      await this.database.query(
        `SELECT * FROM session_delivery_manifests
          WHERE execution_scope='local' AND status IN ('executing','partial','completed','failed')
          ORDER BY updated_at,id LIMIT ?`,
        [Math.max(1, Math.min(100, limit)) * 8]
      )
    ).rows as unknown as ManifestRow[];
    const pending: Array<{ tenantId: string; manifestId: string; targetId: string }> = [];
    for (const row of rows) {
      const manifest = toManifest(row);
      const executing = JSON.parse(row.executing_targets) as string[];
      for (const target of executing) {
        const receipt = manifest.receipts.find((r) => r.targetId === target);
        // A settled receipt needs no retry; an unknown outcome is retried and
        // may be replaced by a proven one (R08).
        if (receipt && receipt.outcome !== 'unknown') continue;
        pending.push({
          tenantId: row.tenant_id,
          manifestId: manifest.manifestId,
          targetId: target
        });
        if (pending.length >= limit) return pending;
      }
    }
    return pending;
  }

  async canExecuteManifest(scope: SessionTenantScope, manifestId: string): Promise<boolean> {
    const row = (
      await this.database.query(
        `SELECT 1 FROM session_delivery_manifests
          WHERE id=? AND tenant_id=? AND execution_scope='local'`,
        [manifestId, scope.tenantId]
      )
    ).rows[0];
    return Boolean(row);
  }

  async getManifest(
    scope: SessionTenantScope,
    manifestId: string
  ): Promise<DeliveryManifest | null> {
    const row = (
      await this.database.query(
        'SELECT * FROM session_delivery_manifests WHERE id=? AND tenant_id=?',
        [manifestId, scope.tenantId]
      )
    ).rows[0];
    return row ? toManifest(row as unknown as ManifestRow) : null;
  }

  async setApproval(input: {
    scope: SessionTenantScope;
    manifestId: string;
    approvedBy: string;
    now: Date;
  }): Promise<DeliveryManifest | null> {
    const updated = await this.database.query(
      `UPDATE session_delivery_manifests SET status='approved', approved_by=?, updated_at=?
        WHERE id=? AND tenant_id=? AND status IN ('draft','pending_approval') RETURNING *`,
      [input.approvedBy, input.now.getTime(), input.manifestId, input.scope.tenantId]
    );
    return updated.rows.length === 1 ? toManifest(updated.rows[0] as unknown as ManifestRow) : null;
  }

  async claimTarget(input: {
    scope: SessionTenantScope;
    manifestId: string;
    targetId: string;
  }): Promise<boolean> {
    const updated = await this.database.query(
      `UPDATE session_delivery_manifests
         SET executing_targets=json_insert(executing_targets,'$[#]',?), status='executing', updated_at=?
        WHERE id=? AND tenant_id=? AND execution_scope='local'
          AND NOT EXISTS (SELECT 1 FROM json_each(executing_targets) WHERE value=?)
       RETURNING id`,
      [input.targetId, Date.now(), input.manifestId, input.scope.tenantId, input.targetId]
    );
    return updated.rows.length === 1;
  }

  async appendReceipt(input: {
    scope: SessionTenantScope;
    manifestId: string;
    receipt: DeliveryManifest['receipts'][number];
    now: Date;
  }): Promise<DeliveryManifest> {
    return this.database.coordinate(
      `manifest:${input.scope.tenantId}:${input.manifestId}`,
      async () => {
        const row = (
          await this.database.query(
            'SELECT * FROM session_delivery_manifests WHERE id=? AND tenant_id=?',
            [input.manifestId, input.scope.tenantId]
          )
        ).rows[0] as unknown as ManifestRow | undefined;
        if (!row) throw new Error('manifest_not_found');
        const manifest = toManifest(row);
        const prior = manifest.receipts.find((r) => r.targetId === input.receipt.targetId);
        // One proven receipt stands; only an unknown outcome may be replaced,
        // and an unknown never overwrites a proven one (R08: no replay).
        if (prior && (prior.outcome !== 'unknown' || input.receipt.outcome === 'unknown'))
          return manifest;
        const receipts = [
          ...manifest.receipts.filter((r) => r.targetId !== input.receipt.targetId),
          input.receipt
        ];
        const terminal = receipts.length >= manifest.targets.length;
        const anyFailed = receipts.some((r) => r.outcome === 'failed');
        const anyUnknown = receipts.some((r) => r.outcome === 'unknown');
        const status: DeliveryManifest['status'] = !terminal
          ? 'executing'
          : anyFailed
            ? 'failed'
            : anyUnknown
              ? 'partial'
              : 'completed';
        const updated = await this.database.query(
          `UPDATE session_delivery_manifests SET receipts=?, status=?, updated_at=?
            WHERE id=? AND tenant_id=? RETURNING *`,
          [
            JSON.stringify(receipts),
            status,
            input.now.getTime(),
            input.manifestId,
            input.scope.tenantId
          ]
        );
        return toManifest(updated.rows[0] as unknown as ManifestRow);
      }
    );
  }
}
