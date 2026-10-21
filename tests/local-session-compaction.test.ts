import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { configSchema } from '@keeco/config';
import { modelSemanticDigest } from '@keeco/agent-protocol';
import {
  ProviderCredentialResolver,
  TenantScopeModelAccessPolicy,
  resolveAuthorizedModelById
} from '@keeco/model-gateway';
import type { SessionAutoCompactionInput } from '@keeco/execution-plane';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { createLocalSessionAutoCompaction } from '../apps/api/src/local-session-compaction.js';

it('compacts through the SQLite model authority and retains original source on revoked access', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-local-compaction-'));
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  const requests: Record<string, unknown>[] = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: { role: 'assistant', content: '目标：修复解析器。测试失败，尚未发布；继续检查边界。' }, finish_reason: null }] })}\n\n` +
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 200, completion_tokens: 30, total_tokens: 230 } })}\n\n` +
        'data: [DONE]\n\n'
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    const key = randomBytes(32);
    host = await startPersonalLocal(
      configSchema.parse({
        personal: {
          dataRoot: join(root, 'data'),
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
          cookieName: 'isolated_compaction'
        },
        logging: { level: 'silent' }
      }),
      {
        admissionRuns: true,
        hostKey: {
          id: 'compaction-fixture',
          state: async () => 'available',
          current: async () => ({ keyId: 'compaction-fixture', key }),
          historical: async () => null,
          close: async () => {}
        }
      }
    );
    const boot = await host.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'isolated-compaction'
    });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_compaction=${boot.login.token}`
    };
    const post = async (url: string, payload: object) => {
      const result = await host!.app.inject({ method: 'POST', url, payload, headers });
      expect(result.statusCode, result.body).toBeLessThan(300);
      return result.json();
    };
    const me = (await host.app.inject({ url: '/api/v1/me', headers })).json();
    const provider = await post('/api/v1/model-providers?scope=own', {
      providerKey: 'compaction',
      name: 'Isolated compaction',
      baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
      apiKey: 'fixture-only'
    });
    const model = await post('/api/v1/models?scope=own', {
      providerId: provider.data.id,
      modelId: 'summary',
      displayName: 'summary',
      upstreamModelId: 'summary',
      protocol: 'openai.chat',
      contextLength: 32768,
      maxOutputTokens: 4096
    });
    const catalog = host.runtime.context.personalLocalModelCatalog.catalog;
    const binding = await resolveAuthorizedModelById(
      catalog,
      new TenantScopeModelAccessPolicy(catalog, async (principal) => [principal]),
      { tenantId: me.tenantId, userId: me.id },
      model.data.id
    );
    const identifier = 'compaction/summary';
    const persisted = vi.fn(async () => {});
    const input: SessionAutoCompactionInput = {
      principal: {
        tenantId: me.tenantId,
        subject: { kind: 'user', id: me.id }
      } as SessionAutoCompactionInput['principal'],
      model: {
        identifier,
        modelCatalogId: model.data.id,
        semanticDigest: modelSemanticDigest({
          identifier,
          modelCatalogId: model.data.id,
          providerId: binding.provider.id,
          routeId: binding.route.id,
          routeProtocol: binding.route.protocol,
          upstreamModelId: binding.route.upstreamModelId,
          providerBaseUrl: binding.provider.baseUrl
        })
      } as SessionAutoCompactionInput['model'],
      snapshot: {
        sections: [
          {
            seq: 1,
            role: 'input',
            text: '修复解析器',
            sourceItemId: null,
            inputId: null,
            runId: null,
            adoptedByRequest: null
          },
          {
            seq: 2,
            role: 'agent',
            text: '测试失败，尚未发布。'.repeat(1500),
            sourceItemId: null,
            inputId: null,
            runId: null,
            adoptedByRequest: null
          },
          {
            seq: 3,
            role: 'input',
            text: '继续检查边界',
            sourceItemId: null,
            inputId: null,
            runId: null,
            adoptedByRequest: null
          }
        ],
        digest: 'isolated-source',
        accounting: {
          inputs: { included: 2, droppedByBudget: 0 },
          agent: { included: 1, droppedByBudget: 0 },
          notices: 0,
          summaries: 0,
          compactedThroughSeq: 0
        }
      },
      prompt: '继续',
      sessionId: 'isolated-session',
      validate: async () => {},
      persist: persisted
    };
    const original = structuredClone(input.snapshot);
    const compact = createLocalSessionAutoCompaction({
      db: host.runtime.context.sqliteDatabase,
      catalog: () => catalog,
      credentials: async () => new ProviderCredentialResolver(await host!.secrets!.box())
    });
    expect(await compact(input)).toMatchObject({ throughSeq: 2, modelId: model.data.id });
    expect(requests.length).toBeGreaterThan(0);
    expect(persisted).toHaveBeenCalledOnce();
    expect(input.snapshot).toEqual(original);
    const count = requests.length;
    await expect(
      compact({
        ...input,
        validate: async () => {
          throw new Error('session_auto_compaction_unauthorized');
        }
      })
    ).rejects.toThrow('session_auto_compaction_unauthorized');
    expect(requests).toHaveLength(count);
    expect(persisted).toHaveBeenCalledOnce();
  } finally {
    await host?.close();
    await new Promise<void>((done) => server.close(() => done()));
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
