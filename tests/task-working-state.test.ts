import { Context } from '@keeco/cordis';
import { describe, expect, it, vi } from 'vitest';
import { AgentContextService, agentContextConfigSchema } from '@keeco/agent-context';
import { runSubmitSchema } from '@keeco/contracts';
import {
  initialDriverState,
  workingRunIdentity,
  workingInputAdoption,
  nativeWorkingInputAdoption,
  InMemoryRunStore,
  InMemoryWorkingCheckpointStore,
  legacyWorkingCall,
  projectTaskWorkingState,
  type AgentReferenceRequest,
  type RunWorkingSnapshot,
  type WorkingCallFact
} from '@keeco/agent-runtime';
import {
  registerGenerationContextEntries,
  taskWorkingStateContributor
} from '@keeco/execution-plane';
import { renderContextSections, type SystemPrompt } from '@keeco/harness/runtime/context';
import { evidenceFixture } from './fixtures/session-evidence.js';
import { preparedGeneration } from './fixtures/dsh-run-path/helpers.js';

async function fixture() {
  const { run } = await evidenceFixture();
  Object.assign(run, {
    status: 'running',
    executionKind: 'legacy',
    driverVersion: 2,
    leaseGeneration: 3
  });
  run.input.prompt = '完成任务，保留修正';
  run.driverState = {
    ...initialDriverState(run.input.prompt),
    adoptedSteers: [{ inputId: 'adopted', text: '只修改第二页 {{literal}}' }],
    pendingSteers: [{ inputId: 'pending', text: '待采纳的补充' }]
  };
  const calls: WorkingCallFact[] = [
    {
      callId: 'plan',
      tool: 'agent.plan',
      status: 'succeeded',
      generation: 3,
      recordedAt: new Date(0).toISOString(),
      plan: [{ text: '发布', status: 'completed' }]
    },
    {
      callId: 'effect',
      tool: 'publish',
      status: 'unknown',
      generation: 3,
      recordedAt: new Date(1).toISOString()
    }
  ];
  const snapshot: RunWorkingSnapshot = {
    get run() {
      return workingRunIdentity(run);
    },
    get prompt() {
      return run.input.prompt;
    },
    get inputAdoption() {
      return workingInputAdoption(run.driverState);
    },
    calls
  };
  const request: AgentReferenceRequest = {
    runId: run.id,
    principal: structuredClone(run.input.principal!),
    sessionId: run.input.sessionContext!.sessionId,
    scope: { tenantId: run.tenantId, workspaceId: run.workspaceId }
  };
  const source = {
    getWorkingIdentity: vi.fn(async () => workingRunIdentity(run)),
    getWorkingSnapshot: vi.fn(async () => structuredClone(snapshot)),
    revalidateSessionRun: vi.fn(async () => ({ ok: true as const }))
  };
  return {
    run,
    calls,
    snapshot,
    request,
    source,
    contributor: taskWorkingStateContributor(source)
  };
}

