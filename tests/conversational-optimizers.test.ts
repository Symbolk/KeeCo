import { evaluationFixture } from './evaluation-fixture.js';
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  MemoryOptimizationStore,
  OptimizationRegistry,
  OptimizationService,
  OptimizationCallError,
  parseOptimizationProposalJson,
  budgetSchema,
  optimizationDigest as digest,
  optimizationModelView,
  optimizationView,
  type OptimizationPorts,
  type OptimizationSuite
} from '@keeco/optimization-runtime';
import { skillOptimizerContribution } from '@keeco/skill-optimizer';
import { agentOptimizerContribution } from '@keeco/agent-optimizer';
import { optimizationTools } from '@keeco/plugins/builtin/authoring';
import { executeAuthoringTools } from '../packages/execution-plane/src/authoring-execution.js';
function setup(kind: 'skill' | 'agent' = 'skill') {
  const actor = { tenantId: newEntityId(), userId: newEntityId(), sessionId: newEntityId() };
  const store = new MemoryOptimizationStore(),
    registry = new OptimizationRegistry();
  const dispose = registry.register(
    kind === 'skill' ? skillOptimizerContribution() : agentOptimizerContribution()
  );
  const suite: OptimizationSuite = {
    id: newEntityId(),
    digest: digest('suite'),
    repeats: 1,
    minGain: 0.05,
    development: Array.from({ length: 8 }, (_, i) => ({
      id: `dev-${i}`,
      prompt: `dev:${i}`,
      checks: ['OK'],
      critical: true,
      weight: 1
    })),
    holdout: Array.from({ length: 8 }, (_, i) => ({
      id: `hidden-${i}`,
      prompt: `HIDDEN-SECRET:${i}`,
      checks: ['OK'],
      critical: true,
      weight: 1
    }))
  };
  const base = {
    entityId: newEntityId(),
    revisionId: newEntityId(),
    digest: digest('baseline'),
    name: 'baseline',
    instruction: 'old',
    snapshot: {}
  };
  const ports: OptimizationPorts = {
    authorize: vi.fn(async () => {}),
    capture: vi.fn(async () => base),
    suite: vi.fn(async () => suite),
    validate: vi.fn(async () => {}),
    tokenReservation: () => 100,
    generate: vi.fn(async (input) => ({
      content:
        input.responseFormat === 'json_object'
          ? JSON.stringify({ instruction: 'better', hypothesis: '改善失败处理' })
          : input.instructions.includes('better')
            ? 'OK'
            : 'BAD',
      totalTokens: 10,
      modelFingerprint: 'fixed'
    })),
    execute: async (input) => input.call([input.instruction], input.prompt),
    check: (output, check) => output === check,
    adopt: vi.fn(async () => ({
      entityId: base.entityId,
      revisionId: newEntityId(),
      digest: digest('published')
    })),
    recover: vi.fn(async () => undefined)
  };
  const service = new OptimizationService(store, registry, ports);
  const prepare = async (budget = {}) => {
    const job = await service.accept(actor, kind, {
      inputId: newEntityId(),
      inputSeq: 1,
      requirement: '优化'
    });
    return service.configure(actor, job.id, job.version, {
      targetId: base.entityId,
      suiteId: suite.id,
      budget: budgetSchema.parse({ maxIterations: 2, ...budget })
    });
  };
  return { actor, store, registry, dispose, ports, service, prepare, suite, base };
}
it('refuses a cached optimizer tool after the Cordis strategy is removed', async () => {
  const fixture = setup();
  const catalog = vi.fn(async () => ({}));
  const tools = optimizationTools({
    registry: fixture.registry,
    service: fixture.service,
    catalog
  });
  const list = tools.find((tool) => tool.name === 'skill_optimize_catalog')!;
  await list.run(fixture.actor, {});
  fixture.dispose();
  await expect(list.run(fixture.actor, {})).rejects.toThrow('optimizer_disabled');
  expect(catalog).toHaveBeenCalledTimes(1);
});

