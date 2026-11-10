/** E1/E5/E9/E10 store-parity regressions. Written for unified verification; not run. */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SessionDelegation, type CreateDelegationInput } from '@keeco/session';
import { fixture, owner, scope } from './helpers/session-question-fixture.js';

type Harness = Awaited<ReturnType<typeof fixture>>;
const delegationInput = (
  h: Harness,
  id: string,
  waitFor: string[] = []
): CreateDelegationInput => ({
  delegationId: id,
  parentRunId: h.sourceRunId,
  kind: 'task',
  taskPrompt: id,
  resultSchema: { type: 'string' },
  context: { taskPrompt: id, inputs: {} },
  recoveryCapability: null,
  depth: 1,
  resourceKeys: [],
  waitFor,
  createdByType: 'human',
  createdById: owner.id,
  authorityCeiling: scope,
  now: h.now()
});
async function commitAnswer(h: Harness) {
  await h.setStatus(h.sourceRunId, 'succeeded');
  expect(await h.store.answerQuestion(scope, h.sessionId, 'q', '包含', owner, h.now(), true)).toBe(
    'answered'
  );
}
async function refusalReasons(h: Harness) {
  return (await h.store.listEvents(scope, h.sessionId, { afterSeq: -1 })).events
    .filter((event) => event.type === 'question.follow_up_refused')
    .map((event) => (event.payload as { reason: string }).reason);
}
for (const pg of [false, true]) {
  const suite = pg && !existsSync('.local/test-database.yaml') ? describe.skip : describe;
  suite(`E regressions (${pg ? 'PostgreSQL' : 'memory'})`, () => {
    it('expires answer recovery at answeredAt + five minutes, records one refusal and releases the queue', async () => {
      const h = await fixture(pg);
      await commitAnswer(h);
      h.advanceClock(300_000);
      await h.questions().recoverQuestionAnswers(10);
      await h.questions().recoverQuestionAnswers(10);
      expect(await refusalReasons(h)).toEqual(['follow_up_deadline']);
      expect(await h.store.getQuestion(scope, h.sessionId, 'q')).toMatchObject({
        answerEffectsPending: false,
        followUpInputId: null
      });
      expect(h.submitted).toHaveLength(0);
      expect(await h.send('new work')).toMatchObject({ ok: true, disposition: 'scheduled' });
    });

    it('does not expire a committed answer just before its deadline', async () => {
      const h = await fixture(pg);
      await commitAnswer(h);
      h.advanceClock(299_999);
      await h.questions().recoverQuestionAnswers(10);
      expect(await refusalReasons(h)).toEqual([]);
      expect(h.submitted).toHaveLength(1);
      expect(await h.store.getQuestion(scope, h.sessionId, 'q')).toMatchObject({
        answerEffectsPending: false,
        followUpInputId: expect.any(String)
      });
    });

    it('makes a missing continuation service terminal instead of retrying forever', async () => {
      const h = await fixture(pg);
      await commitAnswer(h);
      h.execution.preflight = async () => ({ ok: false, reason: 'missing_service' });
      await h.questions().recoverQuestionAnswers(10);
      h.advanceClock();
      await h.questions().recoverQuestionAnswers(10);
      expect(await refusalReasons(h)).toEqual(['continuation_authorization_unavailable']);
      expect(h.submitted).toHaveLength(0);
      expect(await h.store.getQuestion(scope, h.sessionId, 'q')).toMatchObject({
        answerEffectsPending: false
      });
    });

    it('retries transient model admission failure until the same five-minute deadline', async () => {
      const h = await fixture(pg);
      await commitAnswer(h);
      let attempts = 0;
      h.execution.preflight = async () => {
        attempts += 1;
        return { ok: false, reason: 'model_unavailable' };
      };
      await h.questions().recoverQuestionAnswers(10);
      expect(await h.store.getQuestion(scope, h.sessionId, 'q')).toMatchObject({
        answerEffectsPending: true
      });
      expect(await refusalReasons(h)).toEqual([]);
      h.advanceClock(30_000);
      await h.questions().recoverQuestionAnswers(10);
      expect(attempts).toBe(2);
      h.advanceClock(270_000);
      await h.questions().recoverQuestionAnswers(10);
      expect(attempts).toBe(2);
      expect(await refusalReasons(h)).toEqual(['follow_up_deadline']);
    });

    it.each(['abandon', 'deadline', 'stop'] as const)(
      'fences %s against a recovery already waiting in preflight',
      async (closing) => {
        const h = await fixture(pg);
        await commitAnswer(h);
        let enter!: () => void, release!: () => void;
        const entered = new Promise<void>((resolve) => {
          enter = resolve;
        });
        const blocked = new Promise<void>((resolve) => {
          release = resolve;
        });
        h.execution.preflight = async () => {
          enter();
          await blocked;
          return { ok: true };
        };
        const recovery = h.questions().recoverQuestionAnswers(10, (_sessionId, error) => {
          throw error;
        });
        await entered;
        if (closing === 'abandon')
          expect(await h.questions().abandonFollowUp(scope, owner, h.sessionId, 'q')).toBe(true);
        else if (closing === 'deadline') h.advanceClock(300_000);
        else
          expect(
            await h.sessions.control(scope, owner, h.sessionId, {
              action: 'stop',
              controlToken: 'racing-stop'
            })
          ).toMatchObject({ ok: true });
        release();
        await recovery;
        expect(h.submitted).toHaveLength(0);
        expect(await h.admission.listInputs(scope, h.sessionId)).toEqual([]);
        expect(await h.store.getQuestion(scope, h.sessionId, 'q')).toMatchObject({
          followUpRequested: false,
          answerEffectsPending: false,
          followUpInputId: null
        });
        if (closing !== 'stop')
          expect(await refusalReasons(h)).toEqual([
            closing === 'abandon' ? 'user_abandoned' : 'follow_up_deadline'
          ]);
      }
    );

    it('does not report abandonment once the input transaction won, even before execution returns', async () => {
      const h = await fixture(pg);
      await commitAnswer(h);
      let enter!: () => void, release!: () => void;
      const entered = new Promise<void>((resolve) => {
        enter = resolve;
      });
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      const submit = h.execution.submitRun.bind(h.execution);
      h.execution.submitRun = async (input) => {
        enter();
        await blocked;
        return submit(input);
      };
      const recovery = h.questions().recoverQuestionAnswers(10, (_sessionId, error) => {
        throw error;
      });
      await entered;
      expect(await h.store.getQuestion(scope, h.sessionId, 'q')).toMatchObject({
        followUpInputId: expect.any(String)
      });
      expect(await h.questions().abandonFollowUp(scope, owner, h.sessionId, 'q')).toBe(false);
      release();
      await recovery;
      expect(h.submitted).toHaveLength(1);
      expect(await refusalReasons(h)).toEqual([]);
    });

    if (pg)
      it('rolls back the refusal fence when its durable event cannot be written', async () => {
        const h = await fixture(true);
        await commitAnswer(h);
        await h.pool!
          .query(`CREATE FUNCTION reject_follow_up_refusal() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.type='question.follow_up_refused' THEN RAISE EXCEPTION 'refusal event unavailable'; END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER reject_follow_up_refusal BEFORE INSERT ON session_events
        FOR EACH ROW EXECUTE FUNCTION reject_follow_up_refusal()`);
        await expect(h.questions().abandonFollowUp(scope, owner, h.sessionId, 'q')).rejects.toThrow(
          'refusal event unavailable'
        );
        expect(await h.store.getQuestion(scope, h.sessionId, 'q')).toMatchObject({
          followUpRequested: true,
          answerEffectsPending: true,
          followUpInputId: null
        });
        expect(await refusalReasons(h)).toEqual([]);
        await h.pool!.query('DROP TRIGGER reject_follow_up_refusal ON session_events');
        expect(await h.questions().abandonFollowUp(scope, owner, h.sessionId, 'q')).toBe(true);
        expect(await refusalReasons(h)).toEqual(['user_abandoned']);
      });

    it('lets the owner abandon a pending answer without a later pump resurrecting it', async () => {
      const h = await fixture(pg);
      await commitAnswer(h);
      expect(
        await h.questions().abandonFollowUp(scope, { ...owner, id: 'stranger' }, h.sessionId, 'q')
      ).toBe(false);
      expect(await h.questions().abandonFollowUp(scope, owner, h.sessionId, 'q')).toBe(true);
      h.advanceClock();
      await h.questions().recoverQuestionAnswers(10);
      expect(await refusalReasons(h)).toEqual(['user_abandoned']);
      expect(h.submitted).toHaveLength(0);
      expect(await h.send('new work')).toMatchObject({ ok: true, disposition: 'scheduled' });
    });

    it('stop clears a committed pending answer and continue cannot replay its effects', async () => {
      const h = await fixture(pg);
      await commitAnswer(h);
      expect(
        await h.sessions.control(scope, owner, h.sessionId, {
          action: 'stop',
          controlToken: 'stop-answer'
        })
      ).toMatchObject({ ok: true });
      expect(await h.store.getQuestion(scope, h.sessionId, 'q')).toMatchObject({
        answerEffectsPending: false,
        followUpRequested: false
      });
      await h.sessions.control(scope, owner, h.sessionId, {
        action: 'continue',
        controlToken: 'continue-answer'
      });
      h.advanceClock();
      await h.questions().recoverQuestionAnswers(10);
      expect(h.submitted).toHaveLength(0);
    });

    it('rejects reviewer free text in both the service and the atomic store write', async () => {
      const h = await fixture(pg);
      await h.store.addMembership({
        sessionId: h.sessionId,
        tenantId: scope.tenantId,
        principalType: 'human',
        principalId: 'reviewer',
        role: 'reviewer',
        historyGrant: true,
        now: h.now()
      });
      const reviewer = { ...owner, id: 'reviewer' };
      await h.questions().ask(scope, owner, h.sessionId, {
        questionId: 'free',
        question: 'describe',
        blocking: 'none',
        askedByRun: h.sourceRunId
      });
      expect(
        await h
          .questions()
          .answer(scope, reviewer, h.sessionId, 'free', { answer: 'run an unrelated task' })
      ).toMatchObject({ outcome: 'invalid_answer' });
      expect(
        await h.store.answerQuestion(
          scope,
          h.sessionId,
          'free',
          'run an unrelated task',
          reviewer,
          h.now()
        )
      ).toBe('permission_denied');
      expect(
        await h.store.answerQuestion(scope, h.sessionId, 'q', { text: '包含' }, reviewer, h.now())
      ).toBe('permission_denied');
      expect(await h.store.getQuestion(scope, h.sessionId, 'free')).toMatchObject({
        status: 'asked',
        answer: null
      });
      expect(
        await h.store.answerQuestion(scope, h.sessionId, 'q', '包含', reviewer, h.now(), false)
      ).toBe('answered');
    });

    it('never overwrites a child binding or resurrects a terminal delegation', async () => {
      const h = await fixture(pg);
      await h.store.createDelegation(scope, h.sessionId, delegationInput(h, 'bound'));
      const child = newEntityId();
      await h.ledgerRun(child, 'running', owner.id);
      expect(await h.store.attachChildRun(scope, h.sessionId, 'bound', child, h.now())).toBe(
        'attached'
      );
      expect(
        await h.store.attachChildRun(scope, h.sessionId, 'bound', newEntityId(), h.now())
      ).toBe('not_found');
      expect(await h.store.getDelegation(scope, h.sessionId, 'bound')).toMatchObject({
        childRunId: child
      });
      await h.store.settleDelegation(
        scope,
        h.sessionId,
        'bound',
        { status: 'canceled', failure: { code: 'test', message: 'stopped' } },
        h.now()
      );
      expect(
        await h.store.setDelegationState(scope, h.sessionId, 'bound', 'pending', h.now())
      ).toMatchObject({ state: 'canceled' });
      expect(
        await h.store.attachChildRun(scope, h.sessionId, 'bound', newEntityId(), h.now())
      ).toBe('not_found');
      expect(await h.store.attachChildRun(scope, h.sessionId, 'bound', child, h.now())).toBe(
        'already'
      );
      await h.store.createDelegation(scope, h.sessionId, delegationInput(h, 'unbound'));
      await h.store.settleDelegation(
        scope,
        h.sessionId,
        'unbound',
        { status: 'canceled', failure: { code: 'test', message: 'stopped' } },
        h.now()
      );
      expect(await h.store.attachChildRun(scope, h.sessionId, 'unbound', child, h.now())).toBe(
        'not_found'
      );
    });

    it('rejects missing prerequisites and cycles already present in imported delegation graphs', async () => {
      const h = await fixture(pg);
      const delegate = (id: string, waitFor: string[]) =>
        h.questions().delegate(scope, owner, h.sessionId, {
          delegationId: id,
          parentRunId: h.sourceRunId,
          taskPrompt: id,
          resultSchema: { type: 'string' },
          waitFor
        });
      expect(await delegate('missing', ['unknown'])).toMatchObject({
        outcome: 'refused',
        code: 'invalid_request'
      });
      expect(await delegate('self', ['self'])).toMatchObject({
        outcome: 'refused',
        code: 'invalid_request'
      });
      await h.store.createDelegation(scope, h.sessionId, delegationInput(h, 'a', ['b']));
      await h.store.createDelegation(scope, h.sessionId, delegationInput(h, 'b', ['a']));
      expect(await delegate('dependent', ['a'])).toMatchObject({
        outcome: 'refused',
        code: 'invalid_request'
      });
      expect(await h.store.getDelegation(scope, h.sessionId, 'dependent')).toBeNull();
      expect(h.submitted).toHaveLength(0);
    });

    it.each(['awaiting_resolution', 'waiting_question'] as const)(
      'provides an explicit exit for %s delegations',
      async (state) => {
        const h = await fixture(pg);
        await h.store.createDelegation(scope, h.sessionId, delegationInput(h, 'abandon'));
        await h.store.setDelegationState(scope, h.sessionId, 'abandon', state, h.now());
        expect(await h.questions().abandonDelegation(scope, owner, h.sessionId, 'abandon')).toBe(
          true
        );
        expect(await h.store.getDelegation(scope, h.sessionId, 'abandon')).toMatchObject({
          state: 'canceled',
          failure: { code: 'user_abandoned' }
        });
        expect(await h.questions().abandonDelegation(scope, owner, h.sessionId, 'abandon')).toBe(
          false
        );
      }
    );

    it('releases an abandoned question only after its last live waiter is gone', async () => {
      const h = await fixture(pg);
      await h.store.createDelegation(scope, h.sessionId, delegationInput(h, 'a'));
      await h.store.createDelegation(scope, h.sessionId, delegationInput(h, 'b'));
      await h.questions().ask(scope, owner, h.sessionId, {
        questionId: 'shared',
        question: 'choose',
        blocking: 'run',
        askedByRun: h.sourceRunId,
        waitingDelegationIds: ['a', 'b']
      });
      expect(await h.questions().abandonDelegation(scope, owner, h.sessionId, 'a')).toBe(true);
      expect(await h.store.getQuestion(scope, h.sessionId, 'shared')).toMatchObject({
        status: 'asked',
        blocking: 'run'
      });
      expect(await h.questions().abandonDelegation(scope, owner, h.sessionId, 'b')).toBe(true);
      expect(await h.store.getQuestion(scope, h.sessionId, 'shared')).toMatchObject({
        status: 'asked',
        answer: null,
        blocking: 'none'
      });
    });

    it('run-scope stop recursively cancels descendants while leaving an unrelated child alive', async () => {
      const h = await fixture(pg);
      const child = newEntityId(),
        grandchild = newEntityId(),
        independent = newEntityId();
      for (const [runId, parentRunId] of [
        [child, h.sourceRunId],
        [grandchild, child],
        [independent, newEntityId()]
      ] as const) {
        await h.ledgerRun(runId, 'running', owner.id);
        await h.store.bindRun(
          scope,
          {
            sessionId: h.sessionId,
            runId,
            runRole: 'child',
            ...(parentRunId ? { parentRunId } : {}),
            stopEpoch: 0
          },
          h.now()
        );
        await h.setStatus(runId, 'running');
      }
      await h.store.setMainRun(scope, h.sessionId, h.sourceRunId);
      expect(
        await h.sessions.control(scope, owner, h.sessionId, {
          action: 'stop',
          scope: 'run',
          controlToken: 'stop-tree'
        })
      ).toMatchObject({ ok: true });
      for (const runId of [h.sourceRunId, child, grandchild])
        expect(await h.execution.runStatus!(scope.tenantId, runId)).toMatchObject({
          status: 'canceled'
        });
      expect(await h.execution.runStatus!(scope.tenantId, independent)).toMatchObject({
        status: 'running'
      });
    });

    it('serializes same-token creation and rejects token reuse with a different payload', async () => {
      const h = await fixture(pg);
      const draft = await h.admission.createDraft(scope.tenantId, owner.id, 60_000, h.now());
      const input = {
        ...scope,
        actor: owner,
        submissionToken: draft.submissionToken,
        payloadDigest: 'one',
        kind: 'advance' as const,
        content: 'one',
        now: h.now()
      };
      const results = await Promise.all([h.admission.accept(input), h.admission.accept(input)]);
      results.push(await h.admission.accept({ ...input, payloadDigest: 'two', content: 'two' }));
      expect(results.map((result) => result.outcome).sort()).toEqual([
        'accepted',
        'replay',
        'submission_conflict'
      ]);
      const accepted = results.find((result) => result.outcome === 'accepted');
      if (accepted?.outcome !== 'accepted') throw new Error('accept failed');
      expect(results.find((result) => result.outcome === 'replay')).toMatchObject({
        outcome: 'replay',
        sessionId: accepted.sessionId,
        inputId: accepted.inputId
      });
      expect(
        (await h.store.listEvents(scope, accepted.sessionId, { afterSeq: -1 })).events.filter(
          (event) => event.type === 'input.accepted'
        )
      ).toHaveLength(1);
    });

    it('chooses exactly one payload when different first submissions race on the same token', async () => {
      const h = await fixture(pg);
      const token = await h.admission.createDraft(scope.tenantId, owner.id, 60_000, h.now());
      const base = {
        ...scope,
        actor: owner,
        submissionToken: token.submissionToken,
        kind: 'advance' as const,
        now: h.now()
      };
      const results = await Promise.all(
        ['a', 'b'].map((text) =>
          h.admission.accept({ ...base, payloadDigest: text, content: text })
        )
      );
      expect(results.map((result) => result.outcome).sort()).toEqual([
        'accepted',
        'submission_conflict'
      ]);
    });

    it('persists a terminal fanout refusal across reconstructed services without another preflight', async () => {
      const h = await fixture(pg);
      const draft = await h.admission.createDraft(scope.tenantId, owner.id, 60_000, h.now());
      const input = await h.admission.accept({
        ...scope,
        sessionId: h.sessionId,
        actor: {
          ...owner,
          authorityCeiling: { ...scope, agentSelection: [{ agentId: 'unavailable-agent' }] }
        },
        submissionToken: draft.submissionToken,
        payloadDigest: 'fanout',
        kind: 'context',
        content: 'review',
        now: h.now()
      });
      if (input.outcome !== 'accepted') throw new Error('input missing');
      await h.store.appendEvents(
        scope,
        h.sessionId,
        Array.from({ length: 1001 }, (_, index) => ({
          eventId: `noise:${index}`,
          type: 'test.noise',
          source: { kind: 'session', id: h.sessionId, eventId: `noise:${index}` },
          actor: owner,
          payload: {},
          occurredAt: h.now()
        }))
      );
      let preflights = 0;
      h.execution.preflight = async () => {
        preflights += 1;
        return { ok: false, reason: 'agent_not_installed' };
      };
      const delegations = () =>
        new SessionDelegation({
          store: h.store,
          delegations: h.store,
          sessions: h.sessions,
          execution: h.execution,
          admission: h.admission,
          now: h.now
        });
      for (let pass = 0; pass < 3; pass++)
        await delegations().fanoutAgentSelections(scope, h.sessionId, {
          inputId: input.inputId,
          mainlineRunId: h.sourceRunId
        });
      expect(preflights).toBe(1);
      expect(await h.store.listDelegations(scope, h.sessionId)).toEqual([]);
      const events = (await h.store.listEvents(scope, h.sessionId, { afterSeq: 999, limit: 1000 }))
        .events;
      expect(events.filter((event) => event.type === 'delegation.agent_refused')).toEqual([
        expect.objectContaining({
          payload: expect.objectContaining({
            terminal: true,
            delegationId: `agent:${input.inputId}:unavailable-agent`
          })
        })
      ]);
    });

    it('counts terminal children toward the lifetime parent cap', async () => {
      const h = await fixture(pg);
      expect(
        await h.store.createDelegation(scope, h.sessionId, {
          ...delegationInput(h, 'first'),
          maxChildren: 1
        })
      ).toMatchObject({ outcome: 'created' });
      await h.store.settleDelegation(
        scope,
        h.sessionId,
        'first',
        {
          status: 'settled',
          result: 'done',
          resultDigest: 'done',
          resultValid: true,
          outputLength: 4
        },
        h.now()
      );
      expect(await h.store.countActiveByParent(scope, h.sessionId, h.sourceRunId)).toBe(1);
      expect(
        await h.store.createDelegation(scope, h.sessionId, {
          ...delegationInput(h, 'second'),
          maxChildren: 1
        })
      ).toEqual({ outcome: 'max_children' });
      expect(await h.store.getDelegation(scope, h.sessionId, 'second')).toBeNull();
    });

    it('serializes concurrent child creation at the cumulative parent cap', async () => {
      const h = await fixture(pg);
      const results = await Promise.all(
        Array.from({ length: 4 }, (_, index) =>
          h.store.createDelegation(scope, h.sessionId, {
            ...delegationInput(h, `concurrent-${index}`),
            maxChildren: 2
          })
        )
      );
      expect(results.map((result) => result.outcome).sort()).toEqual([
        'created',
        'created',
        'max_children',
        'max_children'
      ]);
      expect(await h.store.listDelegations(scope, h.sessionId)).toHaveLength(2);
    });

    it('does not requeue an input whose run binding exists even when its claim is missing', async () => {
      const h = await fixture(pg);
      const token = await h.admission.createDraft(scope.tenantId, owner.id, 60_000, h.now());
      const accepted = await h.admission.accept({
        ...scope,
        actor: owner,
        submissionToken: token.submissionToken,
        payloadDigest: 'bound',
        kind: 'advance',
        content: 'work',
        now: h.now()
      });
      if (accepted.outcome !== 'accepted') throw new Error('accept failed');
      const runId = newEntityId();
      await h.ledgerRun(runId, 'succeeded', owner.id);
      if (h.pool)
        await h.pool.query('UPDATE agent_runs SET idempotency_key=$2 WHERE id=$1', [
          runId,
          `session-input:${accepted.inputId}`
        ]);
      await h.store.bindRun(
        scope,
        {
          sessionId: accepted.sessionId,
          runId,
          runRole: 'root',
          inputId: accepted.inputId,
          stopEpoch: 0
        },
        h.now()
      );
      await h.setStatus(runId, 'succeeded');
      expect(
        await h.admission.requeueIfUnclaimed(scope, accepted.sessionId, accepted.inputId, h.now())
      ).toBe(false);
      expect(await h.admission.getInput(scope, accepted.sessionId, accepted.inputId)).toMatchObject(
        { status: 'accepted', claim: null }
      );
    });
  });
}
