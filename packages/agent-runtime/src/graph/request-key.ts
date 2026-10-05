import { createHash } from 'node:crypto';
import type { GraphPathSegment } from './driver-state.js';
import { GraphDriverError } from './driver-state.js';
import { stableJSON } from './snapshot.js';

/** A call within one node attempt, sharing its exact path and generation. */
export function graphSequenceCallKey(requestKey: string, sequence: number): string {
  if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence > 100_000)
    throw new GraphDriverError('graph_state_invalid', 'Invalid graph call sequence');
  return `${requestKey}:call:${sequence}`;
}

/** Shared by node scheduling and dispatch authorization; changing it requires a version transition. */
export function graphNodeRequestKey(input: {
  runId: string;
  generation: number;
  planDigest: string;
  path: readonly GraphPathSegment[];
  nodeId: string;
  attempt: number;
}): string {
  return `graph:${createHash('sha256')
    .update(
      stableJSON([
        input.runId,
        input.generation,
        input.planDigest,
        input.path,
        input.nodeId,
        input.attempt
      ])
    )
    .digest('hex')}`;
}