describe('rebuildable task working state', () => {
  it('preserves native input order and requires durable processing proof, not delivery', () => {
    const input = {
      inputId: 'correction',
      inputSeq: 1,
      text: '只修改第二页 {{literal}}',
      accepted: true,
      processed: true,
      sessionEventSeq: 0,
      processedEventSeq: 5
    };
    const unconfirmed = [
      { ...input, inputId: 'recorded', inputSeq: 2, accepted: false },
      { ...input, inputId: 'accepted', inputSeq: 3, processed: false },
      { ...input, inputId: 'legacy', inputSeq: 4, processedEventSeq: null },
      { ...input, inputId: 'missing-event', inputSeq: 5, sessionEventSeq: null },
      { ...input, inputId: 'invalid-order', inputSeq: 6, processedEventSeq: 0 }
    ];
    const result = nativeWorkingInputAdoption([...unconfirmed, input].reverse());
    expect(result.coverage).toBe('native-recorded');
    expect(result.adopted).toEqual([{ inputId: input.inputId, text: input.text }]);
    expect(result.pending.map((entry) => entry.inputId)).toEqual(
      unconfirmed.map((entry) => entry.inputId)
    );
    expect(result.processingReceipts).toEqual([
      { inputId: 'correction', sessionEventSeq: 0, processedEventSeq: 5 }
    ]);
    expect(() => nativeWorkingInputAdoption([input, input])).toThrow(
      'working_state_invalid_native_input'
    );
    expect(() => nativeWorkingInputAdoption([{ ...input, inputSeq: 0 }])).toThrow(
      'working_state_invalid_native_input'
    );
  });
  it('rebuilds the memory-store view after a rewind without mutating stored inputs or dropping prior effects', async () => {
    const store = new InMemoryRunStore();
    const now = new Date(0);
    const request = runSubmitSchema.parse({
      idempotencyKey: 'working-state-test',
      prompt: 'task',
      tools: []
    });
    const submitted = await store.submitRun({
      idempotencyKey: request.idempotencyKey,
      prompt: request.prompt,
      tools: request.tools ?? [],
      budget: { maxCalls: null, maxAttemptsPerCall: null, runDeadlineMs: null },
      runId: 'run',
      taskId: 'task',
      authority: 'test',
      idempotencyDigest: 'digest',
      tenantId: 'tenant',
      workspaceId: 'workspace',
      binding: null,
      principal: null,
      history: null,
      now
    });
    await store.advanceDriver(
      'run',
      submitted.run.driverVersion,
      { status: 'running', driverState: initialDriverState('task') },
      now
    );
    const run = (await store.getRun('run'))!;
    await store.saveCheckpoint({
      id: 'checkpoint',
      runId: run.id,
      generation: run.leaseGeneration,
      state: run.driverState,
      reason: 'phase',
      now
    });
    const created = await store.createCall({
      callId: 'write',
      runId: 'run',
      kind: 'tool',
      capabilityId: 'write',
      capabilityVersion: '1',
      input: { body: 'large' },
      idempotencyKey: 'write',
      sideEffect: 'none',
      deadlineAt: null,
      now
    });
    expect(created.outcome).toBe('created');
    if (created.outcome !== 'created') throw new Error('call rejected');
    const snapshot = (await store.getWorkingSnapshot('run'))!;
    expect(snapshot.calls).toMatchObject([
      { callId: 'write', status: 'pending', generation: run.leaseGeneration }
    ]);
    snapshot.run.tenantId = 'mutated';
    expect((await store.getRun('run'))!.tenantId).toBe('tenant');
    const steps = [{ text: 'done', status: 'completed' }];
    const fact = legacyWorkingCall({
      ...created.call,
      capabilityId: 'agent.plan',
      status: 'succeeded',
      result: { steps }
    });
    (fact.plan as { text: string }[])[0]!.text = 'mutated';
    expect(steps[0]!.text).toBe('done');
    expect((await store.rewindRun('run', 'checkpoint', new Date(1))).outcome).not.toBe('rejected');
    const restored = projectTaskWorkingState((await store.getWorkingSnapshot('run'))!);
    expect(restored.priorGenerationReceipts).toMatchObject([
      { callId: 'write', status: 'canceled' }
    ]);
    expect(restored.reportedPlan).toBeNull();
    expect(await store.getWorkingSnapshot('missing')).toBeNull();
  });
  it('keeps unknown effects and unadopted corrections distinct from model-reported completion', async () => {
    const h = await fixture();
    const original = structuredClone(h.snapshot);
    const state = projectTaskWorkingState(h.snapshot);
    expect(state.reportedPlan?.steps).toEqual([{ text: '发布', reportedStatus: 'completed' }]);
    expect(state.unresolvedCalls).toMatchObject([{ callId: 'effect', status: 'unknown' }]);
    expect(state.inputAdoption.adopted.map((item) => item.inputId)).toEqual(['adopted']);
    expect(state.inputAdoption.pending.map((item) => item.inputId)).toEqual(['pending']);
    expect(state.interpretation).toContain('not verified goal completion');
    expect(state.request).not.toHaveProperty('text');
    expect(h.snapshot).toEqual(original);
    expect(
      projectTaskWorkingState({ ...structuredClone(h.snapshot), calls: [...h.calls].reverse() })
    ).toEqual(state);
    expect(projectTaskWorkingState({ ...h.snapshot, calls: [] }).watermark.factsDigest).not.toBe(
      state.watermark.factsDigest
    );
  });

  it('retains every unresolved call and declares the limited recent settled coverage', async () => {
    const h = await fixture();
    for (let i = 0; i < 30; i++) {
      h.calls.push({
        callId: `ok-${i}`,
        tool: 'write',
        status: 'succeeded',
        generation: 3,
        recordedAt: new Date(i + 2).toISOString()
      });
      h.calls.push({
        callId: `pending-${i}`,
        tool: 'write',
        status: 'pending',
        generation: 3,
        recordedAt: new Date(i + 2).toISOString()
      });
    }
    const state = projectTaskWorkingState(h.snapshot);
    expect(state.unresolvedCalls).toHaveLength(31);
    expect(state.recentReceipts).toHaveLength(12);
    expect(state.receiptCounts).toMatchObject({ succeeded: 31, omittedFromRecent: 19 });
    expect(state.reportedPlan?.callId).toBe('plan');
    h.calls.push({
      callId: 'fake',
      tool: 'read',
      status: 'succeeded',
      generation: 3,
      recordedAt: new Date(50).toISOString(),
      plan: [{ text: 'fake', status: 'completed' }]
    });
    expect(projectTaskWorkingState(h.snapshot).reportedPlan?.callId).toBe('plan');
  });

  it('reports unavailable adoption instead of inferring it from native delivery or malformed state', async () => {
    const h = await fixture();
    h.run.executionKind = 'harness';
    h.run.driverState = null;
    expect(projectTaskWorkingState(h.snapshot)).toMatchObject({
      coverage: 'native-run',
      inputAdoption: { coverage: 'unavailable', adopted: [], pending: [] }
    });
    h.run.driverState = { ...initialDriverState('task'), adoptedSteers: [{ text: 'missing id' }] };
    expect(() => projectTaskWorkingState(h.snapshot)).toThrow(
      'working_state_invalid_input_adoption'
    );
  });
});

