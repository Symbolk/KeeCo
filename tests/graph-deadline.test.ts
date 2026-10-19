import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { CallRecord, RunRecord } from '@keeco/agent-runtime';
import {
  graphApprovalWaitMs,
  graphDeadlineAfterApproval
} from '../packages/agent-runtime/src/graph/deadline.js';
import { GRAPH_DRIVER_VERSION } from '../packages/agent-runtime/src/graph/driver-state.js';

const run = {
  id: newEntityId(),
  leaseGeneration: 2,
  createdAt: new Date(0),
  budget: { runDeadlineMs: null },
  input: {}
} as RunRecord;
function call(start: number, end: number | null): CallRecord {
  return {
    id: newEntityId(),
    runId: run.id,
    taskId: 'task',
    kind: 'tool',
    capabilityId: 'test',
    capabilityVersion: '1',
    idempotencyKey: 'approval',
    attemptCount: 0,
    sideEffect: 'none',
    result: null,
    error: null,
    generation: 2,
    status: end === null ? 'intended' : 'succeeded',
    input: { graphRequest: { version: GRAPH_DRIVER_VERSION } },
    deadlineAt: new Date(1000),
    createdAt: new Date(start),
    updatedAt: new Date(end ?? 800),
    approval: {
      requestDigest: 'sha256:' + 'a'.repeat(64),
      decidedBy: end === null ? null : 'reviewer',
      requestedAt: new Date(start).toISOString(),
      decidedAt: end === null ? null : new Date(end).toISOString(),
      status: end === null ? 'pending' : 'approved'
    }
  };
}

describe('graph approval suspension', () => {
  it('merges concurrent waits, ignores old generations and ends canceled waits', () => {
    expect(
      graphApprovalWaitMs(run, [call(100, 400), call(200, 600), call(700, null)], new Date(1000))
    ).toBe(800);
    expect(
      graphApprovalWaitMs(
        run,
        [
          { ...call(0, null), generation: 1 },
          { ...call(0, null), runId: newEntityId() },
          { ...call(700, null), status: 'canceled' }
        ],
        new Date(1000)
      )
    ).toBe(100);
  });

  it('preserves remaining time and never extends explicit run, inherited or adapter expiry', () => {
    const pending = call(500, null);
    expect(graphDeadlineAfterApproval(run, pending, new Date(10_000), [pending])).toEqual(
      new Date(10_500)
    );
    expect(
      graphDeadlineAfterApproval(
        { ...run, budget: { ...run.budget, runDeadlineMs: 10_100 } },
        pending,
        new Date(10_000),
        [pending]
      )
    ).toEqual(new Date(10_100));
    expect(
      graphDeadlineAfterApproval(
        { ...run, input: { ...run.input, sessionContext: { budgetDeadlineAt: 10_050 } as never } },
        pending,
        new Date(10_000),
        [pending]
      )
    ).toEqual(new Date(10_050));
    expect(
      graphDeadlineAfterApproval(
        run,
        {
          ...pending,
          input: { graphRequest: { version: GRAPH_DRIVER_VERSION, absoluteDeadlineAt: 1000 } }
        },
        new Date(10_000),
        [pending]
      )
    ).toEqual(new Date(1000));
  });
  it('retains settled suspension across rewinds without accepting future or stale live calls', () => {
    expect(
      graphApprovalWaitMs(
        run,
        [
          { ...call(100, 400), generation: 1 },
          { ...call(500, null), generation: 1, status: 'canceled' },
          { ...call(0, null), generation: 1 },
          { ...call(0, 1000), generation: 3 }
        ],
        new Date(1000)
      )
    ).toBe(600);
  });
  it('counts parallel runnable work against the graph and the approved call deadline', () => {
    const pending = call(100, null);
    const busy = { ...call(200, 600), approval: null };
    expect(graphApprovalWaitMs(run, [pending, busy], new Date(1000))).toBe(500);
    expect(graphDeadlineAfterApproval(run, pending, new Date(1000), [pending, busy])).toEqual(
      new Date(1500)
    );
    expect(
      graphApprovalWaitMs(run, [pending, { ...busy, status: 'dispatched' }], new Date(1000))
    ).toBe(100);
  });
});
