import { createHash } from 'node:crypto';
import type { GraphPathSegment } from './driver-state.js';
import { stableJSON } from './snapshot.js';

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