describe('working state authorization and shared composition', () => {
  it('validates the same canonical facts with or without checkpoint caching and never writes during validation', async () => {
    const h = await fixture();
    const checkpoints = new InMemoryWorkingCheckpointStore();
    const save = vi.spyOn(checkpoints, 'save');
    h.calls[0] = {
      ...h.calls[0]!,
      plan: [{ text: '发布', status: 'completed', ignored: 'not a plan fact' }]
    };
    const cached = taskWorkingStateContributor(h.source, checkpoints);
    const content = (await cached.contribute(h.request))!;
    expect(save).toHaveBeenCalledTimes(1);
    await expect(cached.validate!(h.request, content)).resolves.toBeUndefined();
    expect(await h.contributor.contribute(h.request)).toBe(content);
    expect(save).toHaveBeenCalledTimes(1);
  });
  it('permits only monotonic driver bookkeeping when the authority and complete facts are unchanged', async () => {
    const h = await fixture();
    const content = (await h.contributor.contribute(h.request))!;
    h.run.driverVersion++;
    await expect(h.contributor.validate!(h.request, content)).resolves.toBeUndefined();
    h.run.driverVersion -= 2;
    await expect(h.contributor.validate!(h.request, content)).rejects.toThrow(
      'working_state_changed_before_adoption'
    );
    h.run.driverVersion += 2;
    h.run.input.sessionContext!.sourceInputSeq++;
    await expect(h.contributor.validate!(h.request, content)).rejects.toThrow(
      'working_state_changed_before_adoption'
    );
  });
  it('rejects a late reconciled tool receipt without requiring a Run version change', async () => {
    const h = await fixture();
    const content = (await h.contributor.contribute(h.request))!;
    await expect(h.contributor.validate!(h.request, content)).resolves.toBeUndefined();
    const version = h.run.driverVersion;
    h.calls[1] = { ...h.calls[1]!, status: 'succeeded' };
    expect(h.run.driverVersion).toBe(version);
    await expect(h.contributor.validate!(h.request, content)).rejects.toThrow(
      'working_state_changed_before_adoption'
    );
    const refreshed = (await h.contributor.contribute(h.request))!;
    expect(JSON.parse(refreshed).unresolvedCalls).toEqual([]);
    await expect(h.contributor.validate!(h.request, refreshed)).resolves.toBeUndefined();
  });

  it('refuses revoked and newly nonempty state at final adoption', async () => {
    const h = await fixture();
    h.calls.splice(0);
    h.run.driverState = initialDriverState(h.run.input.prompt);
    expect(await h.contributor.contribute(h.request)).toBeNull();
    h.run.driverState = {
      ...initialDriverState(h.run.input.prompt),
      adoptedSteers: [{ inputId: 'later', text: '不要发布' }]
    };
    await expect(h.contributor.validate!(h.request, '')).rejects.toThrow(
      'working_state_changed_before_adoption'
    );
    const content = (await h.contributor.contribute(h.request))!;
    h.source.revalidateSessionRun.mockRejectedValueOnce(new Error('revoked'));
    await expect(h.contributor.validate!(h.request, content)).rejects.toThrow('revoked');
  });

  it('detects call reconciliation during the initial read, not only Run identity changes', async () => {
    const h = await fixture();
    h.source.getWorkingSnapshot.mockImplementationOnce(async () => {
      const saved = structuredClone(h.snapshot);
      h.calls[1] = { ...h.calls[1]!, status: 'succeeded' };
      return saved;
    });
    await expect(h.contributor.contribute(h.request)).rejects.toThrow(
      'working_state_changed_during_read'
    );
  });
  it.each(['principal', 'scope', 'session', 'binding', 'status', 'reference'])(
    'refuses a mismatched %s before reading the ledger',
    async (field) => {
      const h = await fixture();
      if (field === 'principal')
        h.request.principal = { ...h.request.principal!, subject: { kind: 'user', id: 'foreign' } };
      if (field === 'scope') h.request.scope = { tenantId: 'tenant', workspaceId: 'foreign' };
      if (field === 'session') h.request.sessionId = 'foreign';
      if (field === 'binding') h.run.binding = null;
      if (field === 'status') h.run.status = 'succeeded';
      if (field === 'reference')
        h.request.reference = { kind: 'collaboration', id: 'foreign', digest: 'fake' };
      await expect(h.contributor.contribute(h.request)).rejects.toThrow(
        'working_state_access_denied'
      );
      expect(h.source.getWorkingSnapshot).not.toHaveBeenCalled();
    }
  );

  it('rechecks revocation after reading and never serves a previously authorized projection', async () => {
    const h = await fixture();
    expect(await h.contributor.contribute(h.request)).toContain('只修改第二页');
    h.source.revalidateSessionRun.mockRejectedValueOnce(new Error('revoked'));
    await expect(h.contributor.contribute(h.request)).rejects.toThrow('revoked');
    h.source.getWorkingSnapshot.mockImplementationOnce(async () => {
      const saved = structuredClone(h.snapshot);
      h.run.status = 'canceled';
      return saved;
    });
    await expect(h.contributor.contribute(h.request)).rejects.toThrow(
      'working_state_access_denied'
    );
  });

  it('rejects a generation change during retrieval and a revoked Session after retrieval', async () => {
    const h = await fixture();
    h.source.getWorkingSnapshot.mockImplementationOnce(async () => {
      const saved = structuredClone(h.snapshot);
      h.run.leaseGeneration++;
      return saved;
    });
    await expect(h.contributor.contribute(h.request)).rejects.toThrow(
      'working_state_changed_during_read'
    );
    h.source.revalidateSessionRun
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error('membership revoked'));
    await expect(h.contributor.contribute(h.request)).rejects.toThrow('membership revoked');
  });

  it('avoids empty initial state, fails honestly for unavailable ledgers, and honors cancellation', async () => {
    const h = await fixture();
    h.calls.splice(0);
    h.run.driverState = initialDriverState(h.run.input.prompt);
    expect(await h.contributor.contribute(h.request)).toBeNull();
    await expect(
      taskWorkingStateContributor({ getWorkingIdentity: h.source.getWorkingIdentity }).contribute(
        h.request
      )
    ).rejects.toThrow('working_state_source_unavailable');
    expect(await h.contributor.contribute({ ...h.request, principal: null })).toBeNull();
    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    await expect(
      h.contributor.contribute({ ...h.request, signal: controller.signal })
    ).rejects.toThrow('stopped');
  });

  it('uses identical reference envelopes in both execution paths, preserving literal corrections and tool pairs', async () => {
    const h = await fixture();
    const { host, generation } = await preparedGeneration('working-state');
    const composer = new AgentContextService(new Context(), agentContextConfigSchema.parse({}));
    composer.addContributor(h.contributor);
    const ctx = generation.internalContext();
    registerGenerationContextEntries(ctx, [
      { kind: 'references', composer, requestFor: async () => h.request, required: true }
    ]);
    const prompt = ctx.get('systemPrompt') as SystemPrompt;
    prompt.variable('literal', () => 'MUST NOT SUBSTITUTE');
    const transcript = [
      {
        role: 'assistant' as const,
        content: '',
        toolCalls: [{ id: 'c', name: 'read', arguments: '{}' }]
      },
      { role: 'tool' as const, content: 'authoritative result', toolCallId: 'c', toolName: 'read' }
    ];
    try {
      const ordinary = await composer.assemble({ ...h.request, iteration: 2, transcript });
      const nativeAssembly = await prompt.assemble();
      const native = renderContextSections(nativeAssembly).find(
        (part) => part.name === 'keeco-context:references'
      );
      expect(native?.text).toBe(ordinary.transcript[0]!.content);
      expect(native?.text).toContain('{{literal}}');
      expect(ordinary.transcript.slice(1)).toEqual(transcript);
      expect(ordinary.instructions).toEqual([]);
      expect(ordinary.contributions?.[0]).toMatchObject({
        id: 'keeco.task-working-state',
        version: '2'
      });
      await expect(nativeAssembly.validate!()).resolves.toBeUndefined();
      h.calls[1] = { ...h.calls[1]!, status: 'succeeded' };
      await expect(nativeAssembly.validate!()).rejects.toThrow(
        'working_state_changed_before_adoption'
      );
      await expect(composer.validateReferences(h.request, ordinary.references!)).rejects.toThrow(
        'working_state_changed_before_adoption'
      );
    } finally {
      composer.release();
      await host.close();
    }
  });
});
