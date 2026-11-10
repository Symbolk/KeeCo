import type { ActionReceipt, CloseReceipt } from '@keeco/interaction-contracts';
import type { CloseOutcome } from './resources.js';
import type { InteractionStore, OperationRecord } from './store.js';

/**
 * Recovery service (WP03, design §9.3 crash recovery) — the ONLY writer of
 * `unknown` and of journal-evidence settles.
 *
 * Rules (A09):
 * - an operation with the `executing` marker but no receipt may have produced
 *   an external effect; it is preserved as `unknown` and NEVER re-submitted
 *   to the provider;
 * - a `dispatched` operation crashed before its marker was written never
 *   reached the provider — archiving it is safe and honest;
 * - a receipt proven by the node journal settles the operation regardless of
 *   lease state, with the incident preserved in the record
 *   (`resolved-from-journal`), never silently overwritten;
 * - an expired lease on a desktop-class surface leaves the surface
 *   quiescent-pending: it is NOT re-granted to a new run until the old
 *   instance is confirmed quiescent (§9.2).
 */
export interface RecoveryDeps {
  store: InteractionStore;
  /** Node-side journal access (§9.3 "first look at the node logs"). */
  journal: {
    queryReceipt(operationId: string): Promise<ActionReceipt | null>;
  };
  /**
   * Orphan reaper close port (WP12 step 5): the REAL resource lifecycle close
   * (tombstone → revoke → drain → provider.close → closed/quarantined),
   * never a row flip. A ResourceManager satisfies this structurally; without
   * it the reaper reports every candidate as skipped `no-closer` instead of
   * pretending to reap.
   */
  reaper?: {
    close(input: { resourceId: string; reason: CloseReceipt['reason'] }): Promise<CloseOutcome>;
  };
}

export interface RecoveryReport {
  expiredLeases: string[];
  /** Surfaces now quiescent-pending — blocked until confirmQuiescent. */
  quiescentPendingSurfaces: string[];
  archivedOperations: Array<{ operationId: string; reason: string }>;
  unknownOperations: Array<{ operationId: string; reason: string }>;
  settledFromJournal: string[];
}

/** One orphan-reap sweep's honest answer (WP12 step 5). */
export interface ReapReport {
  /** ready/active rows the sweep considered. */
  candidates: number;
  reaped: Array<{
    resourceId: string;
    /** `quarantined` = provider cleanup failed/leftovers — NOT freed (A20). */
    outcome: 'closed' | 'quarantined';
    leftovers: CloseReceipt['leftovers'];
  }>;
  /** Every candidate not reaped, with the precise reason. */
  skipped: Array<{ resourceId: string; reason: string }>;
}

export class RecoveryService {
  private readonly store: InteractionStore;
  private readonly journal: RecoveryDeps['journal'];
  private readonly reaper: RecoveryDeps['reaper'] | undefined;

  constructor(deps: RecoveryDeps) {
    this.store = deps.store;
    this.journal = deps.journal;
    this.reaper = deps.reaper;
  }

  /** Restart adoption and periodic sweep share one path. */
  async scan(now: Date): Promise<RecoveryReport> {
    const report: RecoveryReport = {
      expiredLeases: [],
      quiescentPendingSurfaces: [],
      archivedOperations: [],
      unknownOperations: [],
      settledFromJournal: []
    };

    for (const lease of await this.store.listActiveLeases()) {
      if (Date.parse(lease.deadlineAt) >= now.getTime()) continue;
      const expired = await this.store.expireLease({ leaseId: lease.id, now });
      if (expired) {
        report.expiredLeases.push(lease.id);
        const resource = await this.store.getResource(lease.resourceId);
        if (resource?.quiescentPending)
          report.quiescentPendingSurfaces.push(resource.exclusivityKey ?? resource.id);
        await this.store.appendResourceEvent(
          lease.resourceId,
          { type: 'lease.expired', payload: { leaseId: lease.id } },
          now
        );
      }
    }

    const open = await this.store.listOperations({
      states: ['accepted', 'dispatched', 'executing', 'awaiting_verification']
    });
    for (const operation of open) {
      if (operation.state === 'accepted') {
        const lease = await this.store.getLease(operation.leaseId);
        const leaseDead = !lease || lease.status !== 'active';
        const deadlineDead = Date.parse(operation.deadlineAt) < now.getTime();
        if (leaseDead || deadlineDead) {
          const reason = leaseDead ? 'lease-dead' : 'deadline-past';
          await this.store.archiveOperation(operation.id, reason, now);
          report.archivedOperations.push({ operationId: operation.id, reason });
        }
        continue;
      }
      if (Date.parse(operation.deadlineAt) >= now.getTime()) continue;
      const outcome = await this.reconcile(operation, now);
      if (outcome.status === 'settled') report.settledFromJournal.push(operation.id);
      else if (outcome.status === 'unknown')
        report.unknownOperations.push({ operationId: operation.id, reason: outcome.reason });
      else if (outcome.status === 'archived')
        report.archivedOperations.push({ operationId: operation.id, reason: 'never-dispatched' });
    }
    return report;
  }

