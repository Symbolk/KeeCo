import type {
  ActivationRecord,
  ActivationStatus,
  AcquireLeaseInput,
  AcquireLeaseResult,
  DeliveryRecord,
  EnqueueResult,
  InteractionKind,
  InteractionScope,
  InteractionStore,
  LeaseHolder,
  LeaseRecord,
  OpenResourceResult,
  OperationClaim,
  OperationRecord,
  OperationState,
  ResourceEventRow,
  ResourceRecord,
  ResourceStatus,
  SettleResult,
  StartActivationResult,
  TargetAnnotationRecord,
  TombstoneRecord
} from './store.js';
import { leaseGrantableResource, settleAdmissible, tombstoneBlocks } from './store.js';
import type { TrustedResourceSpec } from './provider.js';
import type { Pool, PoolClient, QueryResultRow } from 'pg';

/**
 * PostgreSQL InteractionStore (WP03) — the multi-process authority.
 *
 * Every mutating method is one transaction. Surface exclusivity, lease CAS
 * and the operation-queue claim take the resource row lock
 * (`SELECT … FOR UPDATE`) first, so two control processes competing for the
 * same surface serialize in the database, never in process memory (§9.2).
 */
export class PgInteractionStore implements InteractionStore {
  constructor(private readonly pool: Pool) {}

  private async withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  // -- row mappers -----------------------------------------------------------

  private mapResource(row: QueryResultRow): ResourceRecord {
    return {
      id: row.id,
      scope: { tenantId: row.tenant_id, workspaceId: row.workspace_id },
      ownerSubjectId: row.owner_account_id,
      nodeId: row.node_id,
      kind: row.kind,
      exclusivityKey: row.exclusivity_key,
      launchSpec: row.launch_spec as TrustedResourceSpec,
      status: row.status,
      statusReason: row.status_reason,
      fence: BigInt(row.fence),
      quiescentPending: row.quiescent_pending,
      version: Number(row.version),
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString()
    };
  }

  private mapActivation(row: QueryResultRow): ActivationRecord {
    return {
      id: row.id,
      resourceId: row.resource_id,
      generation: Number(row.generation),
      hostLaunchGeneration: Number(row.host_launch_generation),
      status: row.status,
      createdAt: new Date(row.created_at).toISOString(),
      closedAt: row.closed_at ? new Date(row.closed_at).toISOString() : null
    };
  }

  private mapLease(row: QueryResultRow): LeaseRecord {
    const holder: LeaseHolder =
      row.holder_kind === 'run'
        ? { kind: 'run', runId: row.holder_run_id }
        : { kind: 'controller', subjectId: row.controller_account_id };
    return {
      ...(row.call_scoped ? { callScoped: true } : {}),
      ...(row.interrupted_lease_id ? { interruptedLeaseId: row.interrupted_lease_id } : {}),
      id: row.id,
      resourceId: row.resource_id,
      activationId: row.activation_id,
      holder,
      mode: row.mode,
      fence: BigInt(row.fence),
      deadlineAt: new Date(row.deadline_at).toISOString(),
      status: row.status,
      revokedReason: row.revoked_reason,
      createdAt: new Date(row.created_at).toISOString(),
      releasedAt: row.released_at ? new Date(row.released_at).toISOString() : null,
      revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null
    };
  }

  private mapOperation(row: QueryResultRow): OperationRecord {
    return {
      id: row.id,
      authorityDomain: row.authority_domain,
      nodeId: row.node_id,
      invocationId: row.invocation_id,
      runId: row.run_id,
      resourceId: row.resource_id,
      leaseId: row.lease_id,
      fence: BigInt(row.fence),
      argsDigest: row.args_digest,
      kind: row.kind,
      state: row.state,
      stateReason: row.state_reason,
      deadlineAt: new Date(row.deadline_at).toISOString(),
      enqueuedAt: new Date(row.enqueued_at).toISOString(),
      dispatchedAt: row.dispatched_at ? new Date(row.dispatched_at).toISOString() : null,
      executingAt: row.executing_at ? new Date(row.executing_at).toISOString() : null,
      settledAt: row.settled_at ? new Date(row.settled_at).toISOString() : null,
      receipt: row.receipt
    };
  }

  private mapTombstone(row: QueryResultRow): TombstoneRecord {
    return {
      id: row.id,
      operationId: row.operation_id,
      resourceId: row.resource_id,
      leaseId: row.lease_id,
      resourceFence: BigInt(row.resource_fence),
      reason: row.reason,
      createdAt: new Date(row.created_at).toISOString()
    };
  }

  // -- resources -------------------------------------------------------------

  async openResource(input: {
    resourceId: string;
    scope: InteractionScope;
    ownerSubjectId: string;
    nodeId: string;
    kind: 'browser' | 'computer';
    exclusivityKey: string | null;
    launchSpec: TrustedResourceSpec;
    now: Date;
  }): Promise<OpenResourceResult> {
    return this.withTransaction(async (client) => {
      const inserted = await client.query(
        `INSERT INTO interaction_resources
           (id, tenant_id, workspace_id, owner_account_id, node_id, kind,
            exclusivity_key, launch_spec, status, fence, quiescent_pending,
            version, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'requested',0,false,1,$9,$9)
         ON CONFLICT (id) DO NOTHING
         RETURNING *`,
        [
          input.resourceId,
          input.scope.tenantId,
          input.scope.workspaceId,
          input.ownerSubjectId,
          input.nodeId,
          input.kind,
          input.exclusivityKey,
          JSON.stringify(input.launchSpec),
          input.now
        ]
      );
      if (inserted.rows.length > 0)
        return { outcome: 'created' as const, resource: this.mapResource(inserted.rows[0]) };
      const existing = await client.query('SELECT * FROM interaction_resources WHERE id = $1', [
        input.resourceId
      ]);
      return { outcome: 'duplicate' as const, resource: this.mapResource(existing.rows[0]) };
    });
  }

