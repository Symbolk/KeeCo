import { allowedSessionApplication } from './helpers/session-application.js';
import { Context } from '@keeco/cordis';
import { createGenuiPlugin } from '@keeco/genui';
/**
 * US11 (docs/runtime/UNIFIED-SESSION-CONTRACTS.md §6/§8): the session member /
 * fork / question HTTP surface — the TARGET membership write path. Route-level
 * behavior over the in-memory twin with Fastify inject: validation, gate
 * mapping (404/403/409/400), status codes, and the no-existence-oracle rule.
 * Service semantics (invite defaults, last-owner, DC03 binding) are pinned by
 * the service suites; this suite pins the HTTP seam.
 *
 * WRITTEN, NOT RUN — executed in the unified verification phase (US14).
 */
import { describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { isEntityId } from '@keeco/ids';
import { registerSessionRoutes } from '../apps/api/src/sessions.js';
import {
  InMemorySessionAdmission,
  InMemorySessionStore,
  SessionDelegation,
  SessionFork,
  SessionParticipants,
  SessionService,
  createMemorySessionCore,
  type SessionActorRef,
  type SessionExecutionPort
} from '@keeco/session';
import { registerSessionMemberRoutes } from '../apps/api/src/session-members.js';

const TENANT = 'tenant-a';
const WORKSPACE = 'ws-1';
const scope = { tenantId: TENANT, workspaceId: WORKSPACE };
const owner: SessionActorRef = {
  type: 'human',
  id: 'u1',
  authorityCeiling: { tenantId: TENANT, workspaceId: WORKSPACE }
};

/** No-op execution port: routes under test never submit runs. */
class NullPort implements SessionExecutionPort {
  async preflight() {
    return { ok: true as const };
  }
  async submitRun() {
    return { outcome: 'refused' as const, reason: 'not under test' };
  }
  async cancelRun() {
    return true;
  }
}

interface AppStack {
  app: FastifyInstance;
  store: InMemorySessionStore;
  service: SessionService;
}

async function makeApp(): Promise<AppStack> {
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const service = new SessionService({ store, admission, execution: new NullPort() });
  const app = Fastify({ logger: false });
  registerSessionRoutes(app, {
    application: allowedSessionApplication,
    service,
    store,
    admission,
    resolveActor: () => ({ tenantId: TENANT, userId: owner.id }),
    workspaceId: WORKSPACE
  });
  const ctx = new Context();
  await ctx.plugin(createGenuiPlugin());
  app.addHook('onClose', async () => {
    await ctx.fiber.dispose();
  });
  const delegation = new SessionDelegation({
    store,
    delegations: store,
    sessions: service,
    execution: new NullPort()
  });
  ctx.genui.interactions.bind({ questions: delegation });
  registerSessionMemberRoutes(app, {
    genui: ctx.genui,
    participants: new SessionParticipants({ store }),
    fork: new SessionFork({ store }),
    delegation,
    // The acting user comes from the test header — one identity per request;
    // 'anon' models an unauthenticated request (resolveActor → null).
    resolveActor: (request) => {
      const user = request.headers['x-test-user'];
      if (user === 'anon') return null;
      return { tenantId: TENANT, userId: typeof user === 'string' && user !== '' ? user : 'u1' };
    },
    workspaceId: WORKSPACE
  });
  await app.ready();
  return { app, store, service };
}

async function startSession(stack: AppStack): Promise<string> {
  const credential = await stack.service.createDraft(TENANT, owner);
  const result = await stack.service.submit(scope, owner, {
    submissionToken: credential.submissionToken,
    text: 'start',
    kind: 'advance'
  });
  if (!result.ok) throw new Error(`submit failed: ${result.code}`);
  return result.sessionId;
}

describe('US11 session member/fork/question routes', () => {
  it('membership: 404 same-answer for unknown session, invite → 201 → duplicate 200, editor 403', async () => {
    const stack = await makeApp();
    const { app } = stack;
    const sessionId = await startSession(stack);

    const unknown = await app.inject({ method: 'GET', url: '/api/v1/sessions/nope/members' });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe('session_not_found');

    const invited = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/members`,
      payload: { principalType: 'human', principalId: 'u2', role: 'editor' }
    });
    expect(invited.statusCode).toBe(201);
    const body = invited.json();
    expect(body.outcome).toBe('invited');
    expect(body.member.principalId).toBe('u2');
    expect(body.member.role).toBe('editor');
    // The narrow default: no history grant, boundary at the join point.
    expect(body.member.historyGrant).toBe(false);
    expect(body.member.historyFromInputSeq).toBeGreaterThanOrEqual(1);
    expect(typeof body.policyRevision).toBe('number');

    const duplicate = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/members`,
      payload: { principalType: 'human', principalId: 'u2', role: 'viewer' }
    });
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json().outcome).toBe('duplicate');

    // A non-member is refused at the gate (403) — only the read routes give
    // the no-existence-oracle 404.
    const outsider = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/members`,
      headers: { 'x-test-user': 'u-unknown' },
      payload: { principalType: 'human', principalId: 'u3', role: 'viewer' }
    });
    expect(outsider.statusCode).toBe(403);
    expect(outsider.json().error.code).toBe('permission_denied');

    // The invited editor cannot manage members (member.manage is owner-only).
    const byEditor = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/members`,
      headers: { 'x-test-user': 'u2' },
      payload: { principalType: 'human', principalId: 'u3', role: 'viewer' }
    });
    expect(byEditor.statusCode).toBe(403);
    expect(byEditor.json().error.code).toBe('permission_denied');

    const invalid = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/members`,
      payload: { principalType: 'human', principalId: 'u2', role: 'owner' }
    });
    expect(invalid.statusCode).toBe(400);

    const roster = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${sessionId}/members`
    });
    expect(roster.statusCode).toBe(200);
    const members = roster.json().members as { principalId: string; role: string }[];
    expect(members.some((m) => m.principalId === 'u1' && m.role === 'owner')).toBe(true);
    expect(members.some((m) => m.principalId === 'u2' && m.role === 'editor')).toBe(true);
    await app.close();
  });

  it('membership: revoke → removed, last owner 409, unknown member 404, leave 200', async () => {
    const stack = await makeApp();
    const { app } = stack;
    const sessionId = await startSession(stack);
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/members`,
      payload: { principalType: 'human', principalId: 'u2', role: 'viewer' }
    });

    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/v1/sessions/${sessionId}/members/human/u2`
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().outcome).toBe('removed');

    const missing = await app.inject({
      method: 'DELETE',
      url: `/api/v1/sessions/${sessionId}/members/human/u2`
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('member_not_found');

    // The store refuses to remove the last active owner.
    const lastOwner = await app.inject({
      method: 'DELETE',
      url: `/api/v1/sessions/${sessionId}/members/human/u1`
    });
    expect(lastOwner.statusCode).toBe(409);
    expect(lastOwner.json().error.code).toBe('last_owner');

    // Re-invite then leave as the member themselves.
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/members`,
      payload: { principalType: 'human', principalId: 'u2', role: 'viewer' }
    });
    const left = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/members/leave`,
      headers: { 'x-test-user': 'u2' }
    });
    expect(left.statusCode).toBe(200);
    expect(left.json().outcome).toBe('left');
    await app.close();
  });

  it('fork: 201 with the fork session id and boundary; non-member 403', async () => {
    const stack = await makeApp();
    const { app } = stack;
    const sessionId = await startSession(stack);
    // Forks ride a server-issued one-use creation credential (the same draft
    // machinery as session start): the client never mints the fork's business
    // id, and the pre-allocated draft UUID makes a crash
    // between request and creation replay-safe.
    const credential = await stack.service.createDraft(TENANT, owner);
    const forked = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/fork`,
      payload: { creationToken: credential.submissionToken, title: 'my branch' }
    });
    expect(forked.statusCode).toBe(201);
    const body = forked.json();
    expect(body.outcome).toBe('forked');
    expect(body.forkSessionId).not.toBe(sessionId);
    expect(body.forkSessionId).toBe(credential.draftId);
    expect(isEntityId(body.forkSessionId)).toBe(true);
    expect(body.throughSeq).toBeGreaterThanOrEqual(0);
    expect(body.cause).toBe('user');
    const messageDraft = await stack.service.createDraft(TENANT, owner);
    const sent = await app.inject({
      method: 'POST',
      url: '/api/v1/session-inputs',
      payload: {
        sessionId: body.forkSessionId,
        submissionToken: messageDraft.submissionToken,
        text: 'continue branch',
        kind: 'advance'
      }
    });
    expect(sent.statusCode).toBe(202);

    // The outsider carries a structurally valid credential of their own so
    // the refusal comes from the membership gate (403), not from validation —
    // pinning that the fork boundary is a permission fact, not a format one.
    const outsiderCredential = await stack.service.createDraft(TENANT, {
      type: 'human',
      id: 'u-unknown',
      authorityCeiling: { tenantId: TENANT, workspaceId: WORKSPACE }
    });
    const outsider = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/fork`,
      headers: { 'x-test-user': 'u-unknown' },
      payload: { creationToken: outsiderCredential.submissionToken }
    });
    expect(outsider.statusCode).toBe(403);
    await app.close();
  });

  it('pages the inherited snapshot backwards and keeps nested fork titles and retries stable', async () => {
    const stack = await makeApp();
    try {
      const source = await startSession(stack);
      const fork = new SessionFork({
        store: stack.store,
        contextReader: async () =>
          Array.from({ length: 85 }, (_, index) => ({
            role: index % 2 ? ('agent' as const) : ('input' as const),
            text: `消息 ${index}`,
            inputId: null
          }))
      });
      const credential = await stack.service.createDraft(TENANT, owner);
      const request = {
        creationToken: credential.submissionToken,
        contextRef: 'snapshot',
        title: '分支• 原会话'
      };
      const result = await fork.fork(scope, owner, source, request);
      expect(result.outcome).toBe('forked');
      if (result.outcome !== 'forked') return;
      expect(result.fork.title).toBe('分支• 原会话');
      expect((await fork.fork(scope, owner, source, request)).outcome).toBe('replay');
      const nested = await fork.fork(scope, owner, result.fork.id, {});
      if (nested.outcome === 'refused') throw new Error(nested.message);
      expect(nested.fork.title).toBe('分支• 原会话');
      const url = `/api/v1/sessions/${result.fork.id}/fork-origin`;
      const first = await stack.app.inject({ method: 'GET', url });
      expect(first.statusCode).toBe(200);
      expect(first.json().messages).toHaveLength(40);
      expect(first.json()).toMatchObject({
        before: 45,
        hasMore: true,
        policyRevision: result.fork.policyRevision
      });
      expect(first.json().messages[0]).toMatchObject({ index: 45, text: '消息 45' });
      const second = await stack.app.inject({ method: 'GET', url: `${url}?before=45&limit=40` });
      expect(second.json().messages).toHaveLength(40);
      expect(second.json().before).toBe(5);
      const last = await stack.app.inject({ method: 'GET', url: `${url}?before=5&limit=40` });
      expect(last.json()).toMatchObject({ before: 0, hasMore: false });
      expect(last.json().messages).toHaveLength(5);
      expect((await stack.app.inject({ method: 'GET', url: `${url}?before=-1` })).statusCode).toBe(
        400
      );
      expect((await stack.app.inject({ method: 'GET', url: `${url}?limit=201` })).statusCode).toBe(
        400
      );
    } finally {
      await stack.app.close();
    }
  });

  it('branches: lineage lists forks; adoption is idempotent and role-gated (G3)', async () => {
    const stack = await makeApp();
    const { app } = stack;
    const sessionId = await startSession(stack);
    // A viewer can read lineage but never adopt (resource.bind is owner/editor).
    await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/members`,
      payload: { principalType: 'human', principalId: 'u2', role: 'viewer' }
    });

    const unknown = await app.inject({ method: 'GET', url: '/api/v1/sessions/nope/branches' });
    expect(unknown.statusCode).toBe(404);

    const empty = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${sessionId}/branches`
    });
    expect(empty.statusCode).toBe(200);
    expect(empty.json().branches).toEqual([]);

    const credential = await stack.service.createDraft(TENANT, owner);
    const forked = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/fork`,
      payload: { creationToken: credential.submissionToken, title: 'branch-1' }
    });
    const forkSessionId = forked.json().forkSessionId as string;

    const lineage = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${sessionId}/branches`
    });
    expect(lineage.statusCode).toBe(200);
    const branches = lineage.json().branches as {
      sessionId: string;
      title: string;
      lifecycle: string;
      throughSeq: number;
    }[];
    expect(branches).toHaveLength(1);
    expect(branches[0]!.sessionId).toBe(forkSessionId);
    expect(branches[0]!.title).toBe('分支• branch-1');
    expect(branches[0]!.lifecycle).toBe('open');
    expect(branches[0]!.throughSeq).toBeGreaterThanOrEqual(0);

    const byViewer = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/branch-adoption`,
      headers: { 'x-test-user': 'u2' },
      payload: { forkSessionId }
    });
    expect(byViewer.statusCode).toBe(403);
    expect(byViewer.json().error.code).toBe('permission_denied');

    const missing = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/branch-adoption`,
      payload: { forkSessionId: 'nope' }
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('fork_not_found');

    const adopted = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/branch-adoption`,
      payload: { forkSessionId, note: 'take it' }
    });
    expect(adopted.statusCode).toBe(200);
    expect(adopted.json().outcome).toBe('adopted');

    // Repeated request replays the stored fact: still exactly ONE event, and
    // the replayed payload is the first decision's (its note included).
    const replay = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/branch-adoption`,
      payload: { forkSessionId }
    });
    expect(replay.statusCode).toBe(200);
    const events = await stack.store.listEvents({ tenantId: TENANT }, sessionId, {
      afterSeq: -1,
      limit: 100
    });
    const adoptedEvents = events.events.filter((event) => event.type === 'branch.adopted');
    expect(adoptedEvents).toHaveLength(1);
    const payload = adoptedEvents[0]!.payload as {
      forkSessionId: string;
      forkTitle: string;
      boundaryThroughSeq: number;
      adoptedBy: string;
      note?: string;
      summary: string;
    };
    expect(payload.forkSessionId).toBe(forkSessionId);
    expect(payload.forkTitle).toBe('分支• branch-1');
    expect(payload.adoptedBy).toBe('human:u1');
    expect(payload.note).toBe('take it');
    expect(payload.summary).toContain('分支已采纳');

    // A fork of a DIFFERENT source is lineage elsewhere, not adoptable here.
    const otherSessionId = await startSession(stack);
    const otherCredential = await stack.service.createDraft(TENANT, owner);
    const otherFork = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${otherSessionId}/fork`,
      payload: { creationToken: otherCredential.submissionToken }
    });
    const foreign = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/branch-adoption`,
      payload: { forkSessionId: otherFork.json().forkSessionId as string }
    });
    expect(foreign.statusCode).toBe(400);
    expect(foreign.json().error.code).toBe('not_a_fork_of_this_session');
    await app.close();
  });

  it('batch answer route validates and saves the whole card, and replays safely', async () => {
    const stack = await makeApp();
    const sessionId = await startSession(stack);
    for (const questionId of ['q1', 'q2'])
      await stack.store.createQuestion(scope, sessionId, {
        questionId,
        question: questionId,
        options: ['yes', 'no'],
        blocking: 'run',
        askedByRun: 'source',
        sourceInputSeq: 1,
        waitingDelegationIds: [],
        now: new Date()
      });
    const url = `/api/v1/genui/sessions/${sessionId}/questions/answers`;
    expect(
      (await stack.app.inject({ method: 'POST', url, payload: { answers: [] } })).statusCode
    ).toBe(400);
    const payload = {
      answers: [
        { questionId: 'q1', answer: 'yes' },
        { questionId: 'q2', answer: 'no' }
      ]
    };
    expect(
      (await stack.app.inject({ method: 'POST', url, payload, headers: { 'x-test-user': 'anon' } }))
        .statusCode
    ).toBe(401);
    expect((await stack.app.inject({ method: 'POST', url, payload })).statusCode).toBe(200);
    expect((await stack.app.inject({ method: 'POST', url, payload })).json().outcome).toBe(
      'replay'
    );
    expect((await stack.store.listQuestions(scope, sessionId)).map((q) => q.answer)).toEqual([
      'yes',
      'no'
    ]);
    await stack.app.close();
  });

  it('questions: empty list for a real session, 404 unknown session/question', async () => {
    const stack = await makeApp();
    const { app } = stack;
    const sessionId = await startSession(stack);
    const list = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${sessionId}/questions`
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().questions).toEqual([]);

    const unknown = await app.inject({ method: 'GET', url: '/api/v1/sessions/nope/questions' });
    expect(unknown.statusCode).toBe(404);

    const answer = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/questions/q-nope/answers`,
      payload: { answer: 'yes' }
    });
    expect(answer.statusCode).toBe(404);
    await app.close();
  });

  it('unauthenticated requests get 401', async () => {
    const stack = await makeApp();
    const { app } = stack;
    const sessionId = await startSession(stack);
    const denied = await app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${sessionId}/members`,
      headers: { 'x-test-user': 'anon' }
    });
    expect(denied.statusCode).toBe(401);
    expect(denied.json().error.code).toBe('AUTHENTICATION_REQUIRED');
    await app.close();
  });

  it('pending-abandon: the terminal response carries the SETTLED row and its unknown-outcome code', async () => {
    const stack = await makeApp();
    const { app, store } = stack;
    const sessionId = await startSession(stack);
    const session = await store.getSession({ tenantId: TENANT }, sessionId);
    // A remote row that never got a target fact: pending + a remote scope.
    await store.createDelegation({ tenantId: TENANT }, sessionId, {
      delegationId: 'd-remote',
      parentRunId: session!.mainRunId!,
      kind: 'task',
      taskPrompt: 'summarize the edge report',
      resultSchema: { type: 'string' },
      context: { taskPrompt: 'summarize the edge report', inputs: {} },
      recoveryCapability: null,
      depth: 1,
      resourceKeys: [],
      waitFor: [],
      createdByType: 'human',
      createdById: owner.id,
      authorityCeiling: null,
      executionScope: 'cloud:tenant-b',
      now: new Date()
    });

    const abandoned = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/delegations/d-remote/abandon`
    });
    expect(abandoned.statusCode).toBe(200);
    const body = abandoned.json();
    expect(body.abandoned).toBe(true);
    // (a) the code is verbatim; (b) the message states the residual risk.
    expect(body.delegation).toMatchObject({
      id: 'd-remote',
      state: 'canceled',
      executionScope: 'cloud:tenant-b',
      failure: {
        code: 'remote_outcome_unknown',
        message: '本端已停止等待；目标可能已执行，其结果不会自动回收。'
      }
    });

    // A row the guard refuses answers 409 and echoes NO settled facts.
    const local = await store.createDelegation({ tenantId: TENANT }, sessionId, {
      delegationId: 'd-local',
      parentRunId: session!.mainRunId!,
      kind: 'task',
      taskPrompt: 'local work',
      resultSchema: { type: 'string' },
      context: { taskPrompt: 'local work', inputs: {} },
      recoveryCapability: null,
      depth: 1,
      resourceKeys: [],
      waitFor: [],
      createdByType: 'human',
      createdById: owner.id,
      authorityCeiling: null,
      now: new Date()
    });
    expect(local.outcome).toBe('created');
    const refused = await app.inject({
      method: 'POST',
      url: `/api/v1/sessions/${sessionId}/delegations/d-local/abandon`
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({ abandoned: false, delegation: null });
    await app.close();
  });
});
