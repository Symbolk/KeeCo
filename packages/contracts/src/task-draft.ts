/** Resource owners supply these facts from their durable receipts and current state.
 * Tool arguments and model descriptions cannot establish draft ownership. */
export interface TaskDraftRevision {
  version: number | string;
  digest: string;
}

export interface TaskDraftProof {
  resourceId: string;
  created: TaskDraftRevision;
  changes: { base: TaskDraftRevision; result: TaskDraftRevision }[];
  current: TaskDraftRevision;
  requested: TaskDraftRevision;
  completion?: { base: TaskDraftRevision; result: TaskDraftRevision };
}

/** Shared by every resource owner. A task may continue its own private draft only
 * through an uninterrupted revision chain and an exact current base. */
export function taskDraftCoversOperation(proof: TaskDraftProof): boolean {
  const valid = (revision: TaskDraftRevision) =>
    (typeof revision.version === 'string'
      ? revision.version.length > 0
      : Number.isSafeInteger(revision.version) && revision.version >= 0) &&
    typeof revision.digest === 'string' &&
    revision.digest.length > 0;
  const same = (left: TaskDraftRevision, right: TaskDraftRevision) =>
    left.version === right.version && left.digest === right.digest;
  const key = (revision: TaskDraftRevision) => JSON.stringify([revision.version, revision.digest]);
  if (!proof.resourceId || ![proof.created, proof.current, proof.requested].every(valid))
    return false;
  const changes = new Map<string, TaskDraftRevision>();
  for (const change of proof.changes) {
    if (!valid(change.base) || !valid(change.result) || same(change.base, change.result))
      return false;
    const base = key(change.base);
    const prior = changes.get(base);
    if (prior && !same(prior, change.result)) return false;
    changes.set(base, change.result);
  }
  let head = proof.created;
  const count = changes.size;
  for (let i = 0; i < count; i++) {
    const base = key(head);
    const result = changes.get(base);
    if (!result) return false;
    changes.delete(base);
    head = result;
  }
  if (!same(head, proof.requested)) return false;
  if (proof.completion) {
    const { base, result } = proof.completion;
    if (!valid(result) || !same(head, base) || same(base, result)) return false;
    head = result;
  }
  return same(head, proof.current);
}
