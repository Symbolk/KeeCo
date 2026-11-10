/**
 * Durable ControlGate over the plugin-platform tables (handoff B02, C05.1).
 *
 * Implements `@keeco/harness`'s ControlGate on migration 0146's
 * `plugin_management_operations` / `plugin_operation_resources` /
 * `plugin_cleanup_tasks` tables plus the existing `plugin_installations`
 * control_version CAS. Serialization inside one process comes from the
 * coordinator's queue; correctness across processes comes from THIS gate:
 * the CAS on control_version, the unsettled-idempotency-key partial unique
 * index, and phase/resource records that survive requester disconnect and
 * process crash (C05.3, §10.6).
 */

import * as crypto from 'node:crypto';
import type { Pool } from 'pg';
import {
  HarnessErrorCode,
  HarnessOperationError,
  type ControlGate,
  type InstallationActivation,
  type ManagementOperationKind,
  type ManagementOutcome,
  type PersistedOperationRecord,
  type ResourceAcquisitionRecord
} from '@keeco/harness';

/** The process identity whose fence owns unsettled operations. */
export interface PgControlGateOptions {
  readonly pool: Pool;
  readonly ownerId: string;
  readonly fence: string;
  /** Who performs management actions; recorded on every operation row. */
  readonly actor: string;
}

interface OperationRow {
  operation_id: string;
  installation_id: string;
  kind: string;
  idempotency_key: string;
  actor: string;
  target_version: string | null;
  start_control_version: string | number;
  phase: string;
  result_kind: string | null;
  outcome: unknown;
  owner_fence: string;
  started_at: Date;
  settled_at: Date | null;
  intent_digest: string | null;
  last_progress_at: Date;
  adopted: boolean;
}

function toRecord(
  row: OperationRow,
  resources: ResourceAcquisitionRecord[]
): PersistedOperationRecord {
  return {
    operationId: row.operation_id,
    installationId: row.installation_id,
    kind: row.kind as ManagementOperationKind,
    ...(row.target_version !== null ? { targetVersion: row.target_version } : {}),
    startControlVersion: Number(row.start_control_version),
    phase: row.phase as PersistedOperationRecord['phase'],
    resources,
    startedAt: row.started_at.toISOString(),
    ownerFence: row.owner_fence,
    lastProgressAt: row.last_progress_at.toISOString(),
    adopted: row.adopted
  };
}

/**
 * PostgreSQL-backed ControlGate. Every method is safe to call from any
 * process of the deployment; only the CAS and the unique indexes decide who
 * wins (V61—V63, V65).
 */
export class PgControlGate implements ControlGate {
  constructor(private readonly options: PgControlGateOptions) {}

