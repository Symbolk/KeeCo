import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { createPool } from '@keeco/storage';
import { PgSessionAdmission } from '@keeco/session';
import { newEntityId } from '@keeco/ids';
import { hashPassword } from '@keeco/identity';
import { accountCookie, accountWorld } from './helpers/account-world.js';

it.skipIf(!existsSync(process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'))(
  'two independently signed-in workspace members discuss, correct and lose access under their own identities without a model',
  async () => {
    const cleanup: (() => Promise<unknown>)[] = [];
    try {
      const tenantId = newEntityId();
      const w = await accountWorld(cleanup, 'session_member_notes', {
        runtime: { tenantId },
        secrets: { masterKey: randomBytes(32).toString('base64') }
      });
      const password = 'Session-discussion-fixture-123',
        passwordHash = await hashPassword(password);
      const login = async (label: string) => {
        const email = label + '@session-fixture.test';
        await w.store.createUser({
          id: newEntityId(),
          tenantId,
          email,
          displayName: label,
          roles: ['member'],
          passwordHash
        });
        const auth = await w.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { email, password }
        });
        expect(auth.statusCode, auth.body).toBe(200);
        const headers = { cookie: accountCookie(auth), origin: 'http://localhost' };
        const api = async (url: string, payload?: object, expected?: number) => {
          const res = await w.app.inject({
            method: payload ? 'POST' : 'GET',
            url,
            headers,
            ...(payload ? { payload } : {})
          });
          if (expected) expect(res.statusCode, res.body).toBe(expected);
          else expect(res.statusCode, res.body).toBeLessThan(300);
          return res.json();
        };
        const me = await api('/api/v1/me');
        return { api, me, headers };
      };
      const alice = await login('owner'),
        bob = await login('editor'),
        other = await login('stranger');
      expect(bob.me.id).not.toBe(alice.me.id);
      expect(alice.me.tenantId).toEqual(bob.me.tenantId);
      const { sessionId: id } = await alice.api('/api/v1/sessions', {
        commandKey: 'member-notes-shared',
        title: '共同校样'
      });
      const base = '/api/v1/sessions/' + id;
      await alice.api(base + '/members', {
        principalType: 'human',
        principalId: bob.me.id,
        role: 'editor',
        historyGrant: false
      });
      const target = await bob.api(base);
      const note = async (
        sender: typeof alice,
        text: string,
        revision: number,
        expected?: number,
        reference?: import('@keeco/contracts').SessionDiscussionReference
      ) => {
        const draft = await sender.api('/api/v1/session-drafts', { sessionId: id });
        return sender.api(
          '/api/v1/session-inputs',
          {
            sessionId: id,
            submissionToken: draft.submissionToken,
            kind: 'context',
            text,
            discussionPolicyRevision: revision,
            ...(reference ? { discussionReference: reference } : {}),
            attachmentVersionIds: []
          },
          expected
        );
      };
      const policy = target.session.policyRevision;
      const question = await note(alice, '请实际收件人核对展板样稿。', policy);
      const response = await note(bob, '我收到初稿，终稿尚未收到。', policy, undefined, {
        kind: 'reply',
        inputId: question.inputId
      });
      const amend = { kind: 'correction' as const, inputId: response.inputId };
      await note(alice, '冒名修改他人判断', policy, 409, amend);
      const correction = await note(
        bob,
        '更正：刚核对到第二封邮件，终稿已收到。',
        policy,
        undefined,
        amend
      );
      await note(bob, '再次引用失效的旧版本', policy, 409, amend);
      expect([question, response, correction].map((x) => x.disposition)).toEqual([
        'attached',
        'attached',
        'attached'
      ]);
      const inputs = (
        await w.pool.query(
          'SELECT actor_id,kind,status,content FROM session_inputs WHERE session_id=$1 ORDER BY input_seq',
          [id]
        )
      ).rows;
      expect(inputs.map((x) => x.actor_id)).toEqual([alice.me.id, bob.me.id, bob.me.id]);
      expect(inputs.every((x) => x.kind === 'context' && x.status === 'attached')).toBe(true);
      expect(JSON.stringify(await alice.api(base + '/items'))).toContain('刚核对到第二封邮件');
      const timeline = JSON.stringify(await bob.api(base + '/items'));
      expect(timeline).toContain('"discussionAuthor"');
      expect(timeline).toContain('"name":"editor"');
      expect(timeline).toContain('"rootInputId":"' + question.inputId + '"');
      expect(timeline).toContain('"kind":"correction"');
      // Verify the durable source in PostgreSQL independently of provider availability.
      const sessionRow = (
        await w.pool.query('SELECT execution_scope,workspace_id FROM sessions WHERE id=$1', [id])
      ).rows[0]!;
      const scopedPool = createPool(w.config.database!, () => {}, sessionRow.execution_scope);
      cleanup.push(() => scopedPool.end());
      const admission = new PgSessionAdmission(scopedPool);
      // Each account creates and activates its own Agent. Model catalog entries provide
      // binding metadata only; this test runs admission without a model worker.
      const activate = async (person: typeof alice, key: string) => {
        const api = person.api;
        const provider = (
          await api('/api/v1/model-providers?scope=own', {
            providerKey: key,
            name: key,
            baseUrl: 'https://metadata.invalid/v1',
            apiKey: 'test-only'
          })
        ).data;
        const model = (
          await api('/api/v1/models?scope=own', {
            providerId: provider.id,
            modelId: key,
            upstreamModelId: key,
            name: key,
            protocol: 'openai.chat'
          })
        ).data;
        await api('/api/self/v1/models/default', { defaultModelId: model.id });
        const agent = await api('/api/v1/agents', {
          name: key,
          spec: {
            apiVersion: 'agent.tlaic.io/v1alpha1',
            kind: 'Agent',
            metadata: { key, name: key },
            instructions: { system: '核对所选发言中的证据。' },
            executionRequirements: {
              deploymentTarget: 'platform',
              networkPolicy: 'isolated',
              sandboxProvider: ''
            }
          }
        });
        const build = await api('/api/v1/agents/candidates/build?agentId=' + agent.id, {
          expectedDraftVersion: 1
        });
        const result = await api(
          '/api/v1/agents/candidates/admission-decisions?agentId=' +
            agent.id +
            '&candidateId=' +
            build.candidate.id,
          {}
        );
        const { installation, release } = await api('/api/v1/agents/personal-use-activation', {
          agentId: agent.id,
          revisionId: result.revision.id
        });
        expect(installation.installedBy).toBe(person.me.id);
        expect(release.audience).toBe('personal');
        return {
          agentId: agent.id,
          revisionId: result.revision.id,
          installationId: installation.id,
          providerId: provider.id
        };
      };
      const first = await activate(alice, 'dispatch-review'),
        second = await activate(bob, 'receipt-review');
      const submitReview = async (
        person: typeof alice,
        agent: typeof first,
        kind: 'advance' | 'queue' = 'queue'
      ) => {
        const token = await person.api('/api/v1/session-drafts', { sessionId: id });
        return w.app.inject({
          method: 'POST',
          url: '/api/v1/session-inputs',
          headers: person.headers,
          payload: {
            sessionId: id,
            submissionToken: token.submissionToken,
            kind,
            text: '请核验这条成员发言',
            agentId: agent.agentId,
            executionOptions: { taskMode: 'ask', approvalMode: 'always_ask' },
            discussionReference: { kind: 'review', inputId: question.inputId },
            discussionPolicyRevision: policy,
            attachmentVersionIds: []
          }
        });
      };
      await bob.api(
        '/api/v1/agents/personal-use-activation',
        { agentId: first.agentId, revisionId: first.revisionId },
        403
      );
      await bob.api('/api/v1/agent-installations/uninstall?agentId=' + first.agentId, {}, 403);
      for (const [person, own, foreign] of [
        [alice, first, second],
        [bob, second, first]
      ] as const) {
        const ids = (await person.api('/api/self/v1/agent-center/agents')).data.map(
          (agent: { id: string }) => agent.id
        );
        expect(ids).toContain(own.agentId);
        expect(ids).not.toContain(foreign.agentId);
      }
      const configUrl = '/api/v1/agents/published-config?agentId=' + first.agentId;
      await bob.api(configUrl, undefined, 404);
      expect((await alice.api(configUrl)).revision.id).toBe(first.revisionId);
      const cross = await submitReview(bob, first);
      expect(cross.statusCode, cross.body).toBe(403);
      expect(cross.json().error.code).toBe('agent_selection_unauthorized');
      const left = await submitReview(alice, first, 'advance'),
        right = await submitReview(bob, second);
      expect(left.statusCode, left.body).toBeLessThan(300);
      expect(right.statusCode, right.body).toBeLessThan(300);
      const accepted = right.json(),
        { agentId, revisionId } = second;
      for (const [person, agent, input] of [
        [alice, first, left.json()],
        [bob, second, accepted]
      ] as const) {
        const row = (
          await w.pool.query(
            'SELECT i.actor_id,i.authority_ceiling,b.user_id AS creator FROM session_inputs i JOIN agent_creation_evidence b ON b.agent_id=$2 AND b.tenant_id=i.tenant_id WHERE i.id=$1 AND i.session_id=$3',
            [input.inputId, agent.agentId, id]
          )
        ).rows[0];
        expect(row).toMatchObject({
          actor_id: person.me.id,
          creator: person.me.id,
          authority_ceiling: {
            discussionReview: { inputId: question.inputId },
            executionBinding: {
              principal: { subject: { kind: 'user', id: person.me.id } },
              agent: {
                agentId: agent.agentId,
                revisionId: agent.revisionId,
                installationId: agent.installationId
              },
              model: { providerId: agent.providerId }
            }
          }
        });
      }
      const started = (
        await w.pool.query(
          `SELECT r.binding,r.input,r.run_role,r.parent_run_id FROM agent_runs r JOIN session_inputs i ON i.id=$1 AND r.idempotency_key='session-input:' || i.id AND r.session_id=i.session_id WHERE r.session_id=$2`,
          [left.json().inputId, id]
        )
      ).rows[0];
      expect(started).toMatchObject({
        run_role: 'root',
        parent_run_id: null,
        binding: { principal: { subject: { id: alice.me.id } }, agent: { agentId: first.agentId } },
        input: {
          sessionContext: {
            discussionReview: { requestId: left.json().inputId, inputId: question.inputId },
            sections: [{ inputId: question.inputId }]
          }
        }
      });
      const readReview = (by: string) =>
        admission.readDiscussionReview(
          tenantId,
          id,
          by,
          accepted.inputId,
          question.inputId,
          agentId,
          revisionId
        );
      expect(await readReview(bob.me.id)).toMatchObject({
        text: '请实际收件人核对展板样稿。',
        authorId: alice.me.id,
        policyRevision: policy
      });
      expect(await readReview(other.me.id)).toBeNull();
      await other.api(base, undefined, 403);
      await alice.api(base + '/members', {
        principalType: 'human',
        principalId: other.me.id,
        role: 'editor',
        historyGrant: false
      });
      expect(await readReview(bob.me.id)).toBeNull();
      await note(bob, '旧成员名单上的草稿', policy, 409);
      const currentPolicy = (await other.api(base)).session.policyRevision;
      await note(other, '尝试引用加入前的旧问题', currentPolicy, 409, {
        kind: 'reply',
        inputId: question.inputId
      });
      const attempts = await Promise.all(
        [1, 2].map(async (n) => {
          const draft = await bob.api('/api/v1/session-drafts', { sessionId: id });
          return w.app.inject({
            method: 'POST',
            url: '/api/v1/session-inputs',
            headers: bob.headers,
            payload: {
              sessionId: id,
              submissionToken: draft.submissionToken,
              kind: 'context',
              text: '再次核对的签收位置 ' + n,
              attachmentVersionIds: [],
              discussionPolicyRevision: currentPolicy,
              discussionReference: { kind: 'correction', inputId: correction.inputId }
            }
          });
        })
      );
      expect(attempts.filter((r) => r.statusCode < 300)).toHaveLength(1);
      expect(attempts.filter((r) => r.statusCode === 409)).toHaveLength(1);
      expect(JSON.stringify(await other.api(base + '/items'))).not.toContain('再次核对的签收位置');
      expect(JSON.stringify(await other.api(base))).not.toContain('再次核对的签收位置');
      const revoked = await w.app.inject({
        method: 'DELETE',
        url: base + '/members/human/' + bob.me.id,
        headers: alice.headers
      });
      expect(revoked.statusCode, revoked.body).toBe(200);
      await bob.api(base, undefined, 403);
      expect(
        Number(
          (await w.pool.query('SELECT count(*) AS n FROM session_inputs WHERE session_id=$1', [id]))
            .rows[0].n
        )
      ).toBe(6);
    } finally {
      for (const close of cleanup.reverse()) await close();
    }
  },
  90000
);
