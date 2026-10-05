import { describe, expect, it, vi } from 'vitest';
import type { RunEventRow, RunRecord } from '@keeco/agent-runtime';
import { GraphDriver, GRAPH_DRIVER_VERSION, parseGraphValue } from '@keeco/agent-runtime/graph';
import {
  workflowNodeRuns,
  workflowRunEvents
} from '../packages/execution-plane/src/harness/workflow-node-runs.js';
import { branching, compile } from './helpers/graph-driver-fixtures.js';

describe('workflow observation from recorded transitions', () => {
  const plan = compile(branching());
  // Only observation metadata is read by this projection fixture.
  const run = { id: 'run', status: 'running', leaseGeneration: 1 } as RunRecord;
  function journal(): RunEventRow[] {
    const driver = new GraphDriver(plan);
    let state = driver.initial({ runId: run.id, generation: 1, value: parseGraphValue('"hello"') });
    const events: RunEventRow[] = [];
    while (state.status === 'running') {
      const advanced = driver.advance(state);
      state = advanced.state;
      events.push({
        runId: run.id,
        eventSeq: events.length + 1,
        eventId: `event-${events.length}`,
        type: state.status === 'succeeded' ? 'run.succeeded' : 'graph.transition',
        occurredAt: new Date(1000 * (events.length + 1)),
        payload: {
          driver: GRAPH_DRIVER_VERSION,
          planDigest: plan.digest,
          generation: 1,
          nodeTransitions: advanced.nodeTransitions
        }
      });
    }
    return events;
  }

  it('includes real pure nodes, excludes untaken branches, and does not backfill a missing journal', () => {
    const events = journal();
    const result = workflowNodeRuns({ ...run, status: 'succeeded' }, [], events, plan);
    expect(result.map((row) => row.nodeId)).toEqual(['start', 'fork', 'right', 'join', 'end']);
    expect(result.every((row) => row.status === 'succeeded')).toBe(true);
    expect(result[0]).toMatchObject({
      startedAt: events[0]!.occurredAt.toISOString(),
      completedAt: events[0]!.occurredAt.toISOString()
    });
    expect(workflowNodeRuns({ ...run, status: 'succeeded' }, [], [], plan)).toEqual([]);
  });

  it('ignores transitions with the wrong run, plan, generation, path or request identity', () => {
    const event = journal()[0]!;
    const transition = (event.payload.nodeTransitions as Array<Record<string, unknown>>)[0]!;
    const variants = [
      { ...event, runId: 'other' },
      { ...event, payload: { ...event.payload, planDigest: 'other' } },
      { ...event, payload: { ...event.payload, generation: 2 } },
      {
        ...event,
        payload: { ...event.payload, nodeTransitions: [{ ...transition, key: 'wrong' }] }
      },
      {
        ...event,
        payload: {
          ...event.payload,
          nodeTransitions: [
            { ...transition, path: [{ nodeId: 'start', key: 'x', kind: 'branch' }] }
          ]
        }
      }
    ];
    for (const variant of variants) expect(workflowNodeRuns(run, [], [variant], plan)).toEqual([]);
  });

  it('keeps unfinished nodes distinct from failures and does not invent their completion time', () => {
    const event = journal()[0]!;
    event.payload.nodeTransitions = (event.payload.nodeTransitions as unknown[]).slice(0, 1);
    expect(workflowNodeRuns({ ...run, status: 'failed' }, [], [event], plan)[0]).toMatchObject({
      status: 'interrupted'
    });
    expect(workflowNodeRuns({ ...run, status: 'failed' }, [], [event], plan)[0]).not.toHaveProperty(
      'completedAt'
    );
    expect(workflowNodeRuns({ ...run, leaseGeneration: 2 }, [], [event], plan)[0]).toMatchObject({
      status: 'interrupted'
    });
  });

  it('reads past the first page, stopping at the captured head while new events arrive', async () => {
    const base = journal()[0]!;
    const events = Array.from({ length: 503 }, (_, index) => ({
      ...base,
      eventSeq: index + 1,
      eventId: `event-${index}`
    }));
    const listEvents = vi
      .fn()
      .mockResolvedValueOnce({
        events: events.slice(0, 500),
        cursor: 500,
        head: 502,
        gap: false,
        snapshotRequired: false
      })
      .mockResolvedValueOnce({
        events: events.slice(500),
        cursor: 503,
        head: 503,
        gap: false,
        snapshotRequired: false
      });
    const result = await workflowRunEvents({ listEvents }, 'run');
    expect(result).toHaveLength(502);
    expect(result.at(-1)!.eventSeq).toBe(502);
    expect(listEvents.mock.calls).toEqual([
      ['run', 0, 500],
      ['run', 500, 500]
    ]);
  });
});
