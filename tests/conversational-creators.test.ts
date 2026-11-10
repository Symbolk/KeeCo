import { describe, expect, it, vi } from 'vitest';
import { Context } from '@keeco/cordis';
import { isEntityId, newEntityId } from '@keeco/ids';
import {
  CreatorRegistry,
  CreatorService,
  MemoryCreatorStore,
  creatorDigest,
  createCreatorRegistryPlugin,
  type CreatorActor,
  type CreatorDomain,
  type CreatorDraft,
  type CreatorJob,
  type CreatorKind,
  type CreatorPublication
} from '@keeco/creator-runtime';
import { createSkillCreatorPlugin, skillCreatorContribution } from '@keeco/skill-creator';
import { createAgentCreatorPlugin, agentCreatorContribution } from '@keeco/agent-creator';

const example = { input: '本周销售额 10，上周 5', expectation: '指出增长 100%，不能编造其他数据' };
const skillInput = {
  name: '销售分析',
  description: '根据表格汇总销售变化',
  instruction: '计算销售总额及相对变化。不补造缺失数据。',
  examples: [example]
};
const agentInput = {
  name: '销售周报助手',
  description: '分析销售并撰写周报',
  instruction: '调用销售分析技能，输出一页周报。',
  modelId: 'authorized-model',
  newSkills: [{ ...skillInput, key: 'sales' }],
  examples: [example]
};

/** These are host contract tests. Real model execution is tested at the domain integration layer. */
function fixture() {
  const actor: CreatorActor = {
    tenantId: newEntityId(),
    userId: newEntityId(),
    sessionId: newEntityId()
  };
  const registry = new CreatorRegistry();
  registry.register(skillCreatorContribution());
  registry.register(agentCreatorContribution());
  const store = new MemoryCreatorStore();
  let time = Date.parse('2026-10-10T00:00:00Z');
  let authorized = true;
  let failPublish: CreatorKind | null = null;
  let failTest = false;
  let invalidEvidence = false;
  let changed = false;
  const saved = new Map<string, CreatorDraft>();
  const publications = new Map<string, CreatorPublication>();
  const operations: string[] = [];
  const domain = (kind: CreatorKind): CreatorDomain => ({
    async save(input) {
      operations.push(`save:${kind}`);
      const old = saved.get(input.operationKey);
      if (old) return old;
      const draft: CreatorDraft = {
        kind,
        entityId: input.previous?.entityId ?? newEntityId(),
        name: String(input.content['name']),
        version: (input.previous?.version ?? 0) + 1,
        digest: creatorDigest(input.content),
        summary: String(input.content['description'])
      };
      saved.set(input.operationKey, draft);
      return draft;
    },
    async freeze({ draft, dependencies }) {
      operations.push(`freeze:${kind}`);
      return {
        id: newEntityId(),
        draft,
        digest: creatorDigest({ draft, deps: dependencies.map((dep) => dep.candidate?.digest) }),
        snapshot: {}
      };
    },
    async test({ candidate, examples }) {
      operations.push(`test:${kind}`);
      return {
        id: newEntityId(),
        candidateDigest: candidate.digest,
        examplesDigest: creatorDigest(examples),
        executionId: invalidEvidence ? '' : newEntityId(),
        passed: !failTest,
        results: examples.map((entry) => ({
          input: entry.input,
          output: '销售增长 100%',
          passed: !failTest,
          detail: 'fixture execution'
        }))
      };
    },
    async validate() {
      if (changed) throw new Error('candidate changed');
    },
    async publish({ candidate, operationKey, dependencies }) {
      operations.push(`publish:${kind}`);
      if (failPublish === kind) throw new Error('publish temporarily unavailable');
      expect(dependencies.every((entry) => entry.publication)).toBe(true);
      const previous = publications.get(operationKey);
      if (previous) return previous;
      const result: CreatorPublication = {
        entityId: candidate.draft.entityId,
        revisionId: newEntityId(),
        digest: creatorDigest(candidate),
        candidateDigest: candidate.digest,
        scope: 'personal',
        activated: kind === 'agent'
      };
      publications.set(operationKey, result);
      return result;
    }
  });
  const domains = { agent: domain('agent'), skill: domain('skill') };
  const service = new CreatorService({
    store,
    registry,
    domains,
    now: () => new Date(time),
    async authorize(who) {
      if (!authorized || who.userId !== actor.userId) throw new Error('forbidden');
    }
  });
  const create = (
    command = 'agent-creator',
    input = agentInput as Record<string, unknown>,
    key = 'first'
  ) => service.create(actor, command, input, key);
  const prepare = async (job: CreatorJob) => {
    const tested = await service.test(actor, job.id, job.version);
    return service.prepare(actor, tested.id, tested.version);
  };
  const confirm = (job: CreatorJob) =>
    service.decide(actor, {
      jobId: job.id,
      confirmationId: job.confirmation!.id,
      digest: job.confirmation!.digest,
      decision: 'publish',
      source: { kind: 'button', id: newEntityId() }
    });
  return {
    actor,
    registry,
    store,
    service,
    domains,
    operations,
    publications,
    create,
    prepare,
    confirm,
    advance: (ms: number) => {
      time += ms;
    },
    revoke: () => {
      authorized = false;
    },
    failPublish: (value: CreatorKind | null) => {
      failPublish = value;
    },
    failTest: () => {
      failTest = true;
    },
    invalidateEvidence: () => {
      invalidEvidence = true;
    },
    change: () => {
      changed = true;
    }
  };
}

