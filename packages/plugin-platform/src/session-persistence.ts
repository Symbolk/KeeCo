/**
 * The production session-persistence backend (handoff §28.2 F01; P05 local
 * contract switch).
 *
 * A PostgreSQL implementation of the KeeCo `SessionPersistence` Service
 * (`ctx.sessionPersistence`, contract in `@keeco/harness/runtime/session` —
 * absorbed from the pinned upstream sources): every bridged run's session
 * header, fork lineage, and COMPLETE event log become durable rows
 * (`agent_session_logs` / `agent_session_events`, migration 0152), so a
 * process exit loses nothing and the next process resumes the run by
 * replaying the database log — never the in-process copy.
 *
 * Write ownership deliberately does NOT introduce a second independent owner
 * system (F01.2): for run-bound sessions the stored `writer_fence` IS the
 * `agent_session_mappings` fence minted by `claimQueuedRun` (F02.1), and
 * every `append`/`flush` re-verifies mapping parity plus lease liveness with
 * the database clock — when the Run writer is invalidated (takeover, release,
 * lease expiry), the Session write dies with it (`SessionOwnershipLostError`),
 * so the Session revision and the Run writer fence can never disagree.
 * Standalone sessions (sub-agent children with no run mapping) carry their own
 * minted fence and a lease renewed by handle activity; they are the only
 * sessions with a row-local lease because nothing else knows them.
 *
 * Crash windows (F01.4): `create` is idempotent for a stored row that never
 * materialized an event (event_count = 0) — the recovery claimant adopts the
 * row under its fresh mapping fence instead of dead-locking on
 * `SessionAlreadyExistsError`; a write handle that closes with no stored
 * events and no flush removes its own row ("never materialized ⇒ never
 * existed"), mirroring the upstream unmaterialized-handle contract.
 *
 * Cross-publication and cross-tenant recovery refuses (F01.2): a stored log's
 * publication/tenant lineage is compared against the mapping facts on every
 * write open, so a foreign generation can never graft onto a retired history.
 */

import type { Pool } from 'pg';
import { uncommittedSessionSuffix } from './session-append-replay.js';
import { createHash } from 'node:crypto';
import { Session } from '@keeco/harness/runtime/session';
import type { Context, Plugin } from '@keeco/cordis';
import type {
  SessionId,
  SessionEvent,
  SessionHeader,
  SessionLogOffset
} from '@keeco/harness/runtime/session';
import {
  SessionPersistence,
  SessionAlreadyExistsError,
  SessionAlreadyOwnedError,
  SessionHandleClosedError,
  SessionOwnershipLostError,
  SessionPersistenceNotFoundError,
  SessionReadOnlyError,
  SessionPersistenceRevision,
  assertStoredId,
  assertVersion,
  materializeAppendBatch,
  materializeCreateHeader,
  validateStoredEvents
} from '@keeco/harness/runtime/session';
import type {
  SessionAccess,
  SessionHandle,
  SessionHandleReadResult,
  SessionPersistenceCreateOptions,
  SessionPersistenceSnapshot
} from '@keeco/harness/runtime/session';
import { mintWriterFence } from '@keeco/harness';

export interface PgSessionPersistenceOptions {
  /** The shared storage pool (same database, same schema as the run ledger). */
  readonly pool: Pool;
  /**
   * Write-lease window for STANDALONE sessions (no run mapping). Run-bound
   * sessions derive liveness from the mapping lease renewed by the bridge
   * hold. Default 30s.
   */
  readonly leaseMs?: number;
}

/** One `agent_session_logs` row (snake_case as stored). */
interface SessionLogRow {
  readonly runtime_session_id: string;
  readonly tenant_id: string;
  readonly run_id: string;
  readonly publication_id: string;
  readonly writer_fence: string;
  readonly header: SessionHeader;
  readonly inherited_event_count: number;
  readonly event_count: number;
  readonly revision: string | number;
  readonly lease_expires_at: Date | null;
}