  async transitionResource(
    resourceId: string,
    expectedVersion: number,
    patch: { status?: ResourceStatus; statusReason?: string | null; quiescentPending?: boolean },
    now: Date
  ): Promise<ResourceRecord | null> {
    return this.withTransaction(async (client) => {
      const result = await client.query(
        `UPDATE interaction_resources SET
           status = COALESCE($2, status),
           status_reason = $3,
           quiescent_pending = COALESCE($4, quiescent_pending),
           version = version + 1,
           updated_at = $5
         WHERE id = $1 AND version = $6
         RETURNING *`,
        [
          resourceId,
          patch.status ?? null,
          patch.statusReason !== undefined ? patch.statusReason : null,
          patch.quiescentPending ?? null,
          now,
          expectedVersion
        ]
      );
      return result.rows.length > 0 ? this.mapResource(result.rows[0]) : null;
    });
  }

  async getResource(resourceId: string): Promise<ResourceRecord | null> {
    const result = await this.pool.query('SELECT * FROM interaction_resources WHERE id = $1', [
      resourceId
    ]);
    return result.rows.length > 0 ? this.mapResource(result.rows[0]) : null;
  }

  async listResourcesByOwner(
    ownerSubjectId: string,
    filter?: { kind?: InteractionKind; statuses?: readonly ResourceStatus[] }
  ): Promise<ResourceRecord[]> {
    const result = await this.pool.query(
      `SELECT * FROM interaction_resources
       WHERE owner_account_id = $1
         AND ($2::text IS NULL OR kind = $2)
         AND ($3::text[] IS NULL OR status = ANY($3))
       ORDER BY created_at DESC
       LIMIT 32`,
      [ownerSubjectId, filter?.kind ?? null, filter?.statuses ? [...filter.statuses] : null]
    );
    return result.rows.map((row) => this.mapResource(row));
  }

  async listResourcesByStatuses(
    statuses: readonly ResourceStatus[],
    limit?: number
  ): Promise<ResourceRecord[]> {
    const result = await this.pool.query(
      `SELECT * FROM interaction_resources
       WHERE status = ANY($1)
       ORDER BY created_at ASC
       LIMIT $2`,
      [[...statuses], limit ?? 64]
    );
    return result.rows.map((row) => this.mapResource(row));
  }

  async listResourcesByAttachEndpoint(
    endpointId: string,
    statuses?: readonly ResourceStatus[]
  ): Promise<ResourceRecord[]> {
    const result = await this.pool.query(
      `SELECT * FROM interaction_resources
       WHERE launch_spec->>'attachEndpointId' = $1
         AND ($2::text[] IS NULL OR status = ANY($2))
       ORDER BY created_at ASC
       LIMIT 128`,
      [endpointId, statuses ? [...statuses] : null]
    );
    return result.rows.map((row) => this.mapResource(row));
  }

