import { describe, expect, it } from 'vitest';
import type { SessionPlan, SessionPlanCall } from '@keeco/contracts';
import { compileSessionPlan } from '@keeco/agent-runtime/graph';
import { type BoundTool } from '@keeco/agent-runtime';

const pin: BoundTool = {
  capability: 'session.resource.read',
  capabilityVersion: '1.0.0',
  plugin: null,
  operations: []
};
const read = (id: string): SessionPlanCall => ({
  id,
  op: 'session.resource.read',
  args: { resourceId: { input: 'doc' }, versionRef: { input: 'rev' } }
});
const proposal: SessionPlan = {
  version: 'session-plan/v1',
  title: '核对两份资料',
  inputs: { doc: 'doc', rev: 'rev' },
  steps: [
    {
      parallel: { left: [read('A')], right: [read('B')] },
      join: { mode: 'all', export: { content: 'left.A.text' } }
    }
  ],
  return: ['content']
};
describe('Session plan admission', () => {
  it('rejects duplicated branch calls with a repair that preserves the parallel structure', () => {
    expect(() =>
      compileSessionPlan({ ...proposal, steps: [read('A'), ...proposal.steps] }, [pin])
    ).toThrow('A parallel container has only parallel and join, no id');
    const step = proposal.steps[0]!;
    if (!('parallel' in step)) throw new Error('missing parallel');
    const dependent: SessionPlanCall = {
      id: 'C',
      op: 'session.resource.read',
      args: { resourceId: { from: 'A.resourceId' }, versionRef: { from: 'A.versionRef' } }
    };
    const corrected = {
      ...step,
      parallel: { left: [read('A'), dependent], right: [read('B')] },
      join: { mode: 'all' as const, export: { content: 'left.C.text' } }
    };
    expect(() => compileSessionPlan({ ...proposal, steps: [corrected] }, [pin])).not.toThrow();
    expect(() =>
      compileSessionPlan(
        { ...proposal, steps: [{ ...corrected, id: 'container' }] } as SessionPlan,
        [pin]
      )
    ).toThrow();
  });
  it('pins the exact implementation and produces the same graph for the same branches', () => {
    const compiled = compileSessionPlan(proposal, [pin]);
    const step = proposal.steps[0]!;
    if (!('parallel' in step)) throw new Error('missing parallel');
    const reordered = {
      ...step,
      parallel: { right: step.parallel.right!, left: step.parallel.left! }
    };
    expect(compileSessionPlan({ ...proposal, steps: [reordered] }, [pin]).plan.digest).toBe(
      compiled.plan.digest
    );
    expect(compiled.tools).toEqual([pin]);
    expect(() => compileSessionPlan(proposal, [])).toThrow('unbound');
    expect(() =>
      compileSessionPlan(proposal, [{ ...pin, capabilityVersion: 'unresolved' }])
    ).toThrow('unbound');
  });
  it('rejects unknown or cross-branch inputs, invalid exports and duplicate aliases before creating a Run', () => {
    const scoped = (from: string) => ({
      ...read('C'),
      op: 'session.resource.read' as const,
      args: { resourceId: { from }, versionRef: { input: 'rev' } }
    });
    expect(() =>
      compileSessionPlan(
        {
          ...proposal,
          steps: [
            {
              parallel: { left: [read('A')], right: [scoped('A.resourceId')] },
              join: { mode: 'all', export: { v: 'left.A.text' } }
            }
          ],
          return: ['v']
        },
        [pin]
      )
    ).toThrow('unavailable_reference');
    expect(() => compileSessionPlan({ ...proposal, steps: [read('A'), read('A')] }, [pin])).toThrow(
      'duplicate'
    );
    expect(() => compileSessionPlan({ ...proposal, inputs: {} }, [pin])).toThrow('unknown_input');
    expect(() => compileSessionPlan({ ...proposal, return: ['A.text'] }, [pin])).toThrow(
      'unavailable_reference'
    );
    expect(() =>
      compileSessionPlan(
        {
          ...proposal,
          steps: [
            read('X'),
            {
              parallel: { left: [read('A')], right: [read('B')] },
              join: { mode: 'all', export: { content: 'left.X.text' } }
            }
          ]
        },
        [pin]
      )
    ).toThrow('invalid_export');
  });
});