/** The live mapping facts a run-bound write must still match (F01.2). */
interface MappingFacts {
  readonly tenant_id: string;
  readonly run_id: string;
  readonly publication_id: string;
  readonly writer_fence: string;
  readonly released_at: Date | null;
  readonly lease_expires_at: Date | null;
}

/**
 * One open channel onto a stored session. The handle keeps its captured fence
 * IMMUTABLE (the claim-time truth — it never re-reads the mapping to "refresh"
 * itself, so a stale process cannot borrow the new holder's fence) and its
 * `storedCount` cursor advances only on committed appends.
 */
class PgSessionHandle implements SessionHandle {
  private closed = false;
  /** Stored next-seq as of this handle's last committed append. */
  private storedCount: number;
  /** Set by the first flush/close-drain: a flushed empty session STAYS stored. */
  private materialized: boolean;

  constructor(
    private readonly backend: PgSessionPersistence,
    readonly id: SessionId,
    readonly header: SessionHeader,
    readonly inheritedEventCount: SessionLogOffset,
    readonly access: SessionAccess,
    private readonly fence: string,
    storedCount: number
  ) {
    this.storedCount = storedCount;
    this.materialized = storedCount > 0;
  }

  private assertOpen(operation: string): void {
    if (this.closed) throw new SessionHandleClosedError(this.id, operation);
  }

  async read(offset?: number, length?: number): Promise<SessionHandleReadResult> {
    this.assertOpen('read');
    const from = Math.max(0, offset ?? 0);
    const limit = Math.min(length === undefined ? 10_001 : Math.max(0, length), 10_001);
    const result = await this.backend.pool.query<{ event: SessionEvent }>(
      `SELECT event FROM agent_session_events
       WHERE runtime_session_id = $1 AND seq >= $2
       ORDER BY seq ASC
       LIMIT $3`,
      [String(this.id), from, limit]
    );
    if (
      result.rows.length > 10_000 ||
      Buffer.byteLength(JSON.stringify(result.rows)) > 16 * 1024 * 1024
    )
      throw new Error('session_read_budget_exceeded');
    const events = validateStoredEvents(
      this.header,
      result.rows.map((row) => row.event)
    );
    return { eventState: 'detached', events };
  }

  async append(events: readonly SessionEvent[]): Promise<void> {
    this.assertOpen('append');
    if (this.access !== 'write') throw new SessionReadOnlyError(this.id, 'append');
    const batch = materializeAppendBatch(events);
    this.storedCount = Math.max(this.storedCount, await this.backend.appendUnderFence(this, batch));
    this.materialized = true;
  }

  async readCheckpoint(): Promise<{ seq: number; data: Uint8Array } | null> {
    this.assertOpen('readCheckpoint');
    const row = (
      await this.backend.pool.query<{
        checkpoint_seq: string;
        checkpoint_data: Buffer;
        checkpoint_digest: string;
      }>(
        `SELECT checkpoint_seq,checkpoint_data,checkpoint_digest FROM agent_session_logs
       WHERE runtime_session_id=$1 AND checkpoint_data IS NOT NULL AND checkpoint_seq<=event_count`,
        [String(this.id)]
      )
    ).rows[0];
    if (
      !row ||
      createHash('sha256').update(row.checkpoint_data).digest('hex') !== row.checkpoint_digest
    )
      return null;
    return { seq: Number(row.checkpoint_seq), data: row.checkpoint_data };
  }
  async writeCheckpoint(checkpoint: { seq: number; data: Uint8Array }): Promise<void> {
    this.assertOpen('writeCheckpoint');
    if (this.access !== 'write') throw new SessionReadOnlyError(this.id, 'writeCheckpoint');
    if (
      !Number.isSafeInteger(checkpoint.seq) ||
      checkpoint.seq < 0 ||
      checkpoint.data.byteLength > 16 * 1024 * 1024
    )
      throw new Error('session_checkpoint_budget_exceeded');
    // Single-statement CAS shares the log row lock with append and takeover.
    const result = await this.backend.pool.query(
      `UPDATE agent_session_logs l
      SET checkpoint_seq=$3,checkpoint_data=$4,checkpoint_digest=$5
      WHERE runtime_session_id=$1 AND writer_fence=$2 AND event_count >= $3
      AND (checkpoint_seq IS NULL OR checkpoint_seq <= $3)
      AND ((run_id='' AND lease_expires_at>clock_timestamp()) OR EXISTS(
        SELECT 1 FROM agent_session_mappings m WHERE m.run_id=l.run_id
        AND m.runtime_session_id=l.runtime_session_id AND m.writer_fence=$2
        AND m.released_at IS NULL AND m.lease_expires_at>clock_timestamp())) RETURNING runtime_session_id`,
      [
        String(this.id),
        this.fence,
        checkpoint.seq,
        Buffer.from(checkpoint.data),
        createHash('sha256').update(checkpoint.data).digest('hex')
      ]
    );
    if (result.rowCount !== 1) throw new SessionOwnershipLostError(this.id);
  }