  async countResourcesByNode(nodeId: string, statuses: readonly ResourceStatus[]): Promise<number> {
    const result = await this.pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM interaction_resources
       WHERE node_id = $1 AND status = ANY($2)`,
      [nodeId, [...statuses]]
    );
    return Number(result.rows[0]?.count ?? 0);
  }

  async resourceStatusCountsByTenant(
    tenantId: string
  ): Promise<Array<{ status: ResourceStatus; count: number }>> {
    const result = await this.pool.query<{ status: ResourceStatus; count: string }>(
      `SELECT status, COUNT(*)::text AS count FROM interaction_resources
       WHERE tenant_id = $1 GROUP BY status`,
      [tenantId]
    );
    return result.rows.map((row) => ({ status: row.status, count: Number(row.count) }));
  }

  async listResourcesByTenant(
    tenantId: string,
    filter?: { statuses?: readonly ResourceStatus[]; limit?: number }
  ): Promise<ResourceRecord[]> {
    const result = await this.pool.query(
      `SELECT * FROM interaction_resources
       WHERE tenant_id = $1
         AND ($2::text[] IS NULL OR status = ANY($2))
       ORDER BY created_at DESC
       LIMIT $3`,
      [tenantId, filter?.statuses ? [...filter.statuses] : null, filter?.limit ?? 32]
    );
    return result.rows.map((row) => this.mapResource(row));
  }

  async appendResourceEvent(
    resourceId: string,
    event: { type: string; payload: Record<string, unknown> },
    now: Date
  ): Promise<ResourceEventRow> {
    return this.withTransaction(async (client) => {
      await client.query('SELECT id FROM interaction_resources WHERE id = $1 FOR UPDATE', [
        resourceId
      ]);
      const seqResult = await client.query(
        'SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM interaction_resource_events WHERE resource_id = $1',
        [resourceId]
      );
      const seq = Number(seqResult.rows[0].seq);
      const result = await client.query(
        `INSERT INTO interaction_resource_events (resource_id, seq, type, payload, occurred_at)
         VALUES ($1,$2,$3,$4,$5) RETURNING occurred_at`,
        [resourceId, seq, event.type, JSON.stringify(event.payload), now]
      );
      return {
        resourceId,
        seq,
        type: event.type,
        payload: event.payload,
        occurredAt: new Date(result.rows[0].occurred_at).toISOString()
      };
    });
  }

  async listResourceEvents(resourceId: string, limit?: number): Promise<ResourceEventRow[]> {
    const result = await this.pool.query(
      `SELECT * FROM interaction_resource_events WHERE resource_id = $1
         ORDER BY seq DESC LIMIT $2`,
      [resourceId, limit ?? 1000]
    );
    return result.rows.map((row) => ({
      resourceId: row.resource_id,
      seq: Number(row.seq),
      type: row.type,
      payload: row.payload,
      occurredAt: new Date(row.occurred_at).toISOString()
    }));
  }

  // -- activations -------------------------------------------------------------

  async startActivation(input: {
    activationId: string;
    resourceId: string;
    now: Date;
  }): Promise<StartActivationResult> {
    return this.withTransaction(async (client) => {
      const resourceResult = await client.query(
        'SELECT * FROM interaction_resources WHERE id = $1 FOR UPDATE',
        [input.resourceId]
      );
      if (resourceResult.rows.length === 0)
        return { outcome: 'refused' as const, reason: 'resource-closed' as const };
      const resource = this.mapResource(resourceResult.rows[0]);
      if (resource.status === 'quarantined')
        return { outcome: 'refused' as const, reason: 'resource-quarantined' as const };
      if (resource.status === 'closed' || resource.status === 'unavailable')
        return { outcome: 'refused' as const, reason: 'resource-closed' as const };
      const current = await client.query(
        `SELECT * FROM interaction_activations WHERE resource_id = $1
           AND status IN ('starting','ready','active','draining') LIMIT 1`,
        [input.resourceId]
      );
      if (current.rows.length > 0)
        return { outcome: 'refused' as const, reason: 'activation-open' as const };
      const nextGen = await client.query(
        'SELECT COALESCE(MAX(generation), 0) + 1 AS generation FROM interaction_activations WHERE resource_id = $1',
        [input.resourceId]
      );
      const inserted = await client.query(
        `INSERT INTO interaction_activations (id, resource_id, generation, status, created_at)
         VALUES ($1,$2,$3,'starting',$4) RETURNING *`,
        [input.activationId, input.resourceId, nextGen.rows[0].generation, input.now]
      );
      return { outcome: 'started' as const, activation: this.mapActivation(inserted.rows[0]) };
    });
  }

  async updateActivationStatus(
    activationId: string,
    status: ActivationStatus,
    now: Date
  ): Promise<ActivationRecord | null> {
    return this.withTransaction(async (client) => {
      const result = await client.query(
        `UPDATE interaction_activations SET
           status = $2,
           closed_at = CASE WHEN $2 IN ('closed','failed') THEN $3 ELSE closed_at END
         WHERE id = $1 AND status NOT IN ('closed','failed')
         RETURNING *`,
        [activationId, status, now]
      );
      return result.rows.length > 0 ? this.mapActivation(result.rows[0]) : null;
    });
  }

  async currentActivation(resourceId: string): Promise<ActivationRecord | null> {
    const result = await this.pool.query(
      `SELECT * FROM interaction_activations WHERE resource_id = $1
         AND status IN ('starting','ready','active','draining')
         ORDER BY generation DESC LIMIT 1`,
      [resourceId]
    );
    return result.rows.length > 0 ? this.mapActivation(result.rows[0]) : null;
  }

  // -- leases ------------------------------------------------------------------

  async acquireLease(input: AcquireLeaseInput): Promise<AcquireLeaseResult> {
    return this.withTransaction(async (client) => {
      const resourceResult = await client.query(
        'SELECT * FROM interaction_resources WHERE id = $1 FOR UPDATE',
        [input.resourceId]
      );
      if (resourceResult.rows.length === 0)
        return { outcome: 'refused' as const, reason: 'resource-unavailable' as const };
      const resource = this.mapResource(resourceResult.rows[0]);
      if (resource.status === 'quarantined')
        return { outcome: 'refused' as const, reason: 'resource-quarantined' as const };
      if (!leaseGrantableResource(resource.status))
        return { outcome: 'refused' as const, reason: 'resource-unavailable' as const };
      if (resource.quiescentPending)
        return { outcome: 'refused' as const, reason: 'quiescent-pending' as const };
      const current = await client.query(
        `SELECT * FROM interaction_activations WHERE resource_id = $1
           AND status IN ('starting','ready','active','draining')
         ORDER BY generation DESC LIMIT 1`,
        [input.resourceId]
      );
      if (current.rows.length === 0)
        return { outcome: 'refused' as const, reason: 'activation-missing' as const };
      const activation = this.mapActivation(current.rows[0]);
      if (
        input.expected &&
        (input.expected.activationId !== activation.id || input.expected.fence !== resource.fence)
      )
        return { outcome: 'refused' as const, reason: 'transfer-stale' as const };

      const clash = await client.query(
        `SELECT l.id, l.activation_id, r.exclusivity_key
           FROM interaction_leases l
           JOIN interaction_resources r ON r.id = l.resource_id
          WHERE l.status = 'active'
            AND (l.activation_id = $1
                 OR (r.exclusivity_key IS NOT NULL AND r.exclusivity_key = $2))
          LIMIT 1`,
        [activation.id, resource.exclusivityKey]
      );
      if (clash.rows.length > 0) {
        const row = clash.rows[0];
        const reason =
          row.activation_id === activation.id
            ? ('lease-active' as const)
            : ('surface-busy' as const);
        return { outcome: 'refused' as const, reason };
      }
      // §9.2 cross-row face: a same-surface row whose lease expired but whose
      // old instance was never confirmed quiescent still owns the surface —
      // 节点失联期间不把同一物理桌面租约重新发给新 Run, whatever new
      // resource row the grant targets.
      if (resource.exclusivityKey !== null) {
        const pendingSurface = await client.query(
          `SELECT 1 FROM interaction_resources
            WHERE id <> $1 AND exclusivity_key = $2
              AND quiescent_pending AND status IN ('ready','active')
            LIMIT 1`,
          [resource.id, resource.exclusivityKey]
        );
        if (pendingSurface.rows.length > 0)
          return { outcome: 'refused' as const, reason: 'surface-busy' as const };
      }

      const inserted = await client.query(
        `INSERT INTO interaction_leases
           (id, resource_id, activation_id, holder_kind, holder_run_id,
            controller_account_id, mode, fence, deadline_at, status, created_at, call_scoped, interrupted_lease_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active',$10,$11,$12)
         RETURNING *`,
        [
          input.leaseId,
          input.resourceId,
          activation.id,
          input.holder.kind,
          input.holder.kind === 'run' ? input.holder.runId : null,
          input.holder.kind === 'controller' ? input.holder.subjectId : null,
          input.mode,
          resource.fence.toString(),
          new Date(input.now.getTime() + input.ttlMs),
          input.now,
          input.callScoped === true,
          input.interruptedLeaseId ?? null
        ]
      );
      return { outcome: 'granted' as const, lease: this.mapLease(inserted.rows[0]) };
    });
  }

  async renewLease(input: {
    leaseId: string;
    expectedFence: bigint;
    ttlMs: number;
    now: Date;
  }): Promise<boolean> {
    return this.withTransaction(async (client) => {
      const result = await client.query(
        `UPDATE interaction_leases SET deadline_at = $3
          WHERE id = $1 AND status = 'active' AND fence = $2 AND deadline_at >= $4`,
        [
          input.leaseId,
          input.expectedFence.toString(),
          new Date(input.now.getTime() + input.ttlMs),
          input.now
        ]
      );
      return (result.rowCount ?? 0) > 0;
    });
  }

  async releaseLease(input: {
    leaseId: string;
    expectedFence: bigint;
    now: Date;
  }): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE interaction_leases SET status = 'released', released_at = $3
        WHERE id = $1 AND status = 'active' AND fence = $2`,
      [input.leaseId, input.expectedFence.toString(), input.now]
    );
    return (result.rowCount ?? 0) > 0;
  }

