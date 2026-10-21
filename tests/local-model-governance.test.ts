import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { ProviderCredentialResolver, TenantScopeModelAccessPolicy } from '@keeco/model-gateway';
import {
  createGovernedAdHocModelCall,
  createPersonalLocalModelClient
} from '@keeco/execution-plane';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { localModelGovernance } from '../apps/api/src/local-data-models.js';

it('enforces durable provider quota on native and auxiliary SQLite model calls while retaining settlement wrappers and traces', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-model-governance-'));
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  let requests = 0,
    wrapped = 0;
  const wire = createServer(async (req, res) => {
    for await (const _chunk of req) {
      /* Drain fixture body. */
    }
    requests++;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [
          { message: { role: 'assistant', content: 'fixture reply' }, finish_reason: 'stop' }
        ],
        usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 }
      })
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
      cookieName: 'isolated_model_quota'
    },
    logging: { level: 'silent' }
  });
  const key = randomBytes(32);
  try {
    host = await startPersonalLocal(config, {
      admissionRuns: true,
      hostKey: {
        id: 'fixture',
        state: async () => 'available',
        current: async () => ({ keyId: 'fixture', key }),
        historical: async () => null,
        close: async () => {}
      }
    });
    const boot = await host.accounts.localDefault({ ip: '127.0.0.1', userAgent: 'isolated' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `${config.identity.cookieName}=${boot.login.token}`
    };
    const post = async (url: string, payload: object) => {
      const r = await host!.app.inject({ method: 'POST', url, headers, payload });
      expect(r.statusCode, r.body).toBeLessThan(300);
      return r.json();
    };
    const me = (await host.app.inject({ url: '/api/v1/me', headers })).json();
    const p = await post('/api/v1/model-providers?scope=own', {
      providerKey: 'quota',
      name: 'Quota fixture',
      baseUrl: `http://127.0.0.1:${(wire.address() as { port: number }).port}/v1`,
      apiKey: 'fixture-only',
      rpmLimit: 1
    });
    const m = await post('/api/v1/models?scope=own', {
      providerId: p.data.id,
      modelId: 'fixture',
      displayName: 'fixture',
      upstreamModelId: 'fixture',
      protocol: 'openai.chat'
    });
    await post('/api/self/v1/models/default', { defaultModelId: m.data.id });
    const store = host.runtime.context.personalLocalModelCatalog.catalog;
    const principal = { tenantId: me.tenantId, userId: me.id };
    const credentials = new ProviderCredentialResolver(await host.secrets!.box());
    const governance = await localModelGovernance(host.runtime.context.sqliteDatabase);
    const wrap = (
      inner: Parameters<
        NonNullable<Parameters<typeof createPersonalLocalModelClient>[0]['wrap']>
      >[0]
    ) => {
      wrapped++;
      return inner;
    };
    const native = createPersonalLocalModelClient({
      store,
      credentials,
      principal,
      governance: { ...governance, usageMeter: null },
      wrap
    });
    await native.generate({
      transcript: [{ role: 'user', content: 'isolated quota' }],
      tools: [],
      stream: false
    });
    expect(requests).toBe(1);
    expect(wrapped).toBe(1);
    await expect(
      native.generate({ transcript: [], tools: [], stream: false })
    ).rejects.toMatchObject({ code: 'quota_exceeded' });
    const auxiliary = createGovernedAdHocModelCall({
      store,
      credentials,
      policy: new TenantScopeModelAccessPolicy(store, async (actor) => [actor]),
      ...governance,
      usageMeter: null,
      wrap
    });
    await expect(
      auxiliary({
        ...principal,
        modelIdentifier: 'quota/fixture',
        modelCatalogId: m.data.id,
        generate: { transcript: [], tools: [], stream: false }
      })
    ).rejects.toMatchObject({ code: 'quota_exceeded' });
    expect(requests).toBe(1);
    expect(wrapped).toBe(1);
    expect(
      (
        await host.runtime.context.sqliteDatabase.query(
          'SELECT count(*) AS n FROM data_model_traces'
        )
      ).rows[0]?.n
    ).toBe(1);
  } finally {
    await host?.close();
    await new Promise<void>((done) => wire.close(() => done()));
    await rm(root, { recursive: true, force: true });
  }
});
