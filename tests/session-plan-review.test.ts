import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  createMemorySessionCore,
  InMemorySessionAdmission,
  InMemorySessionStore,
  SessionService,
  type SessionExecutionPort,
  type SessionActorRef
} from '@keeco/session';
import { promptOfRecord } from '../packages/plugins/src/modules/sessions/service/src/service.js';

async function planning() {
  const scope = { tenantId: newEntityId(), workspaceId: newEntityId() };
  const actor: SessionActorRef = { type: 'human', id: newEntityId(), authorityCeiling: scope };
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const submitted: Parameters<SessionExecutionPort['submitRun']>[0][] = [];
  let preflightHook: (() => Promise<void>) | undefined;
  let refused = false;
  const execution: SessionExecutionPort = {
    preflight: async () => {
      await preflightHook?.();
      return refused ? { ok: false, reason: 'permission_changed' } : { ok: true };
    },
    submitRun: async (input) => {
      submitted.push(input);
      return { outcome: 'created', runId: newEntityId() };
    },
    cancelRun: async () => true,
    runStatus: async () => ({
      status: 'succeeded',
      sessionId: submitted[0]!.sessionId,
      sourceInputSeq: 1,
      output: '修改 answer 为 42，保留导出名，再运行验证。'
    })
  };
  let service = new SessionService({ store, admission, execution });
  const credential = () => service.createDraft(scope.tenantId, actor);
  const first = await service.submit(scope, actor, {
    submissionToken: (await credential()).submissionToken,
    kind: 'advance',
    text: '修正答案',
    executionOptions: { taskMode: 'plan' }
  });
  expect(first.ok).toBe(true);
  if (!first.ok) throw new Error('planning input failed');
  await admission.markInputEvidence(
    scope,
    first.sessionId,
    first.inputId,
    'applied',
    {},
    new Date()
  );
  await admission.markInputEvidence(
    scope,
    first.sessionId,
    first.inputId,
    'processed',
    {},
    new Date()
  );
  core.runs.observe((await store.getSession(scope, first.sessionId))!.mainRunId!, 'succeeded');
  const plan = await service.planForReview(scope, actor, first.sessionId);
  expect(plan).not.toBeNull();
  const approve = async () => ({
    submissionToken: (await credential()).submissionToken,
    sessionId: first.sessionId,
    kind: 'advance' as const,
    text: '按此方案执行',
    executionOptions: { taskMode: 'execute' as const },
    reviewedPlan: plan!.reference
  });
  return {
    scope,
    actor,
    store,
    admission,
    core,
    submitted,
    first,
    plan: plan!,
    credential,
    approve,
    get service() {
      return service;
    },
    restart() {
      service = new SessionService({ store, admission, execution });
    },
    hook(value: () => Promise<void>) {
      preflightHook = value;
    },
    deny() {
      refused = true;
    }
  };
}

it('reviews persisted authority after restart, rejects forged versions and replays one execution', async () => {
  const h = await planning();
  h.restart();
  expect(await h.service.planForReview(h.scope, h.actor, h.first.sessionId)).toEqual(h.plan);
  const request = await h.approve();
  expect(
    await h.service.submit(h.scope, h.actor, {
      ...request,
      reviewedPlan: { ...request.reviewedPlan, digest: '0'.repeat(64) }
    })
  ).toMatchObject({ ok: false, code: 'plan_review_stale' });
  expect(
    await h.admission.draftIsLive(h.scope.tenantId, h.actor.id, request.submissionToken, new Date())
  ).toBe(true);
  const result = await h.service.submit(h.scope, h.actor, request);
  expect(result.ok).toBe(true);
  expect(await h.service.submit(h.scope, h.actor, request)).toMatchObject({
    ok: true,
    replayed: true
  });
  expect(h.submitted).toHaveLength(2);
  expect(h.submitted[1]!.prompt).toContain(h.plan.markdown);
  expect(h.submitted[1]!.actor.authorityCeiling).toMatchObject({
    executionOptions: { taskMode: 'execute' },
    reviewedPlan: h.plan
  });
  if (!result.ok) throw new Error('not accepted');
  const input = await h.admission.getInput(h.scope, result.sessionId, result.inputId);
  expect(promptOfRecord(input!)).toBe(h.submitted[1]!.prompt);
  expect(await h.service.planForReview(h.scope, h.actor, h.first.sessionId)).toBeNull();
});

it('fences a newer human instruction admitted during preflight without consuming the approval', async () => {
  const h = await planning();
  const request = await h.approve();
  h.hook(async () => {
    const result = await h.service.submit(h.scope, h.actor, {
      submissionToken: (await h.credential()).submissionToken,
      sessionId: h.first.sessionId,
      kind: 'context',
      text: '目标变了，先不要修改答案。'
    });
    expect(result.ok).toBe(true);
  });
  expect(await h.service.submit(h.scope, h.actor, request)).toMatchObject({
    ok: false,
    code: 'plan_review_stale'
  });
  expect(h.submitted).toHaveLength(1);
  expect(
    await h.admission.draftIsLive(h.scope.tenantId, h.actor.id, request.submissionToken, new Date())
  ).toBe(true);
});

it('keeps a reviewed proposal valid when only the conversation title changes', async () => {
  const h = await planning();
  const request = await h.approve();
  const session = await h.store.getSession(h.scope, h.first.sessionId);
  expect(
    await h.store.renameSession(
      h.scope,
      h.first.sessionId,
      '修正项目答案',
      session!.revision,
      new Date(),
      'auto'
    )
  ).toMatchObject({ outcome: 'renamed' });
  expect(await h.service.planForReview(h.scope, h.actor, h.first.sessionId)).toEqual(h.plan);
  expect(await h.service.submit(h.scope, h.actor, request)).toMatchObject({ ok: true });
  expect(h.submitted).toHaveLength(2);
  expect(h.submitted[1]!.prompt).toContain(h.plan.markdown);
});

it('does not grant resource permission or expose a proposal to a different actor', async () => {
  const h = await planning();
  expect(
    await h.service.planForReview(h.scope, { ...h.actor, id: newEntityId() }, h.first.sessionId)
  ).toBeNull();
  const request = await h.approve();
  h.deny();
  expect(await h.service.submit(h.scope, h.actor, request)).toMatchObject({
    ok: false,
    code: 'model_admission_refused'
  });
  expect(h.submitted).toHaveLength(1);
  expect(
    await h.admission.draftIsLive(h.scope.tenantId, h.actor.id, request.submissionToken, new Date())
  ).toBe(true);
});