for (const kind of ['skill', 'agent'] as const)
  it(`${kind}: selects exact best, isolates holdout and only adopts after a human decision`, async () => {
    const f = setup(kind),
      ready = await f.prepare(),
      job = await f.service.run(f.actor, ready.id, ready.version);
    expect(job.state).toBe('reviewing');
    expect(job.bestId).toBe(job.candidates[0]!.id);
    expect(job.candidates[1]!.failure).toBe('optimization_duplicate_candidate');
    expect(job.final?.eligible).toBe(true);
    expect(job.final?.gainLowerBound).toBeGreaterThan(0);
    expect(f.ports.adopt).not.toHaveBeenCalled();
    const proposals = vi
      .mocked(f.ports.generate)
      .mock.calls.map(([c]) => c)
      .filter((c) => c.responseFormat === 'json_object');
    expect(proposals).toHaveLength(2);
    expect(JSON.stringify(proposals)).not.toContain('HIDDEN-SECRET');
    expect(JSON.stringify(optimizationModelView(job))).not.toContain('hidden-');
    expect(job.executions).toHaveLength(32);
    const input = {
      reviewId: job.review!.id,
      digest: job.review!.digest,
      decision: 'adopt' as const,
      source: 'button' as const
    };
    await expect(
      f.service.decide(f.actor, job.id, { ...input, digest: digest('changed') })
    ).rejects.toThrow('review_changed');
    const published = await f.service.decide(f.actor, job.id, input);
    expect(published.state).toBe('adopted');
    expect(published.review?.decision?.userId).toBe(f.actor.userId);
    await f.service.decide(f.actor, job.id, input);
    expect(f.ports.adopt).toHaveBeenCalledTimes(1);
  });
it('reserves before IO and stops before exceeding call budget', async () => {
  const f = setup(),
    ready = await f.prepare({ maxModelCalls: 2 });
  const job = await f.service.run(f.actor, ready.id, ready.version);
  expect(job.state).toBe('budget_exhausted');
  expect(job.usage.calls).toBe(2);
  expect(f.ports.generate).toHaveBeenCalledTimes(2);
  expect(job.executions).toHaveLength(2);
  expect(job.review).toBeUndefined();
});
for (const kind of ['skill', 'agent'] as const)
  it(`${kind}: accounts for every tool-loop model turn, retains receipts and closes on budget exhaustion`, async () => {
    const f = setup(kind);
    const invoke = vi.fn(async () => ({ ok: true })),
      close = vi.fn(async () => {});
    const tools = [{ id: 'fixture.execute', inputSchema: { type: 'object' } }];
    f.ports.generate = vi.fn(async (input: Parameters<OptimizationPorts['generate']>[0]) => ({
      content: input.turn?.transcript.some((m) => m.role === 'tool') ? 'OK' : '',
      totalTokens: 10,
      modelFingerprint: 'fixed',
      toolCalls: input.turn?.transcript.some((m) => m.role === 'tool')
        ? []
        : [{ id: 'fixture-call', name: 'fixture.execute', arguments: '{}' }]
    }));
    f.ports.execute = (input) =>
      executeAuthoringTools({
        actor: input.actor,
        policy: { tools: ['fixture.execute'], maxToolCalls: 3 },
        prompt: input.prompt,
        signal: input.signal,
        port: {
          catalog: async () => ({ tools, limitations: [] }),
          validate: async () => {},
          open: async () => ({ id: newEntityId(), tools, invoke, close })
        },
        call: (turn) => input.call([input.instruction], input.prompt, turn)
      });
    const ready = await f.prepare({ maxModelCalls: 2 });
    const job = await f.service.run(f.actor, ready.id, ready.version);
    expect(job.state).toBe('budget_exhausted');
    expect(job.usage.calls).toBe(2);
    expect(job.usage.tokens).toBe(20);
    expect(invoke).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalled();
    expect(job.executions?.[0]?.trial.toolEvidence).toMatchObject([
      { tool: 'fixture.execute', invoked: true, ok: true }
    ]);
    expect(f.ports.adopt).not.toHaveBeenCalled();
  });
