import { expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { defaultCompanionSettings } from '@keeco/contracts';
import { ProviderCredentialResolver } from '@keeco/model-gateway';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';

it('executes the selected companion model through native Session/Run, preserves explicit override and fences paused tools', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-companion-execution-'));
  const seen: string[] = [];
  const planned = new Set<string>();
  const created = new Set<string>();
  const discovered = new Set<string>();
  let protocolCall = 0;
  const toolNames: string[][] = [];
  const toolResults: string[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (b: Buffer) => chunks.push(b));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString());
      seen.push(body.model);
      for (const message of body.messages ?? [])
        if (message.role === 'tool') toolResults.push(String(message.content));
      toolNames.push(
        (body.tools ?? []).map(
          (tool: { function?: { name?: string }; name?: string }) =>
            tool.function?.name ?? tool.name
        )
      );
      const planTool = body.tools?.find((tool: { function?: { name?: string } }) =>
        /agent[._]plan$/.test(tool.function?.name ?? '')
      );
      const createTool = body.tools?.find((tool: { function?: { name?: string } }) =>
        /project[._]create$/.test(tool.function?.name ?? '')
      );
      const discoveryTool = body.tools?.find((tool: { function?: { name?: string } }) =>
        /agent[._]capabilities$/.test(tool.function?.name ?? '')
      );
      const discover = body.model === 'fixture-1' && discoveryTool && !discovered.has(body.model);
      if (discover) discovered.add(body.model);
      const create = !discover && createTool && !created.has(body.model);
      if (create) created.add(body.model);
      const call = discover || create || (planTool && !planned.has(body.model));
      if (call) planned.add(body.model);
      const toolCall = {
        id: 'protocol-call-' + ++protocolCall,
        type: 'function',
        function: {
          name: discover
            ? discoveryTool.function.name
            : create
              ? createTool.function.name
              : planTool?.function.name,
          arguments: discover
            ? JSON.stringify({ names: ['project.create'] })
            : create
              ? JSON.stringify({ name: '分身委托项目', description: 'isolated task' })
              : '{}'
        }
      };
      const message = call
        ? { role: 'assistant', content: null, tool_calls: [toolCall] }
        : { role: 'assistant', content: '已读取计划并整理本次任务的三个步骤。' };
      const finishReason = call ? 'tool_calls' : 'stop';
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(
          `data: ${JSON.stringify({ id: 'protocol-response', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: call ? { role: 'assistant', tool_calls: [{ index: 0, ...toolCall }] } : message, finish_reason: null }] })}\n\n`
        );
        res.end(
          `data: ${JSON.stringify({ id: 'protocol-response', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: {}, finish_reason: finishReason }] })}\n\ndata: [DONE]\n\n`
        );
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'protocol-response',
            object: 'chat.completion',
            model: body.model,
            choices: [{ index: 0, message, finish_reason: finishReason }],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }
          })
        );
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('address');
  const key = randomBytes(32);
  let host: PersonalLocalRuntime | undefined;
  try {
    host = await startPersonalLocal(
      configSchema.parse({
        logging: { level: 'silent' },
        identity: {
          mode: 'local-default',
          localOrigin: 'http://127.0.0.1',
          cookieName: 'companion_execution'
        },
        personal: { dataRoot: join(directory, 'data') },
        artifacts: { directory: join(directory, 'attachments') }
      }),
      {
        admissionRuns: true,
        hostKey: {
          id: 'test-only',
          state: async () => 'available',
          current: async () => ({ keyId: 'test-only', key }),
          historical: async () => null,
          close: async () => {}
        }
      }
    );
    const login = await host.accounts.localDefault({ ip: null, userAgent: 'isolated' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `companion_execution=${login.login.token}`
    };
    const send = (url: string, payload: object) =>
      host!.app.inject({ method: 'POST', url, headers, payload });
    const catalog = host.runtime.context.personalLocalModelCatalog.catalog;
    const providerId = newEntityId();
    await catalog.createProvider({
      id: providerId,
      tenantId: login.tenantId,
      providerKey: 'isolated-companion',
      name: 'Protocol fixture',
      baseUrl: `http://127.0.0.1:${address.port}`,
      credentialRef: new ProviderCredentialResolver(await host.secrets!.box()).seal('fixture-only'),
      rpmLimit: null,
      tpmLimit: null,
      spendLimitMicros: null,
      status: 'active',
      ownerUserId: null
    });
    const modelIds = [newEntityId(), newEntityId()];
    for (const [index, id] of modelIds.entries()) {
      await catalog.createModel({
        id,
        tenantId: login.tenantId,
        providerId,
        ownerUserId: null,
        modelId: `fixture-${index}`,
        legacyModelIds: [],
        upstreamModelId: `fixture-${index}`,
        upstreamModelName: null,
        baseModelName: null,
        name: `Model ${index}`,
        modelVendor: null,
        modelTypes: ['chat'],
        modelFeatures: [],
        protocolCapabilities: null,
        webSearchEnabled: false,
        contextLength: 128000,
        maxOutputTokens: 16000,
        modelSource: null,
        pricing: null,
        status: 'enabled'
      });
      await catalog.createManualRoute({
        tenantId: login.tenantId,
        modelCatalogId: id,
        providerId,
        upstreamModelId: `fixture-${index}`,
        priority: 100,
        weight: 100,
        complianceTags: [],
        protocolCapabilities: null,
        protocol: 'openai.chat',
        status: 'enabled'
      });
    }
    const capabilities = (
      await host.app.inject({ url: '/api/v1/account/capability-authorizations', headers })
    ).json().capabilities;
    const plan = capabilities.find((item: { id: string }) => item.id === 'agent.plan');
    const discovery = capabilities.find((item: { id: string }) => item.id === 'agent.capabilities');
    expect(plan).toBeDefined();
    const granted = await send('/api/v1/account/capability-settings/batch', {
      enabled: true,
      items: [
        {
          capability: discovery.id,
          revision: discovery.settingsRevision,
          definitionDigest: discovery.definitionDigest
        },
        {
          capability: plan.id,
          revision: plan.settingsRevision,
          definitionDigest: plan.definitionDigest
        }
      ]
    });
    expect(granted.statusCode, granted.body).toBe(200);
    const ensured = await send('/api/v1/personal-companion', {});
    expect(ensured.statusCode, ensured.body).toBe(200);
    const sessionId = ensured.json().companion.sessionId;
    const settings = defaultCompanionSettings();
    settings.enabled = true;
    settings.model = { mode: 'fixed', modelId: modelIds[0]! };
    const saved = await send('/api/v1/personal-companion/settings', {
      expectedRevision: 0,
      settings
    });
    expect(saved.statusCode, saved.body).toBe(200);
    let revision = 1;
    for (const [turn, explicit] of [undefined, modelIds[1], modelIds[1]].entries()) {
      const toolsBeforeTurn = toolNames.length;
      if (turn === 1) {
        const create = capabilities.find((item: { id: string }) => item.id === 'project.create');
        expect(create).toBeDefined();
        const grant = await send('/api/v1/account/capability-settings/batch', {
          enabled: true,
          items: [
            {
              capability: create.id,
              revision: create.settingsRevision,
              definitionDigest: create.definitionDigest
            }
          ]
        });
        expect(grant.statusCode, grant.body).toBe(200);
        settings.delegatedTools = ['project.create'];
        const delegated = await send('/api/v1/personal-companion/settings', {
          expectedRevision: revision,
          settings
        });
        expect(delegated.statusCode, delegated.body).toBe(200);
        revision++;
      }
      if (turn === 2) {
        const current = (
          await host.app.inject({ url: '/api/v1/account/capability-authorizations', headers })
        )
          .json()
          .capabilities.find((item: { id: string }) => item.id === 'project.create');
        const revokedGrant = await send('/api/v1/account/capability-settings/batch', {
          enabled: false,
          items: [
            {
              capability: current.id,
              revision: current.settingsRevision,
              definitionDigest: current.definitionDigest
            }
          ]
        });
        expect(revokedGrant.statusCode, revokedGrant.body).toBe(200);
        discovered.delete('fixture-1');
        created.delete('fixture-1');
        planned.delete('fixture-1');
      }
      const draft = await send('/api/v1/session-drafts', {});
      const accepted = await send('/api/v1/session-inputs', {
        sessionId,
        submissionToken: draft.json().submissionToken,
        kind: 'advance',
        text: explicit ? '创建一个名为分身委托项目的 KeeCo 项目。' : '整理本次任务的三个步骤。',
        ...(explicit ? { modelId: explicit } : {})
      });
      expect(accepted.statusCode, accepted.body).toBeLessThan(300);
      let run: Awaited<ReturnType<NonNullable<PersonalLocalRuntime['runs']>['store']['getRun']>> =
        null;
      await expect
        .poll(
          async () => {
            const detail = await host!.app.inject({
              url: `/api/v1/sessions/${sessionId}`,
              headers
            });
            const id = detail.json().session.mainRunId;
            if (id) run = await host!.runs!.store.getRun(id);
            return (
              run?.idempotencyKey === `session-input:${accepted.json().inputId}` &&
              ['succeeded', 'failed', 'canceled'].includes(run.status)
            );
          },
          { timeout: 30000, interval: 100 }
        )
        .toBe(true);
      expect(
        run!.status,
        JSON.stringify({
          model: explicit,
          output: run!.output,
          validation: await host.runs!.store.revalidateSessionRun!(run!.id),
          events: await host.runs!.store.listEvents(run!.id, -1, 20),
          toolResults
        })
      ).toBe('succeeded');
      if (explicit)
        expect(run!.input.sessionContext!.answeringInputSeq).toBeGreaterThan(
          run!.input.sessionContext!.sourceInputSeq
        );
      expect(run!.binding!.tools.some((tool) => tool.capability === 'agent.plan')).toBe(true);
      expect(
        toolResults.some((result) => result.includes('"steps":[]')),
        JSON.stringify({ toolNames, toolResults })
      ).toBe(true);
      expect(run!.binding!.tools.some((tool) => tool.capability === 'project.create')).toBe(
        !!explicit
      );
      expect(run!.binding!.tools.some((tool) => tool.capability === 'project.update')).toBe(false);
      expect(seen).toContain(explicit ? 'fixture-1' : 'fixture-0');
      const policy = host.runtime.context.h2h.execution;
      expect(run!.binding!.tools.some((tool) => tool.capability === 'session.delegate')).toBe(false);
      await expect(policy.assertTool(run!, 'session.delegate')).rejects.toThrow(
        'companion_capability_denied'
      );
      await expect(policy.assertTool(run!, 'agent.plan')).resolves.toBeUndefined();
      if (explicit) {
        const projects = await host.runtime.context.sqliteDatabase.query(
          'SELECT id,name FROM projects WHERE name=?',
          ['分身委托项目']
        );
        expect(projects.rows, JSON.stringify({ toolNames, toolResults })).toHaveLength(1);
        expect(toolResults.some((result) => result.includes(String(projects.rows[0]!['id'])))).toBe(
          true
        );
        if (turn === 2)
          expect(toolNames.slice(toolsBeforeTurn).flat()).not.toContain('project_create');
        await expect(policy.assertTool(run!, 'project.create')).resolves.toBeUndefined();
        await expect(policy.assertTool(run!, 'project.update')).rejects.toThrow(
          'companion_capability_denied'
        );
        if (turn === 1) continue;
        const revoked = await send('/api/v1/personal-companion/settings', {
          expectedRevision: revision,
          settings: { ...settings, delegatedTools: [] }
        });
        expect(revoked.statusCode, revoked.body).toBe(200);
        revision++;
        await expect(policy.assertTool(run!, 'project.create')).rejects.toThrow(
          'companion_policy_changed'
        );
        expect(await host.runs!.store.revalidateSessionRun!(run!.id)).toMatchObject({ ok: false });
        const paused = await send('/api/v1/personal-companion/settings', {
          expectedRevision: revision,
          settings: { ...settings, enabled: false }
        });
        expect(paused.statusCode, paused.body).toBe(200);
        await expect(policy.assertTool(run!, 'agent.plan')).rejects.toThrow(
          'companion_policy_changed'
        );
        const resumed = await send('/api/v1/personal-companion/settings', {
          expectedRevision: revision + 1,
          settings
        });
        expect(resumed.statusCode, resumed.body).toBe(200);
        await expect(policy.assertTool(run!, 'agent.plan')).rejects.toThrow(
          'companion_policy_changed'
        );
      }
    }
  } finally {
    await host?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
}, 90000);
