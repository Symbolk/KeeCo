import { sealModelDispatchInput } from '@keeco/harness';
import {
  assertContiguous,
  type SessionEvent,
  type SessionId
} from '@keeco/harness/runtime/session';

/** A lost COMMIT response can replay only byte-equivalent JSON events.
 * Call after checking the live writer, while holding the log's write lock. */
export function uncommittedSessionSuffix(
  id: SessionId,
  batch: readonly SessionEvent[],
  storedCount: number,
  stored: readonly SessionEvent[]
): readonly SessionEvent[] {
  if (!batch.length) return batch;
  const first = Number(batch[0]!.seq);
  assertContiguous(id, batch, first);
  const overlap = Math.min(batch.length, Math.max(0, storedCount - first));
  if (
    stored.length !== overlap ||
    stored.some(
      (event, index) =>
        sealModelDispatchInput({ event }).requestDigest !==
        sealModelDispatchInput({ event: batch[index] }).requestDigest
    )
  )
    throw new Error('session_append_replay_conflict');
  const suffix = batch.slice(overlap);
  assertContiguous(id, suffix, storedCount);
  return suffix;
}
