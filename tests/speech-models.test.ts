import { randomBytes } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SecretsBox } from '@keeco/secrets';
import { AsrEventQueue, type AsrStreamClient } from '@keeco/asr';
import { InMemoryUsageStore, UsageMeter } from '@keeco/usage';
import type { QuotaGuard } from '@keeco/quota';
import type { TraceSink } from '@keeco/model-gateway';
import {
  InMemoryModelCatalogStore,
  ModelCatalogService,
  ProviderCredentialResolver,
  ProviderProbe,
  TenantScopeModelAccessPolicy,
  gatewaySecurityPolicySchema
} from '@keeco/model-gateway';
import { CatalogSpeechModels, REALTIME_ASR_PROTOCOL } from '../apps/api/src/speech-models.js';
const closes: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closes.splice(0).map((close) => close()));
  vi.useRealTimers();
});
async function world(usageMeter?: UsageMeter, providerDirect = false) {
  const tenantId = newEntityId(),
    userId = newEntityId();
  const actor = {
    tenantId,
    userId,
    admin: true,
    managementScope: providerDirect ? ('own' as const) : ('platform' as const)
  };
  const store = new InMemoryModelCatalogStore();
  const credentials = new ProviderCredentialResolver(
    new SecretsBox({ masterKey: randomBytes(32).toString('base64') })
  );
  let member = true;
  let granted = true;
  const policy = new TenantScopeModelAccessPolicy(
    store,
    async (principal) => (member ? [principal] : []),
    async () => true,
    async () => granted
  );
  const catalog = new ModelCatalogService(
    store,
    credentials,
    new ProviderProbe({ store, credentials }),
    policy
  );
  const provider = await catalog.createProvider(actor, {
    providerKey: 'speech',
    name: 'Enterprise speech',
    baseUrl: 'https://speech.example/compatible-mode/v1',
    apiKey: 'isolated-secret-voice'
  });
  const model = await catalog.createModel(actor, {
    providerId: provider.id,
    modelId: 'speech',
    name: 'Paraformer',
    upstreamModelId: 'paraformer-realtime-v2',
    protocol: REALTIME_ASR_PROTOCOL
  });
  const text = await catalog.createModel(actor, {
    providerId: provider.id,
    modelId: 'text',
    name: 'Chat',
    upstreamModelId: 'chat',
    protocol: 'openai.chat'
  });
  const file = await catalog.createModel(actor, {
    providerId: provider.id,
    modelId: 'file',
    name: 'File transcription',
    upstreamModelId: 'file',
    protocol: 'openai.audio.transcriptions'
  });
  const queue = new AsrEventQueue();
  const upstream: AsrStreamClient = {
    sendAudio: vi.fn(async () => {}),
    finish: async () => {
      queue.push({ kind: 'final', text: '尾句' });
      queue.push({ kind: 'ended' });
      queue.end();
    },
    events: () => queue.iterator(),
    close: vi.fn(async () => {
      queue.end();
    })
  };
  const dial = vi.fn(async () => upstream);
  const trace = vi.fn<TraceSink['write']>(async () => {});
  const quota = vi.fn<QuotaGuard['enforceRequest']>(async () => ({
    allowed: true,
    remaining: 99,
    resetAtMs: Date.now() + 60000,
    retryAfterMs: 0
  }));
  const speech = new CatalogSpeechModels({
    ...(usageMeter ? { usageMeter } : {}),
    store,
    policy,
    credentials,
    dial,
    quotaGuard: { enforceRequest: quota },
    traceSink: { write: trace }
  });
  return {
    actor,
    store,
    catalog,
    provider,
    model,
    text,
    file,
    speech,
    upstream,
    dial,
    trace,
    quota,
    queue,
    revoke: () => {
      granted = false;
    },
    leave: () => {
      member = false;
    },
    async open() {
      const client = await speech.open(actor, model.id);
      closes.push(() => client.close());
      return client;
    }
  };
}

it('settles the selected ASR catalog model from cumulative provider duration and never relays billing frames', async () => {
  const ledger = new InMemoryUsageStore();
  const meter = new UsageMeter(ledger);
  const w = await world(meter);
  await w.catalog.updateModel(w.actor, w.model.id, {
    pricing: {
      currency: 'CNY',
      inferencePricing: {
        [REALTIME_ASR_PROTOCOL]: { unit: 'audio_second', pricePerUnit: '0.00033' }
      }
    }
  });
  const client = await w.open();
  await client.sendAudio(Buffer.alloc(3 * 32000));
  w.queue.push({ kind: 'usage', audioSeconds: 1 });
  w.queue.push({ kind: 'usage', audioSeconds: 3 });
  w.queue.push({ kind: 'usage', audioSeconds: 3 });
  await client.finish();
  const events = [];
  for await (const event of client.events()) events.push(event);
  await client.close();
  expect(events.map((event) => event.kind)).toEqual(['final', 'ended']);
  expect(await ledger.list(w.actor.tenantId)).toMatchObject([
    {
      modelCatalogId: w.model.id,
      protocol: REALTIME_ASR_PROTOCOL,
      measurements: [{ unit: 'audio-second', quantity: '3' }],
      costDecimal: '0.000990000000'
    }
  ]);
  expect(w.trace.mock.calls.at(-1)?.[0]).toMatchObject({
    responseSummary: { billedAudioSeconds: 3, costAvailable: true }
  });
});