describe('conversational Creator plugins', () => {
  it('creates a parameterized business skill through the same pinned skill domain', async () => {
    const f = fixture();
    expect(f.registry.match('/business-system 帮我接入系统')?.requirement).toBe('帮我接入系统');
    const job = await f.create('business-system', {
      contract: {
        schema: 'keeco.business-web/v1',
        name: '检查页面',
        goal: '确认系统就绪',
        entryUrl: 'https://example.test/',
        parameters: [],
        steps: [
          {
            kind: 'check',
            key: 'ready',
            title: '确认就绪',
            after: [{ target: { role: 'heading', name: '工作台' } }]
          }
        ]
      },
      examples: [
        { kind: 'normal', input: '打开工作台', expectation: '核验标题' },
        { kind: 'boundary', input: '登录过期', expectation: '请用户接管，不保存凭据' }
      ]
    });
    expect(job.artifacts).toHaveLength(1);
    expect(job.artifacts[0]?.draft.kind).toBe('skill');
    expect(job.pins['business-system.create']).toEqual(job.pins['skill.create']);
    expect(f.operations).toEqual(['save:skill']);
  });
  it('replays simultaneous UI/model preparation without replacing the human confirmation', async () => {
    const f = fixture();
    const draft = await f.create();
    const tested = await f.service.test(f.actor, draft.id, draft.version);
    const [human, model] = await Promise.all([
      f.service.prepare(f.actor, tested.id, tested.version),
      f.service.prepare(f.actor, tested.id, tested.version, undefined, 'model')
    ]);
    expect(model.version).toBe(human.version);
    expect(model.confirmation).toEqual(human.confirmation);
    await expect(
      f.service.prepare(f.actor, tested.id, tested.version, [tested.artifacts[0]!.key])
    ).rejects.toThrow('creator_version_conflict');
    await expect(f.service.prepare(f.actor, tested.id, tested.version - 1)).rejects.toThrow(
      'creator_version_conflict'
    );
  });
  it('accepts a real leading command before generation and fills that same durable task', async () => {
    const f = fixture();
    const source = { inputId: newEntityId(), inputSeq: 1, text: '/agent-creator 创建销售助手' };
    const intake = (await f.service.acceptCommand(f.actor, source))!;
    expect(intake.state).toBe('collecting');
    expect(intake.artifacts).toEqual([]);
    expect(isEntityId(intake.id)).toBe(true);
    const made = await f.service.create(
      f.actor,
      'agent-creator',
      agentInput,
      'model-key',
      undefined,
      1
    );
    expect(made.id).toBe(intake.id);
    expect(made.artifacts).toHaveLength(2);
    expect(
      (
        await f.service.create(
          f.actor,
          'agent-creator',
          agentInput,
          'different-model-key',
          undefined,
          1
        )
      ).id
    ).toBe(intake.id);
    expect(await f.service.list(f.actor)).toHaveLength(1);
    expect((await f.service.acceptCommand(f.actor, source))!.id).toBe(intake.id);
  });

  it('keeps the version resolved before queued input dispatch even after an ordinary upgrade', async () => {
    const f = fixture();
    const source = { inputId: newEntityId(), inputSeq: 1, text: '/agent-creator 创建销售助手' };
    const binding = f.service.bindCommand(source.text)!;
    const next = agentCreatorContribution();
    next.pin = { ...next.pin, version: '0.2.0', digest: creatorDigest('changed-code') };
    next.capabilities = next.capabilities.map((capability) => ({
      ...capability,
      create: async () => {
        throw Error('new code must not execute an old intake');
      }
    }));
    f.registry.register(next);
    const intake = (await f.service.acceptCommand(f.actor, source, binding))!;
    const made = await f.service.create(
      f.actor,
      'agent-creator',
      agentInput,
      'request',
      undefined,
      1
    );
    expect(made.id).toBe(intake.id);
    expect(made.pins['agent.create']!.version).toBe('0.1.0');
    expect(made.state).toBe('draft');
  });

  it('does not accept commands in quotes or prose, and refuses changed admitted input', async () => {
    const f = fixture();
    for (const text of [
      '请解释 /agent-creator',
      '> /agent-creator 创建',
      '```\n/agent-creator 创建\n```'
    ])
      expect(
        await f.service.acceptCommand(f.actor, { inputId: newEntityId(), inputSeq: 1, text })
      ).toBeNull();
    const binding = f.service.bindCommand('/agent-creator 创建甲')!;
    await expect(
      f.service.acceptCommand(
        f.actor,
        { inputId: newEntityId(), inputSeq: 1, text: '/agent-creator 创建乙' },
        binding
      )
    ).rejects.toMatchObject({ code: 'creator_command_input_changed' });
    expect(await f.service.list(f.actor)).toHaveLength(0);
  });

  it('continues one collecting task after clarification, but refuses to guess between two', async () => {
    const f = fixture();
    const first = (await f.service.acceptCommand(f.actor, {
      inputId: newEntityId(),
      inputSeq: 1,
      text: '/skill-creator'
    }))!;
    expect(
      (await f.service.create(f.actor, 'skill-creator', skillInput, 'clarification', undefined, 2))
        .id
    ).toBe(first.id);
    for (const inputSeq of [3, 4])
      await f.service.acceptCommand(f.actor, {
        inputId: newEntityId(),
        inputSeq,
        text: '/skill-creator'
      });
    await expect(
      f.service.create(f.actor, 'skill-creator', skillInput, 'ambiguous', undefined, 5)
    ).rejects.toMatchObject({ code: 'creator_command_ambiguous' });
  });
  it('registers independent Cordis plugins and releases command contributions without domain deletion', async () => {
    const ctx = new Context();
    const registry = new CreatorRegistry();
    const host = ctx.plugin(createCreatorRegistryPlugin(registry));
    const skill = ctx.plugin(createSkillCreatorPlugin());
    const agent = ctx.plugin(createAgentCreatorPlugin());
    await host;
    await skill;
    await agent;
    expect(
      registry
        .commands()
        .map((entry) => entry.name)
        .sort()
    ).toEqual(['agent-creator', 'business-system', 'skill-creator']);
    await agent.dispose();
    expect(
      registry
        .commands()
        .map((entry) => entry.name)
        .sort()
    ).toEqual(['business-system', 'skill-creator']);
    await skill.dispose();
    await host.dispose();
  });

  it('creates a missing Skill through its plugin in the same Session before the Agent, without publishing', async () => {
    const f = fixture();
    const job = await f.create();
    expect(job.sessionId).toBe(f.actor.sessionId);
    expect(job.state).toBe('draft');
    expect(job.usedCapabilities).toEqual(['agent.create', 'skill.create']);
    expect(f.operations).toEqual(['save:skill', 'save:agent']);
    expect(job.artifacts.map((entry) => entry.draft.kind)).toEqual(['skill', 'agent']);
    expect(job.artifacts[1]!.dependencies).toEqual(['skill.sales']);
    expect([job.id, ...job.artifacts.map((entry) => entry.draft.entityId)].every(isEntityId)).toBe(
      true
    );
    expect(f.publications.size).toBe(0);
  });

  it('supports the Skill command independently, including its first candidate and publication', async () => {
    const f = fixture();
    const job = await f.prepare(await f.create('skill-creator', skillInput));
    expect(job.artifacts).toHaveLength(1);
    expect(f.publications.size).toBe(0);
    const published = await f.confirm(job);
    expect(published.state).toBe('published');
    expect(published.artifacts[0]!.publication?.scope).toBe('personal');
  });

  it('publishes the tested dependency set once under concurrent repeated human confirmation', async () => {
    const f = fixture();
    const job = await f.prepare(await f.create());
    expect(f.operations.filter((entry) => entry.startsWith('test:'))).toEqual([
      'test:skill',
      'test:agent'
    ]);
    expect(f.publications.size).toBe(0);
    const results = await Promise.all([f.confirm(job), f.confirm(job)]);
    expect(results.every((entry) => entry.state === 'published')).toBe(true);
    expect(f.operations.filter((entry) => entry.startsWith('publish:'))).toEqual([
      'publish:skill',
      'publish:agent'
    ]);
    expect(results[0]!.artifacts[1]!.publication?.activated).toBe(true);
  });

  it('keeps published Skills and resumes only the failed Agent publication', async () => {
    const f = fixture();
    const job = await f.prepare(await f.create());
    f.failPublish('agent');
    const partial = await f.confirm(job);
    expect(partial.state).toBe('partial');
    expect(partial.artifacts[0]!.publication).toBeDefined();
    expect(partial.artifacts[1]!.publication).toBeUndefined();
    f.failPublish(null);
    expect((await f.confirm(job)).state).toBe('published');
    expect(f.operations.filter((entry) => entry === 'publish:skill')).toHaveLength(1);
  });

  it('confirms only a selected Skill, keeps the Agent draft, then publishes it without repeating the Skill', async () => {
    const f = fixture();
    const all = await f.prepare(await f.create());
    const key = all.artifacts[0]!.key;
    const smaller = await f.service.prepare(f.actor, all.id, all.version, [key]);
    expect(smaller.confirmation!.artifactKeys).toEqual([key]);
    expect(smaller.confirmation!.digest).not.toBe(all.confirmation!.digest);
    await expect(f.confirm(all)).rejects.toThrow('creator_confirmation_changed');
    const skillOnly = await f.confirm(smaller);
    expect(skillOnly.state).toBe('tested');
    expect(skillOnly.artifacts[0]!.publication).toBeDefined();
    expect(skillOnly.artifacts[1]!.publication).toBeUndefined();
    expect(await f.confirm(smaller)).toEqual(skillOnly);
    expect(f.operations.filter((op) => op.startsWith('publish:'))).toEqual(['publish:skill']);
    const remainder = await f.service.prepare(f.actor, all.id, skillOnly.version);
    expect(remainder.confirmation!.artifactKeys).toEqual([all.artifacts[1]!.key]);
    const completed = await f.confirm(remainder);
    expect(completed.state).toBe('published');
    expect(completed.artifacts[0]!.publication).toEqual(skillOnly.artifacts[0]!.publication);
    expect(f.operations.filter((op) => op.startsWith('publish:'))).toEqual([
      'publish:skill',
      'publish:agent'
    ]);
  });

  it('includes unpublished dependencies in the displayed plan and rejects malformed selections', async () => {
    const f = fixture();
    const all = await f.prepare(await f.create());
    for (const keys of [[], ['missing'], [all.artifacts[0]!.key, all.artifacts[0]!.key]]) {
      await expect(f.service.prepare(f.actor, all.id, all.version, keys)).rejects.toThrow(
        'creator_publication_selection_invalid'
      );
    }
    const closed = await f.service.prepare(f.actor, all.id, all.version, [all.artifacts[1]!.key]);
    expect(closed.confirmation!.artifactKeys).toEqual(all.artifacts.map((entry) => entry.key));
    expect((await f.confirm(closed)).state).toBe('published');
  });

  it('does not expand a failed subset commit on retry', async () => {
    const f = fixture();
    const all = await f.prepare(await f.create());
    const smaller = await f.service.prepare(f.actor, all.id, all.version, [all.artifacts[0]!.key]);
    f.failPublish('skill');
    const partial = await f.confirm(smaller);
    expect(partial.state).toBe('partial');
    await expect(f.service.prepare(f.actor, all.id, partial.version)).rejects.toThrow(
      'creator_tests_required'
    );
    f.failPublish(null);
    const completed = await f.confirm(smaller);
    expect(completed.state).toBe('tested');
    expect(completed.artifacts[1]!.publication).toBeUndefined();
    expect(f.operations).not.toContain('publish:agent');
  });

  it('never accepts schema-only validation as a passed execution test', async () => {
    const f = fixture();
    const job = await f.create();
    f.invalidateEvidence();
    await expect(f.service.test(f.actor, job.id, job.version)).rejects.toThrow(
      'creator_test_evidence_invalid'
    );
    const failed = await f.service.get(f.actor, job.id);
    expect(failed.state).toBe('test_failed');
    await expect(f.service.prepare(f.actor, failed.id, failed.version)).rejects.toThrow(
      'creator_tests_required'
    );
  });

  it('failed tests block confirmation and stop testing dependent artifacts', async () => {
    const f = fixture();
    const job = await f.create();
    f.failTest();
    const failed = await f.service.test(f.actor, job.id, job.version);
    expect(failed.state).toBe('test_failed');
    expect(f.operations).not.toContain('test:agent');
    await expect(f.service.prepare(f.actor, job.id, failed.version)).rejects.toThrow(
      'creator_tests_required'
    );
  });

  it('keeps a session-aborted test distinct from an evaluated failure and permits retesting', async () => {
    const f = fixture();
    const job = await f.create();
    const controller = new AbortController();
    const original = f.domains.skill.test;
    f.domains.skill.test = async ({ onProgress }) => {
      await onProgress?.({
        exampleIndex: 0,
        total: 1,
        completed: 0,
        phase: 'executing',
        detail: '模型第 1 轮'
      });
      const running = await f.service.get(f.actor, job.id);
      expect(running.artifacts[0]?.testProgress?.detail).toBe('模型第 1 轮');
      controller.abort();
      throw new Error('model provider call cancelled');
    };
    await expect(f.service.test(f.actor, job.id, job.version, controller.signal)).rejects.toThrow(
      'model provider call cancelled'
    );
    const stopped = await f.service.get(f.actor, job.id);
    expect(stopped.state).toBe('test_interrupted');
    expect(stopped.failure).toContain('没有完整的测试结果');
    expect(stopped.artifacts[0]?.testProgress?.completed).toBe(0);
    expect(stopped.artifacts.map((a) => a.draft.entityId)).toEqual(
      job.artifacts.map((a) => a.draft.entityId)
    );
    await expect(f.service.prepare(f.actor, stopped.id, stopped.version)).rejects.toThrow(
      'creator_tests_required'
    );
    f.domains.skill.test = original;
    expect((await f.service.test(f.actor, stopped.id, stopped.version)).state).toBe('tested');
  });

  it('keeps draft entity identities on revision and invalidates earlier tests and confirmation', async () => {
    const f = fixture();
    const job = await f.prepare(await f.create());
    const revised = await f.service.revise(f.actor, job.id, job.version, {
      ...agentInput,
      instruction: '输出中文周报。'
    });
    expect(revised.artifacts.map((entry) => entry.draft.entityId)).toEqual(
      job.artifacts.map((entry) => entry.draft.entityId)
    );
    expect(revised.confirmation).toBeUndefined();
    expect(revised.artifacts.every((entry) => !entry.evidence)).toBe(true);
    await expect(f.confirm(job)).rejects.toThrow('creator_confirmation_changed');
    await expect(f.service.revise(f.actor, job.id, job.version, agentInput)).rejects.toThrow(
      'creator_version_conflict'
    );
  });

  it('rechecks domain changes, user permissions and plugin revocations before committing', async () => {
    for (const revoke of ['domain', 'user', 'plugin'] as const) {
      const f = fixture();
      const job = await f.prepare(await f.create());
      if (revoke === 'domain') f.change();
      if (revoke === 'user') f.revoke();
      if (revoke === 'plugin') f.registry.setEnabled('@keeco/skill-creator', false);
      await expect(f.confirm(job)).rejects.toThrow();
      expect(f.publications.size).toBe(0);
    }
  });

  it('rejects expired confirmation but permits recovery of an already accepted decision after expiry', async () => {
    const f = fixture();
    const job = await f.prepare(await f.create());
    f.advance(25 * 3600_000);
    await expect(f.confirm(job)).rejects.toThrow('creator_confirmation_expired');
    const refreshed = await f.service.prepare(f.actor, job.id, job.version);
    expect(refreshed.confirmation!.id).not.toBe(job.confirmation!.id);
    f.failPublish('agent');
    await f.confirm(refreshed);
    f.advance(25 * 3600_000);
    f.failPublish(null);
    expect((await f.confirm(refreshed)).state).toBe('published');
  });

  it('does not expose another owner or Session and replays the same creation request', async () => {
    const f = fixture();
    const job = await f.create();
    expect((await f.create()).id).toBe(job.id);
    expect(f.operations).toEqual(['save:skill', 'save:agent']);
    await expect(f.create('agent-creator', { ...agentInput, name: 'different' })).rejects.toThrow(
      'creator_request_conflict'
    );
    await expect(f.service.get({ ...f.actor, sessionId: newEntityId() }, job.id)).rejects.toThrow(
      'creator_not_found'
    );
    await expect(f.service.get({ ...f.actor, userId: newEntityId() }, job.id)).rejects.toThrow(
      'forbidden'
    );
  });

  it('retains pinned plugin implementations during an update and selects the new version for new jobs', async () => {
    const f = fixture();
    const old = await f.create();
    const contribution = skillCreatorContribution();
    contribution.pin = {
      ...contribution.pin,
      version: '0.2.0',
      digest: creatorDigest('new version')
    };
    f.registry.register(contribution);
    expect(f.registry.resolve('skill.create', old.pins['skill.create']!)).toBeDefined();
    const next = await f.create('agent-creator', agentInput, 'second');
    expect(next.pins['skill.create']!.version).toBe('0.2.0');
    expect(old.pins['skill.create']!.version).toBe('0.1.0');
  });

  it('retains old bindings after Cordis generation disposal but blocks them after uninstall', () => {
    const registry = new CreatorRegistry();
    const old = skillCreatorContribution();
    const removeOld = registry.register(old);
    const next = skillCreatorContribution();
    next.pin = { ...next.pin, version: '0.2.0', digest: creatorDigest('upgraded implementation') };
    const removeNext = registry.register(next);
    removeOld();
    expect(registry.resolve('skill.create', old.pin)).toBe(old.capabilities[0]);
    expect(registry.commands()[0]!.pin).toEqual(next.pin);
    registry.setEnabled(next.pin.plugin, false);
    expect(() => registry.resolve('skill.create', old.pin)).toThrow('creator_plugin_disabled');
    registry.setEnabled(next.pin.plugin, true);
    removeNext();
    expect(registry.commands()).toHaveLength(0);
    expect(() => registry.resolve('skill.create', old.pin)).toThrow(
      'creator_plugin_version_unavailable'
    );
    registry.register(next);
    removeNext(); // An old cleanup cannot dispose a later remount.
    expect(registry.resolve('skill.create', old.pin)).toBe(old.capabilities[0]);
  });

  it('parses only a leading human command and refuses another plugin shadowing the command', () => {
    const f = fixture();
    expect(f.registry.match('/agent-creator 帮我写周报')?.requirement).toBe('帮我写周报');
    expect(f.registry.match('```\n/agent-creator 帮我写周报\n```')).toBeNull();
    expect(f.registry.match('文档里写了 /agent-creator')).toBeNull();
    const rogue = agentCreatorContribution();
    rogue.pin = { ...rogue.pin, plugin: 'another-plugin' };
    expect(() => f.registry.register(rogue)).toThrow('creator_command_duplicate');
  });

  it('preserves unpublished drafts on cancel and cannot reuse their old confirmation', async () => {
    const f = fixture();
    const job = await f.prepare(await f.create());
    const cancelled = await f.service.cancel(f.actor, job.id);
    expect(cancelled.state).toBe('cancelled');
    expect(cancelled.artifacts).toHaveLength(2);
    await expect(f.confirm(job)).rejects.toThrow('creator_confirmation_changed');
    expect(f.publications.size).toBe(0);
  });

  it('cancels an in-flight test from another service without waiting for its job lock', async () => {
    const f = fixture();
    const job = await f.create();
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let aborted = false;
    vi.spyOn(f.domains.skill, 'test').mockImplementation(async ({ signal }) => {
      entered();
      await new Promise<void>((_resolve, reject) => {
        signal!.addEventListener(
          'abort',
          () => {
            aborted = true;
            reject(signal!.reason);
          },
          { once: true }
        );
      });
      throw new Error('test should abort');
    });
    const running = f.service.test(f.actor, job.id, job.version);
    await started;
    const other = new CreatorService({
      store: f.store,
      registry: f.registry,
      domains: f.domains,
      async authorize() {}
    });
    const requested = await other.cancel(f.actor, job.id);
    expect(requested.state).toBe('cancelling');
    expect(requested.activeStep?.kind).toBe('test');
    // The reader cannot settle a step still owned by the live worker.
    const observed = await other.get(f.actor, job.id);
    expect(observed.state).toBe('cancelling');
    expect(observed.activeStep?.kind).toBe('test');
    const stopped = await running;
    expect(aborted).toBe(true);
    expect(stopped.state).toBe('cancelled');
    expect(stopped.activeStep).toBeUndefined();
    expect(stopped.artifacts).toHaveLength(2);
    expect(f.operations).not.toContain('test:agent');
    expect((await other.cancel(f.actor, job.id)).cancellation).toEqual(stopped.cancellation);
  });

  it('resumes settled cancellation with the same drafts, fresh tests and a new confirmation', async () => {
    const f = fixture();
    const prepared = await f.prepare(await f.create());
    const stopped = await f.service.cancel(f.actor, prepared.id);
    const resumed = await f.service.resume(f.actor, stopped.id, stopped.version, {
      kind: 'human_input',
      id: newEntityId(),
      text: '继续创建'
    });
    expect(resumed.state).toBe('draft');
    expect(resumed.cancellation).toBeUndefined();
    expect(resumed.resumptions?.[0]?.cancellation).toEqual(stopped.cancellation);
    expect(resumed.artifacts.map((entry) => entry.draft.entityId)).toEqual(
      stopped.artifacts.map((entry) => entry.draft.entityId)
    );
    expect(resumed.artifacts.every((entry) => !entry.candidate && !entry.evidence)).toBe(true);
    expect(resumed.confirmation).toBeUndefined();
    await expect(f.confirm(prepared)).rejects.toThrow('creator_confirmation_changed');
    await expect(
      f.service.resume(f.actor, stopped.id, stopped.version, { kind: 'button', id: newEntityId() })
    ).rejects.toThrow('creator_version_conflict');
    const next = await f.prepare(resumed);
    expect(next.confirmation!.id).not.toBe(prepared.confirmation!.id);
    expect((await f.confirm(next)).state).toBe('published');
  });

  it('retains accepted human decisions across subset publication and later Agent revision', async () => {
    const f = fixture();
    const draft = await f.create();
    const tested = await f.service.test(f.actor, draft.id, draft.version);
    const review = await f.service.prepare(f.actor, draft.id, tested.version, ['skill.sales']);
    const published = await f.confirm(review);
    expect(published.publicationDecisions).toEqual([published.confirmation]);
    const revised = await f.service.revise(f.actor, draft.id, published.version, {
      ...agentInput,
      instruction: '新的周报排版'
    });
    expect(revised.confirmation).toBeUndefined();
    expect(revised.publicationDecisions).toEqual(published.publicationDecisions);
    const final = await f.confirm(await f.prepare(revised));
    expect(final.publicationDecisions).toHaveLength(2);
    expect(final.publicationDecisions![0]!.artifactKeys).toEqual(['skill.sales']);
    expect(final.publicationDecisions![0]!.decision!.actorUserId).toBe(f.actor.userId);
  });

  it('does not resume an uncertain step or an unauthorized owner', async () => {
    const f = fixture();
    const job = await f.create();
    await f.store.locked(f.actor, job.id, async (_current, save) => {
      await save({ kind: 'draft', artifactKey: 'agent', operationKey: 'unknown' });
    });
    const stopped = await f.service.cancel(f.actor, job.id);
    const source = { kind: 'button' as const, id: newEntityId() };
    await expect(f.service.resume(f.actor, job.id, stopped.version, source)).rejects.toThrow(
      'creator_not_resumable'
    );
    await expect(
      f.service.resume({ ...f.actor, userId: newEntityId() }, job.id, stopped.version, source)
    ).rejects.toThrow('forbidden');
    expect((await f.service.get(f.actor, job.id)).activeStep?.operationKey).toBe('unknown');
  });

  it('records an admitted publication receipt after cancellation, and fences the next artifact', async () => {
    const f = fixture();
    const job = await f.prepare(await f.create());
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const publish = f.domains.skill.publish.bind(f.domains.skill);
    vi.spyOn(f.domains.skill, 'publish').mockImplementation(async (input) => {
      entered();
      await waiting;
      return publish(input);
    });
    const running = f.confirm(job);
    await started;
    const requested = await f.service.cancel(f.actor, job.id);
    expect(requested.state).toBe('cancelling');
    release();
    const stopped = await running;
    expect(stopped.state).toBe('cancelled');
    expect(stopped.artifacts[0]!.publication).toBeDefined();
    expect(stopped.artifacts[1]!.publication).toBeUndefined();
    expect(f.operations).not.toContain('publish:agent');
    await expect(f.confirm(job)).rejects.toThrow('creator_cancelled');
  });

  it('does not claim a lost publication response has rolled back when cancellation arrives', async () => {
    const f = fixture();
    const job = await f.prepare(await f.create());
    const publish = f.domains.skill.publish.bind(f.domains.skill);
    vi.spyOn(f.domains.skill, 'publish').mockImplementation(async (input) => {
      await publish(input);
      await f.service.cancel(f.actor, job.id);
      throw new Error('lost publication response');
    });
    const uncertain = await f.confirm(job);
    expect(uncertain.state).toBe('cancelling');
    expect(uncertain.activeStep?.kind).toBe('publish');
    expect(uncertain.failure).toBe('lost publication response');
    expect(f.operations).not.toContain('publish:agent');
    expect(f.publications.size).toBe(1);
  });

  it('settles an abandoned cancelled test without fabricating a successful test or restarting execution', async () => {
    const f = fixture();
    const job = await f.create();
    await f.store.locked(f.actor, job.id, async (current, checkpoint) => {
      current.state = 'testing';
      await checkpoint({
        kind: 'test',
        artifactKey: current.artifacts[0]!.key,
        operationKey: 'abandoned-test'
      });
    });
    expect((await f.service.cancel(f.actor, job.id)).state).toBe('cancelling');
    const stopped = await f.service.get(f.actor, job.id);
    expect(stopped.state).toBe('cancelled');
    expect(stopped.activeStep).toBeUndefined();
    expect(stopped.artifacts.every((artifact) => !artifact.evidence && !artifact.publication)).toBe(
      true
    );
    expect(f.operations.filter((entry) => entry.startsWith('test:'))).toHaveLength(0);
  });

  it('keeps uncertain cancelled publication readable after its plugin is disabled', async () => {
    const f = fixture();
    const job = await f.prepare(await f.create());
    await f.store.locked(f.actor, job.id, async (current, checkpoint) => {
      current.state = 'publishing';
      await checkpoint({
        kind: 'publish',
        artifactKey: current.artifacts[0]!.key,
        operationKey: 'lost-response'
      });
    });
    await f.service.cancel(f.actor, job.id);
    f.registry.setEnabled('@keeco/skill-creator', false);
    const read = await f.service.get(f.actor, job.id);
    expect(read.state).toBe('cancelling');
    expect(read.activeStep?.operationKey).toBe('lost-response');
    expect(read.failure).toBe('creator_plugin_disabled');
    expect(f.operations.some((entry) => entry.startsWith('publish:'))).toBe(false);
  });
});