it('defaults to unlimited total tokens while still settling usage receipts', async () => {
  const f = setup();
  f.ports.tokenReservation = () => 300000;
  const generate = f.ports.generate;
  f.ports.generate = vi.fn(async (input) => ({ ...(await generate(input)), totalTokens: 10000 }));
  const ready = await f.prepare();
  expect(ready.budget.maxTokens).toBeNull();
  const job = await f.service.run(f.actor, ready.id, ready.version);
  expect(job.state).toBe('reviewing');
  expect(job.usage.tokens).toBeGreaterThan(200000);
  expect(job.usage.reservedTokens).toBe(0);
});
it('settles only actual receipts and releases the capacity reservation after each call', async () => {
  const f = setup();
  f.ports.tokenReservation = () => 1000;
  const ready = await f.prepare({ maxTokens: 1010 });
  const job = await f.service.run(f.actor, ready.id, ready.version);
  expect(job.state).toBe('budget_exhausted');
  expect(job.usage).toEqual({ calls: 2, tokens: 20, reservedTokens: 0, unknownCalls: 0 });
  expect(f.ports.generate).toHaveBeenCalledTimes(2);
});
it.each([0, NaN, Infinity, -1, 1.5])(
  'rejects invalid reservation %s before provider IO',
  async (reserve) => {
    const f = setup();
    f.ports.tokenReservation = () => reserve;
    const ready = await f.prepare();
    const job = await f.service.run(f.actor, ready.id, ready.version);
    expect(job.failure).toBe('optimization_model_capacity_required');
    expect(f.ports.generate).not.toHaveBeenCalled();
  }
);
it('retains uncertain usage and never retries an interrupted generation', async () => {
  const f = setup();
  vi.mocked(f.ports.generate).mockRejectedValueOnce(Error('connection lost'));
  const ready = await f.prepare(),
    job = await f.service.run(f.actor, ready.id, ready.version);
  expect(job.state).toBe('failed');
  expect(job.usage.unknownCalls).toBe(1);
  expect(job.usage.reservedTokens).toBeGreaterThan(0);
  expect(job.activeStep).toBeDefined();
  await expect(f.service.run(f.actor, job.id, job.version)).rejects.toThrow('not_ready');
  expect(f.ports.generate).toHaveBeenCalledTimes(1);
});
it('settles known billed usage on failure without labeling it unknown', async () => {
  const f = setup();
  vi.mocked(f.ports.generate).mockRejectedValueOnce(
    new OptimizationCallError('provider_invalid_response', 42)
  );
  const ready = await f.prepare();
  const job = await f.service.run(f.actor, ready.id, ready.version);
  expect(job.state).toBe('failed');
  expect(job.usage).toEqual({ calls: 1, tokens: 42, reservedTokens: 0, unknownCalls: 0 });
  expect(job.activeStep).toBeUndefined();
});
it('reconciles a delayed authoritative receipt once without replaying the failed call', async () => {
  const f = setup();
  vi.mocked(f.ports.generate).mockRejectedValueOnce(Error('connection lost'));
  const ready = await f.prepare();
  const failed = await f.service.run(f.actor, ready.id, ready.version);
  expect(failed.usage.unknownCalls).toBe(1);
  f.ports.recoverUsage = vi.fn(async () => 42);
  const reconciled = await f.service.get(f.actor, failed.id);
  expect(f.ports.recoverUsage).toHaveBeenCalledWith(f.actor, failed.activeStep!.id);
  expect(reconciled.usage).toEqual({ calls: 1, tokens: 42, reservedTokens: 0, unknownCalls: 0 });
  expect((await f.service.get(f.actor, failed.id)).usage.tokens).toBe(42);
  expect(f.ports.generate).toHaveBeenCalledTimes(1);
  expect(f.ports.recoverUsage).toHaveBeenCalledTimes(1);
});
it('stops at a saturated baseline without consuming hidden cases or proposing needless changes', async () => {
  const f = setup();
  vi.mocked(f.ports.generate).mockResolvedValue({
    content: 'OK',
    totalTokens: 10,
    modelFingerprint: 'fixed'
  });
  const ready = await f.prepare();
  const job = await f.service.run(f.actor, ready.id, ready.version);
  expect(job.state).toBe('no_improvement');
  expect(job.usage.calls).toBe(8);
  expect(job.candidates).toEqual([]);
  expect(job.final).toBeUndefined();
  expect(f.ports.generate).not.toHaveBeenCalledWith(
    expect.objectContaining({ prompt: expect.stringContaining('HIDDEN-SECRET') })
  );
});
it('accepts a complete JSON fence but never repairs invalid JSON or extracts a proposal from prose', () => {
  expect(
    parseOptimizationProposalJson('```json\n{"instruction":"review","hypothesis":"reason"}\n```')
  ).toEqual({ instruction: 'review', hypothesis: 'reason' });
  expect(() => parseOptimizationProposalJson('Here is {"instruction":"review"}')).toThrow();
  expect(() => parseOptimizationProposalJson('{"instruction":"unescaped " quote"}')).toThrow();
});
it('does not adopt small-sample or regressing hidden results', async () => {
  const f = setup();
  f.suite.holdout = f.suite.holdout.slice(0, 2);
  const ready = await f.prepare(),
    job = await f.service.run(f.actor, ready.id, ready.version);
  expect(job.state).toBe('no_improvement');
  expect(job.final?.reasons).toContain('insufficient_independent_cases');
  expect(job.review).toBeUndefined();
});
it('does not claim a credible gain from adaptive development selection alone', async () => {
  const f = setup();
  const original = f.ports.generate;
  f.ports.generate = vi.fn(async (input) =>
    input.prompt.startsWith('HIDDEN-SECRET:')
      ? { content: 'OK', totalTokens: 10, modelFingerprint: 'fixed' }
      : original(input)
  );
  const ready = await f.prepare();
  const job = await f.service.run(f.actor, ready.id, ready.version);
  expect(job.baselineEvidence?.score).toBe(0);
  expect(job.candidates[0]?.development?.score).toBe(1);
  expect(job.final?.baseline.score).toBe(1);
  expect(job.final?.candidate.score).toBe(1);
  expect(job.final?.gainLowerBound).toBeLessThan(0);
  expect(job.final?.reasons).toContain('gain_uncertain');
  expect(job.state).toBe('no_improvement');
  expect(job.review).toBeUndefined();
});
it('never reuses a consumed hidden suite for another candidate search', async () => {
  const f = setup();
  let ready = await f.prepare();
  await f.service.run(f.actor, ready.id, ready.version);
  ready = await f.prepare();
  const second = await f.service.run(f.actor, ready.id, ready.version);
  expect(second.failure).toBe('optimization_holdout_already_used');
  expect(second.review).toBeUndefined();
});
it('rejects other owners, stale versions, revoked plugins and changed baselines', async () => {
  const f = setup(),
    ready = await f.prepare();
  await expect(f.service.get({ ...f.actor, userId: newEntityId() }, ready.id)).rejects.toThrow(
    'not_found'
  );
  await expect(f.service.run(f.actor, ready.id, ready.version + 1)).rejects.toThrow(
    'version_conflict'
  );
  f.dispose();
  await expect(f.service.run(f.actor, ready.id, ready.version)).rejects.toThrow('disabled');
});
it('cancellation aborts the current generation and retains prior evidence', async () => {
  const f = setup();
  let enter!: () => void;
  const started = new Promise<void>((r) => (enter = r));
  vi.mocked(f.ports.generate).mockImplementationOnce(async (input) => {
    enter();
    await new Promise<void>((_, reject) =>
      input.signal.addEventListener('abort', () => reject(Error('aborted')), { once: true })
    );
    throw Error('unreachable');
  });
  const ready = await f.prepare(),
    pending = f.service.run(f.actor, ready.id, ready.version);
  await started;
  await f.service.cancel(f.actor, ready.id);
  const job = await pending;
  expect(job.state).toBe('cancelled');
  expect(job.review).toBeUndefined();
  expect(f.ports.generate).toHaveBeenCalledTimes(1);
});
it('best parent remains unchanged when later candidate is worse', async () => {
  const f = setup();
  let proposals = 0;
  vi.mocked(f.ports.generate).mockImplementation(async (input) => ({
    content:
      input.responseFormat === 'json_object'
        ? JSON.stringify({
            instruction: ++proposals === 1 ? 'better' : 'worse',
            hypothesis: 'change'
          })
        : input.instructions.includes('better')
          ? 'OK'
          : 'BAD',
    totalTokens: 10,
    modelFingerprint: 'fixed'
  }));
  const ready = await f.prepare(),
    job = await f.service.run(f.actor, ready.id, ready.version);
  expect(job.bestId).toBe(job.candidates[0]!.id);
  expect(job.candidates[1]!.parentId).toBe(job.bestId);
  expect(job.final?.candidate.candidateDigest).toBe(job.candidates[0]!.digest);
});
it('lost adoption responses recover receipts without repeating a write', async () => {
  const f = setup(),
    ready = await f.prepare(),
    job = await f.service.run(f.actor, ready.id, ready.version);
  vi.mocked(f.ports.adopt).mockRejectedValueOnce(Error('lost response'));
  const input = {
    reviewId: job.review!.id,
    digest: job.review!.digest,
    decision: 'adopt' as const,
    source: 'button' as const
  };
  const uncertain = await f.service.decide(f.actor, job.id, input);
  expect(uncertain.state).toBe('adopting');
  await expect(f.service.decide(f.actor, job.id, input)).rejects.toThrow('outcome_unknown');
  vi.mocked(f.ports.recover).mockResolvedValueOnce({
    entityId: f.base.entityId,
    revisionId: newEntityId(),
    digest: digest('published')
  });
  expect((await f.service.decide(f.actor, job.id, input)).state).toBe('adopted');
  expect(f.ports.adopt).toHaveBeenCalledTimes(1);
});
it('marks abandoned running jobs interrupted instead of silently resuming paid steps', async () => {
  const f = setup(),
    ready = await f.prepare();
  await f.store.locked(f.actor, ready.id, async (job, save) => {
    job.state = 'running';
    job.activeStep = { id: newEntityId(), kind: 'model', tokenReservation: 100 };
    job.usage.reservedTokens = 100;
    await save();
  });
  const job = await f.service.get(f.actor, ready.id);
  expect(job.state).toBe('failed');
  expect(job.failure).toBe('optimization_interrupted_no_replay');
  expect(job.usage.unknownCalls).toBe(1);
  expect(f.ports.generate).not.toHaveBeenCalled();
});
it('revalidates the baseline at human adoption and refuses intervening edits', async () => {
  const f = setup(),
    ready = await f.prepare(),
    job = await f.service.run(f.actor, ready.id, ready.version);
  vi.mocked(f.ports.validate).mockRejectedValueOnce(Error('changed'));
  await expect(
    f.service.decide(f.actor, job.id, {
      reviewId: job.review!.id,
      digest: job.review!.digest,
      decision: 'adopt',
      source: 'button'
    })
  ).rejects.toThrow('changed');
  expect(f.ports.adopt).not.toHaveBeenCalled();
});

