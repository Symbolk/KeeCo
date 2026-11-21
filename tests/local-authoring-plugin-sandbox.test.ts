import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { loopbackPeer } from './fixtures/mcp-installed/helpers.js';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

// Each development and holdout trial runs through the installed MCP package.
const optimizationWallTimeMs = 20 * 60_000;

it.runIf(process.platform === 'darwin')(
  'creates, tests, publishes and optimizes a sandbox Agent with a real installed MCP package on an isolated SQLite host',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-local-creator-harness-'));
    let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
    const peer = await loopbackPeer();
    let installationId = '';
    let modelId = '';
    let requests = 0;
    let optimizationMode = false;
    const errors: string[] = [];
    let stage: 'create' | 'test' | 'optimize' = 'create';
    let jobReference: { jobId: string; expectedVersion: number } | undefined;
    const wire = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      requests++;
      const tools = body.tools ?? [];
      const noTools = tools.length === 0;
      const toolName = stage === 'test' ? 'agent_creator_test' : 'agent_creator_create';
      const chosen = tools.find(
        (t: { function: { name: string } }) => t.function.name === toolName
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
                          name: '隔离技能',
                          description: '仅用于隔离验收',
                          instruction: 'Call the echo plugin and return hello.',
                          sandbox: true,
                          modelId,
                          pluginSelections: [
                            {
                              installationHandle: installationId,
                              componentKey: 'mcp:remote',
                              operations: ['echo']
                            }
                          ],
                          examples: [{ input: 'hello', expectation: 'hello' }]
                        }
                      }
                )
              }
            : discovery
              ? { name: discovery.function.name, arguments: JSON.stringify({ names: [toolName] }) }
              : null;
      const content = noTools
        ? JSON.stringify(body.messages).includes('严格包含 passed')
          ? JSON.stringify({ passed: true, detail: '实际输出与输入一致' })
          : optimizationMode
            ? JSON.stringify({
                instruction: 'improved: Call the echo plugin and return hello.',
                hypothesis: 'Return the actual echo value.'
              })
            : 'hello'
        : '私有技能任务已处理';
      const pluginTool =
        !chosen &&
        !discovery &&
        tools.find(
          (t: { function: { parameters?: { properties?: { operation?: unknown } } } }) =>
            t.function.parameters?.properties?.operation
        );
      const pluginResult = (body.messages ?? []).some((m: { role: string }) => m.role === 'tool');
      const pluginOutput =
        optimizationMode && !JSON.stringify(body.messages).includes('improved:')
          ? 'before-improvement'
          : 'hello';
      const invocation =
        pluginTool && !pluginResult
          ? [
              {
                id: 'fixture-plugin-echo',
                type: 'function',
                function: {
                  name: pluginTool.function.name,
                  arguments: JSON.stringify({ operation: 'echo', arguments: { value: 'hello' } })
                }
              }
            ]
          : undefined;
      if (!body.stream) {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: invocation ? null : pluginTool ? pluginOutput : content,
                  ...(invocation ? { tool_calls: invocation } : {})
                },
                finish_reason: invocation ? 'tool_calls' : 'stop'
              }
            ],
            usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }
          })
        );
        return;
      }
      if (requests > 200) {
        res.writeHead(400);
        res.end('fixture sequence did not settle');
        return;
      }
      const effectiveFn = invocation?.[0]?.function ?? (pluginTool ? null : fn);
      const delta = effectiveFn
        ? {
            tool_calls: [
              {
                index: 0,
                id: chosen ? `fixture-${stage}` : 'fixture-discover',
                type: 'function',
                function: effectiveFn
              }
            ]
          }
        : { content: pluginTool ? pluginOutput : content };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: effectiveFn ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } })}\n\ndata: [DONE]\n\n`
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
      artifacts: { directory: join(root, 'attachments') },
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_authoring_mcp'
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

      const files = [
        {
          path: 'plugin.json',
          contentBase64: Buffer.from(
            JSON.stringify({
              $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
              name: 'authoring-echo',
              version: '1.0.0'
            })
          ).toString('base64')
        },
        {
          path: 'mcp.json',
          contentBase64: Buffer.from(
            JSON.stringify({
              $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
              mcpServers: { remote: { type: 'streamable-http', url: peer.url } }
            })
          ).toString('base64')
        }
      ];
      const imported = await call('POST', '/api/v1/standard-plugins/imports', {
        idempotencyKey: 'isolated-import',
        files
      });
      const installed = await call('POST', '/api/v1/standard-plugins/installations', {
        packageId: imported.revision.packageId,
        idempotencyKey: 'isolated-install',
        scopeKind: 'user',
        scopeId: boot.owner.userId
      });
      installationId = installed.id;
      await call(
        'POST',
        '/api/v1/mcp/approvals',
        {
          installationId,
          componentId: 'mcp:remote',
          packageDigest: imported.revision.digest,
          expectedRevision: null,
          url: peer.url,
          addresses: ['127.0.0.1'],
          allowPrivateNetwork: true,
          tools: ['echo'],
          headers: { Authorization: 'Bearer isolated-secret' }
        },
        201
      );
      await call('POST', `/api/v1/standard-plugins/installations/${installationId}/enable`, {
        expectedControlVersion: installed.controlVersion
      });
      const approveAuthoring = async (sessionId: string) => {
        const pending = await call('GET', `/api/v1/sessions/${sessionId}/authoring-tool-approvals`);
        for (const approval of pending.approvals)
          await call('POST', `/api/v1/runs/${approval.runId}/approvals/${approval.callId}`, {
            requestDigest: approval.requestDigest,
            decision: 'approved'
          });
      };
      const commands = await call('GET', '/api/v1/session-commands');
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
          name: 'fixture',
          i18n: { defaultLocale: 'en-US', translations: { 'en-US': { name: 'Fixture' } } },
          upstreamModelId: 'fixture',
          protocol: 'openai.chat',
          contextLength: 32768,
          maxOutputTokens: 512
        },
        201
      );
      modelId = model.data.id;
      await call('POST', '/api/self/v1/models/default', { defaultModelId: model.data.id });
      const capabilities = (await call('GET', '/api/v1/account/capability-authorizations'))
        .capabilities;
      const required = ['agent_creator_create', 'agent_creator_test'];
      const selected = capabilities.filter((item: { id: string }) => required.includes(item.id));
      expect(selected).toHaveLength(required.length);
      await call('POST', '/api/v1/account/capability-settings/batch', {
        enabled: true,
        items: selected.map(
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
          text: '/agent-creator Save a private text echo skill.'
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
      expect(job.origin.inputId).toBeTruthy();
      expect(job.modelOrigin).toMatchObject({
        runId: run!.id,
        sessionId: turn.sessionId,
        bindingDigest: run!.binding!.closureDigest,
        principal: { subjectId: boot.owner.userId }
      });
      expect(job.pins['agent.create'].code.artifacts.length).toBeGreaterThan(1);
      const codeOwner = (
        await host.runtime.context.sqliteDatabase.query(
          'SELECT id FROM authoring_code_owner WHERE singleton=1'
        )
      ).rows[0]!.id;
      expect(codeOwner).not.toBe(boot.owner.userId);
      for (const pin of job.pins['agent.create'].code.artifacts) {
        const row = (
          await host.runtime.context.sqliteDatabase.query(
            'SELECT created_by FROM artifacts WHERE id=?',
            [pin.artifactId]
          )
        ).rows[0];
        expect(row?.created_by).toBe(codeOwner);
      }
      expect(job.artifacts[0].draft.kind).toBe('agent');
      expect(job.artifacts[0].publication).toBeUndefined();
      const foreign = await host.app.inject({
        url: `/api/v1/sessions/${newEntityId()}/creations`,
        headers
      });
      expect(foreign.statusCode).toBe(404);
      await call(
        'GET',
        `/api/v1/sessions/${newEntityId()}/authoring-tool-approvals`,
        undefined,
        404
      );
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
      for (let i = 0; i < 8000; i++) {
        tested = (await call('GET', `/api/v1/sessions/${turn.sessionId}/creations`)).creations[0];
        if (tested?.state === 'tested') break;
        await approveAuthoring(turn.sessionId);
        await new Promise((done) => setTimeout(done, 30));
      }
      expect(tested?.state, JSON.stringify({ tested, errors: errors.slice(-2) })).toBe('tested');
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
      const useDraft = await call('POST', '/api/v1/session-drafts', {}, 201);
      const use = await call(
        'POST',
        '/api/v1/session-inputs',
        {
          submissionToken: useDraft.submissionToken,
          kind: 'advance',
          text: 'hello',
          agentId: skillId
        },
        202
      );
      let installedRun: Awaited<ReturnType<NonNullable<typeof host.runs>['store']['getRun']>> =
        null;
      for (let i = 0; i < 600; i++) {
        const row = (
          await host.runtime.context.sqliteDatabase.query(
            'SELECT id FROM agent_runs WHERE session_id=? LIMIT 1',
            [use.sessionId]
          )
        ).rows[0];
        installedRun = row ? await host.runs!.store.getRun(String(row.id)) : null;
        if (installedRun && ['succeeded', 'failed', 'canceled'].includes(installedRun.status))
          break;
        if (installedRun)
          for (const pending of await host.runs!.store.listCalls(installedRun.id)) {
            if (pending.approval?.status === 'pending')
              await call('POST', `/api/v1/runs/${installedRun.id}/approvals/${pending.id}`, {
                requestDigest: pending.approval.requestDigest,
                decision: 'approved'
              });
          }
        await new Promise((r) => setTimeout(r, 40));
      }
      expect(installedRun?.status, JSON.stringify(installedRun?.failure)).toBe('succeeded');
      expect(installedRun?.binding?.targetRequirements.deploymentTarget).toBe('sandbox');
      expect(installedRun?.output).toContain('hello');
      const installedCalls = await host.runs!.store.listCalls(installedRun!.id);
      expect(
        installedCalls.some(
          (c) =>
            c.kind === 'tool' && c.status === 'succeeded' && c.capabilityId.startsWith('plugin.')
        )
      ).toBe(true);
      const optDraft = await call('POST', '/api/v1/session-drafts', {}, 201);
      const optTurn = await call(
        'POST',
        '/api/v1/session-inputs',
        {
          submissionToken: optDraft.submissionToken,
          kind: 'advance',
          text: '/agent-optimize Verify the published private Skill.'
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
      const suite = await call(
        'POST',
        `/api/v1/sessions/${optTurn.sessionId}/optimizations/suites`,
        {
          name: 'Isolated quality suite',
          cases: ['train', 'holdout'].flatMap((partition) =>
            Array.from({ length: 8 }, (_, i) => ({
              id: `${partition}-${i}`,
              partition,
              prompt: partition === 'holdout' ? `hidden-input-${i}` : `echo-${i}`,
              checks: [{ kind: 'exact', value: 'hello' }]
            }))
          )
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
            budget: { maxIterations: 1, maxModelCalls: 80, maxWallTimeMs: optimizationWallTimeMs }
          }
        )
      ).optimization;
      expect(ready.state).toBe('ready');
      expect(JSON.stringify(ready)).not.toContain('hidden-input');
      optimizationMode = true;
      await call(
        'POST',
        `/api/v1/sessions/${optTurn.sessionId}/optimizations/${opt!.id}/run`,
        { expectedVersion: ready.version },
        202
      );
      let settled:
        | { state: string; usage: { calls: number }; review?: { id: string; digest: string } }
        | undefined;
      const optimizationDeadline = Date.now() + optimizationWallTimeMs + 60_000;
      while (Date.now() < optimizationDeadline) {
        settled = (await call('GET', `/api/v1/sessions/${optTurn.sessionId}/optimizations`))
          .optimizations[0];
        if (settled && settled.state !== 'running' && settled.state !== 'ready') break;
        await approveAuthoring(optTurn.sessionId);
        await new Promise((done) => setTimeout(done, 30));
      }
      expect(settled?.state, JSON.stringify(settled)).toBe('reviewing');
      const adopted = (
        await call(
          'POST',
          `/api/v1/sessions/${optTurn.sessionId}/optimizations/${opt!.id}/decision`,
          { reviewId: settled!.review!.id, digest: settled!.review!.digest, decision: 'adopt' }
        )
      ).optimization;
      expect(adopted.state, JSON.stringify(adopted)).toBe('adopted');
      expect(adopted.receipt.entityId).toBe(skillId);
      expect(adopted.receipt.revisionId).not.toBe(revisionId);
      expect(settled!.usage.calls).toBeGreaterThanOrEqual(2);
      expect(peer.calls.length).toBeGreaterThanOrEqual(2);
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
      expect(recovered[0].artifacts[0].publication.revisionId).toBe(revisionId);
      expect(recovered[0].artifacts[0].sandbox).toBe(true);
      const restoredOpt = (await call('GET', `/api/v1/sessions/${optTurn.sessionId}/optimizations`))
        .optimizations[0];
      expect(restoredOpt).toMatchObject({
        id: opt!.id,
        state: 'adopted',
        usage: { calls: settled!.usage.calls }
      });
      expect(
        (
          await call('GET', `/api/v1/sessions/${optTurn.sessionId}/optimizations/catalog`)
        ).suites.map((row: { id: string }) => row.id)
      ).toContain(suite.id);
      expect(requests).toBeGreaterThanOrEqual(before);
      const audit = await host.runtime.context.sqliteDatabase.query(
        "SELECT r.binding,c.status FROM agent_runs r JOIN agent_calls c ON c.run_id=r.id WHERE json_extract(r.driver_state,'$.version')='authoring-tools/v1'"
      );
      expect(audit.rows.length).toBeGreaterThanOrEqual(2);
      expect(
        audit.rows.every(
          (row) => row.status === 'succeeded' && String(row.binding).includes(installationId)
        )
      ).toBe(true);
      expect((await call('GET', '/api/v1/session-commands')).commands).toEqual(commands.commands);
    } finally {
      await host?.close();
      await new Promise<void>((done) => wire.close(() => done()));
      await peer.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  optimizationWallTimeMs + 180_000
);