  async begin(input: {
    installationId: string;
    operationId: string;
    kind: ManagementOperationKind;
    expectedControlVersion: number;
    idempotencyKey: string;
    intentDigest: string;
    actorId?: string;
    targetVersion?: string;
  }): Promise<{ controlVersion: number; replayed?: ManagementOutcome }> {
    const client = await this.options.pool.connect();
    try {
      await client.query('BEGIN');
      try {
        // Idempotent replay first: one live row per (installation, key).
        const existing = await client.query<OperationRow>(
          `SELECT * FROM plugin_management_operations
           WHERE installation_id = $1 AND idempotency_key = $2
           ORDER BY started_at DESC LIMIT 1 FOR UPDATE`,
          [input.installationId, input.idempotencyKey]
        );
        const prior = existing.rows[0];
        if (prior) {
          if (prior.kind !== input.kind)
            throw new HarnessOperationError({
              code: HarnessErrorCode.controlVersionConflict,
              phase: 'resolve',
              operationId: input.operationId,
              installationId: input.installationId,
              reason: `idempotency key ${input.idempotencyKey} already names a ${prior.kind} operation`,
              retryable: false
            });
          // R05: the key binds the FULL intent. Same key, different content —
          // another control version or a different sealed configuration — is
          // a different operation wearing a taken key: rejected, never
          // replayed. (Rows from before 0148 carry a NULL digest and match
          // nothing, which is the same refusal.)
          if (prior.intent_digest !== input.intentDigest)
            throw new HarnessOperationError({
              code: HarnessErrorCode.controlVersionConflict,
              phase: 'resolve',
              operationId: input.operationId,
              installationId: input.installationId,
              reason: `idempotency key ${input.idempotencyKey} names a different intent (digest mismatch)`,
              retryable: false
            });
          if (prior.settled_at !== null) {
            await client.query('COMMIT');
            const outcome = prior.outcome as ManagementOutcome | null;
            return {
              controlVersion: Number(prior.start_control_version),
              ...(outcome ? { replayed: outcome } : {})
            };
          }
          // R05: only the owning fence continues its own unsettled
          // operation. A fresh process (new fence) must not resume a dead
          // holder's in-flight row directly — recovery adopts it first, or
          // the live holder keeps it. Ownership is classified BEFORE any
          // version reasoning: a foreign fence never learns whether the
          // reservation's window is still live.
          if (prior.owner_fence !== this.options.fence)
            throw new HarnessOperationError({
              code: HarnessErrorCode.operationRevoked,
              phase: 'resolve',
              operationId: prior.operation_id,
              installationId: input.installationId,
              reason: `unsettled operation ${prior.operation_id} is owned by fence ${prior.owner_fence}; recovery must adopt it before this process continues it`,
              retryable: false
            });
          // The owner continues under the ORIGINAL reservation. The caller's
          // expected version is what it last SAW — before this operation
          // CASed past it — so the continuation guard is the durable one
          // commit() applies: the installation's live control version must
          // still equal the reservation's start version. Another action
          // advancing it spends the window; the intent re-submits fresh.
          const live = await client.query<{ control_version: string | number }>(
            'SELECT control_version FROM plugin_installations WHERE id = $1',
            [input.installationId]
          );
          const liveVersion = Number(live.rows[0]?.control_version);
          if (live.rows.length !== 1 || liveVersion !== Number(prior.start_control_version)) {
            throw new HarnessOperationError({
              code: HarnessErrorCode.controlVersionConflict,
              phase: 'resolve',
              operationId: prior.operation_id,
              installationId: input.installationId,
              reason: `unsettled operation ${prior.operation_id} holds control version ${Number(
                prior.start_control_version
              )}, but the installation is at ${
                Number.isFinite(liveVersion) ? liveVersion : 'unknown'
              }; re-submit the intent`,
              retryable: false
            });
          }
          await client.query('COMMIT');
          return { controlVersion: Number(prior.start_control_version) };
        }
        // CAS the installation's control version.
        const cas = await client.query(
          `UPDATE plugin_installations
           SET control_version = control_version + 1, updated_at = now()
           WHERE id = $1 AND control_version = $2
           RETURNING control_version`,
          [input.installationId, input.expectedControlVersion]
        );
        if (cas.rowCount !== 1) {
          throw new HarnessOperationError({
            code: HarnessErrorCode.controlVersionConflict,
            phase: 'resolve',
            operationId: input.operationId,
            installationId: input.installationId,
            reason: `control version ${input.expectedControlVersion} is no longer current`,
            retryable: true
          });
        }
        const controlVersion = cas.rows[0].control_version as number;
        await client.query(
          `INSERT INTO plugin_management_operations
             (operation_id, installation_id, kind, idempotency_key, actor,
              target_version, start_control_version, phase, owner_fence, intent_digest)
           VALUES ($1, $2, $3, $4, $5, $9, $6, 'resolve', $7, $8)`,
          [
            input.operationId,
            input.installationId,
            input.kind,
            input.idempotencyKey,
            input.actorId ?? this.options.actor,
            controlVersion,
            this.options.fence,
            input.intentDigest,
            input.targetVersion ?? null
          ]
        );
        await client.query('COMMIT');
        return { controlVersion };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      }
    } finally {
      client.release();
    }
  }

