import { createServer, type ServerResponse } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { configSchema } from '@keeco/config';
import { ProviderCredentialResolver } from '@keeco/model-gateway';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function fixture(reply: () => Promise<string>) {
  const titleCalls: unknown[] = [];
  const wire = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        stream?: boolean;
        messages?: { role: string; content: unknown }[];
      };
      const title = body.messages?.some(
        (m) => m.role === 'system' && String(m.content).includes('You name conversations.')
      );
      const answer = (text: string, target: ServerResponse) => {
        const choice = {
          index: 0,
          message: { role: 'assistant', content: text },
          finish_reason: 'stop'
        };
        if (body.stream) {
          target.writeHead(200, { 'content-type': 'text/event-stream' });
          target.write(
            `data: ${JSON.stringify({ id: 'protocol-response', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }] })}\n\n`
          );
          target.end(
            `data: ${JSON.stringify({ id: 'protocol-response', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`
          );
        } else {
          target.writeHead(200, { 'content-type': 'application/json' });
          target.end(
            JSON.stringify({
              id: 'protocol-response',
              object: 'chat.completion',
              choices: [choice],
              usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 }
            })
          );
        }
      };
      if (title) {
        titleCalls.push(body);
        void reply().then(
          (text) => answer(text, response),
          () => {
            response.writeHead(503, { 'content-type': 'application/json' });
            response.end(JSON.stringify({ error: { message: 'isolated provider failure' } }));
          }
        );
      } else answer('正文回答', response);
    });
  });
  await new Promise<void>((done) => wire.listen(0, '127.0.0.1', done));
  cleanup.push(async () => {
    wire.closeAllConnections();
    await new Promise<void>((done) => wire.close(() => done()));
  });
  const address = wire.address();
  if (!address || typeof address === 'string') throw Error('provider failed to bind');
  const directory = await mkdtemp(join(tmpdir(), 'keeco-title-local-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: `title_${randomBytes(5).toString('hex')}`
    },
    personal: { dataRoot: join(directory, 'data') },
    artifacts: { directory: join(directory, 'attachments') },
    logging: { level: 'silent' }
  });
  const options = {
    admissionRuns: true,
    hostKey: {
      id: 'isolated-title',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated-title', key }),
      historical: async () => null,
      close: async () => {}
    }
  };
  let host = await startPersonalLocal(config, options);
  cleanup.push(async () => {
    await host.close();
  });
  const boot = await host.accounts.localDefault({ ip: '127.0.0.1', userAgent: 'isolated-title' });
  const headers = {
    host: '127.0.0.1',
    origin: 'http://127.0.0.1',
    cookie: `${config.identity.cookieName}=${boot.login.token}`
  };
  const me = (await host.app.inject({ method: 'GET', url: '/api/v1/me', headers })).json();
  const catalog = host.runtime.context.personalLocalModelCatalog.catalog;
  const providerId = newEntityId(),
    modelId = newEntityId();
  await catalog.createProvider({
    id: providerId,
    tenantId: boot.tenantId,
    providerKey: 'isolated-title',
    name: 'Title protocol stand-in',
    baseUrl: `http://127.0.0.1:${address.port}`,
    credentialRef: new ProviderCredentialResolver(await host.secrets!.box()).seal(
      'isolated-provider-key'
    ),
    rpmLimit: null,
    tpmLimit: null,
    spendLimitMicros: null,
    status: 'active',
    ownerUserId: null
  });
  await catalog.createModel({
    id: modelId,
    tenantId: boot.tenantId,
    providerId,
    ownerUserId: null,
    modelId: 'isolated-title-model',
    legacyModelIds: [],
    upstreamModelId: 'isolated-title-model',
    upstreamModelName: null,
    baseModelName: null,
    displayName: 'Title protocol stand-in',
    modelVendor: null,
    modelTypes: ['chat'],
    modelFeatures: [],
    protocolCapabilities: null,
    webSearchEnabled: false,
    contextLength: null,
    maxOutputTokens: null,
    modelSource: null,
    pricing: null,
    status: 'enabled'
  });
  await catalog.createManualRoute({
    tenantId: boot.tenantId,
    modelCatalogId: modelId,
    providerId,
    upstreamModelId: 'isolated-title-model',
    priority: 100,
    weight: 100,
    complianceTags: [],
    protocolCapabilities: null,
    protocol: 'openai.chat',
    status: 'enabled'
  });
  await catalog.setCatalogDefault(boot.tenantId, modelId, me.id);
  const read = async (sessionId: string) => {
    const response = await host.app.inject({
      method: 'GET',
      url: `/api/v1/sessions/${sessionId}`,
      headers
    });
    expect(response.statusCode).toBe(200);
    return response.json().session as {
      id: string;
      title: string;
      revision: number;
      mainRunId: string | null;
    };
  };
  const send = async (sessionId?: string) => {
    const draft = await host.app.inject({ method: 'POST', url: '/api/v1/session-drafts', headers });
    expect(draft.statusCode).toBe(201);
    const response = await host.app.inject({
      method: 'POST',
      url: '/api/v1/session-inputs',
      headers,
      payload: {
        submissionToken: draft.json().submissionToken,
        kind: 'advance',
        text: '帮我整理季度复盘计划',
        ...(sessionId ? { sessionId } : {})
      }
    });
    expect([200, 202]).toContain(response.statusCode);
    return response.json().sessionId as string;
  };
  const rename = async (sessionId: string, title: string) => {
    const session = await read(sessionId);
    const response = await host.app.inject({
      method: 'PATCH',
      url: `/api/v1/sessions/${sessionId}`,
      headers,
      payload: { title, expectedRevision: session.revision }
    });
    expect(response.statusCode).toBe(200);
  };
  return {
    read,
    send,
    rename,
    titleCalls,
    headers,
    setPolicy: async (policy: object) => {
      await host.runtime.context.sqliteDatabase.query(
        'INSERT INTO gateway_security_policies(tenant_id,policy) VALUES(?,?) ON CONFLICT(tenant_id) DO UPDATE SET policy=excluded.policy',
        [boot.tenantId, JSON.stringify(policy)]
      );
    },
    host: () => host,
    restart: async () => {
      await host.close();
      host = await startPersonalLocal(config, options);
    }
  };
}

