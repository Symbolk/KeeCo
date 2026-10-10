import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  creatorDigest,
  type CreatorArtifact,
  type CreatorDomain,
  type CreatorTestEvidence
} from '@keeco/creator-runtime';
import { creatorAgentSpec } from '@keeco/agent-creator';
import {
  createCreatorCandidateTests,
  type CreatorTestRun
} from '../packages/execution-plane/src/creator-candidate-tests.js';

function setup() {
  const actor = { tenantId: newEntityId(), userId: newEntityId(), sessionId: newEntityId() };
  const calls: { instructions: readonly string[]; transcript: { content: string }[] }[] = [];
  const saved = new Map<string, CreatorTestEvidence>();
  const requests = new Map<string, string>();
  let judgment: string | undefined;
  let output = '100%';
  let pass = true;
  const test = createCreatorCandidateTests({
    ledger: {
      async run(who, operationKey, requestDigest, execute) {
        if (requests.has(operationKey) && requests.get(operationKey) !== requestDigest)
          throw new Error('creator_test_request_conflict');
        requests.set(operationKey, requestDigest);
        const prior = saved.get(operationKey);
        if (prior) return prior;
        const run: CreatorTestRun = { id: newEntityId(), actor: who, operationKey, requestDigest };
        const evidence = await execute(run);
        saved.set(operationKey, evidence);
        return evidence;
      }
    },
    async authorize(who) {
      if (creatorDigest(who) !== creatorDigest(actor)) throw new Error('not authorized');
    },
    async model(request) {
      calls.push(request);
      if (request.auditRequestId.endsWith(':evaluate'))
        return judgment ?? JSON.stringify({ passed: pass, detail: 'fixture judge' });
      return output;
    },
    async readPublishedSkill() {
      throw new Error('unpublished skills must not use the publication reader');
    }
  });
  const model = { id: 'fixture', catalogId: newEntityId(), revisionDigest: creatorDigest('model') };
  const skillSnapshot = {
    actor,
    instruction: '用本期减去上期，再除以上期。',
    model: { identifier: model.catalogId, revisionDigest: model.revisionDigest }
  };
  const skill: CreatorArtifact = {
    key: 'skill.growth',
    dependencies: [],
    draft: {
      kind: 'skill',
      entityId: newEntityId(),
      name: '增长率',
      summary: '计算增长率',
      digest: creatorDigest('draft'),
      version: 1
    },
    examples: [{ input: '本期 10，上期 5', expectation: '100%' }]
  };
  skill.candidate = {
    id: newEntityId(),
    draft: skill.draft,
    snapshot: skillSnapshot,
    digest: creatorDigest(skillSnapshot)
  };
  return {
    actor,
    test,
    calls,
    model,
    skill,
    setJudgment(value: string) {
      judgment = value;
    },
    setOutput(value: string) {
      output = value;
    },
    fail() {
      pass = false;
    }
  };
}

