import Fastify from 'fastify';
import { registerSessionCreatorRoutes } from '../apps/api/src/session-creators.js';
import { evaluationFixture } from './evaluation-fixture.js';
import { creatorModelJob, creatorMcpTools } from '@keeco/plugins/authoring';
import type { CreatorServiceOptions } from '@keeco/creator-runtime';
import { describe, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  CreatorRegistry,
  CreatorService,
  MemoryCreatorStore,
  creatorDigest,
  type CreatorDomain,
  type CreatorDraft,
  type CreatorOptimizationPort
} from '@keeco/creator-runtime';
import { agentCreatorContribution } from '@keeco/agent-creator';
import { skillCreatorContribution } from '@keeco/skill-creator';
import { OptimizationRegistry } from '@keeco/optimization-runtime';
import { agentOptimizerContribution } from '@keeco/agent-optimizer';
import { skillOptimizerContribution } from '@keeco/skill-optimizer';
import { publicCreation } from '../apps/api/src/session-creators.js';

function fixture(evaluation?: CreatorServiceOptions['evaluation'], normalPass = false) {
  const actor = { tenantId: newEntityId(), userId: newEntityId(), sessionId: newEntityId() };
  const registry = new CreatorRegistry();
  registry.register(agentCreatorContribution());
  registry.register(skillCreatorContribution());
  const optimizers = new OptimizationRegistry();
  const disableSkill = optimizers.register(skillOptimizerContribution());
  optimizers.register(agentOptimizerContribution());
  const store = new MemoryCreatorStore();
  const contents = new Map<string, Record<string, unknown>>();
  const writes: string[] = [];
  const tests: { kind: string; bounded: boolean; dependencyDigests: string[] }[] = [];
  let fails = false,
    uncertainSave = false;
  const domain = (kind: 'skill' | 'agent'): CreatorDomain => ({
    prepareAutomaticDraft: async () => undefined,
    async save(input) {
      if (uncertainSave && input.operationKey.endsWith(':draft'))
        throw Error('uncertain domain write');
      const draft: CreatorDraft = {
        kind,
        entityId: input.previous?.entityId ?? newEntityId(),
        name: String(input.content.name),
        summary: String(input.content.description),
        version: (input.previous?.version ?? 0) + 1,
        digest: creatorDigest({
          content: input.content,
          deps: input.dependencies.map((entry) => entry.draft.digest)
        })
      };
      contents.set(draft.digest, structuredClone(input.content));
      writes.push(kind);
      return draft;
    },
    async freeze(input) {
      const snapshot = {
        instruction: contents.get(input.draft.digest)?.instruction,
        dependencies: input.dependencies.map((entry) => entry.draft.digest)
      };
      return { id: newEntityId(), draft: input.draft, snapshot, digest: creatorDigest(snapshot) };
    },
    async test(input) {
      await input.authorizeRepair?.();
      const passed = normalPass || (!fails && input.candidate.snapshot.instruction === 'fixed');
      tests.push({
        kind,
        bounded: Boolean(input.automaticRepair),
        dependencyDigests: input.dependencies.map((entry) => entry.draft.digest)
      });
      return {
        id: newEntityId(),
        executionId: newEntityId(),
        candidateDigest: input.candidate.digest,
        examplesDigest: creatorDigest(input.examples),
        passed,
        results: input.examples.map((example) => ({
          input: example.input,
          output: passed ? 'OK' : 'BAD',
          passed,
          detail: 'fixture'
        }))
      };
    },
    validate: async () => {},
    publish: vi.fn(async (input) => ({
      entityId: input.candidate.draft.entityId,
      revisionId: newEntityId(),
      digest: input.candidate.digest,
      candidateDigest: input.candidate.digest,
      scope: 'personal' as const,
      activated: true
    }))
  });
  const domains = { skill: domain('skill'), agent: domain('agent') };
  const propose = vi.fn<CreatorOptimizationPort['propose']>(async (input) => {
    const strategy = await optimizers.ensure(input.artifact.draft.kind, input.pin);
    return strategy.propose(
      {
        instruction: String(input.artifact.content?.instruction),
        development: [],
        failures: ['0'],
        iteration: 1
      },
      async () => JSON.stringify({ instruction: 'fixed', hypothesis: 'fixture repair' })
    );
  });
  const service = new CreatorService({
    store,
    registry,
    domains,
    authorize: async () => {},
    ...(evaluation ? { evaluation } : {}),
    optimization: {
      pins: () => Object.fromEntries(optimizers.list().map((entry) => [entry.kind, entry.pin])),
      ensure: async (kind, pin) => {
        await optimizers.ensure(kind, pin);
      },
      propose
    }
  });
  const skill = {
    name: 'skill',
    description: 'skill purpose',
    instruction: 'broken',
    examples: [{ input: 'question', expectation: 'OK' }]
  };
  return {
    actor,
    service,
    store,
    registry,
    propose,
    domains,
    tests,
    writes,
    skill,
    disableSkill,
    optimizers,
    fail: () => {
      fails = true;
    },
    uncertain: () => {
      uncertainSave = true;
    },
    create: (agent = false) =>
      service.create(
        actor,
        agent ? 'agent-creator' : 'skill-creator',
        agent ? { ...skill, name: 'agent', newSkills: [{ ...skill, key: 'helper' }] } : skill,
        'request'
      )
  };
}