  async revokeLease(input: {
    leaseId: string;
    reason: string;
    now: Date;
    onlyIfActive?: boolean;
  }): Promise<LeaseRecord | null> {
    return this.withTransaction(async (client) => {
      const leaseResult = await client.query(
        'SELECT * FROM interaction_leases WHERE id = $1 FOR UPDATE',
        [input.leaseId]
      );
      if (leaseResult.rows.length === 0) return null;
      const lease = this.mapLease(leaseResult.rows[0]);
      if (input.onlyIfActive && lease.status !== 'active') return null;
      if (lease.status === 'active') {
        await client.query(
          `UPDATE interaction_leases SET status = 'revoked', revoked_reason = $2, revoked_at = $3
            WHERE id = $1`,
          [input.leaseId, input.reason, input.now]
        );
        await client.query(
          `UPDATE interaction_resources SET fence = fence + 1, version = version + 1, updated_at = $2
            WHERE id = $1`,
          [lease.resourceId, input.now]
        );
      }
      const after = await client.query('SELECT * FROM interaction_leases WHERE id = $1', [
        input.leaseId
      ]);
      return this.mapLease(after.rows[0]);
    });
  }

  async pauseLease(input: { leaseId: string; now: Date }): Promise<LeaseRecord | null> {
    const result = await this.pool.query(
      `UPDATE interaction_leases SET mode = 'paused' WHERE id = $1 AND status = 'active' RETURNING *`,
      [input.leaseId]
    );
    return result.rows.length > 0 ? this.mapLease(result.rows[0]) : null;
  }

  async expireLease(input: { leaseId: string; now: Date }): Promise<LeaseRecord | null> {
    return this.withTransaction(async (client) => {
      const result = await client.query(
        `UPDATE interaction_leases SET status = 'expired', revoked_reason = 'deadline-expired',
            revoked_at = $2 WHERE id = $1 AND status = 'active' RETURNING *`,
        [input.leaseId, input.now]
      );
      if (result.rows.length === 0) return null;
      const lease = this.mapLease(result.rows[0]);
      await client.query(
        `UPDATE interaction_resources SET fence = fence + 1, version = version + 1,
            quiescent_pending = (exclusivity_key IS NOT NULL), updated_at = $2
          WHERE id = $1`,
        [lease.resourceId, input.now]
      );
      return lease;
    });
  }

  async getLease(leaseId: string): Promise<LeaseRecord | null> {
    const result = await this.pool.query('SELECT * FROM interaction_leases WHERE id = $1', [
      leaseId
    ]);
    return result.rows.length > 0 ? this.mapLease(result.rows[0]) : null;
  }