  async recoveryFloor(): Promise<number | undefined> {
    this.assertOpen('recoveryFloor');
    const row = (
      await this.backend.pool.query<{ run_id: string; floor: string | null }>(
        `SELECT l.run_id, min(i.session_event_seq)::text AS floor FROM agent_session_logs l
       LEFT JOIN agent_run_inputs i ON i.run_id=l.run_id
         AND (i.processed_at IS NULL OR i.processed_event_seq IS NULL)
       WHERE l.runtime_session_id=$1 GROUP BY l.run_id`,
        [String(this.id)]
      )
    ).rows[0];
    return row ? (row.floor === null ? this.storedCount : Number(row.floor)) : undefined;
  }

  async flush(): Promise<void> {
    this.assertOpen('flush');
    if (this.access !== 'write') throw new SessionReadOnlyError(this.id, 'flush');
    // PostgreSQL appends are durable the moment their transaction commits, so
    // the barrier is materialize-if-needed: verify the ownership is STILL live
    // (a fenced-out flush rejects), then confirm the empty session stored.
    await this.backend.verifyFence(this);
    this.materialized = true;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.access !== 'write') return;
    this.backend.forgetWriteHandle(this);
    // A handle that never stored an event and never flushed leaves no residue:
    // the same id stays re-creatable (upstream unmaterialized-handle rule).
    if (!this.materialized && this.storedCount === 0)
      await this.backend.dropEmptyLog(this).catch(() => {
        // A failed delete is harmless — an empty row is adopted by the next
        // create (F01.4) — but it is never silently invisible.
      });
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  /** The claim-time fence (diagnostics and backend verification only). */
  writerFence(): string {
    return this.fence;
  }

  observedStoredCount(): number {
    return this.storedCount;
  }

  /**
   * Adopt a stored count an external fenced writer committed (P05/P06
   * acceptRunInput): monotonic only — the handle's own committed appends are
   * never rewound, and a count at or below the current cursor changes nothing.
   */
  advanceStoredCount(throughSeq: number): void {
    if (throughSeq > this.storedCount) {
      this.storedCount = throughSeq;
      this.materialized = true;
    }
  }

  markMaterialized(): void {
    this.materialized = true;
  }
}

/**
 * The production backend. Registered as a Cordis Service (self-registers as
 * `ctx.sessionPersistence` through the upstream base class), so the pinned
 * agent-loop's create/resume paths consume the REAL protocol.
 */
export class PgSessionPersistence extends SessionPersistence {
  private readonly writeHandles = new Map<string, PgSessionHandle>();

  /** The backing pool; write handles borrow it for direct log reads. */
  get pool(): Pool {
    return this.options.pool;
  }

  constructor(
    ctx: Context,
    private readonly options: PgSessionPersistenceOptions
  ) {
    super(ctx);
  }