describe('Creator automatically invokes registered optimization plugins', () => {
  it.each([undefined, false, true])(
    'honors the test tool automaticRepair selection: %s',
    async (automaticRepair) => {
      const f = fixture();
      const draft = await f.create();
      const tool = creatorMcpTools(
        { registry: f.registry, service: () => f.service, catalog: async () => ({}) },
        'skill-creator'
      ).find((entry) => entry.name === 'skill_creator_test')!;
      const input = tool.schema.parse({
        jobId: draft.id,
        expectedVersion: draft.version,
        ...(automaticRepair === undefined ? {} : { automaticRepair })
      });
      await tool.run(f.actor, input);
      const result = await f.service.get(f.actor, draft.id);
      expect(result.state).toBe(automaticRepair ? 'tested' : 'test_failed');
      expect(f.propose).toHaveBeenCalledTimes(automaticRepair ? 1 : 0);
      expect(result.input.instruction).toBe(automaticRepair ? 'fixed' : 'broken');
      expect(result.artifacts[0]!.draft.entityId).toBe(draft.artifacts[0]!.draft.entityId);
      expect(result.artifacts[0]!.evidence?.results[0]?.output).toBe(
        automaticRepair ? 'OK' : 'BAD'
      );
      expect(f.domains.skill.publish).not.toHaveBeenCalled();
      if (!automaticRepair) {
        expect(result.input.examples).toEqual(draft.input.examples);
        expect(result.repairs ?? []).toHaveLength(0);
        expect(f.writes).toEqual(['skill']);
      }
    }
  );

  it('repairs skill and dependent Agent in the same task, retaining IDs and human publication', async () => {
    const f = fixture();
    const draft = await f.create(true);
    const result = await f.service.test(f.actor, draft.id, draft.version);
    expect(result.state).toBe('tested');
    expect(result.artifacts.map((entry) => entry.draft.entityId)).toEqual(
      draft.artifacts.map((entry) => entry.draft.entityId)
    );
    expect(result.repairs?.map((entry) => [entry.artifactKey, entry.status])).toEqual([
      ['skill.helper', 'passed'],
      ['agent', 'passed']
    ]);
    expect(f.propose).toHaveBeenCalledTimes(2);
    expect(f.tests.map((entry) => [entry.kind, entry.bounded])).toEqual([
      ['skill', false],
      ['skill', true],
      ['agent', false],
      ['agent', true]
    ]);
    expect(f.tests[2]!.dependencyDigests).toEqual([result.artifacts[0]!.draft.digest]);
    expect(result.input.instruction).toBe('fixed');
    expect((result.input.newSkills as { instruction: string }[])[0]!.instruction).toBe('fixed');
    expect(publicCreation(result).artifacts.every((entry) => entry.instruction === 'fixed')).toBe(
      true
    );
    const review = await f.service.prepare(f.actor, result.id, result.version);
    expect(review.state).toBe('awaiting_confirmation');
    expect(f.domains.agent.publish).not.toHaveBeenCalled();
    expect(f.domains.skill.publish).not.toHaveBeenCalled();
  });
  it('does not invoke optimizers when normal tests already pass', async () => {
    const f = fixture();
    const draft = await f.service.create(
      f.actor,
      'skill-creator',
      { ...f.skill, instruction: 'fixed' },
      'good'
    );
    expect((await f.service.test(f.actor, draft.id, draft.version)).state).toBe('tested');
    expect(f.propose).not.toHaveBeenCalled();
  });
  it('respects the per-artifact limit across repeated tests and manual revisions', async () => {
    const f = fixture();
    f.fail();
    const draft = await f.create();
    let result = await f.service.test(f.actor, draft.id, draft.version);
    expect(result.state).toBe('test_failed');
    expect(result.repairs?.[0]?.status).toBe('failed');
    result = await f.service.revise(f.actor, result.id, result.version, f.skill);
    result = await f.service.test(f.actor, result.id, result.version);
    expect(f.propose).toHaveBeenCalledTimes(1);
    expect(result.repairs).toHaveLength(1);
    await expect(f.service.prepare(f.actor, result.id, result.version)).rejects.toThrow(
      'creator_tests_required'
    );
  });
  it('does not silently replace the bound optimizer version', async () => {
    const f = fixture();
    const draft = await f.create();
    f.optimizers.register({
      ...skillOptimizerContribution(),
      pin: { ...skillOptimizerContribution().pin, version: 'next', digest: 'changed' }
    });
    const result = await f.service.test(f.actor, draft.id, draft.version);
    expect(result.repairs?.[0]?.pin).toEqual(draft.optimizationPins?.skill);
    expect(result.repairs?.[0]?.status).toBe('passed');
  });
  it('records disabled plugins without breaking or replacing the original draft', async () => {
    const f = fixture();
    const draft = await f.create();
    f.disableSkill();
    const result = await f.service.test(f.actor, draft.id, draft.version);
    expect(result.state).toBe('test_failed');
    expect(result.artifacts[0]!.draft).toEqual(draft.artifacts[0]!.draft);
    expect(result.repairs?.[0]?.detail).toBe('optimizer_disabled');
    expect(f.propose).not.toHaveBeenCalled();
  });
  it('stops on unverifiable budget, consumes the attempt and retains original evidence', async () => {
    const f = fixture();
    f.propose.mockRejectedValue(Error('model_call_budget_unverifiable'));
    const draft = await f.create();
    let result = await f.service.test(f.actor, draft.id, draft.version);
    expect(result.repairs?.[0]?.detail).toBe('model_call_budget_unverifiable');
    expect(result.artifacts[0]!.content?.instruction).toBe('broken');
    result = await f.service.test(f.actor, result.id, result.version);
    expect(f.propose).toHaveBeenCalledTimes(1);
    expect(result.state).toBe('test_failed');
  });
  it.each(['proposal', 'retest'] as const)(
    'reports the repair-wide deadline during %s instead of a provider timeout',
    async (phase) => {
      const f = fixture();
      const draft = await f.create();
      const deadline = new AbortController();
      const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
      const expire = () => {
        deadline.abort(new DOMException('repair deadline', 'TimeoutError'));
        // The provider adapter may translate the caller deadline into its own
        // timeout. The owner of the budget must retain the correct attribution.
        throw Error('model provider timed out after 120000ms');
      };
      if (phase === 'proposal') f.propose.mockImplementation(async () => expire());
      else {
        const test = f.domains.skill.test;
        f.domains.skill.test = async (input) => {
          if (input.automaticRepair) expire();
          return test(input);
        };
      }
      try {
        const result = await f.service.test(f.actor, draft.id, draft.version);
        expect(result.state).toBe('test_failed');
        expect(result.repairs?.[0]?.status).toBe('stopped');
        expect(result.repairs?.[0]?.detail).toContain('自动优化达到 120 秒总时限');
        expect(result.repairs?.[0]?.detail).toContain(
          phase === 'proposal' ? '生成修改方案' : '验证修改效果'
        );
        expect(result.repairs?.[0]?.detail).not.toContain('model provider timed out');
        expect(result.artifacts[0]!.content?.instruction).toBe(
          phase === 'proposal' ? 'broken' : 'fixed'
        );
        expect(result.repairs?.[0]?.baseline.passed).toBe(false);
        expect(f.domains.skill.publish).not.toHaveBeenCalled();
      } finally {
        timeout.mockRestore();
      }
    }
  );

  it('retains an actual provider timeout when the repair budget has not expired', async () => {
    const f = fixture();
    const draft = await f.create();
    f.propose.mockRejectedValue(Error('model provider timed out after 120000ms'));
    const result = await f.service.test(f.actor, draft.id, draft.version);
    expect(result.repairs?.[0]?.detail).toBe('model provider timed out after 120000ms');
    expect(result.repairs?.[0]?.status).toBe('stopped');
  });

  it('cancellation during proposal prevents draft writes and publication', async () => {
    const f = fixture();
    const draft = await f.create();
    f.propose.mockImplementation(async () => {
      await f.store.requestCancellation(f.actor, draft.id, {
        requestedAt: new Date().toISOString(),
        actorUserId: f.actor.userId,
        source: { kind: 'button', id: 'cancel' }
      });
      return { instruction: 'fixed', hypothesis: 'fixture' };
    });
    const result = await f.service.test(f.actor, draft.id, draft.version);
    expect(result.state).toBe('cancelled');
    expect(f.writes).toEqual(['skill']);
    expect(f.domains.skill.publish).not.toHaveBeenCalled();
  });
  it('fences uncertain draft writes instead of retrying the side effect', async () => {
    const f = fixture();
    const draft = await f.create();
    f.uncertain();
    await expect(f.service.test(f.actor, draft.id, draft.version)).rejects.toThrow(
      'uncertain domain write'
    );
    const result = await f.service.get(f.actor, draft.id);
    expect(result.activeStep?.kind).toBe('draft');
    await expect(f.service.test(f.actor, result.id, result.version)).rejects.toThrow(
      'creator_pending_draft_receipt'
    );
    expect(f.propose).toHaveBeenCalledTimes(1);
  });
  it('does not add optimizer bindings retroactively to legacy jobs', async () => {
    const f = fixture();
    const draft = await f.create();
    await f.store.locked(f.actor, draft.id, async (job, save) => {
      delete job.optimizationPins;
      await save();
    });
    const legacy = await f.service.get(f.actor, draft.id);
    const result = await f.service.test(f.actor, legacy.id, legacy.version);
    expect(result.state).toBe('test_failed');
    expect(f.propose).not.toHaveBeenCalled();
  });
  it('keeps the task-wide allowance after adding different failing artifacts', async () => {
    const f = fixture();
    const draft = await f.create(true);
    const repaired = await f.service.test(f.actor, draft.id, draft.version);
    const revised = await f.service.revise(f.actor, repaired.id, repaired.version, {
      ...repaired.input,
      newSkills: [{ ...f.skill, key: 'another' }]
    });
    const result = await f.service.test(f.actor, revised.id, revised.version);
    expect(result.state).toBe('test_failed');
    expect(result.repairs).toHaveLength(2);
    expect(f.propose).toHaveBeenCalledTimes(2);
  });
  it('does not replay an interrupted optimization after process recovery', async () => {
    const f = fixture();
    const draft = await f.create();
    const repaired = await f.service.test(f.actor, draft.id, draft.version);
    await f.store.locked(f.actor, repaired.id, async (job, save) => {
      job.state = 'testing';
      job.repairs![0]!.status = 'testing';
      await save({
        kind: 'test',
        artifactKey: job.artifacts[0]!.key,
        operationKey: 'interrupted-test'
      });
    });
    const interrupted = await f.service.get(f.actor, repaired.id);
    const result = await f.service.test(f.actor, interrupted.id, interrupted.version);
    expect(result.state).toBe('test_failed');
    expect(result.repairs?.[0]?.detail).toBe('creator_optimization_interrupted_no_replay');
    expect(f.propose).toHaveBeenCalledTimes(1);
    expect(f.tests).toHaveLength(2);
  });
});

