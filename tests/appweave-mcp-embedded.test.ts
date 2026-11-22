import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp } from 'node:fs/promises';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import { StandardPluginService, SqliteStandardPluginStore } from '@keeco/plugin-platform';
import { linkeeMemOffer } from '../apps/api/src/linkeemem-offer.js';
import { appweaveMcpOffer } from '../packages/plugins/src/modules/appweave-mcp/host/offer.js';
import { parseAgentPluginPackage, toStandardPackageSupply } from '@keeco/imports';
import { registerStandardPluginRoutes } from '../apps/api/src/standard-plugin-import.js';
import type { AppweaveServerStatus } from '@keeco/plugins/appweave-mcp/management';

// Route-level lifecycle for the embedded AppWeave MCP offer: catalog presence,
// one-click install (start + failure taxonomy), the status endpoint, and the
// manual quick-add guard. The real engine stack and MCP facade run in the
// opt-in bridge suite; here appweaveServer is an injected double, exactly like
// the memoryServer doubles in tests/custom-mcp-connector.test.ts.

interface Harness {
  start: ReturnType<typeof vi.fn<(actor: unknown, installationId: string) => Promise<void>>>;
  statusState: AppweaveServerStatus;
}

it('serves the embedded AppWeave offer: catalog, one-click install, failure taxonomy and status', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-appweave-embedded-'));
  const db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  const app = Fastify();
  const original = {
    tenantId: newEntityId(),
    subjectId: newEntityId(),
    subjectKind: 'user' as const
  };
  const actor: typeof original | null = original;
  const artifacts = new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore());
  const service = new StandardPluginService(
    await SqliteStandardPluginStore.open(db, async (tenantId) => ({
      kind: 'enterprise',
      id: tenantId
    })),
    { artifacts, authority: { authorize: async () => true } }
  );
  const harness: Harness = {
    start: vi.fn(async () => undefined),
    statusState: {
      state: 'running',
      engines: {
        'tracer-webapp': 'healthy',
        'context-model': 'healthy',
        'tracer-db': 'healthy',
        'build-orchestrator': 'healthy'
      },
      workspace: 'F:\\isolated\\workspace',
      connection: { installationId: 'install-1', tools: 24 }
    }
  };
  const statusOf = () => harness.statusState;
  registerStandardPluginRoutes(app, {
    service,
    resolveActor: () => actor,
    builtins: [
      linkeeMemOffer,
      appweaveMcpOffer({
        start: (currentActor, installationId) => harness.start(currentActor, installationId),
        status: async () => statusOf()
      })
    ],
    customMcpPrograms: () => ['reports']
  });
  const call = async (method: 'GET' | 'POST', url: string, payload?: object) => {
    const result = await app.inject({
      method,
      url,
      ...(payload ? { payload } : {}),
      headers: actor ? { 'x-test-actor': 'present' } : {}
    });
    return result;
  };
  try {
    const old = parseAgentPluginPackage({
      market: 'agent-plugins',
      files: ['plugin.json', 'mcp.json'].map((path) => ({
        path,
        content: Buffer.from(
          readFileSync(
            new URL(
              path,
              import.meta.resolve('@keeco/plugins/appweave-mcp/agent-plugin/plugin.json')
            ),
            'utf8'
          ).replace('"version": "1.0.0"', '"version": "0.0.1"')
        )
      }))
    });
    expect(old.ok).toBe(true);
    if (!old.ok) throw new Error('old package fixture invalid');
    const earlier = await service.importPackage(
      original,
      toStandardPackageSupply(old.pkg),
      'older-appweave'
    );
    const existing = await service.install(original, {
      packageId: earlier.packageId,
      scopeKind: 'user',
      scopeId: original.subjectId,
      idempotencyKey: 'older-install'
    });
    // The offer is a builtin catalog entry with its skill document.
    const packagesResponse = await call('GET', '/api/v1/standard-plugins/packages');
    const packages = packagesResponse.json();
    expect(packagesResponse.statusCode, JSON.stringify(packages).slice(0, 600)).toBe(200);
    const offer = packages.builtins?.find((row: { key: string }) => row.key === 'appweave-mcp');
    expect(offer).toMatchObject({
      packageKey: 'appweave-mcp',
      section: 'lingji',
      servicePanel: { label: { 'zh-CN': '织语引擎栈', en: 'AppWeave engines' } },
      name: { 'zh-CN': '织语', en: 'AppWeave' },
      localizedTags: { 'zh-CN': ['网站建模'], en: ['Website modeling'] },
      contents: {
        skills: [expect.objectContaining({ key: 'appweave-mcp' })]
      },
      components: expect.arrayContaining([
        expect.objectContaining({
          id: 'skill:appweave-mcp',
          kind: 'agent-skill',
          displayName: { 'zh-CN': '织语使用指南', en: 'AppWeave guide' },
          localizedTags: {
            'zh-CN': ['技能编写', '流程回放'],
            en: ['Skill authoring', 'Workflow replay']
          }
        }),
        expect.objectContaining({
          id: 'mcp:service',
          kind: 'mcp-server',
          displayName: { 'zh-CN': '织语建模服务', en: 'AppWeave modeling service' },
          localizedTags: {
            'zh-CN': ['行为采集', '建模工具'],
            en: ['Interaction recording', 'Modeling tools']
          }
        })
      ])
    });
    // Status endpoint answers with the injected engine states.
    expect(
      (await call('GET', '/api/v1/standard-plugins/builtins/appweave-mcp/server')).json()
    ).toMatchObject({
      ...harness.statusState,
      view: {
        title: { 'zh-CN': '织语引擎栈运行中', en: 'AppWeave engines running' },
        action: 'refresh',
        items: expect.arrayContaining([
          {
            id: 'tracer-db',
            label: { 'zh-CN': '数据库探针', en: 'Database probe' },
            value: 'healthy'
          }
        ])
      }
    });
    // One click installs the shipped package and starts the service.
    const install = await call('POST', '/api/v1/standard-plugins/builtins/appweave-mcp/install', {
      idempotencyKey: 'embedded-1'
    });
    expect(install.statusCode, install.body).toBe(200);
    expect(install.json()).toMatchObject({
      id: existing.id,
      observedState: 'installed_disabled',
      server: { state: 'running', connection: { tools: 24 } }
    });
    expect(harness.start).toHaveBeenCalledTimes(1);
    // Manual quick-add of the embedded facade stays guarded to the offer path.
    const quickAdd = await call('POST', '/api/v1/standard-plugins/mcp-registrations', {
      name: '重复接入',
      transport: 'stdio',
      command: 'appweave-mcp',
      args: [],
      idempotencyKey: 'embedded-dup'
    });
    expect(quickAdd.statusCode).toBe(400);
    expect(quickAdd.json().error.code).toBe('mcp_program_unavailable');
    // Failure taxonomy: port ownership and toolchain/engine failures.
    harness.start.mockRejectedValueOnce(new Error('appweave_engine_port_foreign'));
    harness.statusState = {
      state: 'failed',
      reason: 'port',
      engines: { 'build-orchestrator': 'refused' }
    };
    const foreign = await call('POST', '/api/v1/standard-plugins/builtins/appweave-mcp/install', {
      idempotencyKey: 'embedded-2'
    });
    expect(foreign.statusCode).toBe(503);
    expect(foreign.json().error.code).toBe('appweave_port_foreign');
    harness.start.mockRejectedValueOnce(new Error('appweave_mcp_toolchain_failed: clone'));
    harness.statusState = { state: 'failed', reason: 'toolchain', engines: {} };
    const toolchain = await call('POST', '/api/v1/standard-plugins/builtins/appweave-mcp/install', {
      idempotencyKey: 'embedded-3'
    });
    expect(toolchain.json().error.code).toBe('appweave_toolchain_failed');
    harness.start.mockClear();
    harness.start.mockResolvedValueOnce(undefined);
    harness.statusState = { state: 'failed', reason: 'engine', engines: { 'tracer-db': 'failed' } };
    const engine = await call('POST', '/api/v1/standard-plugins/builtins/appweave-mcp/install', {
      idempotencyKey: 'embedded-4'
    });
    expect(engine.json().error.code).toBe('appweave_engine_failed');
  } finally {
    await app.close();
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
