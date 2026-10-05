/** Prepared for US14; the same lifecycle drives the memory and real PG twins. */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createPool, migrate } from '@keeco/storage';
import {
  createMemorySessionCore,
  InMemorySessionStore,
  InMemorySessionAdmission,
  PgSessionStore,
  PgSessionAdmission,
  SessionDelegation,
  SessionDelegationPump,
  SessionService,
  type SessionActorRef,
  type SessionExecutionPort
} from '@keeco/session';

const scope = { tenantId: 'tenant', workspaceId: 'workspace' };
const owner: SessionActorRef = { type: 'human', id: 'owner', authorityCeiling: scope };
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function fixture(pg: boolean, principal = 'owner', runRole: 'root' | 'child' = 'root') {
  let clock = new Date('2026-10-01T00:00:00Z');
  const now = () => clock;
  const core = createMemorySessionCore();
  let pool: Pool | null = null;
  if (pg) {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database) throw new Error('test database required');
    const schema = `question_lifecycle_${randomBytes(8).toString('hex')}`;
    pool = createPool({ ...config.database, schema }, () => {});
    const database = pool;
    cleanup.push(async () => {
      try {
        await database.query(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await database.end();
      }
    });
    await migrate(pool, 'migrations', schema);
  }
  const store = pool ? new PgSessionStore(pool) : new InMemorySessionStore(core);
  const admission = pool ? new PgSessionAdmission(pool) : new InMemorySessionAdmission(core);
  const sessionId = newEntityId();
  const sourceRunId = newEntityId();
  const statuses = new Map<string, string>();
  await store.createSession({
    sessionId,
    ...scope,
    ownerType: 'human',
    ownerId: owner.id,
    title: '',
    now: now()
  });
  if (principal !== owner.id)
    await store.addMembership({
      sessionId,
      tenantId: scope.tenantId,
      principalType: 'human',
      principalId: principal,
      role: 'editor',
      historyGrant: true,
      now: now()
    });
  async function ledgerRun(runId: string, status: string, principalId: string) {
    statuses.set(runId, status);
    if (pool)
      await pool.query(
        `INSERT INTO agent_runs (id, tenant_id, workspace_id, authority, idempotency_key, idempotency_digest,
        status, input, budget, usage, lease_generation, barrier, driver_state, created_at, updated_at)
       VALUES ($1,$2,$3,'test',$1,$1,$4,$5::jsonb,'{}','{}',1,'null','null',now(),now())`,
        [
          runId,
          scope.tenantId,
          scope.workspaceId,
          status,
          JSON.stringify({ principal: { subject: { kind: 'user', id: principalId } } })
        ]
      );
  }
  async function setStatus(runId: string, status: string) {
    statuses.set(runId, status);
    if (pool) await pool.query('UPDATE agent_runs SET status=$2 WHERE id=$1', [runId, status]);
    else core.runs.observe(runId, status);
  }
  await ledgerRun(sourceRunId, 'running', principal);
  await store.bindRun(
    scope,
    {
      sessionId,
      runId: sourceRunId,
      runRole,
      ...(runRole === 'child' ? { parentRunId: newEntityId() } : {}),
      stopEpoch: 0
    },
    now()
  );
  await setStatus(sourceRunId, 'running');
  if (runRole === 'root') await store.setMainRun(scope, sessionId, sourceRunId);
  const submitted: Parameters<SessionExecutionPort['submitRun']>[0][] = [];
  const execution: SessionExecutionPort = {
    preflight: async () => ({ ok: true }),
    submitRun: async (input) => {
      submitted.push(input);
      const runId = newEntityId();
      await ledgerRun(
        runId,
        'pending',
        (input.actor.authorityCeiling as { onBehalfOf?: { userId?: string } })?.onBehalfOf
          ?.userId ?? input.actor.id
      );
      return { outcome: 'created', runId };
    },
    cancelRun: async (_tenant, runId) => {
      await setStatus(runId, 'canceled');
      return true;
    },
    runStatus: async (_tenant, runId) =>
      statuses.has(runId)
        ? { status: statuses.get(runId)!, sessionId, sourceInputSeq: 1, principalId: principal }
        : null
  };
  const sessions = new SessionService({ store, admission, execution, now });
  const questions = () =>
    new SessionDelegation({ store, delegations: store, sessions, execution, now });
  const asker = { ...owner, id: principal };
  await questions().ask(scope, asker, sessionId, {
    questionId: 'q',
    question: '包含附录吗？',
    options: ['包含', '不包含'],
    askedByRun: sourceRunId,
    blocking: 'run'
  });
  async function send(text: string) {
    const credential = await sessions.createDraft(scope.tenantId, owner);
    return sessions.submit(scope, owner, {
      submissionToken: credential.submissionToken,
      sessionId,
      kind: 'advance',
      text
    });
  }
  return {
    pool,
    store,
    admission,
    sessions,
    questions,
    sourceRunId,
    sessionId,
    submitted,
    send,
    setStatus,
    now,
    advanceClock: () => {
      clock = new Date(clock.getTime() + 31_000);
    }
  };
}