it('refuses DLP-protected audio before opening an uninspectable upstream stream', async () => {
  const h = await world();
  vi.spyOn(h.store, 'getSecurityPolicy').mockResolvedValue(
    gatewaySecurityPolicySchema.parse({
      dlpEnabled: true,
      dlpRules: [{ name: 'isolated', kind: 'contains', pattern: 'SECRET' }]
    })
  );
  await expect(h.speech.open(h.actor, h.model.id)).rejects.toMatchObject({ code: 'asr_invalid' });
  expect(h.dial).not.toHaveBeenCalled();
});

it.each([false, true])(
  'keeps provider-direct billing distinct from upstream failure (%s)',
  async (failed) => {
    const ledger = new InMemoryUsageStore();
    const w = await world(new UsageMeter(ledger), true);
    const client = await w.open();
    await client.sendAudio(Buffer.alloc(32000));
    if (failed) {
      w.queue.push({ kind: 'error', cause: new Error('provider rejected audio') });
      w.queue.end();
    } else {
      w.queue.push({ kind: 'usage', audioSeconds: 1 });
      await client.finish();
    }
    for await (const _event of client.events()) {
      /* drain the real stream wrapper */
    }
    await client.close();
    expect(await ledger.list(w.actor.tenantId)).toMatchObject([
      { billingMode: 'provider-direct', costMicros: null, status: failed ? 'failed' : 'succeeded' }
    ]);
    expect(w.trace.mock.calls.at(-1)?.[0]).toMatchObject({
      status: failed ? 'failed' : 'succeeded',
      errorReason: failed ? 'asr_upstream_unavailable' : null,
      responseSummary: { providerDirect: true, billedAudioSeconds: failed ? null : 1 }
    });
  }
);
it('uses the catalog capability and enterprise policy without polluting language selection or exposing secrets', async () => {
  const w = await world();
  expect((await w.speech.list(w.actor)).map((item) => item.modelId)).toEqual([w.model.id]);
  expect(JSON.stringify(await w.speech.list(w.actor))).not.toContain('isolated-secret');
  expect((await w.speech.list(w.actor))[0]).toMatchObject({
    modelTypes: ['audio'],
    modelFeatures: ['realtime-transcription']
  });
  expect((await w.catalog.listModelsForUser(w.actor, 'execution')).map((item) => item.id)).toEqual([
    w.text.id
  ]);
  await expect(w.speech.open(w.actor, w.file.id)).rejects.toThrow();
  await expect(
    w.speech.open({ ...w.actor, tenantId: newEntityId() }, w.model.id)
  ).rejects.toThrow();
  w.revoke();
  expect(await w.speech.list(w.actor)).toEqual([]);
  await expect(w.open()).rejects.toThrow();
  expect(w.dial).not.toHaveBeenCalled();
});
it('pins the selected model and records real audio duration with preserved final events', async () => {
  const w = await world();
  const client = await w.open();
  expect(w.dial).toHaveBeenCalledWith(
    { apiKey: 'isolated-secret-voice', model: 'paraformer-realtime-v2' },
    'wss://speech.example/api-ws/v1/inference'
  );
  await w.catalog.updateModel(w.actor, w.model.id, { upstreamModelId: 'paraformer-realtime-v3' });
  await client.sendAudio(Buffer.alloc(32000));
  await client.finish();
  const events = [];
  for await (const event of client.events()) events.push(event);
  await client.close();
  expect(events.map((item) => item.kind)).toEqual(['final', 'ended']);
  expect(w.trace.mock.calls.at(-1)?.[0]).toMatchObject({
    status: 'succeeded',
    responseSummary: { audioSeconds: 1, costAvailable: false }
  });
});
it.each(['grant', 'membership', 'provider'] as const)(
  'closes an already connected stream on %s revocation even during silence',
  async (kind) => {
    const w = await world();
    const client = await w.open();
    if (kind === 'grant') w.revoke();
    if (kind === 'membership') w.leave();
    if (kind === 'provider')
      await w.catalog.updateProvider(w.actor, w.provider.id, { status: 'disabled' });
    await vi.waitFor(() => expect(w.upstream.close).toHaveBeenCalled(), { timeout: 2500 });
    await expect(client.sendAudio(Buffer.alloc(3200))).rejects.toThrow();
    await expect(w.open()).rejects.toThrow();
    expect(w.upstream.sendAudio).not.toHaveBeenCalled();
  }
);
it('rechecks authorization after a slow dial and closes the late connection', async () => {
  const w = await world();
  w.dial.mockImplementationOnce(async () => {
    w.revoke();
    return w.upstream;
  });
  await expect(w.open()).rejects.toThrow();
  expect(w.upstream.close).toHaveBeenCalledOnce();
});
it('does not bypass configured non-audio budget bounds', async () => {
  const w = await world();
  await w.catalog.updateProvider(w.actor, w.provider.id, { spendLimitMicros: 100 });
  await expect(w.open()).rejects.toThrow('计费限制');
  expect(w.dial).not.toHaveBeenCalled();
});