  async listActiveLeases(): Promise<LeaseRecord[]> {
    const result = await this.pool.query(
      "SELECT * FROM interaction_leases WHERE status = 'active' ORDER BY created_at"
    );
    return result.rows.map((row) => this.mapLease(row));
  }

  async listResourceLeases(resourceId: string): Promise<LeaseRecord[]> {
    const result = await this.pool.query(
      'SELECT * FROM interaction_leases WHERE resource_id = $1 ORDER BY created_at DESC',
      [resourceId]
    );
    return result.rows.map((row) => this.mapLease(row));
  }

  // -- operations -----------------------------------------------------------------

  async enqueueOperation(input: {
    operationId: string;
    authorityDomain: string;
    nodeId: string;
    invocationId: string;
    runId: string;
    resourceId: string;
    leaseId: string;
    argsDigest: string;
    kind: 'action' | 'wait' | 'close';
    deadlineAt: Date;
    now: Date;
  }): Promise<EnqueueResult> {
    return this.withTransaction(async (client) => {
      const existing = await client.query(
        `SELECT * FROM interaction_operation_bindings
          WHERE authority_domain = $1 AND node_id = $2 AND invocation_id = $3`,
        [input.authorityDomain, input.nodeId, input.invocationId]
      );
      if (existing.rows.length > 0) {
        const operation = this.mapOperation(existing.rows[0]);
        return operation.argsDigest === input.argsDigest
          ? { outcome: 'duplicate' as const, operation }
          : { outcome: 'digest-conflict' as const, operation };
      }
      const leaseResult = await client.query(
        'SELECT * FROM interaction_leases WHERE id = $1 FOR UPDATE',
        [input.leaseId]
      );
      const resourceResult = await client.query(
        'SELECT * FROM interaction_resources WHERE id = $1 FOR UPDATE',
        [input.resourceId]
      );
      if (leaseResult.rows.length === 0 || resourceResult.rows.length === 0)
        return { outcome: 'refused' as const, reason: 'lease-inactive' as const };
      const lease = this.mapLease(leaseResult.rows[0]);
      const resource = this.mapResource(resourceResult.rows[0]);
      if (lease.resourceId !== input.resourceId || lease.status !== 'active')
        return { outcome: 'refused' as const, reason: 'lease-inactive' as const };
      if (lease.mode === 'paused')
        return { outcome: 'refused' as const, reason: 'lease-paused' as const };
      if (!leaseGrantableResource(resource.status))
        return { outcome: 'refused' as const, reason: 'resource-inactive' as const };
      if (lease.fence !== resource.fence)
        return { outcome: 'refused' as const, reason: 'fence-stale' as const };
      if (input.deadlineAt.getTime() <= input.now.getTime())
        return { outcome: 'refused' as const, reason: 'deadline-past' as const };
      const tombstones = await this.listTombstonesRows(client, {
        resourceId: lease.resourceId,
        leaseId: lease.id,
        operationId: input.operationId
      });
      if (tombstoneBlocks(tombstones, lease, input.operationId))
        return { outcome: 'refused' as const, reason: 'tombstoned' as const };

      // The dedupe UNIQUE constraint is the FINAL arbiter under real
      // concurrency: both pools can pass the pre-check SELECT above and race
      // the insert. ON CONFLICT DO NOTHING + re-select classifies the loser
      // as a duplicate (same digest) or a digest-conflict (A10).
      const inserted = await client.query(
        `INSERT INTO interaction_operation_bindings
           (id, authority_domain, node_id, invocation_id, run_id, resource_id,
            lease_id, fence, args_digest, kind, state, deadline_at, enqueued_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'accepted',$11,$12)
         ON CONFLICT ON CONSTRAINT interaction_operation_bindings_dedupe
         DO NOTHING RETURNING *`,
        [
          input.operationId,
          input.authorityDomain,
          input.nodeId,
          input.invocationId,
          input.runId,
          input.resourceId,
          input.leaseId,
          lease.fence.toString(),
          input.argsDigest,
          input.kind,
          input.deadlineAt,
          input.now
        ]
      );
      if (inserted.rows.length > 0)
        return { outcome: 'accepted' as const, operation: this.mapOperation(inserted.rows[0]) };
      const winner = await this.getOperationByKey(input);
      if (!winner) throw new Error('enqueueOperation: conflict vanished before re-select');
      return winner.argsDigest === input.argsDigest
        ? { outcome: 'duplicate' as const, operation: winner }
        : { outcome: 'digest-conflict' as const, operation: winner };
    });
  }

