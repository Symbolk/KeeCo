import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it.each([
  { command: 'skill-creator', direct: false },
  { command: 'skill-creator', direct: true }
] as const)(
  'saves and recovers /$command through SQLite Harness (direct=$direct)',
  async ({ command, direct }) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-local-creator-harness-'));
    let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
    let requests = 0;
    const errors: string[] = [];
    let stage: 'create' | 'test' | 'optimize' = 'create';
    const prefix = command.replaceAll('-', '_');
    let jobReference: { jobId: string; expectedVersion: number } | undefined;
    const wire = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      requests++;
      const tools = body.tools ?? [];
      const noTools = tools.length === 0;
      const toolName = stage === 'test' ? `${prefix}_test` : `${prefix}_create`;
      const chosen = tools.find(
        (t: { function: { name: string } }) => t.function.name === toolName.replaceAll('.', '_')
      );
      const discovery = tools.find(
        (t: { function: { name: string } }) => t.function.name === 'tools_load'
      );
      const completed = (body.messages ?? []).some(
        (m: { role: string; tool_call_id?: string; content?: string }) =>
          m.role === 'tool' && m.tool_call_id === `fixture-${stage}`
      );
      errors.push(
        ...(body.messages ?? [])
          .filter(
            (m: { role: string; content?: string }) =>
              m.role === 'tool' && m.content?.startsWith('Error:')
          )
          .map((m: { content: string }) => m.content)
      );
      const fn =
        noTools || stage === 'optimize' || completed
          ? null
          : chosen
            ? {
                name: chosen.function.name,
                arguments: JSON.stringify(
                  stage === 'test'
                    ? jobReference
                    : {
                        requestKey: 'isolated-creator-draft',
                        input: {
                          key: 'isolated-skill',
                          name: '隔离技能',
                          description: '仅用于隔离验收',
                          instruction: 'Return the supplied text.',
                          examples: [{ input: 'hello', expectation: 'hello' }]
                        }
                      }
                )
              }
            : discovery
              ? {
                  name: discovery.function.name,
                  arguments: JSON.stringify({
                    names: [toolName]
                  })
                }
              : null;
      const content = noTools
        ? JSON.stringify(body.messages).includes('严格包含 passed')
          ? JSON.stringify({ passed: true, detail: '实际输出与输入一致' })
          : 'hello'
        : '私有技能任务已处理';
      if (!body.stream) {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }
          })
        );
        return;
      }
      if (requests > 80) {
        res.writeHead(400);
        res.end('fixture sequence did not settle');
        return;
      }
      const delta = fn
        ? {
            tool_calls: [
              {
                index: 0,
                id: chosen ? `fixture-${stage}` : 'fixture-discover',
                type: 'function',
                function: fn
              }
            ]
          }
        : { content };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: fn ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } })}\n\ndata: [DONE]\n\n`
      );
    });
    await new Promise<void>((done) => wire.listen(0, '127.0.0.1', done));
    const config = configSchema.parse({
      personal: {
        dataRoot: root,
        externalAgents: {
          codex: null,
          claudeCode: null,
          opencode: null,
          zcode: null,
          workbuddy: null
        }
      },
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_creator_harness'
      },
      logging: { level: 'silent' }
    });
    const key = randomBytes(32);
    const options = {
      admissionRuns: true,
      hostKey: {
        id: 'isolated',
        state: async () => 'available' as const,
        current: async () => ({ keyId: 'isolated', key }),
        historical: async () => null,
        close: async () => {}
      }
    };
    try {
      host = await startPersonalLocal(config, options);
      const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
      const headers = {
        host: '127.0.0.1',
        origin: 'http://127.0.0.1',
        cookie: `${config.identity.cookieName}=${boot.token}`
      };
      const call = async (method: 'GET' | 'POST', url: string, payload?: object, status = 200) => {
        const r = await host!.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
        expect(r.statusCode, r.body).toBe(status);
        return r.json();
      };
      const me = await call('GET', '/api/v1/me');
      // Retirement must leave existing data inert and intact, including an
      // interrupted checkpoint; it must not recreate or resume the old engine.
      const retiredId = newEntityId();
      const retiredBody = JSON.stringify({ status: 'running', cursor: 2 });
      const database = host.runtime.context.sqliteDatabase;
      expect(
        (await database.query("SELECT name FROM sqlite_master WHERE name='business_web_workflows'"))
          .rows
      ).toHaveLength(0);
      await database.query(`CREATE TABLE business_web_workflows (
        id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, session_id TEXT NOT NULL,
        creation_key TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL,
        UNIQUE(owner_id, session_id, creation_key))`);
      await database.query('INSERT INTO business_web_workflows VALUES (?, ?, ?, ?, ?, ?)', [
        retiredId,
        me.scope.userId,
        newEntityId(),
        'retired',
        1,
        retiredBody
      ]);
      await call('GET', `/api/v1/business-workflows/${retiredId}`, undefined, 404);
      const commands = await call('GET', '/api/v1/session-commands');
      expect(commands.commands.map((c: { command: string }) => c.command)).not.toContain(
        '/business-system'
      );
      expect(commands.commands.map((c: { command: string }) => c.command)).toEqual(
        expect.arrayContaining(['/agent-creator', '/skill-creator'])
      );
      const provider = await call(
        'POST',
        '/api/v1/model-providers?scope=own',
        {
          providerKey: 'creator',
          name: 'Creator fixture',
          baseUrl: `http://127.0.0.1:${(wire.address() as { port: number }).port}/v1`,
          apiKey: 'fixture-only'
        },
        201
      );
      const model = await call(
        'POST',
        '/api/v1/models?scope=own',
        {
          providerId: provider.data.id,
          modelId: 'fixture',
          name: 'Fixture',
          upstreamModelId: 'fixture',
          protocol: 'openai.chat',
          contextLength: 32768,
          maxOutputTokens: 512
        },
        201
      );
      await call('POST', '/api/self/v1/models/default', { defaultModelId: model.data.id });
      const capabilities = (await call('GET', '/api/v1/account/capability-authorizations'))
        .capabilities;
      expect(
        capabilities.some((item: { id: string }) => /^business_(web|system)_/.test(item.id))
      ).toBe(false);
      const required = [...new Set(['tools.load', `${prefix}_create`, `${prefix}_test`])];
      const selected = capabilities.filter((item: { id: string }) => required.includes(item.id));
      expect(selected).toHaveLength(required.length);
      await call('POST', '/api/v1/account/capability-settings/batch', {
        enabled: true,
        // Session bookkeeping is governed by the existing Session authority and
        // rejects account-setting writes; only resource operations need this grant.
        items: selected
          .filter((capability: { defaultAllowed: boolean }) => !capability.defaultAllowed)
          .map(
            (capability: { id: string; settingsRevision: number; definitionDigest: string }) => ({
              capability: capability.id,
              revision: capability.settingsRevision,
              definitionDigest: capability.definitionDigest
            })
          )
      });
      const draft = await call('POST', '/api/v1/session-drafts', {}, 201);
      const turn = await call(
        'POST',
        '/api/v1/session-inputs',
        {
          submissionToken: draft.submissionToken,
          kind: 'advance',
          text: direct ? 'Save a private skill.' : `/${command} Save a private skill.`
        },
        202
      );
      let run: Awaited<ReturnType<NonNullable<typeof host.runs>['store']['getRun']>> = null;
      for (let i = 0; i < 300; i++) {
        const row = (
          await host.runtime.context.sqliteDatabase.query(
            'SELECT id FROM agent_runs WHERE session_id=? LIMIT 1',
            [turn.sessionId]
          )
        ).rows[0];
        run = row ? await host.runs!.store.getRun(String(row.id)) : null;
        if (run && ['succeeded', 'failed', 'canceled'].includes(run.status)) break;
        await new Promise((done) => setTimeout(done, 30));
      }
      expect(
        run?.status,
        JSON.stringify({ failure: run?.failure, errors: errors.slice(0, 2) })
      ).toBe('succeeded');
      expect(errors).toEqual([]);
      const created = (await call('GET', `/api/v1/sessions/${turn.sessionId}/creations`)).creations;
      expect(created).toHaveLength(1);
      expect(created[0].artifacts).toHaveLength(1);
      const raw = (
        await host.runtime.context.sqliteDatabase.query('SELECT body FROM session_creations')
      ).rows;
      expect(raw).toHaveLength(1);
      const job = JSON.parse(String(raw[0]!.body));
      if (direct) expect(job.origin).toBeUndefined();
      else expect(job.origin.inputId).toBeTruthy();
      const owner = await host.owners.current();
      expect(job.creation).toMatchObject({
        creator: { kind: 'local-owner', id: owner!.ownerId },
        deviceId: owner!.deviceId,
        sessionId: turn.sessionId,
        source: direct
          ? {
              kind: 'native-tool',
              runId: run!.id,
              capabilityId: `${prefix}_create`
            }
          : {
              kind: 'session-input',
              inputId: job.origin.inputId,
              inputSeq: job.origin.inputSeq
            }
      });
      expect(job.modelOrigin).toMatchObject({
        runId: run!.id,
        sessionId: turn.sessionId,
        bindingDigest: run!.binding!.closureDigest,
        principal: { subjectId: me.scope.userId }
      });
      expect(job.pins['skill.create'].code.artifacts.length).toBeGreaterThan(1);
      const codeOwner = (
        await host.runtime.context.sqliteDatabase.query(
          'SELECT id FROM authoring_code_owner WHERE singleton=1'
        )
      ).rows[0]!.id;
      expect(codeOwner).not.toBe(me.scope.userId);
      for (const pin of job.pins['skill.create'].code.artifacts) {
        const row = (
          await host.runtime.context.sqliteDatabase.query(
            'SELECT created_by FROM artifacts WHERE id=?',
            [pin.artifactId]
          )
        ).rows[0];
        expect(row?.created_by).toBe(codeOwner);
      }
      expect(job.artifacts[0].draft.kind).toBe('skill');
      expect(job.artifacts[0].publication).toBeUndefined();
      const foreign = await host.app.inject({
        url: `/api/v1/sessions/${newEntityId()}/creations`,
        headers
      });
      expect(foreign.statusCode).toBe(404);
      stage = 'test';
      jobReference = { jobId: job.id, expectedVersion: created[0].version };
      const testDraft = await call('POST', '/api/v1/session-drafts', {}, 201);
      await call(
        'POST',
        '/api/v1/session-inputs',
        {
          sessionId: turn.sessionId,
          submissionToken: testDraft.submissionToken,
          kind: 'advance',
          text: 'Test the stored Skill using its saved example.'
        },
        202
      );
      let tested: { state: string; version: number } | undefined;
      for (let i = 0; i < 500; i++) {
        tested = (await call('GET', `/api/v1/sessions/${turn.sessionId}/creations`)).creations[0];
        if (tested?.state === 'tested') break;
        await new Promise((done) => setTimeout(done, 30));
      }
      expect(tested?.state, JSON.stringify({ tested, errors: errors.slice(-2) })).toBe('tested');
      // The artifact receipt precedes the enclosing conversation's final turn.
      // Wait before changing the protocol fixture phase or stopping its host.
      await expect
        .poll(
          async () => {
            const session = (await call('GET', `/api/v1/sessions/${turn.sessionId}`)).session;
            return (await host!.runs!.store.getRun(session.mainRunId))?.status;
          },
          { timeout: 15000 }
        )
        .toBe('succeeded');
      const prepared = (
        await call('POST', `/api/v1/sessions/${turn.sessionId}/creations/${job.id}/prepare`, {
          expectedVersion: tested!.version
        })
      ).creation;
      const published = (
        await call('POST', `/api/v1/sessions/${turn.sessionId}/creations/${job.id}/decision`, {
          confirmationId: prepared.confirmation.id,
          digest: prepared.confirmation.digest,
          decision: 'publish'
        })
      ).creation;
      expect(published.state).toBe('published');
      const skillId = job.artifacts[0].draft.entityId;
      const revisionId = published.artifacts[0].publication.revisionId;
      stage = 'optimize';
      const optDraft = await call('POST', '/api/v1/session-drafts', {}, 201);
      const optTurn = await call(
        'POST',
        '/api/v1/session-inputs',
        {
          submissionToken: optDraft.submissionToken,
          kind: 'advance',
          text: '/skill-optimize Verify the published private Skill.'
        },
        202
      );
      let opt: { id: string; state: string; version: number } | undefined;
      for (let i = 0; i < 240; i++) {
        opt = (await call('GET', `/api/v1/sessions/${optTurn.sessionId}/optimizations`))
          .optimizations[0];
        if (opt) break;
        await new Promise((done) => setTimeout(done, 30));
      }
      expect(opt?.state).toBe('collecting');
      await expect
        .poll(
          async () => {
            const session = (await call('GET', `/api/v1/sessions/${optTurn.sessionId}`)).session;
            return (await host!.runs!.store.getRun(session.mainRunId))?.status;
          },
          { timeout: 15000 }
        )
        .toBe('succeeded');
      const suite = await call(
        'POST',
        `/api/v1/sessions/${optTurn.sessionId}/optimizations/suites`,
        {
          name: 'Isolated quality suite',
          skillId,
          cases: [
            {
              id: 'dev',
              partition: 'train',
              prompt: 'hello',
              checks: [{ kind: 'exact', value: 'hello' }]
            },
            {
              id: 'holdout',
              partition: 'holdout',
              prompt: 'hidden-input',
              checks: [{ kind: 'exact', value: 'hello' }]
            }
          ]
        }
      );
      const ready = (
        await call(
          'POST',
          `/api/v1/sessions/${optTurn.sessionId}/optimizations/${opt!.id}/configure`,
          {
            expectedVersion: opt!.version,
            targetId: skillId,
            suiteId: suite.id,
            budget: { maxIterations: 1, maxModelCalls: 2, maxWallTimeMs: 60000 }
          }
        )
      ).optimization;
      expect(ready.state).toBe('ready');
      expect(JSON.stringify(ready)).not.toContain('hidden-input');
      await call(
        'POST',
        `/api/v1/sessions/${optTurn.sessionId}/optimizations/${opt!.id}/run`,
        { expectedVersion: ready.version },
        202
      );
      let settled: { state: string; usage: { calls: number } } | undefined;
      for (let i = 0; i < 500; i++) {
        settled = (await call('GET', `/api/v1/sessions/${optTurn.sessionId}/optimizations`))
          .optimizations[0];
        if (settled && settled.state !== 'running' && settled.state !== 'ready') break;
        await new Promise((done) => setTimeout(done, 30));
      }
      expect(settled?.state, JSON.stringify(settled)).toBe('no_improvement');
      expect(settled!.usage.calls).toBe(1);
      const retainedOrigin = JSON.parse(
        String(
          (
            await host.runtime.context.sqliteDatabase.query(
              'SELECT body FROM session_creations WHERE id=?',
              [job.id]
            )
          ).rows[0]!.body
        )
      ).modelOrigin;
      const before = requests;
      await host.close();
      host = await startPersonalLocal(config, options);
      expect(
        (
          await host.runtime.context.sqliteDatabase.query(
            'SELECT id, owner_id, version, body FROM business_web_workflows WHERE id=?',
            [retiredId]
          )
        ).rows
      ).toEqual([{ id: retiredId, owner_id: me.scope.userId, version: 1, body: retiredBody }]);
      expect(
        JSON.parse(
          String(
            (
              await host.runtime.context.sqliteDatabase.query(
                'SELECT body FROM session_creations WHERE id=?',
                [job.id]
              )
            ).rows[0]!.body
          )
        ).modelOrigin
      ).toEqual(retainedOrigin);
      const recovered = (await call('GET', `/api/v1/sessions/${turn.sessionId}/creations`))
        .creations;
      expect(recovered.map((j: { id: string }) => j.id)).toEqual([job.id]);
      expect(
        JSON.parse(
          String(
            (
              await host.runtime.context.sqliteDatabase.query(
                'SELECT body FROM session_creations WHERE id=?',
                [job.id]
              )
            ).rows[0]!.body
          )
        ).creation
      ).toEqual(job.creation);
      expect(recovered[0].artifacts[0].publication.revisionId).toBe(revisionId);
      const restoredOpt = (await call('GET', `/api/v1/sessions/${optTurn.sessionId}/optimizations`))
        .optimizations[0];
      expect(restoredOpt).toMatchObject({
        id: opt!.id,
        state: 'no_improvement',
        usage: { calls: 1 }
      });
      expect(
        (
          await call('GET', `/api/v1/sessions/${optTurn.sessionId}/optimizations/catalog`)
        ).suites.map((row: { id: string }) => row.id)
      ).toContain(suite.id);
      expect(requests).toBe(before);
      expect((await call('GET', '/api/v1/session-commands')).commands).toEqual(commands.commands);
    } finally {
      await host?.close();
      await new Promise<void>((done) => wire.close(() => done()));
      await rm(root, { recursive: true, force: true });
    }
  },
  // The fixture boots two hosts and waits for several independent Session runs.
  180_000
);
