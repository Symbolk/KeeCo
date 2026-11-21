import type {
  CollaborationRunHistoryItemView,
  CollaborationStateView
} from '@keeco/shared/api/types';

// Server cursors retain PostgreSQL microseconds. Padding UTC fractions keeps
// runs in the same order as the server even within one JavaScript millisecond.
function timestamp(value: string) {
  return (
    value?.replace(
      /(\.\d+)?Z$/,
      (_match, fraction: string | undefined) => `${(fraction ?? '.').padEnd(10, '0')}Z`
    ) ?? ''
  );
}

function compareRuns(
  left: CollaborationRunHistoryItemView,
  right: CollaborationRunHistoryItemView
) {
  const leftAt = timestamp(left.createdAt);
  const rightAt = timestamp(right.createdAt);
  if (leftAt !== rightAt) return leftAt < rightAt ? -1 : 1;
  return left.runId < right.runId ? -1 : left.runId === right.runId ? 0 : 1;
}

export function mergeCollaborationStateHistory(
  current: CollaborationStateView | undefined,
  incoming: CollaborationStateView,
  earlier = false
): CollaborationStateView {
  if (!current || current.collaborationId !== incoming.collaborationId) return incoming;
  const byId = new Map<string, CollaborationRunHistoryItemView>();
  for (const run of [...current.runs, ...incoming.runs]) {
    const previous = byId.get(run.runId);
    if (!previous || timestamp(run.updatedAt) >= timestamp(previous.updatedAt)) {
      byId.set(run.runId, run);
    }
  }
  const retainCursor =
    !earlier &&
    current.runs.length > 0 &&
    incoming.runs.length > 0 &&
    compareRuns(current.runs[0], incoming.runs[0]) < 0;
  const history = retainCursor ? current : incoming;
  return {
    ...(earlier ? current : incoming),
    runs: [...byId.values()].sort(compareRuns),
    hasMoreRuns: history.hasMoreRuns,
    nextRunCursor: history.nextRunCursor
  };
}
