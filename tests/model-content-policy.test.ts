import { createServer } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import { newEntityId } from '@keeco/ids';
import {
  InMemoryModelCatalogStore,
  ModelCatalogService,
  ProviderCredentialResolver,
  ProviderProbe,
  TenantScopeModelAccessPolicy,
  createAdHocModelCall,
  createDatabaseModelClient,
  createDispatchModelClient,
  createNativeModelCall,
  gatewaySecurityPolicySchema,
  createMeteredModelClient
} from '@keeco/model-gateway';
import type { ModelGenerateRequest, ModelStreamDelta } from '@keeco/agent-protocol';
import type { NativeReceipt } from '@keeco/model-adapters';
import type { UsageRecorder } from '@keeco/usage';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function fixture() {
  const home = newEntityId(),
    enterprise = newEntityId(),
    userId = newEntityId();
  const actor = { tenantId: enterprise, userId, admin: false, managementScope: 'own' as const };
  let policy = gatewaySecurityPolicySchema.parse({
    dlpEnabled: true,
    dlpRules: [{ name: 'isolated content', kind: 'contains', pattern: 'SECRET' }]
  });
  let output = 'allowed answer';
  let interleave = false;
  let beforeReply = async () => {};
  const requests: unknown[] = [];
  const wire = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
    requests.push(body);
    await beforeReply();
    if (body.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const text of [output.slice(0, 3), output.slice(3)]) {
        res.write(
          `data: ${JSON.stringify({ id: 'external-wire-reply', choices: [{ index: 0, delta: { content: text }, finish_reason: null }] })}\n\n`
        );
        if (interleave)
          res.write(
            `data: ${JSON.stringify({ choices: [{ index: 0, delta: { reasoning_content: 'safe reasoning' }, finish_reason: null }] })}\n\n`
          );
      }
      res.end(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } })}\n\ndata: [DONE]\n\n`
      );
    } else {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify(
          body.input
            ? {
                data: [{ index: 0, embedding: [0.1, 0.2] }],
                usage: { prompt_tokens: 5, total_tokens: 5 }
              }
            : {
                choices: [
                  { message: { role: 'assistant', content: output }, finish_reason: 'stop' }
                ],
                usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }
              }
        )
      );
    }
  });
  await new Promise<void>((done) => wire.listen(0, '127.0.0.1', done));
  cleanup.push(async () => {
    wire.closeAllConnections();
    await new Promise<void>((done) => wire.close(() => done()));
  });
  const address = wire.address();
  if (!address || typeof address === 'string') throw Error('wire did not bind');
  const store = new InMemoryModelCatalogStore();
  const readPolicy = vi.spyOn(store, 'getSecurityPolicy').mockImplementation(async () => policy);
  const credentials = new ProviderCredentialResolver(
    new SecretsBox({ masterKey: generateMasterKey() })
  );
  const access = new TenantScopeModelAccessPolicy(store, async () => [
    { tenantId: home, userId },
    actor
  ]);
  const catalog = new ModelCatalogService(
    store,
    credentials,
    new ProviderProbe({ store, credentials }),
    access
  );
  const provider = await catalog.createProvider(actor, {
    providerKey: 'isolated',
    name: 'isolated',
    baseUrl: `http://127.0.0.1:${address.port}`,
    apiKey: 'isolated-key'
  });
  const model = await catalog.createModel(actor, {
    providerId: provider.id,
    modelId: 'isolated',
    name: { zh: 'isolated' },
    upstreamModelId: 'isolated',
    protocol: 'openai.chat'
  });
  const embedding = await catalog.createModel(actor, {
    providerId: provider.id,
    modelId: 'embedding',
    name: { zh: 'embedding' },
    upstreamModelId: 'embedding',
    protocol: 'openai.embeddings'
  });
  const principal = { tenantId: home, userId };
  const writeOutput = vi.fn(async (_principal, response) => response);
  const deps = { store, policy: access, credentials, writeOutput };
  const adHoc = createAdHocModelCall(deps);
  const client = createDispatchModelClient({
    ...deps,
    fallbackPrincipal: principal,
    resolveDefaultIdentifier: async () => model.id
  });
  const database = createDatabaseModelClient({
    store,
    policy: access,
    credentials,
    principal,
    identifier: model.id
  });
  const receipts: NativeReceipt[] = [];
  const native = createNativeModelCall({
    ...deps,
    onStart: async () => ({
      settle: async (receipt) => {
        receipts.push(receipt);
      }
    })
  });
  const request = (
    text: string,
    onDelta?: (delta: ModelStreamDelta) => void
  ): ModelGenerateRequest & { stream: boolean } => ({
    transcript: [{ role: 'user', content: text }],
    tools: [],
    stream: true,
    ...(onDelta ? { onDelta } : {})
  });
  return {
    requests,
    readPolicy,
    writeOutput,
    receipts,
    enterprise,
    principal,
    provider,
    model,
    embedding,
    output: (text: string) => {
      output = text;
    },
    interleave: () => {
      interleave = true;
    },
    policy: (value: unknown) => {
      policy = gatewaySecurityPolicySchema.parse(value);
    },
    beforeReply: (fn: () => Promise<void>) => {
      beforeReply = fn;
    },
    request,
    client,
    database,
    adHoc,
    native
  };
}

