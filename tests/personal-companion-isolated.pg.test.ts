import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { Pool } from 'pg';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { isEntityId, newEntityId } from '@keeco/ids';
import { PgPersonalCompanion } from '@keeco/session';
import {
  personalCompanionContributor,
  PgCoreMemoryProvider,
  createSessionContinuationTools
} from '@keeco/execution-plane';
import { buildApp } from '../apps/api/src/app.js';
import { boundedTestDatabase, dropTestSchema } from './helpers/bounded-test-database.js';

it.skipIf(!existsSync('.local/test-database.yaml'))(
  'personal companion: singleton, private policy, real memory receipts and idempotent task handoff',
  async () => {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database) throw new Error('Dedicated TEST database required');
    const schema = 'companion_' + randomBytes(8).toString('hex');
    const directory = mkdtempSync(resolve(tmpdir(), 'keeco-companion-'));
    const database = boundedTestDatabase(config.database, schema);
    const pool = createPool(database, () => {}, 'keeco-local');
    let api: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      await migrate(pool, resolve('migrations'), schema);
      const settings = configSchema.parse({
        database,
        artifacts: { directory },
        identity: { cookieName: 'keeco_' + schema },
        secrets: { masterKey: randomBytes(32).toString('base64') },
        logging: { level: 'silent' }
      });
      api = await buildApp(settings);
      const app = api.app;
      async function register(email: string) {
        const r = await app.inject({
          method: 'POST',
          url: '/api/v1/auth/register',
          payload: { email, password: 'Companion-test-password-123' }
        });
        expect(r.statusCode, r.body).toBe(201);
        const cookies = r.headers['set-cookie'];
        const cookie = (Array.isArray(cookies) ? cookies[0]! : String(cookies)).split(';')[0]!;
        const user = (
          await pool.query<{ id: string; tenant_id: string }>(
            'SELECT id,tenant_id FROM identity_users WHERE email=$1',
            [email]
          )
        ).rows[0]!;
        return { headers: { cookie }, actor: { tenantId: user.tenant_id, userId: user.id } };
      }
      const owner = await register('companion-owner@example.test');
      const other = await register('companion-other@example.test');
      const base = '/api/v1/personal-companion';
      expect((await app.inject({ method: 'POST', url: base, payload: {} })).statusCode).toBe(401);
      const creates = await Promise.all(
        [1, 2, 3].map(() =>
          app.inject({ method: 'POST', url: base, headers: owner.headers, payload: {} })
        )
      );
      for (const response of creates) expect(response.statusCode, response.body).toBe(200);
      const companion = creates[0]!.json().companion;
      expect(isEntityId(companion.sessionId)).toBe(true);
      expect(new Set(creates.map((r) => r.json().companion.sessionId)).size).toBe(1);
      expect(companion).toEqual({ sessionId: expect.any(String) });
      expect((await pool.query('SELECT id FROM sessions')).rowCount).toBe(1);
      expect((await pool.query('SELECT id FROM session_inputs')).rowCount).toBe(0);
      expect((await app.inject({ url: base, headers: other.headers })).json().companion).toBeNull();
      expect(
        (
          await app.inject({
            url: '/api/v1/sessions/' + companion.sessionId,
            headers: other.headers
          })
        ).statusCode
      ).not.toBe(200);
      const detail = await app.inject({
        url: '/api/v1/sessions/' + companion.sessionId,
        headers: owner.headers
      });
      expect(detail.json().session.personalCompanion).toBe(true);
      for (const suffix of ['/members', '/project']) {
        const response = await app.inject({
          method: 'POST',
          url: '/api/v1/sessions/' + companion.sessionId + suffix,
          headers: owner.headers,
          payload: {}
        });
        expect(response.statusCode, response.body).toBe(409);
      }
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: '/api/v1/sessions/' + companion.sessionId,
            headers: owner.headers,
            payload: { archive: true, expectedRevision: 0 }
          })
        ).statusCode
      ).toBe(409);
      const scope = { tenantId: owner.actor.tenantId, workspaceId: settings.runtime.workspaceId };
      const principal = {
        ...scope,
        subject: { kind: 'user' as const, id: owner.actor.userId },
        source: 'http-session' as const,
        delegatedBy: null
      };
      const runId = newEntityId();
      await pool.query(
        `INSERT INTO agent_runs(id,tenant_id,workspace_id,authority,idempotency_key,idempotency_digest,status,input,binding,budget,usage,lease_generation,barrier,driver_state,created_at,updated_at,run_role,execution_kind,session_id,session_stop_epoch)
      SELECT $1,$2,$3,'local',$1,$1,'running',$4,$5,'{}','{}',0,'{}','{}',now(),now(),'root','legacy',id,stop_epoch FROM sessions WHERE id=$6`,
        [
          runId,
          scope.tenantId,
          scope.workspaceId,
          {
            principal,
            context: null,
            sessionContext: { sessionId: companion.sessionId, sourceInputSeq: 0 }
          },
          { principal, tools: [] },
          companion.sessionId
        ]
      );
      const request = { runId, principal, scope, sessionId: companion.sessionId };
      const contributor = personalCompanionContributor(pool);
      const context = await contributor.contribute(request);
      expect(JSON.parse(context!).memoryPolicy).toContain('判断是否值得沉淀');
      const memory = new PgCoreMemoryProvider(pool);
      const destination = { runId, ...owner.actor, sessionId: companion.sessionId };
      const receipt = await memory.command(
        destination,
        {
          intent: 'preference',
          scope: 'personal',
          text: '回答先给结论',
          forget: false
        },
        'preference-once'
      );
      expect(isEntityId(receipt.id)).toBe(true);
      expect(
        await memory.command(
          destination,
          {
            intent: 'preference',
            scope: 'personal',
            text: '回答先给结论',
            forget: false
          },
          'preference-once'
        )
      ).toMatchObject({ id: receipt.id, replayed: true });
      expect(
        (await memory.readMaterials(destination)).materials.some((m) => m.text === '回答先给结论')
      ).toBe(true);
      const personalScope = (
        await memory.core.scopes({
          user: { id: owner.actor.userId, tenantId: owner.actor.tenantId }
        })
      ).find((scope) => scope.kind === 'personal')!;
      const documentUrl = `/api/v1/memory/document?kind=personal&id=${personalScope.id}`;
      const document = await app.inject({ url: documentUrl, headers: owner.headers });
      expect(document.statusCode).toBe(200);
      expect(document.json().memory).toEqual({ text: '回答先给结论' });
      expect(document.json()).not.toHaveProperty('title');
      expect((await app.inject({ url: documentUrl, headers: other.headers })).statusCode).toBe(403);
      const remembered = await memory.readMaterials(destination);
      expect(await memory.authorizeHistory(destination, remembered)).toBe(true);
      // Historical per-companion settings no longer gate the shared Markdown write path.
      await pool.query(
        `INSERT INTO session_events(session_id,seq,event_id,source_kind,source_id,source_event_id,actor_type,actor_id,type,payload)
        SELECT id,next_event_seq,$2,'personal-companion',id,$2,'human',$3,'personal-companion.configured',$4 FROM sessions WHERE id=$1`,
        [
          companion.sessionId,
          newEntityId(),
          owner.actor.userId,
          { autoRemember: false, revision: 2 }
        ]
      );
      await pool.query('UPDATE sessions SET next_event_seq=next_event_seq+1 WHERE id=$1', [
        companion.sessionId
      ]);
      await expect(contributor.validate!(request, context!)).resolves.toBeUndefined();
      expect(
        (await memory.writePolicy(destination)).scopes.find((scope) => scope.kind === 'personal')
      ).toMatchObject({ enabled: true });
      await memory.command(
        destination,
        {
          intent: 'explicit',
          scope: 'personal',
          text: '简短回答',
          forget: false
        },
        'explicit-correction'
      );
      expect((await memory.readMaterials(destination)).materials.map((m) => m.text)).toEqual([
        '简短回答'
      ]);
      expect(await memory.authorizeHistory(destination, remembered)).toBe(true);
      expect((await pool.query('SELECT id FROM memory_records')).rowCount).toBe(1);
      expect(
        (
          await pool.query('SELECT data FROM memory_versions WHERE record_id=$1', [receipt.id])
        ).rows.map((row) => row.data.body)
      ).toEqual(['回答先给结论', '简短回答']);
      const history = await app.inject({
        url: `/api/v1/memory/document/history?kind=personal&id=${personalScope.id}`,
        headers: owner.headers
      });
      expect(history.statusCode).toBe(200);
      expect(
        history
          .json()
          .history.map(
            (item: { revision: number; memory: { text: string }; commandId: string }) => [
              item.revision,
              item.memory.text,
              item.commandId
            ]
          )
      ).toEqual([
        [2, '简短回答', 'explicit-correction'],
        [1, '回答先给结论', 'preference-once']
      ]);
      // Content can change without making the conversation unusable; ownership cannot.
      await pool.query('UPDATE sessions SET owner_id=$2 WHERE id=$1', [
        companion.sessionId,
        other.actor.userId
      ]);
      expect(await memory.authorizeHistory(destination, remembered)).toBe(false);
      await pool.query('UPDATE sessions SET owner_id=$2 WHERE id=$1', [
        companion.sessionId,
        owner.actor.userId
      ]);
      await memory.command(destination, { scope: 'personal', forget: true }, 'explicit-forget');
      expect((await memory.readMaterials(destination)).materials).toEqual([]);
      expect(await memory.authorizeHistory(destination, remembered)).toBe(true);
      expect(
        (
          await pool.query('SELECT data FROM memory_versions WHERE record_id=$1', [receipt.id])
        ).rows.every((row) => row.data.body === null)
      ).toBe(true);
      const token = (
        await app.inject({ method: 'POST', url: '/api/v1/session-drafts', headers: owner.headers })
      ).json().submissionToken;
      const send = () =>
        app.inject({
          method: 'POST',
          url: base + '/handoffs',
          headers: owner.headers,
          payload: { submissionToken: token, text: '整理一份简短的周计划' }
        });
      const handoffs = await Promise.all([send(), send()]);
      for (const response of handoffs) expect(response.statusCode, response.body).toBe(200);
      const target = handoffs[0]!.json().sessionId;
      expect(handoffs[1]!.json().sessionId).toBe(target);
      expect(target).not.toBe(companion.sessionId);
      await pool.query('UPDATE sessions SET title=$2 WHERE id=$1', [target, '周计划']);
      const recommend = createSessionContinuationTools(pool);
      const recommendationInput = {
        actor: owner.actor,
        sessionId: companion.sessionId,
        query: '周计划',
        summary: '整理下周安排'
      };
      const countBefore = (await pool.query('SELECT id FROM session_inputs')).rowCount;
      const suggestion = await recommend(recommendationInput);
      expect(suggestion.existingSessions).toEqual([
        {
          sessionId: target,
          title: '周计划',
          shared: false,
          href: '/session/' + target + '#continue=' + encodeURIComponent('整理下周安排')
        }
      ]);
      expect(suggestion.newSession.href).toBe(
        '/session#continue=' + encodeURIComponent('整理下周安排')
      );
      expect((await pool.query('SELECT id FROM session_inputs')).rowCount).toBe(countBefore);
      await expect(recommend({ ...recommendationInput, actor: other.actor })).rejects.toThrow(
        'companion_context_required'
      );
      await pool.query("UPDATE session_memberships SET status='removed' WHERE session_id=$1", [
        target
      ]);
      expect((await recommend(recommendationInput)).existingSessions).toEqual([]);
      await pool.query("UPDATE session_memberships SET status='active' WHERE session_id=$1", [
        target
      ]);
      expect(
        (await app.inject({ url: base, headers: owner.headers })).json().handoffs
      ).toHaveLength(1);
      const targetDetail = (
        await app.inject({ url: '/api/v1/sessions/' + target, headers: owner.headers })
      ).json();
      expect(targetDetail.session.personalCompanion).toBe(false);
      expect(targetDetail.inputs.map((i: { text: string }) => i.text)).toEqual([
        '整理一份简短的周计划'
      ]);
      expect(await contributor.contribute({ ...request, sessionId: target })).toBeNull();
      expect(
        await contributor.contribute({
          ...request,
          principal: {
            ...principal,
            delegatedBy: {
              source: 'http-session',
              subject: { kind: 'user', id: other.actor.userId }
            }
          }
        })
      ).toBeNull();
      const highlightedItem = newEntityId();
      await pool.query(
        `INSERT INTO session_items(id,session_id,tenant_id,kind,audience,through_seq,payload)
        SELECT $1,$2,$3,'user_message','members',COALESCE(MAX(through_seq),0)+1,$4 FROM session_items WHERE session_id=$2`,
        [highlightedItem, target, owner.actor.tenantId, { text: '上线前核对验收结果' }]
      );
      const mark = await app.inject({
        method: 'POST',
        url: '/api/v1/highlights',
        headers: owner.headers,
        payload: {
          scope: { kind: 'session', sessionId: target },
          type: 'decision',
          title: '上线验收',
          source: { kind: 'session_item', sessionId: target, itemId: highlightedItem }
        }
      });
      expect(mark.statusCode, mark.body).toBe(200);
      const recommendations = await app.inject({
        url: '/api/v1/session-recommendations?tenantId=' + owner.actor.tenantId,
        headers: owner.headers
      });
      expect(recommendations.statusCode, recommendations.body).toBe(200);
      expect(recommendations.json().recommendations).toEqual([
        expect.objectContaining({ id: mark.json().id, title: '上线验收', source: '重点' })
      ]);
      expect(
        (
          await app.inject({ url: '/api/v1/session-recommendations', headers: other.headers })
        ).json().recommendations
      ).toEqual([]);
      expect(
        (
          await app.inject({
            url: '/api/v1/session-recommendations?sessionId=' + target,
            headers: other.headers
          })
        ).json().recommendations
      ).toEqual([]);
      expect((await app.inject({ url: '/api/v1/session-recommendations' })).statusCode).toBe(401);
      const dismiss = await app.inject({
        method: 'POST',
        url: '/api/v1/highlights/' + mark.json().id + '/dismiss',
        headers: owner.headers,
        payload: {}
      });
      expect(dismiss.statusCode, dismiss.body).toBe(200);
      // Existing ordinary sessions must not suppress an empty companion's greeting.
      const companionService = new PgPersonalCompanion(pool, settings.runtime.workspaceId);
      expect(
        await companionService.visit(
          owner.actor,
          'Asia/Shanghai',
          new Date('2026-10-11T02:00:00Z'),
          false,
          async () => false
        )
      ).toBeNull();
      expect(
        (
          await pool.query(
            "SELECT 1 FROM session_events WHERE type='personal-companion.greeting-requested'"
          )
        ).rowCount
      ).toBe(0);
      const visits = await Promise.all(
        [1, 2, 3].map(() =>
          companionService.visit(owner.actor, 'Asia/Shanghai', new Date('2026-10-11T02:00:00Z'))
        )
      );
      expect(new Set(visits.map((visit) => visit!.token)).size).toBe(1);
      expect(JSON.parse(visits[0]!.text.split('\n').at(-1)!)).toMatchObject({
        lastUserInteractionAt: null,
        companionHasUserMessages: false
      });
      expect(
        (
          await pool.query(
            "SELECT 1 FROM session_events WHERE type='personal-companion.greeting-requested'"
          )
        ).rowCount
      ).toBe(1);
      const nextDay = await companionService.visit(
        owner.actor,
        'Asia/Shanghai',
        new Date('2026-10-12T02:00:00Z')
      );
      expect(JSON.parse(nextDay!.text.split('\n').at(-1)!)).toMatchObject({
        lastUserInteractionAt: null,
        companionHasUserMessages: false
      });
      await pool.query(
        `INSERT INTO session_inputs(id,session_id,tenant_id,input_seq,actor_type,actor_id,kind,content,status,created_at)
        VALUES($1,$2,$3,1,'human',$4,'advance',$5,'processed',$6)`,
        [
          newEntityId(),
          companion.sessionId,
          owner.actor.tenantId,
          owner.actor.userId,
          { text: '我想调整一起工作的节奏' },
          new Date('2000-01-01T03:00:00Z')
        ]
      );
      await pool.query('UPDATE sessions SET next_input_seq=2 WHERE id=$1', [companion.sessionId]);
      expect(
        await companionService.visit(
          owner.actor,
          'Asia/Shanghai',
          new Date('2026-10-12T03:00:00Z'),
          false,
          async () => true
        )
      ).toBeNull();
      const later = await companionService.visit(
        owner.actor,
        'Asia/Shanghai',
        new Date('2027-01-12T02:00:00Z')
      );
      expect(JSON.parse(later!.text.split('\n').at(-1)!)).toMatchObject({
        lastUserInteractionAt: '2000-01-01T03:00:00.000Z',
        companionHasUserMessages: true
      });
      expect(
        (
          await pool.query(
            "SELECT 1 FROM session_events WHERE type='personal-companion.greeting-requested'"
          )
        ).rowCount
      ).toBe(3);
      const singleConnection = new Pool({
        connectionString: database.connectionString,
        max: 1,
        connectionTimeoutMillis: 1000
      });
      try {
        const limited = new PgPersonalCompanion(singleConnection, settings.runtime.workspaceId);
        expect(
          await limited.visit(
            owner.actor,
            'Asia/Shanghai',
            new Date('2028-01-12T02:00:00Z'),
            false,
            async () => {
              await singleConnection.query('SELECT 1');
              return false;
            }
          )
        ).toBeNull();
      } finally {
        await singleConnection.end();
      }
      const currentCompanion = await companionService.read(owner.actor);
      expect(currentCompanion).toEqual({ sessionId: companion.sessionId });
      expect(
        (
          await app.inject({
            method: 'POST',
            url: base + '/visit',
            headers: owner.headers,
            payload: { timeZone: 'not/a-zone' }
          })
        ).statusCode
      ).toBe(400);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: base + '/visit',
            headers: other.headers,
            payload: { timeZone: 'Asia/Shanghai' }
          })
        ).statusCode
      ).toBe(403);
      // Even a fresh companion input stays in its conversation, never as a shortcut.
      await pool.query('UPDATE session_inputs SET created_at=now() WHERE session_id=$1', [
        companion.sessionId
      ]);
      expect(
        (
          await app.inject({
            url: '/api/v1/session-recommendations?tenantId=' + owner.actor.tenantId,
            headers: owner.headers
          })
        ).json().recommendations
      ).toEqual([]);
      await pool.query("UPDATE identity_tenants SET kind='organization' WHERE id=$1", [
        owner.actor.tenantId
      ]);
      const unchanged = await app.inject({
        method: 'POST',
        url: base,
        headers: owner.headers,
        payload: {}
      });
      expect(unchanged.statusCode, unchanged.body).toBe(200);
      expect(unchanged.json().companion.sessionId).toBe(companion.sessionId);
      memory.close();
      await memory.drain();
    } finally {
      await api?.app.close();
      await dropTestSchema(pool, schema);
      await pool.end();
      rmSync(directory, { recursive: true, force: true });
    }
  },
  60000
);