for (const pg of [false, true]) {
  const suite = pg && !existsSync('.local/test-database.yaml') ? describe.skip : describe;
  suite(`durable question lifecycle (${pg ? 'PostgreSQL' : 'memory'})`, () => {
    it('reserves answer recovery before its input exists and gives the recovered answer priority over ordinary queued messages', async () => {
      const h = await fixture(pg);
      await h.setStatus(h.sourceRunId, 'succeeded');
      expect(await h.send('ordinary before answer')).toMatchObject({
        ok: true,
        disposition: 'queued'
      });
      expect(
        await h.store.answerQuestion(scope, h.sessionId, 'q', '包含', owner, h.now(), true)
      ).toBe('answered');
      expect(
        await h.admission.claimNextQueued(scope, h.sessionId, 'next', 'recovery', h.now())
      ).toBeNull();
      expect(await h.send('ordinary during answer recovery')).toMatchObject({
        ok: true,
        disposition: 'queued'
      });
      const answer = await h.admission.accept({
        ...scope,
        sessionId: h.sessionId,
        actor: {
          type: 'service',
          id: 'delegation',
          authorityCeiling: {
            ...scope,
            continuationRunId: h.sourceRunId,
            onBehalfOf: { userId: 'owner' }
          }
        },
        submissionToken: `answer:${h.sessionId}:q`,
        payloadDigest: 'recovered-answer',
        kind: 'queue',
        content: { questionId: 'q', text: '包含' },
        now: h.now()
      });
      if (answer.outcome !== 'accepted') throw new Error('answer input missing');
      await h.store.setFollowUpInput(scope, h.sessionId, 'q', answer.inputId);
      await h.store.markQuestionEffects(scope, h.sessionId, 'q', true, null);
      expect(
        (await h.admission.claimNextQueued(scope, h.sessionId, 'next', 'recovery', h.now()))?.input
          .id
      ).toBe(answer.inputId);
    });

    it('yields the completed Run, queues ordinary input, then admits one bound answer after reconstruction', async () => {
      const h = await fixture(pg);
      await h.setStatus(h.sourceRunId, 'succeeded');
      const accepted = await h.send('再补充一份说明');
      expect(accepted).toMatchObject({ ok: true, disposition: 'queued' });
      expect(
        await h.admission.claimNextQueued(scope, h.sessionId, 'claim', 'request', h.now())
      ).toBeNull();
      expect(h.submitted).toHaveLength(0);
      const first = await h.questions().answer(scope, owner, h.sessionId, 'q', { answer: '包含' });
      expect(first).toMatchObject({
        outcome: 'answered',
        question: { answer: '包含', answerEffectsPending: false }
      });
      expect(h.submitted).toHaveLength(1);
      const replay = await h
        .questions()
        .answer(scope, owner, h.sessionId, 'q', { answer: '包含', followUp: false });
      expect(replay).toMatchObject({ outcome: 'replay', question: { followUpRequested: true } });
      expect(h.submitted).toHaveLength(1);
      expect(
        await h.questions().answer(scope, owner, h.sessionId, 'q', { answer: '不包含' })
      ).toMatchObject({ outcome: 'answer_conflict' });
      expect(
        (await h.store.listEvents(scope, h.sessionId, { afterSeq: -1 })).events.filter(
          (event) => event.type === 'question.answered'
        )
      ).toHaveLength(1);
    });

    it('a reviewer answer continues under the ORIGINAL task authorization, provenance preserved (P1-03)', async () => {
      const h = await fixture(pg);
      await h.setStatus(h.sourceRunId, 'succeeded');
      await h.store.addMembership({
        sessionId: h.sessionId,
        tenantId: scope.tenantId,
        principalType: 'human',
        principalId: 'reviewer',
        role: 'reviewer',
        historyGrant: true,
        now: h.now()
      });
      const reviewer: SessionActorRef = { type: 'human', id: 'reviewer', authorityCeiling: scope };
      const answered = await h
        .questions()
        .answer(scope, reviewer, h.sessionId, 'q', { answer: '包含' });
      expect(answered).toMatchObject({ outcome: 'answered' });
      // The follow-up actually continued — the old path left it retrying a
      // permission_denied forever because the reviewer holds no input.submit.
      expect(h.submitted).toHaveLength(1);
      // It runs as the ORIGINAL task's authority (the asking run's sealed
      // principal), never as the reviewer.
      const actor = h.submitted[0]!.actor;
      expect(actor.type).toBe('service');
      expect(
        (actor.authorityCeiling as { onBehalfOf?: { userId?: string } }).onBehalfOf?.userId
      ).toBe('owner');
      const question = await h.store.getQuestion(scope, h.sessionId, 'q');
      expect(question).toMatchObject({
        answerEffectsPending: false,
        followUpRequested: true,
        followUpInputId: expect.any(String),
        answeredById: 'reviewer'
      });
      // The answerer's provenance rides the follow-up content itself.
      const followUp = await h.admission.getInput(scope, h.sessionId, question!.followUpInputId!);
      expect((followUp?.content as { answeredBy?: { id?: string } }).answeredBy).toEqual({
        type: 'human',
        id: 'reviewer'
      });
      // And the answer event still names the reviewer as the answerer.
      const events = (await h.store.listEvents(scope, h.sessionId, { afterSeq: -1 })).events;
      expect(events.find((event) => event.type === 'question.answered')?.actor).toMatchObject({
        type: 'human',
        id: 'reviewer'
      });
    });

    it('stops the continuation honestly when the original task authority is gone (P1-03)', async () => {
      const h = await fixture(pg, 'editor');
      await h.setStatus(h.sourceRunId, 'succeeded');
      // The asking run's principal leaves the session: its sealed authority
      // can no longer be revalidated, so the continuation must TERMINATE
      // with evidence instead of retrying the same refusal forever.
      await h.store.removeMembership(scope, h.sessionId, 'human', 'editor', h.now());
      const answered = await h
        .questions()
        .answer(scope, owner, h.sessionId, 'q', { answer: '包含' });
      expect(answered).toMatchObject({ outcome: 'answered' });
      expect(h.submitted).toHaveLength(0);
      expect(await h.store.getQuestion(scope, h.sessionId, 'q')).toMatchObject({
        answerEffectsPending: false,
        followUpInputId: null
      });
      const events = (await h.store.listEvents(scope, h.sessionId, { afterSeq: -1 })).events;
      const refusal = events.find((event) => event.type === 'question.follow_up_refused');
      expect(refusal?.payload).toMatchObject({
        questionId: 'q',
        reason: 'continuation_authorization_unavailable'
      });
      // The deterministic eventId keeps recovery idempotent — no duplicate
      // refusals, no resurrection.
      await h.questions().recoverQuestionAnswers(10);
      expect(h.submitted).toHaveLength(0);
      const again = (await h.store.listEvents(scope, h.sessionId, { afterSeq: -1 })).events.filter(
        (event) => event.type === 'question.follow_up_refused'
      );
      expect(again).toHaveLength(1);
    });

    it('recovers a committed first answer without asking the human to repeat it, including a lost input binding write', async () => {
      const h = await fixture(pg);
      await h.setStatus(h.sourceRunId, 'succeeded');
      // Crash immediately after the answer transaction, before any event or follow-up.
      await h.store.answerQuestion(scope, h.sessionId, 'q', '包含', owner, h.now(), true);
      const writeBinding = h.store.setFollowUpInput.bind(h.store);
      let fail = true;
      h.store.setFollowUpInput = async (...args) => {
        if (fail) {
          fail = false;
          throw new Error('lost binding write');
        }
        await writeBinding(...args);
      };
      const errors: unknown[] = [];
      const pump = () =>
        new SessionDelegationPump({
          store: h.store,
          delegations: h.questions(),
          workspaceId: scope.workspaceId,
          onError: (_session, error) => errors.push(error)
        });
      await pump().pump();
      expect(errors).toHaveLength(1);
      expect(h.submitted).toHaveLength(1);
      h.advanceClock();
      await pump().pump();
      await pump().pump();
      expect(h.submitted).toHaveLength(1);
      expect(await h.store.getQuestion(scope, h.sessionId, 'q')).toMatchObject({
        answerEffectsPending: false,
        followUpRequested: true,
        followUpInputId: expect.any(String),
        answeredById: owner.id
      });
    });

    it('binds no-follow-up with the first answer; a later replay cannot schedule work', async () => {
      const h = await fixture(pg);
      await h.setStatus(h.sourceRunId, 'succeeded');
      await h.store.answerQuestion(scope, h.sessionId, 'q', '包含', owner, h.now(), false);
      await h.questions().recoverQuestionAnswers(10);
      await h
        .questions()
        .answer(scope, owner, h.sessionId, 'q', { answer: '包含', followUp: true });
      expect(h.submitted).toHaveLength(0);
      expect(await h.store.getQuestion(scope, h.sessionId, 'q')).toMatchObject({
        followUpRequested: false,
        answerEffectsPending: false
      });
    });

    it('stop and continue do not resurrect an unanswered question from an old epoch', async () => {
      const h = await fixture(pg);
      await h.setStatus(h.sourceRunId, 'succeeded');
      expect(
        await h.sessions.control(scope, owner, h.sessionId, {
          action: 'stop',
          controlToken: 'stop'
        })
      ).toMatchObject({ ok: true });
      expect(await h.send('等我继续')).toMatchObject({ ok: true, disposition: 'queued' });
      await h.sessions.control(scope, owner, h.sessionId, {
        action: 'continue',
        controlToken: 'continue'
      });
      expect(h.submitted).toHaveLength(1);
      expect(await h.store.getQuestion(scope, h.sessionId, 'q')).toMatchObject({
        status: 'asked',
        answer: null
      });
    });

    it.each(['failed', 'canceled'])('a %s source cannot block new work', async (status) => {
      const h = await fixture(pg);
      await h.setStatus(h.sourceRunId, status);
      expect(await h.send('新的任务')).toMatchObject({ ok: true, disposition: 'scheduled' });
      expect(h.submitted).toHaveLength(1);
    });

    it('a revoked question source cannot hold the owner session', async () => {
      const h = await fixture(pg, 'editor');
      await h.setStatus(h.sourceRunId, 'succeeded');
      await h.store.removeMembership(scope, h.sessionId, 'human', 'editor', h.now());
      expect(
        await h.store.answerQuestion(
          scope,
          h.sessionId,
          'q',
          '包含',
          { type: 'human', id: 'editor' },
          h.now(),
          true
        )
      ).toBe('permission_denied');
      expect(await h.store.getQuestion(scope, h.sessionId, 'q')).toMatchObject({
        status: 'asked',
        answer: null
      });
      expect(await h.send('继续我的任务')).toMatchObject({ ok: true, disposition: 'scheduled' });
      expect(h.submitted).toHaveLength(1);
    });

    it('a child question holds no mainline slot', async () => {
      const h = await fixture(pg, 'owner', 'child');
      expect(await h.send('主线可以继续')).toMatchObject({ ok: true, disposition: 'scheduled' });
      expect(h.submitted).toHaveLength(1);
      expect(await h.store.getQuestion({ tenantId: 'other' }, h.sessionId, 'q')).toBeNull();
    });
  });
}
