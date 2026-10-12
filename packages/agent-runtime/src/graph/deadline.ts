import type { CallRecord, RunRecord } from '../domain/state.js';
import { runDeadlineAt } from '../domain/state.js';
import { GRAPH_DRIVER_VERSION } from './driver-state.js';

/** Human approval is a durable suspension, not graph execution time. Merge
 * overlapping waits so parallel approvals never multiply the time allowance.
 * Settled earlier generations retain their elapsed suspension after rewind;
 * stale live calls and future generations cannot extend it. Explicit Run and
 * inherited parent deadlines remain absolute upper bounds. */
export function graphApprovalWaitMs(
  run: RunRecord,
  calls: readonly CallRecord[],
  now: Date
): number {
  const history = calls.filter(
    (call) =>
      call.runId === run.id &&
      call.generation <= run.leaseGeneration &&
      (call.generation === run.leaseGeneration || !['intended', 'dispatched'].includes(call.status))
  );
  const intervals = history
    .flatMap((call) => {
      if (!call.approval) return [];
      const start = Math.max(run.createdAt.getTime(), Date.parse(call.approval.requestedAt));
      const end = Math.min(
        now.getTime(),
        call.approval.decidedAt
          ? Date.parse(call.approval.decidedAt)
          : call.status === 'intended'
            ? now.getTime()
            : call.updatedAt.getTime()
      );
      return Number.isFinite(start) && Number.isFinite(end) && end > start
        ? [[start, end] as const]
        : [];
    })
    .sort((a, b) => a[0]! - b[0]!);
  // A parallel runnable/executing call is work, even while another branch
  // asks for approval. Queue time still counts conservatively as execution.
  const busy = history.flatMap((call) => {
    if (call.approval && call.approval.status !== 'approved') return [];
    const start = Math.max(
      call.createdAt.getTime(),
      call.approval?.decidedAt ? Date.parse(call.approval.decidedAt) : call.createdAt.getTime()
    );
    const end = Math.min(
      now.getTime(),
      ['intended', 'dispatched'].includes(call.status) ? now.getTime() : call.updatedAt.getTime()
    );
    return Number.isFinite(start) && end > start ? [[start, end] as const] : [];
  });
  return unionDuration([...intervals, ...busy]) - unionDuration(busy);
}

function unionDuration(intervals: (readonly [number, number])[]): number {
  let total = 0,
    last = -Infinity;
  for (const [start, end] of intervals.sort((a, b) => a[0] - b[0])) {
    total += Math.max(0, end - Math.max(start, last));
    last = Math.max(last, end);
  }
  return total;
}

/** Applied once, atomically with the approval decision. Preserve the unused
 * node/call allowance through the wait without extending a hard Run deadline. */
export function graphDeadlineAfterApproval(
  run: RunRecord,
  call: CallRecord,
  now: Date,
  calls: readonly CallRecord[]
): Date | null {
  const graph = call.input.graphRequest as
    { version?: unknown; absoluteDeadlineAt?: number | null } | undefined;
  if (graph?.version !== GRAPH_DRIVER_VERSION || !call.deadlineAt || !call.approval)
    return call.deadlineAt;
  const requestedAt = Date.parse(call.approval.requestedAt);
  if (!Number.isFinite(requestedAt)) return call.deadlineAt;
  const wait = Math.max(
    0,
    graphApprovalWaitMs(run, calls, now) - graphApprovalWaitMs(run, calls, new Date(requestedAt))
  );
  return new Date(
    Math.min(
      call.deadlineAt.getTime() + wait,
      runDeadlineAt(run) ?? Infinity,
      graph.absoluteDeadlineAt ?? Infinity
    )
  );
}