  async progress(
    operationId: string,
    phase: PersistedOperationRecord['phase'],
    resources?: readonly ResourceAcquisitionRecord[]
  ): Promise<void> {
    const client = await this.options.pool.connect();
    try {
      await client.query('BEGIN');
      // R05: the update is fenced — only the owning process advances a live
      // operation, and every transition refreshes the durable heartbeat that
      // recovery's claim window reads.
      const updated = await client.query(
        `UPDATE plugin_management_operations
         SET phase = $2, last_progress_at = now()
         WHERE operation_id = $1 AND settled_at IS NULL AND owner_fence = $3`,
        [operationId, phase, this.options.fence]
      );
      if (updated.rowCount !== 1)
        throw new HarnessOperationError({
          code: HarnessErrorCode.operationRevoked,
          phase,
          operationId,
          reason:
            'operation is not live under this fence; it settled, never began, or was adopted elsewhere',
          retryable: false
        });
      for (const resource of resources ?? []) {
        await client.query(
          `INSERT INTO plugin_operation_resources (operation_id, resource_key)
           VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [operationId, resource.key]
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async commit(
    operationId: string,
    outcome: ManagementOutcome,
    activation?: InstallationActivation
  ): Promise<void> {
    if (activation) return this.commitActivation(operationId, outcome, activation);
    // R05 settlement CAS. Applied/restart-required outcomes additionally
    // require the installation's live control version to still equal the
    // operation's start version (or the row to be adopted — the original
    // holder's version window is spent, and the row must not stay unsettled
    // forever). Failure outcomes settle under ownership alone.
    const versionGuarded = outcome.kind === 'applied' || outcome.kind === 'restart-required';
    const settled = await this.options.pool.query(
      `UPDATE plugin_management_operations AS o
       SET result_kind = $2, outcome = $3::jsonb, settled_at = now()
       WHERE o.operation_id = $1
         AND o.settled_at IS NULL
         AND o.owner_fence = $4
         AND (
           NOT $5::boolean
           OR o.adopted
           OR o.start_control_version =
             (SELECT i.control_version FROM plugin_installations i WHERE i.id = o.installation_id)
         )`,
      [operationId, outcome.kind, JSON.stringify(outcome), this.options.fence, versionGuarded]
    );
    if (settled.rowCount === 1) return;
    // Classify the refusal so the caller knows whether the desired state was
    // raced (retry under a new reservation) or the operation was taken away.
    const current = await this.options.pool.query<
      OperationRow & { live_control_version: string | null }
    >(
      `SELECT o.*, i.control_version AS live_control_version
       FROM plugin_management_operations o
       LEFT JOIN plugin_installations i ON i.id = o.installation_id
       WHERE o.operation_id = $1`,
      [operationId]
    );
    const row = current.rows[0];
    if (
      row &&
      row.settled_at === null &&
      row.owner_fence === this.options.fence &&
      versionGuarded &&
      !row.adopted &&
      Number(row.live_control_version) !== Number(row.start_control_version)
    )
      throw new HarnessOperationError({
        code: HarnessErrorCode.controlVersionConflict,
        phase: 'commit',
        operationId,
        installationId: row.installation_id,
        reason: `installation control version moved from ${row.start_control_version} to ${row.live_control_version}; the applied outcome is refused`,
        retryable: false
      });
    throw new HarnessOperationError({
      code: HarnessErrorCode.operationRevoked,
      phase: 'commit',
      operationId,
      reason:
        'operation is not live under this fence; it settled or was adopted elsewhere before this commit',
      retryable: false
    });
  }

  private async commitActivation(
    operationId: string,
    outcome: ManagementOutcome,
    activation: InstallationActivation
  ): Promise<void> {
    const client = await this.options.pool.connect();
    try {
      await client.query('BEGIN');
      // Lock installation first, the same order used by begin(). The lock
      // covers version checking, effective head, association and settlement.
      const identity = await client.query<{ installation_id: string }>(
        'SELECT installation_id FROM plugin_management_operations WHERE operation_id = $1',
        [operationId]
      );
      const installationId = identity.rows[0]?.installation_id;
      if (!installationId) throw new Error('management operation not found');
      const installation = await client.query<{ control_version: string }>(
        'SELECT control_version FROM plugin_installations WHERE id = $1 FOR UPDATE',
        [installationId]
      );
      const operation = await client.query<OperationRow>(
        'SELECT * FROM plugin_management_operations WHERE operation_id = $1 FOR UPDATE',
        [operationId]
      );
      const row = operation.rows[0];
      if (!row || row.settled_at !== null || row.owner_fence !== this.options.fence)
        throw new HarnessOperationError({
          code: HarnessErrorCode.operationRevoked,
          phase: 'commit',
          operationId,
          reason: 'operation is no longer owned and unsettled',
          retryable: false
        });
      if (Number(installation.rows[0]?.control_version) !== Number(row.start_control_version))
        throw new HarnessOperationError({
          code: HarnessErrorCode.controlVersionConflict,
          phase: 'commit',
          operationId,
          installationId,
          reason: 'installation changed during candidate preparation',
          retryable: false
        });
      if (outcome.kind !== 'applied')
        throw new Error('Only applied operations may change effective installation state');
      await client.query(
        'UPDATE plugin_installations SET effective_version=effective_version+1 WHERE id=$1',
        [installationId]
      );
      if (activation.packageChange) {
        const change = activation.packageChange;
        const head = await client.query<{ package_id: string }>(
          'SELECT package_id FROM plugin_installations WHERE id=$1',
          [installationId]
        );
        if (head.rows[0]?.package_id !== change.fromPackageId)
          throw new Error('package head changed');
        await client.query(
          `INSERT INTO plugin_installation_versions
            (id,installation_id,package_id,dependency_lock,configuration_asset,publication_id)
           SELECT $2,i.id,i.package_id,i.dependency_lock,
             COALESCE((SELECT a.content FROM plugin_configuration_revisions r
               JOIN plugin_configuration_assets a ON a.installation_id=r.installation_id AND a.asset_digest=r.asset_digest
               WHERE r.installation_id=i.id AND r.effective_at IS NOT NULL LIMIT 1),'[]'),
             (SELECT publication_id FROM plugin_instance_associations WHERE installation_id=i.id AND state='active' AND owner_id=$3 LIMIT 1)
           FROM plugin_installations i WHERE i.id=$1`,
          [installationId, operationId, this.options.ownerId]
        );
        await client.query(
          'UPDATE plugin_installations SET package_id=$2,dependency_lock=$3::jsonb,updated_at=now() WHERE id=$1',
          [installationId, change.toPackageId, JSON.stringify(change.dependencyLock)]
        );
      }
      if (activation.revisionId) {
        const revision = await client.query(
          'SELECT id FROM plugin_configuration_revisions WHERE installation_id = $1 AND id = $2',
          [installationId, activation.revisionId]
        );
        if (revision.rowCount !== 1)
          throw new Error('activation revision does not belong to installation');
        await client.query(
          `UPDATE plugin_configuration_revisions
          SET effective_at = CASE WHEN id = $2 THEN now() ELSE NULL END,
              desired_at = CASE WHEN id = $2 THEN now() ELSE desired_at END
          WHERE installation_id = $1 AND (id = $2 OR effective_at IS NOT NULL)`,
          [installationId, activation.revisionId]
        );
      }
      if (activation.desiredState)
        await client.query('UPDATE plugin_installations SET desired_state = $2 WHERE id = $1', [
          installationId,
          activation.desiredState
        ]);
      const instance = activation.instance;
      if (
        instance &&
        (instance.ownerId !== this.options.ownerId || instance.ownerFence !== this.options.fence)
      )
        throw new Error('activation instance owner does not match operation owner');
      if (instance || activation.desiredState === 'disabled')
        await client.query(
          `UPDATE plugin_instance_associations SET state = 'retiring', updated_at = now()
         WHERE installation_id = $1 AND owner_id = $2 AND state = 'active'`,
          [installationId, this.options.ownerId]
        );
      if (instance)
        await client.query(
          `INSERT INTO plugin_instance_associations
        (id, installation_id, publication_id, entry_id, role, owner_id, owner_fence, scope_description, generation_id, state, effective_version)
        VALUES ($1,$2,$3,'(installation)',$4,$5,$6,$7,$8,'active',(SELECT effective_version FROM plugin_installations WHERE id=$2))
        ON CONFLICT (installation_id, publication_id, entry_id, owner_id) DO UPDATE SET
          generation_id = $8, owner_fence = $6, state = 'active', effective_version=EXCLUDED.effective_version, updated_at = now()`,
          [
            crypto.randomUUID(),
            installationId,
            instance.publicationId,
            instance.role,
            instance.ownerId,
            instance.ownerFence,
            instance.scopeDescription,
            instance.generationId
          ]
        );
      await client.query(
        `UPDATE plugin_management_operations SET result_kind = $2, outcome = $3::jsonb,
        phase = 'commit', settled_at = now() WHERE operation_id = $1`,
        [operationId, outcome.kind, JSON.stringify(outcome)]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async adoptStale(
    operationId: string,
    options: { readonly claimAfterMs: number }
  ): Promise<boolean> {
    // R05: stale liveness is the ONLY evidence that permits claiming, so a
    // claim must present a POSITIVE staleness window. claimAfterMs <= 0
    // asserts that any heartbeat — including one refreshed milliseconds ago
    // by the fence that just adopted this row — counts as dead; that is a
    // steal, not liveness evidence, and the CAS refuses it outright.
    if (!(options.claimAfterMs > 0)) return false;
    // Liveness-evidenced ownership CAS (R05): claimable only while the last
    // durable heartbeat is older than the claim window. A live owner racing
    // this update keeps the row — its heartbeat moved past the predicate.
    const adopted = await this.options.pool.query(
      `UPDATE plugin_management_operations
       SET owner_fence = $2, adopted = true, last_progress_at = now()
       WHERE operation_id = $1
         AND settled_at IS NULL
         AND last_progress_at < now() - make_interval(secs => $3::float8 / 1000.0)`,
      [operationId, this.options.fence, options.claimAfterMs]
    );
    return adopted.rowCount === 1;
  }

  async assertCurrent(installationId: string, expectedControlVersion: number): Promise<void> {
    const current = await this.options.pool.query<{ control_version: string }>(
      'SELECT control_version FROM plugin_installations WHERE id = $1',
      [installationId]
    );
    const row = current.rows[0];
    if (!row || Number(row.control_version) !== expectedControlVersion)
      throw new HarnessOperationError({
        code: HarnessErrorCode.controlVersionConflict,
        phase: 'commit',
        installationId,
        reason: `installation control version is ${
          row ? Number(row.control_version) : 'unknown'
        }, expected ${expectedControlVersion}; refusing to commit against stale durable state`,
        retryable: false
      });
  }

  async listUnsettled(): Promise<readonly PersistedOperationRecord[]> {
    const operations = await this.options.pool.query<OperationRow>(
      `SELECT * FROM plugin_management_operations WHERE settled_at IS NULL ORDER BY started_at`
    );
    const records: PersistedOperationRecord[] = [];
    for (const row of operations.rows) {
      const resources = await this.options.pool.query<{ resource_key: string }>(
        `SELECT resource_key FROM plugin_operation_resources WHERE operation_id = $1`,
        [row.operation_id]
      );
      records.push(
        toRecord(
          row,
          resources.rows.map((resource) => ({ key: resource.resource_key }))
        )
      );
    }
    return records;
  }

  /**
   * Record a release that failed or was interrupted as a cleanup task: the
   * task completes only when the resource owner confirms release — a timeout
   * is never a release (I-09, C05.13).
   *
   * R10.2: `tenantId`/`installationId` are the trusted association written
   * at record time from durable context (the installation row or the
   * operation's installation) — never re-derived from the resource_key
   * string at read time. NULL tenant means platform-scope: visible only
   * through the separately authorized platform surface, invisible to every
   * tenant-scoped query (fail-closed).
   */
  async recordCleanupTask(input: {
    ownerId: string;
    resourceKey: string;
    stage: string;
    lastError: string;
    tenantId: string | null;
    installationId: string | null;
  }): Promise<void> {
    await this.options.pool.query(
      `INSERT INTO plugin_cleanup_tasks (id, owner_id, resource_key, stage, last_error, tenant_id, installation_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        crypto.randomUUID(),
        input.ownerId,
        input.resourceKey,
        input.stage,
        input.lastError,
        input.tenantId,
        input.installationId
      ]
    );
  }

  /** Mark a cleanup task completed; only the confirming owner calls this. */
  async completeCleanupTask(resourceKey: string, ownerId: string): Promise<void> {
    await this.options.pool.query(
      `UPDATE plugin_cleanup_tasks SET completed_at = now()
       WHERE resource_key = $1 AND owner_id = $2 AND completed_at IS NULL`,
      [resourceKey, ownerId]
    );
  }

  /** Whether this gate's process still owns unsettled operations (recovery). */
  get currentFence(): string {
    return this.options.fence;
  }

  get owner(): string {
    return this.options.ownerId;
  }
}