  private get leaseMs(): number {
    return this.options.leaseMs ?? 30_000;
  }

  async create(
    header: SessionHeader,
    options?: SessionPersistenceCreateOptions
  ): Promise<SessionHandle> {
    const meta = materializeCreateHeader(header);
    const key = String(meta.id);
    const inherited = options?.inheritedEventCount ?? 0;
    if (meta.isSeeded !== inherited > 0)
      throw new Error(
        `session ${key} create refused: header.isSeeded=${String(meta.isSeeded)} does not match inheritedEventCount=${inherited}`
      );
    const client = await this.options.pool.connect();
    try {
      await client.query('BEGIN');
      // The mapping facts as they are RIGHT NOW, inside the same transaction
      // that inserts or adopts the log row.
      const mapping = (
        await client.query<MappingFacts>(
          `SELECT tenant_id, run_id, publication_id, writer_fence, released_at, lease_expires_at
           FROM agent_session_mappings WHERE runtime_session_id = $1`,
          [key]
        )
      ).rows[0];
      const existing = (
        await client.query<SessionLogRow>(
          `SELECT runtime_session_id,tenant_id,run_id,publication_id,writer_fence,header,inherited_event_count,event_count,revision,lease_expires_at FROM agent_session_logs WHERE runtime_session_id = $1 FOR UPDATE`,
          [key]
        )
      ).rows[0];
      let fence: string;
      if (existing) {
        // F01.4 crash window: a stored row with no events never materialized.
        // The CURRENT live holder adopts it (a fresh claimant under a fresh
        // mapping fence) instead of dead-locking on SessionAlreadyExistsError.
        if (existing.event_count > 0) throw new SessionAlreadyExistsError(meta.id);
        if (mapping) {
          this.assertMappingServesLog(meta.id, existing, mapping);
          if (!this.mappingLive(mapping)) throw new SessionOwnershipLostError(meta.id);
          fence = mapping.writer_fence;
          await client.query(
            `UPDATE agent_session_logs
             SET tenant_id = $2, run_id = $3, publication_id = $4,
                 writer_fence = $5, header = $6, inherited_event_count = $7,
                 lease_expires_at = NULL, updated_at = now()
             WHERE runtime_session_id = $1`,
            [
              key,
              mapping.tenant_id,
              mapping.run_id,
              mapping.publication_id,
              fence,
              JSON.stringify(meta),
              inherited
            ]
          );
        } else {
          // Standalone empty row: steal only when the old owner's lease is dead.
          if (existing.lease_expires_at && existing.lease_expires_at.getTime() > Date.now())
            throw new SessionAlreadyOwnedError(meta.id);
          fence = mintWriterFence('session');
          await client.query(
            `UPDATE agent_session_logs
             SET writer_fence = $2, header = $3, inherited_event_count = $4,
                 lease_expires_at = now() + make_interval(secs => $5::float8), updated_at = now()
             WHERE runtime_session_id = $1`,
            [key, fence, JSON.stringify(meta), inherited, this.leaseMs / 1000]
          );
        }
      } else if (mapping) {
        if (!this.mappingLive(mapping)) throw new SessionOwnershipLostError(meta.id);
        fence = mapping.writer_fence;
        await client.query(
          `INSERT INTO agent_session_logs
             (runtime_session_id, tenant_id, run_id, publication_id, writer_fence,
              header, inherited_event_count, event_count, revision, lease_expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 0, 0, NULL)`,
          [
            key,
            mapping.tenant_id,
            mapping.run_id,
            mapping.publication_id,
            fence,
            JSON.stringify(meta),
            inherited
          ]
        );
      } else {
        fence = mintWriterFence('session');
        await client.query(
          `INSERT INTO agent_session_logs
             (runtime_session_id, tenant_id, run_id, publication_id, writer_fence,
              header, inherited_event_count, event_count, revision, lease_expires_at)
           VALUES ($1, '', '', '', $2, $3, $4, 0, 0,
                   now() + make_interval(secs => $5::float8))`,
          [key, fence, JSON.stringify(meta), inherited, this.leaseMs / 1000]
        );
      }
      await client.query('COMMIT');
      const handle = new PgSessionHandle(
        this,
        meta.id,
        meta,
        inherited as SessionLogOffset,
        'write',
        fence,
        existing ? existing.event_count : 0
      );
      this.writeHandles.set(key, handle);
      return handle;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async open(id: SessionId, access: SessionAccess): Promise<SessionHandle> {
    const key = String(id);
    const row = (
      await this.options.pool.query<SessionLogRow>(
        `SELECT runtime_session_id,tenant_id,run_id,publication_id,writer_fence,header,inherited_event_count,event_count,revision,lease_expires_at FROM agent_session_logs WHERE runtime_session_id = $1`,
        [key]
      )
    ).rows[0];
    if (!row) throw new SessionPersistenceNotFoundError(id);
    assertStoredId(id, row.header);
    assertVersion(row.header);
    if (access === 'read')
      return new PgSessionHandle(
        this,
        row.header.id,
        row.header,
        row.inherited_event_count as SessionLogOffset,
        'read',
        '',
        row.event_count
      );
    if (this.writeHandles.has(key)) throw new SessionAlreadyOwnedError(id);
    const client = await this.options.pool.connect();
    try {
      await client.query('BEGIN');
      const locked = (
        await client.query<SessionLogRow>(
          `SELECT runtime_session_id,tenant_id,run_id,publication_id,writer_fence,header,inherited_event_count,event_count,revision,lease_expires_at FROM agent_session_logs WHERE runtime_session_id = $1 FOR UPDATE`,
          [key]
        )
      ).rows[0];
      if (!locked) throw new SessionPersistenceNotFoundError(id);
      let fence: string;
      if (locked.run_id !== '') {
        const mapping = (
          await client.query<MappingFacts>(
            `SELECT tenant_id, run_id, publication_id, writer_fence, released_at, lease_expires_at
             FROM agent_session_mappings
             WHERE runtime_session_id = $1 AND run_id = $2`,
            [key, locked.run_id]
          )
        ).rows[0];
        if (!mapping) throw new SessionOwnershipLostError(id);
        this.assertMappingServesLog(id, locked, mapping);
        if (!this.mappingLive(mapping)) throw new SessionOwnershipLostError(id);
        // Takeover parity: the mapping CAS is the single authority — rebinding
        // the stored fence to the CURRENT mapping fence (under the row lock, in
        // the same transaction that verified the mapping) is what makes the old
        // holder's still-open handle fail its next append.
        fence = mapping.writer_fence;
        await client.query(
          `UPDATE agent_session_logs
           SET writer_fence = $2, lease_expires_at = NULL, updated_at = now()
           WHERE runtime_session_id = $1`,
          [key, fence]
        );
      } else {
        if (locked.lease_expires_at && locked.lease_expires_at.getTime() > Date.now())
          throw new SessionAlreadyOwnedError(id);
        fence = mintWriterFence('session');
        await client.query(
          `UPDATE agent_session_logs
           SET writer_fence = $2, lease_expires_at = now() + make_interval(secs => $3::float8),
               updated_at = now()
           WHERE runtime_session_id = $1`,
          [key, fence, this.leaseMs / 1000]
        );
      }
      await client.query('COMMIT');
      const handle = new PgSessionHandle(
        this,
        locked.header.id,
        locked.header,
        locked.inherited_event_count as SessionLogOffset,
        'write',
        fence,
        locked.event_count
      );
      this.writeHandles.set(key, handle);
      return handle;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async flush(): Promise<void> {
    const failures: { sessionId: string; error: unknown }[] = [];
    for (const handle of [...this.writeHandles.values()]) {
      try {
        await handle.flush();
      } catch (error) {
        failures.push({ sessionId: String(handle.id), error });
      }
    }
    if (failures.length > 0)
      throw new AggregateError(
        failures.map((failure) => failure.error),
        `pg session persistence flush failed for ${failures.map((f) => f.sessionId).join(', ')}`
      );
  }

  async stat(id: SessionId): Promise<SessionPersistenceSnapshot | undefined> {
    const row = (
      await this.options.pool.query<SessionLogRow>(
        `SELECT runtime_session_id,tenant_id,run_id,publication_id,writer_fence,header,inherited_event_count,event_count,revision,lease_expires_at FROM agent_session_logs WHERE runtime_session_id = $1`,
        [String(id)]
      )
    ).rows[0];
    if (!row) return undefined;
    return this.snapshotOf(row);
  }

  async list(): Promise<readonly SessionPersistenceSnapshot[]> {
    const rows = (
      await this.options.pool.query<SessionLogRow>(
        `SELECT runtime_session_id,tenant_id,run_id,publication_id,writer_fence,header,inherited_event_count,event_count,revision,lease_expires_at FROM agent_session_logs`
      )
    ).rows;
    return rows.map((row) => this.snapshotOf(row));
  }

  /** The active in-process write handle for one session, if any (plugin use). */
  activeWriteHandle(sessionId: string): PgSessionHandle | undefined {
    return this.writeHandles.get(sessionId);
  }

  /**
   * P05/P06 post-commit cache sync: the `acceptRunInput` ledger transaction
   * appended events beside this backend's write handle. Advance the live
   * handle's stored cursor so the buffered-event filter and the next
   * `appendUnderFence` batch continue from the externally committed count —
   * without this, the next flush would re-present an already-stored seq and
   * fail the contiguity assertion.
   */
  override observeExternalAppend(id: SessionId, throughSeq: number): void {
    if (!Number.isSafeInteger(throughSeq) || throughSeq < 0)
      throw new Error(
        `observed external append for session ${String(id)} carries an invalid stored count ${String(throughSeq)}`
      );
    this.writeHandles.get(String(id))?.advanceStoredCount(throughSeq);
  }

  /**
   * The F01.2 core: append one contiguous batch under the handle's IMMUTABLE
   * claim-time fence, in ONE transaction with the cursor update — no torn
   * tail is ever observable — after re-verifying that the fence still owns
   * the session against the CURRENT durable facts.
   */
  async appendUnderFence(handle: PgSessionHandle, batch: readonly SessionEvent[]): Promise<number> {
    const key = String(handle.id);
    const client = await this.options.pool.connect();
    try {
      await client.query('BEGIN');
      const row = (
        await client.query<SessionLogRow>(
          `SELECT runtime_session_id,tenant_id,run_id,publication_id,writer_fence,header,inherited_event_count,event_count,revision,lease_expires_at FROM agent_session_logs WHERE runtime_session_id = $1 FOR UPDATE`,
          [key]
        )
      ).rows[0];
      if (!row) throw new SessionPersistenceNotFoundError(handle.id);
      if (row.writer_fence !== handle.writerFence()) throw new SessionOwnershipLostError(handle.id);
      if (row.run_id !== '') {
        // Run-bound: the Session write dies with the Run writer (F01.2). The
        // mapping must still name THIS fence with a live, unreleased lease —
        // evaluated with the database clock, exactly like assertLiveHold.
        const live = await client.query(
          `SELECT 1 FROM agent_session_mappings
           WHERE run_id = $1 AND runtime_session_id = $2 AND writer_fence = $3
             AND released_at IS NULL AND lease_expires_at > now()`,
          [row.run_id, key, handle.writerFence()]
        );
        if ((live.rowCount ?? 0) !== 1) throw new SessionOwnershipLostError(handle.id);
      } else {
        await client.query(
          `UPDATE agent_session_logs
           SET lease_expires_at = now() + make_interval(secs => $2::float8), updated_at = now()
           WHERE runtime_session_id = $1`,
          [key, this.leaseMs / 1000]
        );
      }
      const stored =
        batch.length && Number(batch[0]!.seq) < row.event_count
          ? (
              await client.query<{ event: SessionEvent }>(
                'SELECT event FROM agent_session_events WHERE runtime_session_id=$1 AND seq >= $2 AND seq < $3 ORDER BY seq',
                [
                  key,
                  Number(batch[0]!.seq),
                  Math.min(row.event_count, Number(batch.at(-1)!.seq) + 1)
                ]
              )
            ).rows.map((row) => row.event)
          : [];
      const suffix = uncommittedSessionSuffix(handle.id, batch, row.event_count, stored);
      if (!suffix.length) {
        await client.query('COMMIT');
        return row.event_count;
      }
      const values: string[] = [];
      const params: unknown[] = [];
      suffix.forEach((event, index) => {
        const base = index * 3;
        values.push(`($${base + 1}, $${base + 2}, $${base + 3})`);
        params.push(key, Number(event.seq), JSON.stringify(event));
      });
      await client.query(
        `INSERT INTO agent_session_events (runtime_session_id, seq, event)
         VALUES ${values.join(', ')} ON CONFLICT DO NOTHING`,
        params
      );
      const next = row.event_count + suffix.length;
      await client.query(
        `UPDATE agent_session_logs
         SET event_count = $2, revision = revision + 1, updated_at = now()
         WHERE runtime_session_id = $1`,
        [key, next]
      );
      await client.query('COMMIT');
      return next;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  /** Ownership probe for the flush barrier (durability already holds in PG). */
  async verifyFence(handle: PgSessionHandle): Promise<void> {
    const key = String(handle.id);
    const row = (
      await this.options.pool.query<SessionLogRow>(
        `SELECT run_id, writer_fence, lease_expires_at FROM agent_session_logs
         WHERE runtime_session_id = $1`,
        [key]
      )
    ).rows[0];
    if (!row) throw new SessionPersistenceNotFoundError(handle.id);
    if (row.writer_fence !== handle.writerFence()) throw new SessionOwnershipLostError(handle.id);
    if (row.run_id !== '') {
      const live = await this.options.pool.query(
        `SELECT 1 FROM agent_session_mappings
         WHERE run_id = $1 AND runtime_session_id = $2 AND writer_fence = $3
           AND released_at IS NULL AND lease_expires_at > now()`,
        [row.run_id, key, handle.writerFence()]
      );
      if ((live.rowCount ?? 0) !== 1) throw new SessionOwnershipLostError(handle.id);
      return;
    }
    if (row.lease_expires_at && row.lease_expires_at.getTime() <= Date.now())
      throw new SessionOwnershipLostError(handle.id);
  }

  forgetWriteHandle(handle: PgSessionHandle): void {
    const key = String(handle.id);
    if (this.writeHandles.get(key) === handle) this.writeHandles.delete(key);
  }

  /** @internal — write-handle teardown calls this on the backend instance. */
  async dropEmptyLog(handle: PgSessionHandle): Promise<void> {
    await this.options.pool.query(
      `DELETE FROM agent_session_logs
       WHERE runtime_session_id = $1 AND event_count = 0 AND writer_fence = $2`,
      [String(handle.id), handle.writerFence()]
    );
  }

  private snapshotOf(row: SessionLogRow): SessionPersistenceSnapshot {
    return {
      header: row.header,
      revision: SessionPersistenceRevision(`pg:${Number(row.revision)}:${row.event_count}`),
      eventCount: row.event_count
    };
  }

  private mappingLive(mapping: MappingFacts): boolean {
    return (
      mapping.released_at === null &&
      mapping.lease_expires_at !== null &&
      mapping.lease_expires_at.getTime() > Date.now()
    );
  }

  /** Cross-publication / cross-tenant recovery refuses (F01.2). */
  private assertMappingServesLog(id: SessionId, row: SessionLogRow, mapping: MappingFacts): void {
    if (row.publication_id !== '' && row.publication_id !== mapping.publication_id)
      throw new Error(
        `session ${String(id)} is stored under publication ${row.publication_id}; refusing to serve mapping publication ${mapping.publication_id} (cross-publication recovery refused)`
      );
    if (row.tenant_id !== '' && row.tenant_id !== mapping.tenant_id)
      throw new Error(
        `session ${String(id)} is stored under tenant ${row.tenant_id}; refusing to serve mapping tenant ${mapping.tenant_id} (cross-tenant recovery refused)`
      );
  }
}

/**
 * The Cordis plugin that mounts the backend AND is the live-event durability
 * bridge: the dsh-session contract routes LIVE post-publication events to
 * storage through the `session/event` feed, while the agent loop persists
 * only the PRE-publication suffix through its write handle. Here
 * `session/event` buffers per live session (only sessions whose write handle
 * THIS backend holds), and `session/flush` — the store's durability
 * checkpoint — commits the buffered suffix through that handle: append is
 * best-effort, flush is the barrier, and the commit re-verifies the fence, so
 * a stale process after takeover fails its flush and the failure surfaces
 * through `SessionStore.flush` (drainSession collects it). A session disposed
 * without flushing loses its buffer — a write-behind that never materialized
 * never existed.
 */
export function createPgSessionPersistencePlugin(options: PgSessionPersistenceOptions): Plugin {
  return {
    name: 'keeco-pg-session-persistence',
    apply(ctx: Context) {
      const backend = new PgSessionPersistence(ctx, options);
      const buffered = new WeakMap<object, SessionEvent[]>();
      const checkpointed = new WeakMap<object, number>();
      const flushing = new WeakMap<object, Promise<void>>();
      ctx.on('session/event', (session: { id: unknown }, event: SessionEvent) => {
        const handle = backend.activeWriteHandle(String(session.id));
        if (!handle) return;
        if (Number(event.seq) < handle.observedStoredCount()) return;
        const pending = buffered.get(session) ?? [];
        pending.push(event);
        buffered.set(session, pending);
      });
      const flushSession = async (session: Session) => {
        const handle = backend.activeWriteHandle(String(session.id));
        const pending = buffered.get(session);
        if (!handle || !pending || pending.length === 0) return;
        const next = handle.observedStoredCount();
        const batch = pending
          .filter((event) => Number(event.seq) >= next)
          .sort((a, b) => Number(a.seq) - Number(b.seq));
        if (batch.length === 0) return;
        await handle.append(batch);
        handle.markMaterialized();
        buffered.set(
          session,
          pending.filter((event) => Number(event.seq) >= handle.observedStoredCount())
        );
        // A cache failure never invalidates committed canonical events. Keep
        // bounded checkpoints at closed turns and every 512 newly stored facts.
        const cut = Number(session.seq);
        if (cut <= handle.observedStoredCount() && cut - (checkpointed.get(session) ?? 0) >= 512) {
          try {
            const registry = ctx.get('sessionProjections');
            const floor = await handle.recoveryFloor();
            const currentCut = Number(session.seq);
            if (currentCut > handle.observedStoredCount()) return;
            const data = session.checkpoint(registry?.checkpoint(session), floor);
            await handle.writeCheckpoint({ seq: currentCut, data });
            session.setArchiveReader(
              async (offset, limit) => (await handle.read(offset, limit)).events
            );
            session.releaseCheckpointHistory(data);
            checkpointed.set(session, currentCut);
          } catch {
            checkpointed.set(session, cut);
            console.warn('session_checkpoint_unavailable');
          }
        }
      };
      ctx.on('session/flush', async (session: Session) => {
        const pending = (flushing.get(session) ?? Promise.resolve())
          .catch(() => {})
          .then(() => flushSession(session));
        flushing.set(session, pending);
        try {
          await pending;
        } finally {
          if (flushing.get(session) === pending) flushing.delete(session);
        }
      });
    }
  };
}
