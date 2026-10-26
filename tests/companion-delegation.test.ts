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

it('delegates a companion task through the native child ledger and revokes the inherited authority', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-companion-delegation-'));
  const results: string[] = [];
  const models = new Set<string>();
  const discovered = new Set<string>();
  let delegated = false;
  let created = false;
  let childAttempted = false;
  let callId = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString());
      models.add(body.model);
      const child = JSON.stringify(body.messages).includes('你正在执行父任务委派的子任务');
      const lane = child ? 'child' : 'parent';
      const names = child
        ? ['project.create']
        : ['session.delegate', 'session.delegations', 'project.create'];
      for (const message of body.messages ?? [])
        if (message.role === 'tool') results.push(String(message.content));
      const find = (name: string) =>
        body.tools?.find(
          (tool: { function: { name: string } }) => tool.function.name === name.replaceAll('.', '_')
        )?.function.name;
      let tool: string | undefined;
      let args: object = {};
      if (!discovered.has(lane)) {
        tool = find('agent.capabilities');
        args = { names };
        discovered.add(lane);
      } else if (child && !childAttempted) {
        tool = find('project.create');
        args = { name: '子任务真实产物', description: 'isolated delegated task' };
        childAttempted = true;
      } else if (!child && !delegated) {
        tool = find('session.delegate');
        args = { task: '创建名为子任务真实产物的项目，返回项目 ID。' };
        delegated = true;
      } else if (!child && !results.some((value) => value.includes('"resultValid":true'))) {
        tool = find('session.delegations');
      } else if (!child && !created) {
        tool = find('project.create');
        args = { name: '子任务真实产物', description: 'isolated delegated task' };
        created = true;
      }
      const toolCall = {
        id: 'call-' + ++callId,
        type: 'function',
        function: { name: tool, arguments: JSON.stringify(args) }
      };
      const message = tool
        ? { role: 'assistant', content: null, tool_calls: [toolCall] }
        : {
            role: 'assistant',
            content: child
              ? '项目创建要求主任务执行。请主任务创建名为子任务真实产物的项目。'
              : '已回收子任务结果并创建项目。'
          };
      const finishReason = tool ? 'tool_calls' : 'stop';
      // A deterministic protocol fixture, with a bounded poll delay for the parent.
      setTimeout(() => {
        if (body.stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write(
            `data: ${JSON.stringify({ id: 'response', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: tool ? { role: 'assistant', tool_calls: [{ index: 0, ...toolCall }] } : message, finish_reason: null }] })}\n\n`
          );
          res.end(
            `data: ${JSON.stringify({ id: 'response', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: {}, finish_reason: finishReason }] })}\n\ndata: [DONE]\n\n`
          );
        } else {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'response',
              object: 'chat.completion',
              model: body.model,
              choices: [{ index: 0, message, finish_reason: finishReason }],
              usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }
            })
          );
        }
      }, 100);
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
    const allowed = [
      'agent.capabilities',
      'session.delegate',
      'session.delegations',
      'project.create'
    ];
    const grant = await send('/api/v1/account/capability-settings/batch', {
      enabled: true,
      items: allowed.map((id) => {
        const item = capabilities.find((capability: { id: string }) => capability.id === id);
        expect(item, id).toBeDefined();
        return {
          capability: id,
          revision: item.settingsRevision,
          definitionDigest: item.definitionDigest
        };
      })
    });
    expect(grant.statusCode, grant.body).toBe(200);
    const ensured = await send('/api/v1/personal-companion', {});
    expect(ensured.statusCode, ensured.body).toBe(200);
    const sessionId = ensured.json().companion.sessionId;
    const settings = defaultCompanionSettings();
    settings.enabled = true;
    settings.model = { mode: 'fixed', modelId: modelIds[0]! };
    settings.delegatedTools = ['session.delegate', 'session.delegations', 'project.create'];
    const saved = await send('/api/v1/personal-companion/settings', {
      expectedRevision: 0,
      settings
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const draft = await send('/api/v1/session-drafts', {});
    const accepted = await send('/api/v1/session-inputs', {
      sessionId,
      submissionToken: draft.json().submissionToken,
      kind: 'advance',
      modelId: modelIds[1],
      text: '委派子任务创建项目并读取实际结果。'
    });
    expect(accepted.statusCode, accepted.body).toBeLessThan(300);
    const db = host.runtime.context.sqliteDatabase;
    let childRunId: string | undefined;
    await expect
      .poll(
        async () => {
          const rows = await db.query(
            'SELECT child_run_id,state,result_valid FROM session_delegations WHERE session_id=?',
            [sessionId]
          );
          const row = rows.rows[0];
          childRunId = row?.['child_run_id'] as string | undefined;
          return row?.['state'];
        },
        { timeout: 30000, interval: 100 }
      )
      .toBe('settled');
    expect(childRunId).toBeTruthy();
    const child = await host.runs!.store.getRun(childRunId!);
    expect(child!.status).toBe('succeeded');
    expect(child!.input.sessionContext!.parentRunId).toBeTruthy();
    expect(models).toEqual(new Set(['fixture-1']));
    const parent = await host.runs!.store.getRun(child!.input.sessionContext!.parentRunId!);
    expect(child!.input.sessionContext!.answeringInputSeq).toBe(
      parent!.input.sessionContext!.answeringInputSeq
    );
    expect(child!.binding!.tools.some((tool) => tool.capability === 'project.create')).toBe(true);
    expect(child!.binding!.tools.some((tool) => tool.capability === 'project.update')).toBe(false);
    expect(child!.binding!.tools.some((tool) => tool.capability === 'session.question')).toBe(
      false
    );
    await expect
      .poll(async () => (await host!.runs!.store.getRun(parent!.id))?.status, { timeout: 15000 })
      .toBe('succeeded');
    expect(
      (await db.query('SELECT id FROM projects WHERE name=?', ['子任务真实产物'])).rows,
      JSON.stringify({ results: [...new Set(results)] })
    ).toHaveLength(1);
    expect(results.some((value) => value.includes('需要由当前账号的主会话执行'))).toBe(true);
    expect(
      results.some((value) => value.includes('"resultValid":true')),
      results.join('\n')
    ).toBe(true);
    const policy = host.runtime.context.h2h.execution;
    await expect(policy.assertTool(child!, 'project.create')).resolves.toBeUndefined();
    await expect(policy.assertTool(child!, 'project.update')).rejects.toThrow(
      'companion_capability_denied'
    );
    const revoked = await send('/api/v1/personal-companion/settings', {
      expectedRevision: 1,
      settings: { ...settings, delegatedTools: [] }
    });
    expect(revoked.statusCode, revoked.body).toBe(200);
    await expect(policy.assertTool(child!, 'project.create')).rejects.toThrow(
      'companion_policy_changed'
    );
    expect(await host.runs!.store.revalidateSessionRun!(child!.id)).toMatchObject({ ok: false });
  } finally {
    await host?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
}, 90000);
