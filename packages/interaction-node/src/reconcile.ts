import type { NodeEffectRecord, OperationKey } from '@keeco/interaction-contracts';

/**
 * Reconnection reconciliation — design §14 steps 4–5 (WP10).
 *
 * Recovery order is fixed: query/reconcile unknown operations FIRST, then
 * the node may report ready and tools re-open. Unknown side effects are
 * never replayed — they surface as `unknown` and are handed to recovery or
 * the user. The control plane may not hand a desktop to a new controller
 * merely because a lease expired while the node's journal still has
 * unsettled operations: the resource drains/quarantines until reconcile
 * settles them. An unreadable journal blocks old-task recovery outright
 * (the resource is isolated with its evidence, never "no history").
 */

export interface ReconcileInput {
  /** Node journal state at (re)connect. */
  readonly journal: {
    readable: boolean;
    settled: readonly NodeEffectRecord[];
    unsettled: readonly OperationKey[];
  };
  /** Receipts the control plane already holds (settled + acknowledged). */
  readonly controlPlaneSettled: ReadonlySet<string>;
}

export interface ReconcileDecision {
  readonly status: 'blocked' | 'reconciling' | 'ready';
  /** Unsettled journal operations the control plane must query before ready. */
  readonly mustQuery: readonly OperationKey[];
  /** Settled node-side but never acknowledged control-plane side — retransmission candidates. */
  readonly unacknowledged: readonly NodeEffectRecord[];
  /** Effects that landed with `unknown` execution — never replay, hand to recovery/user. */
  readonly unknownEffects: readonly NodeEffectRecord[];
}

export function reconcile(input: ReconcileInput): ReconcileDecision {
  if (!input.journal.readable)
    return { status: 'blocked', mustQuery: [], unacknowledged: [], unknownEffects: [] };
  const unacknowledged = input.journal.settled.filter(
    (entry) => !input.controlPlaneSettled.has(entry.key.invocationId)
  );
  if (input.journal.unsettled.length > 0)
    return {
      status: 'reconciling',
      mustQuery: input.journal.unsettled,
      unacknowledged,
      unknownEffects: input.journal.settled.filter((entry) => entry.execution === 'unknown')
    };
  return {
    status: 'ready',
    mustQuery: [],
    unacknowledged,
    unknownEffects: input.journal.settled.filter((entry) => entry.execution === 'unknown')
  };
}

/**
 * The §14 reassignment guard: a lease that expired while its node link was
 * partitioned does NOT free the desktop. `unresolvedOperations` counts the
 * node journal's unsettled keys plus effects not yet acknowledged; while any
 * exist the resource must drain/quarantine — a fresh acquire by anyone else
 * is refused until reconcile settles them.
 */
export function reassignmentDecision(input: {
  leaseExpired: boolean;
  unresolvedOperations: number;
}):
  | { decision: 'allow'; note: 'no-lease' }
  | { decision: 'allow'; note: 'clean' }
  | { decision: 'quarantine'; note: 'unresolved-journal' } {
  if (!input.leaseExpired) return { decision: 'allow', note: 'no-lease' };
  if (input.unresolvedOperations > 0) return { decision: 'quarantine', note: 'unresolved-journal' };
  return { decision: 'allow', note: 'clean' };
}

/**
 * Whether tools may re-open on the node after (re)connect: only once every
 * journal unknown is settled. Unknown-execution effects stay quarantined
 * regardless — they are evidence, not a green light.
 */
export function readyGate(input: {
  readable: boolean;
  reconciled: boolean;
  unknownEffects: number;
}):
  | { ready: true }
  | { ready: false; reason: 'journal_unreadable' | 'reconcile_pending' | 'unknown_effects' } {
  if (!input.readable) return { ready: false, reason: 'journal_unreadable' };
  if (input.unknownEffects > 0) return { ready: false, reason: 'unknown_effects' };
  if (!input.reconciled) return { ready: false, reason: 'reconcile_pending' };
  return { ready: true };
}