describe('private candidate execution', () => {
  it('accepts one JSON fence and reuses evidence after refreezing unchanged content', async () => {
    const f = setup();
    f.setJudgment('```json\n{"passed":true,"detail":"符合预期"}\n```');
    const input = {
      actor: f.actor,
      candidate: f.skill.candidate!,
      dependencies: [],
      examples: f.skill.examples,
      operationKey: 'refreeze'
    };
    const first = await f.test(input);
    const second = await f.test({ ...input, candidate: { ...input.candidate, id: newEntityId() } });
    expect(second).toEqual(first);
    expect(first.passed).toBe(true);
    expect(f.calls).toHaveLength(2);
    await expect(
      f.test({ ...input, examples: [{ input: 'changed', expectation: 'changed' }] })
    ).rejects.toThrow('creator_test_request_conflict');
  });
  it('fails closed on malformed judgments and permits the same content to retry', async () => {
    const f = setup();
    const input = {
      actor: f.actor,
      candidate: f.skill.candidate!,
      dependencies: [],
      examples: f.skill.examples,
      operationKey: 'judge-retry'
    };
    f.setJudgment('I think {"passed":true,"detail":"ok"}');
    await expect(f.test(input)).rejects.toThrow('评测返回格式无效');
    f.setJudgment('{"passed":"true","detail":"wrong type"}');
    await expect(f.test(input)).rejects.toThrow('评测返回格式无效');
    f.setJudgment('{"passed":false,"detail":"未通过"}');
    expect(
      (await f.test({ ...input, candidate: { ...input.candidate, id: newEntityId() } })).passed
    ).toBe(false);
  });
  it('bounds automatic retest calls and rechecks plugin authorization before each model dispatch', async () => {
    const f = setup();
    let checks = 0;
    await expect(
      f.test({
        actor: f.actor,
        candidate: f.skill.candidate!,
        dependencies: [],
        operationKey: 'bounded',
        examples: Array.from({ length: 6 }, () => f.skill.examples[0]!),
        automaticRepair: true,
        authorizeRepair: async () => {
          checks++;
        }
      })
    ).rejects.toThrow('creator_optimization_budget_exhausted');
    expect(f.calls).toHaveLength(10);
    expect(checks).toBe(10);
    const revoked = setup();
    await expect(
      revoked.test({
        actor: revoked.actor,
        candidate: revoked.skill.candidate!,
        dependencies: [],
        operationKey: 'revoked',
        examples: revoked.skill.examples,
        automaticRepair: true,
        authorizeRepair: async () => {
          throw Error('optimizer_disabled');
        }
      })
    ).rejects.toThrow('optimizer_disabled');
    expect(revoked.calls).toHaveLength(0);
  });
  it('executes new Skill bytes, then the real compiled Agent graph without first publishing the Skill', async () => {
    const f = setup();
    f.skill.evidence = await f.test({
      actor: f.actor,
      candidate: f.skill.candidate!,
      examples: f.skill.examples,
      dependencies: [],
      operationKey: 'skill-test'
    });
    const resources = { model: f.model, skills: [], plugins: [] };
    const spec = creatorAgentSpec({
      key: 'test-agent',
      content: {
        name: '分析',
        description: '计算',
        instruction: '分析数字',
        modelId: f.model.catalogId,
        existingSkillIds: [],
        pluginSelections: [],
        sandbox: false
      },
      resources,
      newSkills: [{ id: f.skill.draft.entityId, digest: f.skill.draft.digest }]
    });
    const snapshot = { actor: f.actor, spec, resources, skills: [f.skill] };
    const input: Parameters<CreatorDomain['test']>[0] = {
      actor: f.actor,
      candidate: {
        id: newEntityId(),
        draft: {
          kind: 'agent',
          entityId: newEntityId(),
          name: '分析',
          summary: '计算',
          version: 1,
          digest: creatorDigest(spec)
        },
        snapshot,
        digest: creatorDigest(snapshot)
      },
      examples: f.skill.examples,
      dependencies: [f.skill],
      operationKey: 'agent-test'
    };
    const evidence = await f.test(input);
    expect(evidence.passed).toBe(true);
    expect(evidence.results[0]!.output).toBe('100%');
    expect(f.calls[2]!.instructions).toContain(f.skill.candidate!.snapshot['instruction']);
    expect(f.calls[2]!.transcript[0]!.content).toBe('本期 10，上期 5');
    expect(await f.test(input)).toEqual(evidence);
    expect(f.calls).toHaveLength(4);
  });
  it('records a failed evaluation honestly and rejects empty output even if the judge says passed', async () => {
    const f = setup();
    f.setOutput('');
    const evidence = await f.test({
      actor: f.actor,
      candidate: f.skill.candidate!,
      examples: f.skill.examples,
      dependencies: [],
      operationKey: 'empty-test'
    });
    expect(evidence.passed).toBe(false);
    expect(evidence.results[0]!.passed).toBe(false);
  });
  it('does not turn model-generated evidence or a changed candidate into test results', async () => {
    const f = setup();
    f.skill.candidate!.snapshot['instruction'] = 'silently changed';
    await expect(
      f.test({
        actor: f.actor,
        candidate: f.skill.candidate!,
        examples: f.skill.examples,
        dependencies: [],
        operationKey: 'changed-test'
      })
    ).rejects.toMatchObject({ code: 'creator_candidate_changed' });
    expect(f.calls).toHaveLength(0);
  });
});