it('shares versioned collaboration guidance and keeps task notes out of the proposal context', async () => {
  const f = setup();
  const ready = await f.prepare();
  const notes = {
    summary: 'TASK-NOTE-ONLY',
    constraints: ['不联网'],
    assumptions: [],
    declined: ['不要询问格式'],
    openQuestions: []
  };
  const changed = await f.service.recordRequirements(f.actor, ready.id, ready.version, notes);
  expect(changed.state).toBe('collecting');
  expect(optimizationModelView(changed).requirements).toEqual(notes);
  await expect(f.service.run(f.actor, changed.id, changed.version)).rejects.toThrow(
    'optimization_not_ready'
  );
  const configured = await f.service.configure(f.actor, changed.id, changed.version, {
    targetId: f.base.entityId,
    suiteId: f.suite.id,
    budget: changed.budget
  });
  await f.service.run(f.actor, configured.id, configured.version);
  for (const call of vi.mocked(f.ports.generate).mock.calls) {
    expect(JSON.stringify(call[0].instructions)).not.toContain('TASK-NOTE-ONLY');
  }
  for (const strategy of [agentOptimizerContribution(), skillOptimizerContribution()]) {
    expect(strategy.instruction).toContain('authoring-requirements@1.0.0');
    expect(strategy.instruction).toContain('不要存秘密');
  }
});