for (const finalFails of [false, true])
  it(
    'Skill benchmark development repairs inside Creator; final failure never proposes: ' +
      finalFails,
    async () => {
      const b = await evaluationFixture({ finalFails });
      const f = fixture({ service: b.service, call: () => b.request.call }, true);
      const draft = await f.service.create(
        f.actor,
        'skill-creator',
        { ...f.skill, benchmarkPlanId: b.plan.id },
        'benchmark'
      );
      const execute = b.contribution.executeTrial;
      b.contribution.executeTrial = async (input) => {
        const live = await f.service.get(f.actor, draft.id);
        expect(live.artifacts[0]?.benchmark?.progress).toMatchObject({
          phase: 'preparing',
          completed: 0,
          total: 1
        });
        return execute(input);
      };
      if (finalFails)
        await expect(f.service.test(f.actor, draft.id, draft.version)).rejects.toThrow(
          'creator_benchmark_not_passed'
        );
      else expect((await f.service.test(f.actor, draft.id, draft.version)).state).toBe('tested');
      const result = await f.service.get(f.actor, draft.id);
      expect(f.propose).toHaveBeenCalledTimes(1);
      expect(b.seen.map((s) => s.task.purpose)).toEqual([
        'development',
        'development',
        'development',
        'final',
        'final'
      ]);
      expect(result.artifacts[0]!.benchmark?.development?.score).toBe(1);
      expect(result.artifacts[0]!.benchmark?.final?.score).toBe(finalFails ? 0 : 1);
      expect(JSON.stringify(f.propose.mock.calls)).not.toContain('final-secret');
      expect(JSON.stringify(creatorModelJob(result, true))).not.toContain('final-secret');
      expect(publicCreation(result).artifacts[0]!.benchmark?.finalScore).toBe(finalFails ? 0 : 1);
      expect(result.artifacts[0]?.benchmark?.progress).toMatchObject({
        phase: 'completed',
        purpose: 'final',
        completed: 1,
        passed: !finalFails
      });
      const links = publicCreation(result).artifacts[0]!.benchmark!.evidence!;
      expect(links).toHaveLength(4);
      const app = Fastify();
      let actor: typeof f.actor | null = f.actor;
      registerSessionCreatorRoutes(app, {
        service: f.service,
        registry: f.registry,
        resolveActor: () => actor,
        authorizeCommands: async () => {},
        hasOtherInteraction: async () => false
      });
      try {
        const response = await app.inject(links[3]!.url);
        expect(response.statusCode).toBe(200);
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.json().evidence.trials[0].taskKey).toBe('final-secret');
        actor = { ...f.actor, userId: newEntityId() };
        expect((await app.inject(links[3]!.url)).statusCode).toBe(404);
        actor = f.actor;
        expect(
          (await app.inject(links[3]!.url.replace(f.actor.sessionId, newEntityId()))).statusCode
        ).toBe(404);
        actor = null;
        expect((await app.inject(links[3]!.url)).statusCode).toBe(401);
      } finally {
        await app.close();
      }
      expect(f.domains.skill.publish).not.toHaveBeenCalled();
    }
  );