  async claimNextOperation(
    resourceId: string,
    input: { workerId: string; now: Date }
  ): Promise<OperationClaim | { stalled: string } | null> {
    return this.withTransaction(async (client) => {
      await client.query('SELECT id FROM interaction_resources WHERE id = $1 FOR UPDATE', [
        resourceId
      ]);
      const queueResult = await client.query(
        `SELECT * FROM interaction_operation_bindings
          WHERE resource_id = $1 AND state = 'accepted'
          ORDER BY queue_seq LIMIT 1 FOR UPDATE`,
        [resourceId]
      );
      if (queueResult.rows.length === 0) return null;
      const operation = this.mapOperation(queueResult.rows[0]);
      const leaseResult = await client.query('SELECT * FROM interaction_leases WHERE id = $1', [
        operation.leaseId
      ]);
      const resourceResult = await client.query(
        'SELECT * FROM interaction_resources WHERE id = $1',
        [resourceId]
      );
      const lease = leaseResult.rows.length > 0 ? this.mapLease(leaseResult.rows[0]) : null;
      const resource =
        resourceResult.rows.length > 0 ? this.mapResource(resourceResult.rows[0]) : null;
      if (!lease || lease.status !== 'active') return { stalled: 'lease-inactive' };
      if (lease.mode === 'paused') return { stalled: 'lease-paused' };
      if (!resource || !leaseGrantableResource(resource.status))
        return { stalled: 'resource-inactive' };
      if (operation.fence !== resource.fence) return { stalled: 'fence-stale' };
      if (Date.parse(operation.deadlineAt) < input.now.getTime())
        return { stalled: 'deadline-past' };
      const tombstones = await this.listTombstonesRows(client, {
        resourceId,
        leaseId: lease.id,
        operationId: operation.id
      });
      if (tombstoneBlocks(tombstones, lease, operation.id)) return { stalled: 'tombstoned' };

      const updated = await client.query(
        `UPDATE interaction_operation_bindings SET state = 'dispatched', dispatched_at = $2
          WHERE id = $1 AND state = 'accepted' RETURNING *`,
        [operation.id, input.now]
      );
      const activation = await client.query('SELECT * FROM interaction_activations WHERE id = $1', [
        lease.activationId
      ]);
      return {
        operation: this.mapOperation(updated.rows[0]),
        lease,
        activation: this.mapActivation(activation.rows[0]),
        resource
      };
    });
  }

  async markExecuting(operationId: string, now: Date): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE interaction_operation_bindings SET state = 'executing', executing_at = $2
        WHERE id = $1 AND state = 'dispatched'`,
      [operationId, now]
    );
    return (result.rowCount ?? 0) > 0;
  }

  async settleOperation(input: {
    operationId: string;
    receipt: unknown;
    now: Date;
    journalEvidence?: boolean;
  }): Promise<SettleResult> {
    return this.withTransaction(async (client) => {
      const opResult = await client.query(
        'SELECT * FROM interaction_operation_bindings WHERE id = $1 FOR UPDATE',
        [input.operationId]
      );
      if (opResult.rows.length === 0)
        throw new Error(`settleOperation: unknown operation ${input.operationId}`);
      const operation = this.mapOperation(opResult.rows[0]);
      if (operation.state === 'settled') return { outcome: 'duplicate' as const, operation };
      const wasUnknown = operation.state === 'unknown';
      if (!input.journalEvidence) {
        const leaseResult = await client.query('SELECT * FROM interaction_leases WHERE id = $1', [
          operation.leaseId
        ]);
        const resourceResult = await client.query(
          'SELECT * FROM interaction_resources WHERE id = $1 FOR UPDATE',
          [operation.resourceId]
        );
        if (leaseResult.rows.length === 0 || resourceResult.rows.length === 0)
          return { outcome: 'archived' as const, operation, reason: 'record-missing' };
        const guard = settleAdmissible(
          operation,
          this.mapLease(leaseResult.rows[0]),
          this.mapResource(resourceResult.rows[0]),
          input.now
        );
        if (!guard.admit) {
          const updated = await client.query(
            `UPDATE interaction_operation_bindings SET state = 'archived', state_reason = $2
              WHERE id = $1 RETURNING *`,
            [operation.id, guard.reason]
          );
          return {
            outcome: 'archived' as const,
            operation: this.mapOperation(updated.rows[0]),
            reason: guard.reason
          };
        }
      }
      const updated = await client.query(
        `UPDATE interaction_operation_bindings
           SET state = 'settled',
               state_reason = CASE WHEN $3 THEN 'resolved-from-journal' ELSE state_reason END,
               settled_at = $2, receipt = $4
          WHERE id = $1 RETURNING *`,
        [operation.id, input.now, wasUnknown, JSON.stringify(input.receipt ?? null)]
      );
      return { outcome: 'settled' as const, operation: this.mapOperation(updated.rows[0]) };
    });
  }

  async markUnknown(
    operationId: string,
    reason: string,
    now: Date
  ): Promise<OperationRecord | null> {
    const result = await this.pool.query(
      `UPDATE interaction_operation_bindings SET state = 'unknown', state_reason = $2, settled_at = $3
        WHERE id = $1 AND state <> 'settled' RETURNING *`,
      [operationId, reason, now]
    );
    return result.rows.length > 0 ? this.mapOperation(result.rows[0]) : null;
  }

  async archiveOperation(
    operationId: string,
    reason: string,
    now: Date
  ): Promise<OperationRecord | null> {
    const result = await this.pool.query(
      `UPDATE interaction_operation_bindings SET state = 'archived', state_reason = $2, settled_at = $3
        WHERE id = $1 AND state IN ('accepted','dispatched') RETURNING *`,
      [operationId, reason, now]
    );
    return result.rows.length > 0 ? this.mapOperation(result.rows[0]) : null;
  }

  async getOperation(operationId: string): Promise<OperationRecord | null> {
    const result = await this.pool.query(
      'SELECT * FROM interaction_operation_bindings WHERE id = $1',
      [operationId]
    );
    return result.rows.length > 0 ? this.mapOperation(result.rows[0]) : null;
  }

  async getOperationByKey(input: {
    authorityDomain: string;
    nodeId: string;
    invocationId: string;
  }): Promise<OperationRecord | null> {
    const result = await this.pool.query(
      `SELECT * FROM interaction_operation_bindings
        WHERE authority_domain = $1 AND node_id = $2 AND invocation_id = $3`,
      [input.authorityDomain, input.nodeId, input.invocationId]
    );
    return result.rows.length > 0 ? this.mapOperation(result.rows[0]) : null;
  }

  async listOperations(input: {
    resourceId?: string;
    states?: readonly OperationState[];
    limit?: number;
  }): Promise<OperationRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (input.resourceId !== undefined) {
      params.push(input.resourceId);
      clauses.push(`resource_id = $${params.length}`);
    }
    if (input.states !== undefined && input.states.length > 0) {
      params.push(input.states);
      clauses.push(`state = ANY($${params.length})`);
    }
    params.push(input.limit ?? 1000);
    const limitIndex = `$${params.length}`;
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const result = await this.pool.query(
      `SELECT * FROM interaction_operation_bindings ${where}
         ORDER BY enqueued_at, id LIMIT ${limitIndex}`,
      params
    );
    return result.rows.map((row) => this.mapOperation(row));
  }

  async operationStateCountsByTenant(
    tenantId: string
  ): Promise<Array<{ state: OperationState; count: number }>> {
    const result = await this.pool.query<{ state: OperationState; count: string }>(
      `SELECT o.state, COUNT(*)::text AS count
       FROM interaction_operation_bindings o
       JOIN interaction_resources r ON r.id = o.resource_id
       WHERE r.tenant_id = $1
       GROUP BY o.state`,
      [tenantId]
    );
    return result.rows.map((row) => ({ state: row.state, count: Number(row.count) }));
  }

  // -- tombstones -----------------------------------------------------------------

  async writeTombstone(input: {
    tombstoneId: string;
    operationId?: string | null;
    resourceId?: string | null;
    leaseId?: string | null;
    reason: string;
    now: Date;
  }): Promise<TombstoneRecord> {
    return this.withTransaction(async (client) => {
      // Resource-scoped stones bump the fence in the SAME transaction and
      // record the epoch being killed (store.ts port contract, §9.4).
      let resourceFence = 0n;
      if (input.resourceId) {
        const locked = await client.query(
          'SELECT fence FROM interaction_resources WHERE id = $1 FOR UPDATE',
          [input.resourceId]
        );
        if (locked.rows.length === 0)
          throw new Error(`writeTombstone: unknown resource ${input.resourceId}`);
        resourceFence = BigInt(locked.rows[0].fence);
        if (input.leaseId === null || input.leaseId === undefined) {
          await client.query(
            `UPDATE interaction_resources SET fence = fence + 1, version = version + 1, updated_at = $2
             WHERE id = $1`,
            [input.resourceId, input.now]
          );
        }
      }
      const inserted = await client.query(
        `INSERT INTO interaction_cancel_tombstones
           (id, operation_id, resource_id, lease_id, resource_fence, reason, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (id) DO NOTHING RETURNING *`,
        [
          input.tombstoneId,
          input.operationId ?? null,
          input.resourceId ?? null,
          input.leaseId ?? null,
          resourceFence.toString(),
          input.reason,
          input.now
        ]
      );
      if (inserted.rows.length > 0) return this.mapTombstone(inserted.rows[0]);
      const existing = await client.query(
        'SELECT * FROM interaction_cancel_tombstones WHERE id = $1',
        [input.tombstoneId]
      );
      return this.mapTombstone(existing.rows[0]);
    });
  }

  private async listTombstonesRows(
    client: PoolClient | Pool,
    input: {
      resourceId?: string | undefined;
      leaseId?: string | undefined;
      operationId?: string | undefined;
    }
  ): Promise<TombstoneRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (input.resourceId !== undefined) {
      params.push(input.resourceId);
      clauses.push(`resource_id = $${params.length}`);
    }
    if (input.leaseId !== undefined) {
      params.push(input.leaseId);
      clauses.push(`lease_id = $${params.length}`);
    }
    if (input.operationId !== undefined) {
      params.push(input.operationId);
      clauses.push(`operation_id = $${params.length}`);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' OR ')}` : '';
    const result = await client.query(
      `SELECT * FROM interaction_cancel_tombstones ${where} ORDER BY created_at DESC LIMIT 100`,
      params
    );
    return result.rows.map((row) => this.mapTombstone(row));
  }