  /**
   * Resolve one undetermined operation from node-journal evidence:
   * settled (journal-proven receipt), archived (safe: the executing marker
   * never landed, so no provider call was possible), unknown (an effect was
   * possible and stays preserved) or no-op (already terminal).
   */
  async reconcile(
    operation: OperationRecord,
    now: Date
  ): Promise<
    | { status: 'settled' }
    | { status: 'archived' }
    | { status: 'unknown'; reason: string }
    | { status: 'no-op' }
  > {
    if (
      operation.state === 'settled' ||
      operation.state === 'unknown' ||
      operation.state === 'archived'
    )
      return { status: 'no-op' };
    const receipt = await this.journal.queryReceipt(operation.id);
    if (receipt) {
      const result = await this.store.settleOperation({
        operationId: operation.id,
        receipt,
        now,
        journalEvidence: true
      });
      return result.outcome === 'settled' ? { status: 'settled' } : { status: 'no-op' };
    }
    if (operation.state === 'dispatched') {
      // Claimed but the executing marker never landed: no provider call was
      // possible, so this is the one crash window that is safe to archive.
      await this.store.archiveOperation(operation.id, 'never-dispatched', now);
      return { status: 'archived' };
    }
    // executing / awaiting_verification: an effect was possible.
    await this.store.markUnknown(operation.id, 'receipt-lost-after-input', now);
    return { status: 'unknown', reason: 'receipt-lost-after-input' };
  }

  /**
   * Reap orphaned resources (WP12 step 5, A20): a `ready`/`active` resource
   * whose every lease is dead, whose operation queue is empty and whose last
   * control-plane activity is older than the grace window is closed through
   * the REAL lifecycle path. Call after `scan` in the same tick — scan
   * expires dead leases first, so the reaper sees the post-expiry truth.
   *
   * Never reaped, whatever the clock says:
   * - `quiescentPending` surfaces — §9.2 admits them only on journal-proven
   *   confirmQuiescent, and a timer is precisely the guess that rule forbids;
   * - `draining` (a close is already in progress) and `provisioning` (an open
   *   is in progress) — not candidates at all;
   * - anything with a live lease or an open operation — in-flight work;
   * - `unknown` operation RECEIPTS are none of the reaper's business: the
   *   retained-rows question (external effects may still be running) is a
   *   product/TTL decision, deliberately not encoded here.
   */
  async reapOrphanResources(
    now: Date,
    options: { graceMs: number; limit?: number }
  ): Promise<ReapReport> {
    const report: ReapReport = { candidates: 0, reaped: [], skipped: [] };
    const candidates = await this.store.listResourcesByStatuses(['ready', 'active'], options.limit);
    report.candidates = candidates.length;
    const openStates: OperationRecord['state'][] = [
      'accepted',
      'dispatched',
      'executing',
      'awaiting_verification'
    ];

    for (const resource of candidates) {
      if (resource.quiescentPending) {
        report.skipped.push({ resourceId: resource.id, reason: 'quiescent-pending' });
        continue;
      }
      if (!this.reaper) {
        report.skipped.push({ resourceId: resource.id, reason: 'no-closer' });
        continue;
      }
      const active = (await this.store.listActiveLeases()).filter(
        (lease) => lease.resourceId === resource.id
      );
      if (active.some((lease) => Date.parse(lease.deadlineAt) >= now.getTime())) {
        report.skipped.push({ resourceId: resource.id, reason: 'lease-live' });
        continue;
      }
      if (active.length > 0) {
        // Past-deadline but still active — the scan of THIS tick should have
        // expired it; if it raced, the next sweep reaps after the grace.
        report.skipped.push({ resourceId: resource.id, reason: 'lease-expiry-pending' });
        continue;
      }
      const open = await this.store.listOperations({ resourceId: resource.id, states: openStates });
      if (open.length > 0) {
        report.skipped.push({ resourceId: resource.id, reason: 'operation-open' });
        continue;
      }
      // Grace anchor = the latest control-plane fact about this resource: the
      // row's last transition, or a terminal lease's end (released/revoked
      // stamps; an expired lease's deadline already lies in the past).
      const leases = await this.store.listResourceLeases(resource.id);
      const anchor = Math.max(
        Date.parse(resource.updatedAt),
        ...leases.map((lease) =>
          Date.parse(lease.releasedAt ?? lease.revokedAt ?? lease.deadlineAt)
        )
      );
      if (now.getTime() - anchor < options.graceMs) {
        report.skipped.push({ resourceId: resource.id, reason: 'within-grace' });
        continue;
      }
      const outcome = await this.reaper.close({
        resourceId: resource.id,
        reason: 'idle_timeout'
      });
      const leftovers = outcome.status === 'closed' ? outcome.receipt.leftovers : outcome.leftovers;
      await this.store.appendResourceEvent(
        resource.id,
        {
          type: 'resource.reaped',
          payload: {
            graceMs: options.graceMs,
            lastActivityAt: new Date(anchor).toISOString(),
            outcome: outcome.status,
            leftovers
          }
        },
        now
      );
      report.reaped.push({ resourceId: resource.id, outcome: outcome.status, leftovers });
    }
    return report;
  }
}