it('runs the native benchmark inside Skill optimization and keeps the small-sample adoption gate', async () => {
  const b = await evaluationFixture();
  const f = setup();
  f.ports.evaluation = b.service;
  f.suite.benchmark = b.plan;
  f.suite.development = [];
  f.suite.holdout = [];
  f.ports.generate = vi.fn(async (input) => ({
    content:
      input.responseFormat === 'json_object'
        ? JSON.stringify({ instruction: 'fixed', hypothesis: 'repair' })
        : '{}',
    totalTokens: 10,
    modelFingerprint: 'fixed-model'
  }));
  const ready = await f.prepare({ maxIterations: 1 });
  const job = await f.service.run(f.actor, ready.id, ready.version);
  expect(job.benchmarkProgress).toMatchObject({
    phase: 'completed',
    role: 'candidate',
    purpose: 'final',
    completed: 1
  });
  expect(job.benchmarkReceipts).toHaveLength(5);
  expect(optimizationView(job).benchmarkEvidence).toHaveLength(5);
  expect(optimizationModelView(job)).not.toHaveProperty('benchmarkEvidence');
  expect(optimizationModelView(job)).not.toHaveProperty('benchmarkProgress');
  expect(job.state).toBe('no_improvement');
  expect(job.candidates[0]?.development?.score).toBe(1);
  expect(job.final?.reasons).toContain('insufficient_independent_cases');
  expect(b.seen.map((i) => i.task.purpose)).toEqual([
    'development',
    'development',
    'development',
    'final',
    'final'
  ]);
  const proposals = vi
    .mocked(f.ports.generate)
    .mock.calls.filter(([i]) => i.responseFormat === 'json_object');
  expect(JSON.stringify(proposals)).toContain('benchmarkFeedback');
  expect(JSON.stringify(proposals)).not.toContain('final-secret');
  expect(JSON.stringify(optimizationModelView(job))).not.toContain('final-secret');
  expect(f.ports.adopt).not.toHaveBeenCalled();
});