  async listTombstones(input: {
    resourceId?: string;
    leaseId?: string;
    operationId?: string;
    since?: Date;
    limit?: number;
  }): Promise<TombstoneRecord[]> {
    // `since` filters in JS: the blocking predicate is the createdAt
    // comparison in tombstoneBlocks, which needs the raw rows anyway.
    const rows = await this.listTombstonesRows(this.pool, {
      resourceId: input.resourceId,
      leaseId: input.leaseId,
      operationId: input.operationId
    });
    const filtered =
      input.since === undefined
        ? rows
        : rows.filter((row) => Date.parse(row.createdAt) >= input.since!.getTime());
    const limited = input.limit === undefined ? filtered : filtered.slice(0, input.limit);
    return limited.slice().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  // -- target annotations / deliveries ----------------------------------------

  private mapAnnotation(row: QueryResultRow): TargetAnnotationRecord {
    return {
      id: row.id,
      resourceId: row.resource_id,
      ownerSubjectId: row.owner_account_id,
      targetRef: row.target_ref,
      observationId: row.observation_id,
      revision: Number(row.revision),
      transformRevision: row.transform_revision === null ? null : Number(row.transform_revision),
      note: row.note,
      createdAt: new Date(row.created_at).toISOString()
    };
  }

  private mapDelivery(row: QueryResultRow): DeliveryRecord {
    return {
      id: row.id,
      callId: row.call_id,
      resourceId: row.resource_id,
      ownerSubjectId: row.owner_account_id,
      attachmentId: row.attachment_id,
      filename: row.filename,
      byteSize: Number(row.byte_size),
      createdAt: new Date(row.created_at).toISOString()
    };
  }

  async recordAnnotation(input: {
    annotationId: string;
    resourceId: string;
    ownerSubjectId: string;
    targetRef: string;
    observationId: string;
    revision: number;
    transformRevision: number | null;
    note: string;
    now: Date;
  }): Promise<TargetAnnotationRecord> {
    return this.withTransaction(async (client) => {
      const result = await client.query(
        `INSERT INTO interaction_target_annotations
           (id, resource_id, owner_account_id, target_ref, observation_id,
            revision, transform_revision, note, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO UPDATE SET created_at = interaction_target_annotations.created_at
         RETURNING *`,
        [
          input.annotationId,
          input.resourceId,
          input.ownerSubjectId,
          input.targetRef,
          input.observationId,
          input.revision,
          input.transformRevision,
          input.note,
          input.now
        ]
      );
      return this.mapAnnotation(result.rows[0]);
    });
  }

  async listAnnotations(input: {
    ownerSubjectId: string;
    resourceId?: string;
    limit?: number;
  }): Promise<TargetAnnotationRecord[]> {
    const params: unknown[] = [input.ownerSubjectId];
    let scope = '';
    if (input.resourceId !== undefined) {
      params.push(input.resourceId);
      scope = ` AND resource_id = $${params.length}`;
    }
    params.push(input.limit ?? 100);
    const result = await this.pool.query(
      `SELECT * FROM interaction_target_annotations
       WHERE owner_account_id = $1${scope}
       ORDER BY created_at DESC LIMIT $${params.length}`,
      params
    );
    return result.rows.map((row) => this.mapAnnotation(row));
  }

  async recordDelivery(input: {
    deliveryId: string;
    callId: string;
    resourceId: string;
    ownerSubjectId: string;
    attachmentId: string;
    filename: string;
    byteSize: number;
    now: Date;
  }): Promise<DeliveryRecord> {
    return this.withTransaction(async (client) => {
      const result = await client.query(
        `INSERT INTO interaction_deliveries
           (id, call_id, resource_id, owner_account_id, attachment_id,
            filename, byte_size, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (call_id, attachment_id) DO UPDATE SET
           filename = EXCLUDED.filename,
           byte_size = EXCLUDED.byte_size,
           created_at = EXCLUDED.created_at
         RETURNING *`,
        [
          input.deliveryId,
          input.callId,
          input.resourceId,
          input.ownerSubjectId,
          input.attachmentId,
          input.filename,
          input.byteSize,
          input.now
        ]
      );
      return this.mapDelivery(result.rows[0]);
    });
  }

  async deliveriesForCall(input: {
    callId: string;
    ownerSubjectId: string;
  }): Promise<DeliveryRecord[]> {
    const result = await this.pool.query(
      `SELECT * FROM interaction_deliveries
       WHERE call_id = $1 AND owner_account_id = $2
       ORDER BY attachment_id`,
      [input.callId, input.ownerSubjectId]
    );
    return result.rows.map((row) => this.mapDelivery(row));
  }

  async listDeliveries(input: {
    ownerSubjectId: string;
    resourceId?: string;
    limit?: number;
  }): Promise<DeliveryRecord[]> {
    const params: unknown[] = [input.ownerSubjectId];
    let scope = '';
    if (input.resourceId !== undefined) {
      params.push(input.resourceId);
      scope = ` AND resource_id = $${params.length}`;
    }
    params.push(input.limit ?? 100);
    const result = await this.pool.query(
      `SELECT * FROM interaction_deliveries
       WHERE owner_account_id = $1${scope}
       ORDER BY created_at DESC LIMIT $${params.length}`,
      params
    );
    return result.rows.map((row) => this.mapDelivery(row));
  }

  async associateSessionResource(input: {
    sessionId: string;
    resourceId: string;
    ownerSubjectId: string;
    now: Date;
  }): Promise<void> {
    // Idempotent per (session_id, resource_id); the first association
    // timestamp survives a replayed open.
    await this.pool.query(
      `INSERT INTO interaction_session_resources
         (session_id, resource_id, owner_account_id, associated_at)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (session_id, resource_id) DO NOTHING`,
      [input.sessionId, input.resourceId, input.ownerSubjectId, input.now]
    );
  }

  async listSessionResources(input: {
    ownerSubjectId: string;
    sessionId: string;
    limit?: number;
  }): Promise<ResourceRecord[]> {
    const result = await this.pool.query(
      `SELECT r.* FROM interaction_resources r
       JOIN interaction_session_resources l
         ON l.resource_id = r.id
        AND l.owner_account_id = $1
        AND l.session_id = $2
       ORDER BY l.associated_at DESC
       LIMIT $3`,
      [input.ownerSubjectId, input.sessionId, input.limit ?? 32]
    );
    return result.rows.map((row) => this.mapResource(row));
  }

  async listResourceSessions(ownerSubjectId: string, resourceId: string): Promise<string[]> {
    const result = await this.pool.query(
      'SELECT session_id FROM interaction_session_resources WHERE owner_account_id=$1 AND resource_id=$2 ORDER BY associated_at DESC',
      [ownerSubjectId, resourceId]
    );
    return result.rows.map((row) => String(row.session_id));
  }
}