describe('task-local authoring collaboration', () => {
  const notes = {
    summary: '分析用户提供的资料',
    constraints: ['不联网'],
    openQuestions: [],
    declined: ['不要再问格式'],
    assumptions: ['采用简短中文报告']
  };
  it('persists notes, invalidates reviewed evidence and preserves resource identities', async () => {
    const f = fixture();
    const ready = await f.prepare(await f.create());
    const ids = ready.artifacts.map((a) => a.draft.entityId);
    const changed = await f.service.recordRequirements(f.actor, ready.id, ready.version, notes);
    expect(changed.requirements).toEqual(notes);
    expect(changed.state).toBe('draft');
    expect(changed.confirmation).toBeUndefined();
    expect(changed.artifacts.every((a) => !a.evidence)).toBe(true);
    expect(changed.artifacts.map((a) => a.draft.entityId)).toEqual(ids);
    await expect(f.confirm(ready)).rejects.toThrow('creator_confirmation_changed');
    await expect(
      f.service.recordRequirements(f.actor, ready.id, ready.version, notes)
    ).rejects.toThrow('creator_version_conflict');
    expect(
      (await f.service.recordRequirements(f.actor, changed.id, changed.version, notes)).version
    ).toBe(changed.version);
    await expect(
      f.service.recordRequirements(f.actor, changed.id, changed.version, {
        ...notes,
        authorization: 'publish'
      } as typeof notes)
    ).rejects.toThrow();
    expect(f.publications.size).toBe(0);
  });
  for (const decision of ['keep_draft', 'continue_refining'] as const) {
    it(`${decision}: records human intent, retries safely and requires a fresh review after revision`, async () => {
      const f = fixture();
      const ready = await f.prepare(await f.create());
      const input = {
        jobId: ready.id,
        confirmationId: ready.confirmation!.id,
        digest: ready.confirmation!.digest,
        decision,
        source: { kind: 'button' as const, id: newEntityId() }
      };
      const paused = await f.service.decide(f.actor, input);
      expect(paused.reviewChoice?.decision).toBe(decision);
      expect((await f.service.decide(f.actor, input)).version).toBe(paused.version);
      await expect(f.confirm(ready)).rejects.toThrow('creator_confirmation_changed');
      await expect(
        f.service.prepare(f.actor, paused.id, paused.version, undefined, 'model')
      ).rejects.toThrow('已保留当前结果');
      expect(f.publications.size).toBe(0);
      const revised = await f.service.revise(f.actor, paused.id, paused.version, {
        ...agentInput,
        instruction: '按用户要求增加数据缺失处理'
      });
      expect(revised.artifacts.map((a) => a.draft.entityId)).toEqual(
        ready.artifacts.map((a) => a.draft.entityId)
      );
      const tested = await f.service.test(f.actor, revised.id, revised.version);
      const review = await f.service.prepare(
        f.actor,
        tested.id,
        tested.version,
        undefined,
        'model'
      );
      expect(review.confirmation!.id).not.toBe(ready.confirmation!.id);
      expect((await f.confirm(review)).state).toBe('published');
    });
  }
});
