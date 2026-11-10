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
import { findNativeSessionsApplication } from '@keeco/plugins/composition';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';

// Deterministic transport checks persistence, policy renewal and failure handling,
// not model behavior or real-model product acceptance.
it('continues without a page, recovers after restart and requires explicit policy renewal', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-companion-continuation-'));
  const seen: string[] = [];
  const toolResults: string[] = [];
  let planned = false;
  let fail = false;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (b: Buffer) => chunks.push(b));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString());
      seen.push(body.model);
      for (const message of body.messages ?? [])
        if (message.role === 'tool') toolResults.push(String(message.content));
      if (fail) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'isolated deliberate failure' } }));
        return;
      }
      const plan = body.tools?.find((tool: { function?: { name?: string } }) =>
        /agent[._]plan$/.test(tool.function?.name ?? '')
      );
      const call = plan && !planned;
      if (call) planned = true;
      const toolCall = {
        id: 'fixture-plan',
        type: 'function',
        function: { name: plan?.function.name, arguments: '{}' }
      };
      const message = call
        ? { role: 'assistant', content: null, tool_calls: [toolCall] }
        : {
            role: 'assistant',
            content: '本轮检查完成，目标尚未完成，等待下一次检查。'
          };
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(
          `data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: call ? { role: 'assistant', tool_calls: [{ index: 0, ...toolCall }] } : message, finish_reason: null }] })}\n\n`
        );
        res.end(
          `data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } })}\n\ndata: [DONE]\n\n`
        );
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'fixture',
            object: 'chat.completion',
            model: body.model,
            choices: [{ index: 0, message, finish_reason: call ? 'tool_calls' : 'stop' }],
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
    const boot = () =>
      startPersonalLocal(
        configSchema.parse({
          logging: { level: 'silent' },
          identity: {
            mode: 'local-default',
            localOrigin: 'http://127.0.0.1',
            cookieName: 'companion_continuation'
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
    host = await boot();
    const login = await host.owners.bootstrap({ ip: null, userAgent: 'isolated' });
    let headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `companion_continuation=${login.token}`
    };
    const send = (url: string, payload: object) =>
      host!.app.inject({ method: 'POST', url, headers, payload });
    const catalog = host.runtime.context.personalLocalModelCatalog.catalog;
    const providerId = newEntityId();
    await catalog.createProvider({
      id: providerId,
      tenantId: login.owner.tenantId,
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
        tenantId: login.owner.tenantId,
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
        tenantId: login.owner.tenantId,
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
    const sessions = await findNativeSessionsApplication(host.runtime.context.appStore.catalog, {
      kind: 'local-owner',
      id: login.owner.ownerId
    });
    expect(sessions).toBeTruthy();
    const permissionPath = `/api/v1/app-store/items/${sessions!.item.id}/permissions`;
    const capabilities = (await host.app.inject({ url: permissionPath, headers })).json()
      .capabilities as {
      id: string;
      settingsRevision: number;
      definitionDigest: string;
    }[];
    const granted = await send(`${permissionPath}/batch`, {
      enabled: true,
      items: ['sessions.read', 'sessions.create', 'sessions.send'].map((id) => {
        const permission = capabilities.find((item) => item.id === id)!;
        return {
          capability: permission.id,
          revision: permission.settingsRevision,
          definitionDigest: permission.definitionDigest
        };
      })
    });
    expect(granted.statusCode, granted.body).toBe(200);
    const ensured = await send('/api/v1/personal-companion', {});
    expect(ensured.statusCode, ensured.body).toBe(200);
    const sessionId = ensured.json().companion.sessionId;
    const path = `/api/v1/sessions/${sessionId}/goals`;
    const draft = (await send('/api/v1/session-drafts', {})).json();
    const creation = {
      draftId: draft.draftId,
      creationToken: draft.submissionToken,
      objective: '持续检查本目标的状态，等待明确完成条件',
      nextWake: new Date().toISOString(),
      quota: { maxWakes: 8, maxElapsedMs: 600000 },
      continuationPolicy: { intervalMs: 1000, maxWakes: 8 }
    };
    const denied = await send(path, creation);
    expect(denied.statusCode, denied.body).toBe(403);
    const settings = defaultCompanionSettings();
    settings.enabled = true;
    settings.continuous = true;
    settings.notifications.channels = ['in-app'];
    settings.model = { mode: 'fixed', modelId: modelIds[0]! };
    const save = async (expectedRevision: number) => {
      const result = await send('/api/v1/personal-companion/settings', {
        expectedRevision,
        settings
      });
      expect(result.statusCode, result.body).toBe(200);
    };
    await save(0);
    const created = await send(path, creation);
    expect(created.statusCode, created.body).toBe(201);
    const goalId = created.json().goal.id;
    expect(created.json().goal.authorization.companionPolicy).toMatchObject({
      revision: 1,
      continuous: true
    });
    const goals = async () => (await host!.app.inject({ url: path, headers })).json().goals;
    const goal = async () => (await goals()).find((item: { id: string }) => item.id === goalId);
    const runs = async () =>
      (
        await host!.runtime.context.sqliteDatabase.query(
          'SELECT id,status FROM agent_runs WHERE session_id=?',
          [sessionId]
        )
      ).rows;
    await expect
      .poll(async () => (await runs()).filter((row) => row.status === 'succeeded').length, {
        timeout: 50000,
        interval: 250
      })
      .toBeGreaterThanOrEqual(2);
    expect(new Set(seen)).toEqual(new Set(['fixture-0']));
    expect(
      toolResults.some((result) => result.includes('"steps":[]')),
      JSON.stringify(toolResults)
    ).toBe(true);
    // No timer/pump method is called by the test: the real host did the work.
    await host.close();
    host = undefined;
    const callsAtClose = seen.length;
    host = await boot();
    const resumed = await host.owners.bootstrap({ ip: null, userAgent: 'isolated-restart' });
    expect(resumed.owner.tenantId).toBe(login.owner.tenantId);
    headers = { ...headers, cookie: `companion_continuation=${resumed.token}` };
    expect((await goal()).id).toBe(goalId);
    await expect
      .poll(() => seen.length, { timeout: 50000, interval: 250 })
      .toBeGreaterThan(callsAtClose);
    // Editing the policy cannot silently give an old goal a new model or tools.
    settings.model = { mode: 'fixed', modelId: modelIds[1]! };
    await save(1);
    await expect
      .poll(async () => (await goal()).status, { timeout: 50000, interval: 250 })
      .toBe('paused');
    expect(seen).not.toContain('fixture-1');
    let current = await goal();
    const resume = await send(`${path}/${goalId}/control`, {
      expectedRevision: current.revision,
      status: 'active'
    });
    expect(resume.statusCode, resume.body).toBe(200);
    expect(resume.json().goal.authorization.companionPolicy.revision).toBe(2);
    await expect
      .poll(() => seen.includes('fixture-1'), { timeout: 50000, interval: 250 })
      .toBe(true);
    settings.continuous = false;
    await save(2);
    await expect
      .poll(async () => (await goal()).status, { timeout: 50000, interval: 250 })
      .toBe('paused');
    current = await goal();
    const disabledResume = await send(`${path}/${goalId}/control`, {
      expectedRevision: current.revision,
      status: 'active'
    });
    expect(disabledResume.statusCode, disabledResume.body).toBe(403);
    // A failed model call must pause, not consume every wake in a retry loop.
    settings.continuous = true;
    await save(3);
    fail = true;
    const retry = await send(`${path}/${goalId}/control`, {
      expectedRevision: current.revision,
      status: 'active'
    });
    expect(retry.statusCode, retry.body).toBe(200);
    await expect
      .poll(async () => (await goal()).attention?.kind, { timeout: 50000, interval: 250 })
      .toBe('execution_failed');
    const failed = await goal();
    await expect
      .poll(
        async () => {
          const response = await host!.app.inject({ url: '/api/self/v1/notifications', headers });
          expect(response.statusCode, response.body).toBe(200);
          return response.json().data;
        },
        { timeout: 15000, interval: 250 }
      )
      .toContainEqual(
        expect.objectContaining({
          title: 'KeeCo执行失败',
          level: 'error',
          actionRoute: `/session/${sessionId}?panel=goals`
        })
      );
    expect(failed).toMatchObject({ status: 'paused', nextWake: null });
    expect(failed.authorization.companionPolicy.revision).toBe(4);
    expect((await goals()).filter((item: { id: string }) => item.id === goalId)).toHaveLength(1);
    // An acknowledged goal remains idempotent even after the policy changes.
    expect((await send(path, creation)).statusCode).toBe(200);
  } finally {
    await host?.close();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
    await rm(directory, { recursive: true, force: true });
  }
}, 300000);