describe('shared automatic title through the SQLite HTTP composition', () => {
  it('applies durable DLP to both titles and messages and retries after the resource policy permits them', async () => {
    const h = await fixture(async () => '季度复盘计划');
    await h.setPolicy({
      dlpEnabled: true,
      dlpRules: [{ name: 'isolated', kind: 'contains', pattern: '季度复盘' }]
    });
    const id = await h.send();
    await expect
      .poll(async () => {
        const runId = (await h.read(id)).mainRunId;
        return runId ? (await h.host().runs!.store.getRun(runId))?.status : null;
      })
      .toBe('failed');
    expect(h.titleCalls).toHaveLength(0);
    expect((await h.read(id)).title).toBe('新的会话');
    await h.restart();
    expect(
      (
        await h
          .host()
          .runtime.context.personalLocalModelCatalog.catalog.getSecurityPolicy(
            (
              await h.host().app.inject({ method: 'GET', url: '/api/v1/me', headers: h.headers })
            ).json().tenantId
          )
      ).dlpEnabled
    ).toBe(true);
    await h.setPolicy({});
    await h.send(id);
    await expect.poll(async () => (await h.read(id)).title).toBe('季度复盘计划');
  }, 25_000);
  it('retries on a later send when the model leaves the default title unchanged', async () => {
    let title = '新的会话';
    const h = await fixture(async () => title);
    const id = await h.send();
    await expect.poll(() => h.titleCalls.length).toBe(1);
    await expect.poll(async () => (await h.read(id)).mainRunId).not.toBeNull();
    title = '季度复盘计划';
    await h.send(id);
    await expect.poll(async () => (await h.read(id)).title).toBe(title);
    expect(h.titleCalls).toHaveLength(2);
  }, 25_000);
  it('accepts without waiting, survives run revision changes, and persists title/events across restart', async () => {
    let finish!: (title: string) => void;
    const gate = new Promise<string>((done) => {
      finish = done;
    });
    const h = await fixture(() => gate);
    const id = await h.send();
    await expect.poll(() => h.titleCalls.length).toBe(1);
    expect((await h.read(id)).title).toBe('新的会话');
    await expect.poll(async () => (await h.read(id)).mainRunId).not.toBeNull();
    finish('季度复盘计划');
    await expect.poll(async () => (await h.read(id)).title).toBe('季度复盘计划');
    const list = await h
      .host()
      .app.inject({ method: 'GET', url: '/api/v1/sessions', headers: h.headers });
    expect(list.json().sessions.find((s: { id: string }) => s.id === id).title).toBe(
      '季度复盘计划'
    );
    await h.restart();
    expect((await h.read(id)).title).toBe('季度复盘计划');
    await h.send(id);
    expect(h.titleCalls).toHaveLength(1);
  }, 25_000);

  it('protects a manual rename made while an automatic title is in flight', async () => {
    let finish!: (title: string) => void;
    const gate = new Promise<string>((done) => {
      finish = done;
    });
    const h = await fixture(() => gate);
    const id = await h.send();
    await expect.poll(() => h.titleCalls.length).toBe(1);
    await h.rename(id, '人工确定的标题');
    finish('模型标题');
    await h.restart();
    expect((await h.read(id)).title).toBe('人工确定的标题');
    const events = await h
      .host()
      .runtime.context.personalLocalSessions.store.listEvents(
        {
          tenantId: (
            await h.host().app.inject({ method: 'GET', url: '/api/v1/me', headers: h.headers })
          ).json().tenantId
        },
        id,
        { afterSeq: -1 }
      );
    expect(
      events.events
        .filter((event) => event.type === 'session.renamed')
        .map((event) => event.payload)
    ).toEqual([expect.objectContaining({ title: '人工确定的标题', source: 'manual' })]);
  }, 25_000);
});
