import { describe, expect, it, vi } from 'vitest';
import { Context } from '@keeco/cordis';
import { AgentContextService, agentContextConfigSchema } from '@keeco/agent-context';
import {
  projectTaskContinuation,
  type AgentReferenceRequest,
  type RunWorkingSnapshot,
  type WorkingRunIdentity
} from '@keeco/agent-runtime';
import {
  taskContinuationContributor,
  registerGenerationContextEntries
} from '@keeco/execution-plane';
import { renderContextSections, type SystemPrompt } from '@keeco/harness/runtime/context';
import { preparedGeneration } from './fixtures/dsh-run-path/helpers.js';

function fixture() {
  const identity = (id: string, seq: number, previous?: string): WorkingRunIdentity => {
    const principal = {
      tenantId: 'tenant',
      workspaceId: 'workspace',
      subject: { kind: 'user' as const, id: 'owner' },
      source: previous ? ('automation' as const) : ('http-session' as const),
      delegatedBy: null
    };
    return {
      id,
      tenantId: 'tenant',
      workspaceId: 'workspace',
      status: id === 'current' ? 'running' : 'succeeded',
      executionKind: 'legacy',
      driverVersion: 1,
      leaseGeneration: 1,
      binding: { principal },
      input: {
        principal,
        sessionContext: {
          sessionId: 'session',
          sourceInputSeq: 1,
          answeringInputSeq: seq,
          policyRevision: 1,
          digest: id,
          ...(previous ? { continuationRunId: previous } : {})
        }
      }
    };
  };
  const runs = new Map(
    [
      identity('original', 1),
      identity('middle', 2, 'original'),
      identity('current', 3, 'middle')
    ].map((run) => [run.id, run])
  );
  const snapshots = new Map(
    [...runs.values()].map((run) => [
      run.id,
      {
        run,
        prompt: run.id === 'original' ? '完成原始目标 {{literal}}' : '用户澄清',
        inputAdoption: {
          coverage: 'driver-recorded' as const,
          adopted: [{ inputId: run.id, text: `已采纳 ${run.id}` }],
          pending: [{ inputId: `pending-${run.id}`, text: '待采纳，不是新指令' }]
        },
        calls: [
          {
            callId: 'unknown',
            tool: 'write',
            status: 'unknown' as const,
            generation: 1,
            recordedAt: new Date(0).toISOString()
          }
        ]
      } as RunWorkingSnapshot
    ])
  );
  const source = {
    getWorkingIdentity: vi.fn(async (id: string) => structuredClone(runs.get(id) ?? null)),
    getWorkingSnapshot: vi.fn(async (id: string) => structuredClone(snapshots.get(id) ?? null)),
    revalidateSessionRun: vi.fn(async (_id: string) => ({ ok: true as const }))
  };
  const access = {
    resolveOwner: vi.fn(async (_run: WorkingRunIdentity) => 'account' as string | null)
  };
  const current = runs.get('current')!;
  const request: AgentReferenceRequest = {
    runId: 'current',
    principal: current.input.principal!,
    scope: { tenantId: 'tenant', workspaceId: 'workspace' },
    sessionId: 'session'
  };
  return {
    runs,
    snapshots,
    source,
    access,
    request,
    contributor: taskContinuationContributor({ source, access })
  };
}
describe('authorized cross-run working state', () => {
  it('uses the same untrusted reference envelope in ordinary and native context paths', async () => {
    const h = fixture();
    const { host, generation } = await preparedGeneration('task-continuation');
    const composer = new AgentContextService(new Context(), agentContextConfigSchema.parse({}));
    composer.addContributor(h.contributor);
    const ctx = generation.internalContext();
    registerGenerationContextEntries(ctx, [
      { kind: 'references', composer, requestFor: async () => h.request, required: true }
    ]);
    const prompt = ctx.get('systemPrompt') as SystemPrompt;
    prompt.variable('literal', () => 'MUST NOT SUBSTITUTE');
    try {
      const transcript = [{ role: 'user' as const, content: '当前回答' }];
      const ordinary = await composer.assemble({ ...h.request, iteration: 1, transcript });
      const native = renderContextSections(await prompt.assemble()).find(
        (part) => part.name === 'keeco-context:references'
      );
      expect(native?.text).toBe(ordinary.transcript[0]!.content);
      expect(native?.text).toContain('{{literal}}');
      expect(ordinary.transcript.slice(1)).toEqual(transcript);
      expect(ordinary.instructions).toEqual([]);
      expect(ordinary.contributions).toContainEqual(
        expect.objectContaining({ id: 'keeco.task-continuation', version: '2' })
      );
    } finally {
      composer.release();
      await host.close();
    }
  });
  it('rebuilds ordered goals, adopted corrections and unresolved effects across two continuations', async () => {
    const h = fixture();
    const content = (await h.contributor.contribute(h.request))!;
    const result = JSON.parse(content);
    expect(result.predecessors.map((item: { runId: string }) => item.runId)).toEqual([
      'original',
      'middle'
    ]);
    expect(result.predecessors[0]).toMatchObject({
      request: { text: '完成原始目标 {{literal}}' },
      inputAdoption: {
        adopted: [{ text: '已采纳 original' }],
        pending: [{ text: '待采纳，不是新指令' }]
      },
      unresolvedCalls: [{ callId: 'unknown' }]
    });
    expect(result.interpretation).toContain('not completed work');
    await expect(h.contributor.validate!(h.request, content)).resolves.toBeUndefined();
    const restarted = taskContinuationContributor({ source: h.source, access: h.access });
    expect(await restarted.contribute(h.request)).toBe(content);
  });
  it('retains every settled receipt and keeps model plan completion unverified', () => {
    const h = fixture();
    const original = h.snapshots.get('original')!;
    const snapshot: RunWorkingSnapshot = {
      ...original,
      calls: Array.from({ length: 25 }, (_, i) => ({
        callId: String(i),
        tool: i === 24 ? 'agent.plan' : 'write',
        status: 'succeeded',
        generation: i === 0 ? 0 : 1,
        recordedAt: new Date(i).toISOString(),
        plan: [{ text: 'reported done', status: 'completed' }]
      }))
    };
    const result = projectTaskContinuation([snapshot]);
    expect(result.predecessors[0]!.settledReceipts).toHaveLength(25);
    expect(result.predecessors[0]!.reportedPlan?.steps[0]?.reportedStatus).toBe('completed');
    expect(result.interpretation).toContain('Plans are model declarations');
    expect(result.predecessors[0]!.settledReceipts[0]).not.toHaveProperty('plan');
    expect(
      projectTaskContinuation([{ ...snapshot, calls: [...snapshot.calls].reverse() }])
    ).toEqual(result);
  });
  it('does not infer predecessor runs for independent requests or unsupported audiences', async () => {
    const h = fixture();
    delete h.runs.get('current')!.input.sessionContext!.continuationRunId;
    expect(await h.contributor.contribute(h.request)).toBeNull();
    await expect(h.contributor.validate!(h.request, '')).resolves.toBeUndefined();
    expect(h.source.getWorkingSnapshot).not.toHaveBeenCalled();
    const shared = fixture();
    shared.access.resolveOwner.mockResolvedValue(null);
    expect(await shared.contributor.contribute(shared.request)).toBeNull();
    expect(shared.source.getWorkingSnapshot).not.toHaveBeenCalled();
  });
  it.each([
    'session',
    'subject',
    'binding',
    'workspace',
    'live',
    'floor',
    'sequence',
    'owner',
    'child'
  ])('rejects %s ancestry before reading its working body', async (scenario) => {
    const h = fixture();
    const prior = h.runs.get('middle')!;
    if (scenario === 'session') prior.input.sessionContext!.sessionId = 'other';
    if (scenario === 'subject') Object.assign(prior.input.principal!.subject, { id: 'other' });
    if (scenario === 'binding') Object.assign(prior, { binding: null });
    if (scenario === 'workspace') prior.workspaceId = 'other';
    if (scenario === 'live') prior.status = 'running';
    if (scenario === 'floor') prior.input.sessionContext!.sourceInputSeq = 0;
    if (scenario === 'sequence') prior.input.sessionContext!.answeringInputSeq = 3;
    if (scenario === 'owner')
      h.access.resolveOwner.mockImplementation(async (run) =>
        run.id === 'current' ? 'account' : 'other'
      );
    if (scenario === 'child') prior.input.sessionContext!.parentRunId = 'parent';
    await expect(h.contributor.contribute(h.request)).rejects.toThrow(
      'task_continuation_access_denied'
    );
    expect(h.source.getWorkingSnapshot).not.toHaveBeenCalled();
  });
  it('rejects cycles, missing predecessors and missing evidence ports instead of dropping ancestry', async () => {
    const h = fixture();
    h.runs.get('middle')!.input.sessionContext!.continuationRunId = 'current';
    await expect(h.contributor.contribute(h.request)).rejects.toThrow(
      'task_continuation_lineage_invalid'
    );
    h.runs.get('middle')!.input.sessionContext!.continuationRunId = 'missing';
    await expect(h.contributor.contribute(h.request)).rejects.toThrow(
      'task_continuation_access_denied'
    );
    await expect(
      taskContinuationContributor({ source: {}, access: h.access }).contribute(h.request)
    ).rejects.toThrow('task_continuation_source_unavailable');
  });
  it('rejects a reconciled receipt during retrieval or before dispatch', async () => {
    const h = fixture();
    const content = (await h.contributor.contribute(h.request))!;
    h.snapshots.set('middle', { ...h.snapshots.get('middle')!, calls: [] });
    await expect(h.contributor.validate!(h.request, content)).rejects.toThrow(
      'task_continuation_changed'
    );
    const changed = fixture();
    changed.source.getWorkingSnapshot.mockImplementation(async (id) => {
      const value = structuredClone(changed.snapshots.get(id)!);
      changed.snapshots.set(id, { ...value, calls: [] });
      return value;
    });
    await expect(changed.contributor.contribute(changed.request)).rejects.toThrow(
      'task_continuation_changed'
    );
  });
  it('rechecks owner access after reads and honors cancellation', async () => {
    const h = fixture();
    h.access.resolveOwner
      .mockResolvedValueOnce('account')
      .mockResolvedValueOnce('account')
      .mockResolvedValueOnce('account')
      .mockResolvedValue(null);
    await expect(h.contributor.contribute(h.request)).rejects.toThrow(
      'task_continuation_access_denied'
    );
    const abort = new AbortController();
    abort.abort(new Error('stopped'));
    await expect(
      fixture().contributor.contribute({ ...h.request, signal: abort.signal })
    ).rejects.toThrow('stopped');
  });
});