describe('resource-owned content policy at model egress', () => {
  it.each(['dispatched', 'ad-hoc', 'database'] as const)(
    '%s refuses before the wire using the model owner policy',
    async (kind) => {
      const h = await fixture();
      const request = h.request('SECRET personal text');
      const result =
        kind === 'ad-hoc'
          ? h.adHoc({ ...h.principal, modelIdentifier: h.model.id, generate: request })
          : (kind === 'database' ? h.database : h.client).generate(request);
      await expect(result).rejects.toMatchObject({ code: 'model_dlp_input_denied', status: 403 });
      expect(h.requests).toHaveLength(0);
      expect(h.readPolicy.mock.calls.every(([tenant]) => tenant === h.enterprise)).toBe(true);
    }
  );
  it('refuses tool arguments and instructions without a provider request', async () => {
    const h = await fixture();
    for (const extra of [
      { instructions: ['SECRET instruction'] },
      {
        transcript: [
          { role: 'assistant' as const, content: 'visible', reasoning: 'SECRET continuity' }
        ]
      },
      { transcript: [{ role: 'tool' as const, content: 'SECRET result' }] }
    ])
      await expect(h.client.generate({ ...h.request('normal'), ...extra })).rejects.toMatchObject({
        code: 'model_dlp_input_denied'
      });
    expect(h.requests).toHaveLength(0);
  });
  it('refuses native opaque media before transmitting it under a text DLP policy', async () => {
    const h = await fixture();
    await expect(
      h.native({
        ...h.principal,
        modelIdentifier: h.model.id,
        request: {
          protocol: 'openai.chat',
          body: {
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' } }
                ]
              }
            ]
          }
        }
      })
    ).rejects.toMatchObject({ code: 'model_dlp_transport_unsupported' });
    expect(h.requests).toHaveLength(0);
  });
  it('blocks split streaming output before previews or persisted media, preserving burned usage', async () => {
    const h = await fixture();
    h.output('SECRET');
    const onDelta = vi.fn();
    await expect(h.client.generate(h.request('allowed', onDelta))).rejects.toMatchObject({
      code: 'model_dlp_output_denied',
      status: 403,
      usage: { totalTokens: 8 }
    });
    expect(h.requests).toHaveLength(1);
    expect(onDelta).not.toHaveBeenCalled();
    expect(h.writeOutput).not.toHaveBeenCalled();
  });
  it('rechecks a newly enabled policy after an asynchronous dispatch guard', async () => {
    const h = await fixture();
    h.policy({});
    await expect(
      h.adHoc({
        ...h.principal,
        modelIdentifier: h.model.id,
        generate: {
          ...h.request('SECRET'),
          beforeDispatch: async () => {
            h.policy({
              dlpEnabled: true,
              dlpRules: [{ name: 'enabled', kind: 'contains', pattern: 'SECRET' }]
            });
          }
        }
      })
    ).rejects.toMatchObject({ code: 'model_dlp_input_denied' });
    expect(h.requests).toHaveLength(0);
  });
  it('fails closed when policy storage is unavailable', async () => {
    const h = await fixture();
    h.readPolicy.mockRejectedValue(new Error('synthetic database failure'));
    await expect(h.client.generate(h.request('allowed'))).rejects.toMatchObject({
      code: 'model_dlp_policy_unavailable'
    });
    expect(h.requests).toHaveLength(0);
  });
  it('allows normal responses and preserves streaming deltas', async () => {
    const h = await fixture();
    const onDelta = vi.fn();
    expect(await h.client.generate(h.request('allowed', onDelta))).toMatchObject({
      content: 'allowed answer'
    });
    expect(onDelta.mock.calls.map(([delta]) => delta.text ?? '').join('')).toBe('allowed answer');
    expect(h.writeOutput).toHaveBeenCalledTimes(1);
  });
  it('records a blocked request as refused with no usage and keeps a blocked response actual usage', async () => {
    const h = await fixture();
    const record = vi.fn(async (_input: Parameters<UsageRecorder['record']>[0]) => {});
    const client = createMeteredModelClient(
      h.client,
      { record },
      {
        tenantId: h.principal.tenantId,
        requestId: 'isolated-meter-request',
        modelId: h.model.id,
        protocol: 'openai.chat'
      }
    );
    await expect(client.generate(h.request('SECRET'))).rejects.toMatchObject({
      code: 'model_dlp_input_denied'
    });
    expect(record.mock.calls[0]?.[0]).toMatchObject({
      status: 'refused',
      errorCode: 'model_dlp_input_denied',
      usage: { totalTokens: 0 }
    });
    h.output('SECRET');
    await expect(client.generate(h.request('allowed'))).rejects.toMatchObject({
      code: 'model_dlp_output_denied'
    });
    expect(record.mock.calls[1]?.[0]).toMatchObject({
      status: 'refused',
      errorCode: 'model_dlp_output_denied',
      usage: { totalTokens: 8 }
    });
  });
  it('also protects a personal provider address without a catalog model and rejects opaque media', async () => {
    const h = await fixture();
    await expect(
      h.adHoc({
        ...h.principal,
        modelIdentifier: `personal/${h.provider.id}/uncatalogued`,
        generate: h.request('SECRET')
      })
    ).rejects.toMatchObject({ code: 'model_dlp_input_denied' });
    await expect(
      h.client.generate({
        ...h.request('allowed'),
        transcript: [
          {
            role: 'user',
            content: '',
            contentParts: [
              {
                type: 'image',
                source: { kind: 'inline', mediaType: 'image/png', data: 'aGVsbG8=' }
              }
            ]
          }
        ]
      })
    ).rejects.toMatchObject({ code: 'model_dlp_transport_unsupported' });
    expect(h.requests).toHaveLength(0);
  });
  it.each(['openai.chat', 'openai.embeddings'])(
    'native %s applies the same input rule before dispatch',
    async (protocol) => {
      const h = await fixture();
      await expect(
        h.native({
          ...h.principal,
          modelIdentifier: protocol === 'openai.chat' ? h.model.id : h.embedding.id,
          request: {
            protocol,
            body:
              protocol === 'openai.chat'
                ? { messages: [{ role: 'user', content: 'SECRET' }] }
                : { input: 'SECRET' }
          }
        })
      ).rejects.toMatchObject({ code: 'model_dlp_input_denied' });
      expect(h.requests).toHaveLength(0);
    }
  );
  it('native streaming blocks text split by interleaved reasoning and settles the refusal as failed', async () => {
    const h = await fixture();
    h.output('SECRET');
    h.interleave();
    await expect(
      h.native({
        ...h.principal,
        modelIdentifier: h.model.id,
        request: {
          protocol: 'openai.chat',
          body: { stream: true, messages: [{ role: 'user', content: 'allowed' }] }
        }
      })
    ).rejects.toMatchObject({ code: 'model_dlp_output_denied' });
    expect(h.receipts).toHaveLength(1);
    expect(h.receipts[0]).toMatchObject({ status: 'failed', errorCode: 'model_dlp_output_denied' });
  });
});
