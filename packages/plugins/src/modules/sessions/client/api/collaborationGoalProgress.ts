import type { CollaborationGoalProgressView } from '@keeco/shared/api/types';

// Do not silently drop a malformed acceptance board and fall back to the
// execution-success presentation. The caller rejects the whole snapshot.
export function validGoalProgress(
  value: unknown,
  goalId: unknown
): value is CollaborationGoalProgressView {
  if (!value || typeof value !== 'object') return false;
  const board = value as CollaborationGoalProgressView;
  if (
    typeof board.id !== 'string' ||
    board.id !== goalId ||
    !board.id ||
    !Number.isSafeInteger(board.version) ||
    board.version < 1 ||
    !Number.isSafeInteger(board.revision) ||
    board.revision < 1 ||
    !['active', 'waiting_user', 'paused', 'blocked', 'completed', 'cancelled'].includes(
      board.state
    ) ||
    typeof board.title !== 'string' ||
    typeof board.artifactRequired !== 'boolean' ||
    typeof board.verificationScope !== 'string' ||
    !Number.isSafeInteger(board.checks) ||
    board.checks < 0 ||
    board.checks > 520 ||
    !Array.isArray(board.tasks) ||
    board.tasks.length < 1 ||
    board.tasks.length > 65 ||
    board.total !== board.tasks.length
  )
    return false;
  const ids = new Set<string>();
  for (const task of board.tasks) {
    if (
      !task ||
      typeof task.id !== 'string' ||
      !task.id ||
      ids.has(task.id) ||
      !Number.isSafeInteger(task.revision) ||
      task.revision < 1 ||
      typeof task.objective !== 'string' ||
      !task.objective ||
      typeof task.assignee !== 'string' ||
      !Array.isArray(task.criteria) ||
      task.criteria.length < 1 ||
      task.criteria.length > 8 ||
      !task.criteria.every((criterion) => typeof criterion === 'string' && criterion.trim()) ||
      !Array.isArray(task.dependsOn) ||
      !task.dependsOn.every((id) => typeof id === 'string') ||
      !Number.isSafeInteger(task.attempt) ||
      task.attempt < 0 ||
      !['queued', 'running', 'verifying', 'accepted', 'blocked', 'cancelled'].includes(task.state)
    )
      return false;
    ids.add(task.id);
  }
  if (board.tasks.some((task) => task.dependsOn.some((id) => !ids.has(id) || id === task.id)))
    return false;
  return (
    board.accepted === board.tasks.filter((task) => task.state === 'accepted').length &&
    (board.state !== 'completed' || (board.accepted === board.total && board.checks >= board.total))
  );
}
