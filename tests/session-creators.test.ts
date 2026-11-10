import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  CreatorRegistry,
  CreatorService,
  MemoryCreatorStore,
  creatorDigest,
  type CreatorDomain
} from '@keeco/creator-runtime';
import { agentCreatorContribution } from '@keeco/agent-creator';
import { skillCreatorContribution } from '@keeco/skill-creator';
import {
  creatorHumanDecision,
  registerSessionCreatorRoutes
} from '../apps/api/src/session-creators.js';

const close: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of close.splice(0)) await cleanup();
});
async function fixture(kind: 'agent' | 'skill' = 'skill') {
  const actor = { tenantId: newEntityId(), userId: newEntityId(), sessionId: newEntityId() };
  const registry = new CreatorRegistry();
  registry.register(skillCreatorContribution());
  registry.register(agentCreatorContribution());
  let published = 0;
  let otherInteraction = false;
  const domain: CreatorDomain = {
    async save({ content, previous }) {
      return {
        kind,
        entityId: previous?.entityId ?? newEntityId(),
        name: String(content['name']),
        summary: 'fixture',
        version: (previous?.version ?? 0) + 1,
        digest: creatorDigest(content)
      };
    },
    async freeze({ draft }) {
      const snapshot = { instruction: 'fixture' };
      return { id: newEntityId(), draft, snapshot, digest: creatorDigest(snapshot) };
    },
    async test({ candidate, examples }) {
      return {
        id: newEntityId(),
        executionId: newEntityId(),
        candidateDigest: candidate.digest,
        examplesDigest: creatorDigest(examples),
        passed: true,
        results: examples.map((entry) => ({
          input: entry.input,
          output: 'fixture',
          passed: true,
          detail: 'fixture'
        }))
      };
    },
    async validate() {},
    async publish({ candidate }) {
      published++;
      return {
        entityId: candidate.draft.entityId,
        revisionId: newEntityId(),
        digest: creatorDigest('published'),
        candidateDigest: candidate.digest,
        scope: 'personal',
        activated: true
      };
    }
  };
  const service = new CreatorService({
    registry,
    store: new MemoryCreatorStore(),
    domains: { skill: domain, agent: domain },
    async authorize(who) {
      if (creatorDigest(actor) !== creatorDigest(who)) throw new Error('not authorized');
    }
  });
  const app = Fastify();
  close.push(() => app.close());
  registerSessionCreatorRoutes(app, {
    service,
    registry,
    resolveActor: (req) => (req.headers['x-fixture-user'] === actor.userId ? actor : null),
    async authorizeCommands() {},
    async hasOtherInteraction() {
      return otherInteraction;
    }
  });
  const prepare = async (key = 'request') => {
    const job = await service.create(
      actor,
      kind === 'agent' ? 'agent-creator' : 'skill-creator',
      {
        name: '技能',
        description: '用途',
        instruction: '步骤',
        examples: [{ input: '输入', expectation: '结果' }]
      },
      key
    );
    const tested = await service.test(actor, job.id, job.version);
    return service.prepare(actor, job.id, tested.version);
  };
  return {
    app,
    actor,
    prepare,
    service,
    published: () => published,
    other: () => {
      otherInteraction = true;
    }
  };
}

describe('conversation publication decisions', () => {
  it('requires a current human continuation and never reuses the old publication decision', async () => {
    const f = await fixture();
    const job = await f.prepare();
    const stopped = await f.service.cancel(f.actor, job.id);
    const request = {
      method: 'POST' as const,
      url: `/api/v1/sessions/${f.actor.sessionId}/creations/${job.id}/resume`,
      headers: { 'x-fixture-user': f.actor.userId }
    };
    expect(
      (
        await f.app.inject({
          ...request,
          payload: { expectedVersion: stopped.version, text: '如果可以就继续创建' }
        })
      ).statusCode
    ).toBe(409);
    const response = await f.app.inject({
      ...request,
      payload: { expectedVersion: stopped.version, text: '继续创建' }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().creation.state).toBe('draft');
    expect(response.json().creation.confirmation).toBeUndefined();
    expect(f.published()).toBe(0);
    expect((await f.service.get(f.actor, job.id)).resumptions?.[0]?.source.text).toBe('继续创建');
    expect(
      (await f.app.inject({ ...request, payload: { expectedVersion: stopped.version } })).statusCode
    ).toBe(409);
  });
  it('accepts exact human cancellation, keeps drafts, and rejects text or source spoofing', async () => {
    const f = await fixture();
    const job = await f.prepare();
    const request = {
      method: 'POST' as const,
      url: `/api/v1/sessions/${f.actor.sessionId}/creations/${job.id}/cancel`,
      headers: { 'x-fixture-user': f.actor.userId }
    };
    expect(
      (await f.app.inject({ ...request, payload: { text: '如果失败就取消' } })).json().error.code
    ).toBe('creator_explicit_decision_required');
    expect(
      (
        await f.app.inject({
          ...request,
          payload: { source: { kind: 'human_input', id: 'forged' } }
        })
      ).statusCode
    ).toBe(400);
    const response = await f.app.inject({ ...request, payload: { text: '取消！' } });
    expect(response.json().creation.state).toBe('cancelled');
    const stopped = await f.service.get(f.actor, job.id);
    expect(stopped.cancellation?.source.text).toBe('取消！');
    expect(stopped.artifacts).toHaveLength(1);
    expect(stopped.confirmation).toBeUndefined();
    expect(f.published()).toBe(0);
    expect((await f.app.inject({ ...request, payload: {} })).json().creation).toEqual(
      response.json().creation
    );
  });
  it('does not resolve ambiguous cancellation by guessing the latest task', async () => {
    const f = await fixture();
    const first = await f.prepare('one');
    await f.prepare('two');
    const response = await f.app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${f.actor.sessionId}/creations/${first.id}/cancel`,
      headers: { 'x-fixture-user': f.actor.userId },
      payload: { text: '取消' }
    });
    expect(response.json().error.code).toBe('creator_decision_ambiguous');
    expect((await f.service.get(f.actor, first.id)).state).toBe('awaiting_confirmation');
  });
  it('prepares an exact selection with version checks but never publishes from the prepare endpoint', async () => {
    const f = await fixture();
    const job = await f.prepare();
    const request = {
      method: 'POST' as const,
      url: `/api/v1/sessions/${f.actor.sessionId}/creations/${job.id}/prepare`,
      headers: { 'x-fixture-user': f.actor.userId },
      payload: { expectedVersion: job.version, artifactKeys: [job.artifacts[0]!.key] }
    };
    const response = await f.app.inject(request);
    expect(response.statusCode).toBe(200);
    expect(response.json().creation.confirmation.artifactKeys).toEqual([job.artifacts[0]!.key]);
    expect(response.json().creation.confirmation.accepted).toBe(false);
    expect(f.published()).toBe(0);
    const replay = await f.app.inject(request);
    expect(replay.statusCode).toBe(200);
    expect(replay.json().creation.confirmation).toEqual(response.json().creation.confirmation);
    expect(f.published()).toBe(0);
  });
  it('does not interpret quoted, conditional, model-shaped or mixed text as a human decision', () => {
    for (const text of [
      '“确认发布”',
      '> 确认发布',
      '如果通过就确认发布',
      '确认发布\n另外改一下名称',
      '{"confirmed":true}',
      '取消'
    ])
      expect(creatorHumanDecision(text)).toBeNull();
    expect(creatorHumanDecision('发布吧！')).toBe('publish');
    expect(creatorHumanDecision('仅保存草稿')).toBe('keep_draft');
  });
  it('requires authenticated human requests and rejects forged source fields', async () => {
    const f = await fixture();
    const job = await f.prepare();
    const url = `/api/v1/sessions/${f.actor.sessionId}/creations/${job.id}/decision`;
    const payload = {
      confirmationId: job.confirmation!.id,
      digest: job.confirmation!.digest,
      decision: 'publish'
    };
    expect((await f.app.inject({ method: 'POST', url, payload })).statusCode).toBe(401);
    expect(
      (
        await f.app.inject({
          method: 'POST',
          url,
          headers: { 'x-fixture-user': f.actor.userId },
          payload: { ...payload, source: { kind: 'human_input', id: 'model' } }
        })
      ).statusCode
    ).toBe(400);
    expect(f.published()).toBe(0);
  });
  it('shows reviewable drafts and stores an exact human text decision in the original conversation', async () => {
    const f = await fixture();
    const job = await f.prepare();
    const base = `/api/v1/sessions/${f.actor.sessionId}/creations`;
    const headers = { 'x-fixture-user': f.actor.userId };
    const view = (await f.app.inject({ url: base, headers })).json();
    expect(view.creations[0].artifacts[0].instruction).toBe('步骤');
    expect(view.creations[0].confirmation.accepted).toBe(false);
    expect(view.creations[0].pins).toBeUndefined();
    const result = await f.app.inject({
      method: 'POST',
      url: `${base}/${job.id}/human-decision`,
      headers,
      payload: {
        confirmationId: job.confirmation!.id,
        digest: job.confirmation!.digest,
        text: '发布吧'
      }
    });
    expect(result.statusCode).toBe(200);
    expect(result.json().creation.state).toBe('published');
    expect(result.json().creation.confirmation.humanText).toBe('发布吧');
    expect((await f.service.get(f.actor, job.id)).sessionId).toBe(f.actor.sessionId);
    expect(f.published()).toBe(1);
  });
  it('refuses generic confirmation when another question or publication target is pending', async () => {
    const f = await fixture();
    const job = await f.prepare();
    const req = {
      method: 'POST' as const,
      url: `/api/v1/sessions/${f.actor.sessionId}/creations/${job.id}/human-decision`,
      headers: { 'x-fixture-user': f.actor.userId },
      payload: {
        confirmationId: job.confirmation!.id,
        digest: job.confirmation!.digest,
        text: '确认'
      }
    };
    f.other();
    expect((await f.app.inject(req)).json().error.code).toBe('creator_decision_ambiguous');
    const g = await fixture();
    const first = await g.prepare('first');
    await g.prepare('second');
    expect(
      (
        await g.app.inject({
          ...req,
          url: `/api/v1/sessions/${g.actor.sessionId}/creations/${first.id}/human-decision`,
          headers: { 'x-fixture-user': g.actor.userId },
          payload: {
            ...req.payload,
            confirmationId: first.confirmation!.id,
            digest: first.confirmation!.digest
          }
        })
      ).json().error.code
    ).toBe('creator_decision_ambiguous');
    expect(f.published() + g.published()).toBe(0);
  });
});

it('binds continue-refining to the current card and never publishes it', async () => {
  const f = await fixture();
  const job = await f.prepare();
  const response = await f.app.inject({
    method: 'POST',
    url: `/api/v1/sessions/${f.actor.sessionId}/creations/${job.id}/decision`,
    headers: { 'x-fixture-user': f.actor.userId },
    payload: {
      confirmationId: job.confirmation!.id,
      digest: job.confirmation!.digest,
      decision: 'continue_refining'
    }
  });
  expect(response.statusCode).toBe(200);
  expect(response.json().creation.reviewChoice.decision).toBe('continue_refining');
  expect(response.json().creation.confirmation).toBeUndefined();
  expect(f.published()).toBe(0);
  expect(creatorHumanDecision('继续优化')).toBe('continue_refining');
  expect(creatorHumanDecision('继续修改')).toBe('continue_refining');
  expect(creatorHumanDecision('如果还能提升就继续优化')).toBeNull();
});

it('persists the user sandbox choice and invalidates old test and publication confirmations', async () => {
  const f = await fixture('agent');
  const before = await f.prepare();
  const request = {
    method: 'POST' as const,
    url: `/api/v1/sessions/${f.actor.sessionId}/creations/${before.id}/execution`,
    headers: { 'x-fixture-user': f.actor.userId },
    payload: { expectedVersion: before.version, sandbox: true }
  };
  const changed = await f.app.inject(request);
  expect(changed.statusCode, changed.body).toBe(200);
  expect(changed.json().creation.artifacts[0].sandbox).toBe(true);
  expect(changed.json().creation.confirmation).toBeUndefined();
  const saved = await f.service.get(f.actor, before.id);
  expect(saved.artifacts[0]!.evidence).toBeUndefined();
  expect(saved.artifacts[0]!.candidate).toBeUndefined();
  expect(saved.input.sandbox).toBe(true);
  expect((await f.app.inject(request)).statusCode).toBe(409);
  const read = await f.app.inject({
    method: 'GET',
    url: `/api/v1/sessions/${f.actor.sessionId}/creations`,
    headers: request.headers
  });
  expect(read.json().creations[0].artifacts[0].sandbox).toBe(true);
  expect(f.published()).toBe(0);
});
