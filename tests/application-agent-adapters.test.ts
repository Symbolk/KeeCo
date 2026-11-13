import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { z } from 'zod';
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { ApplicationService, SqliteAppCatalog, SqliteAppInstallations } from '@keeco/app-store';
import { executorSealFacts, type ExecutionPrincipal } from '@keeco/agent-runtime';
import { ApplicationAgentAdapters } from '../apps/api/src/application-agent-adapters.js';
import { ApplicationSessionAuthority } from '../apps/api/src/application-session-authority.js';

it('links an existing native agent without executing it; pins its source and revokes on disconnect or provider drift', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-app-agent-'));
  const db = await SqliteDatabase.open(join(root, 'test.sqlite'));
  let service: ApplicationService | undefined;
  try {
    const owner = { kind: 'local-owner' as const, id: newEntityId() };
    const target = {
      kind: 'local-device' as const,
      host: 'desktop' as const,
      hostId: newEntityId()
    };
    const catalog = await SqliteAppCatalog.open(db);
    const source = await readFile(
      new URL('./fixtures/app-definitions/codex/app.yaml', import.meta.url)
    );
    service = new ApplicationService(
      catalog,
      [{ files: [{ path: 'app.yaml', base64: source.toString('base64') }] }],
      await SqliteAppInstallations.open(db, catalog)
    );
    let revision = 'configured-1';
    const run = vi.fn(async () => ({ ok: true }));
    const tools = [
      {
        id: 'external.codex.run',
        description: 'Delegate a task',
        schema: z.strictObject({ prompt: z.string() }),
        sideEffect: 'external-unknown' as const,
        executionTimeoutMs: 90000,
        run
      }
    ];
    const adapters = new ApplicationAgentAdapters(async (actor, provider) =>
      actor.id === owner.id && provider === 'codex' ? { provider: 'codex', revision, tools } : null
    );
    service.attachConnectionAuthority('keeco.external-agents', 'codex', adapters.authority);
    service.attachHost({
      target,
      driver: (component) => (component.driver === 'agent-adapter' ? adapters.driver : undefined)
    });
    const [product] = await service.initialize(owner);
    let installation = await service.requestInstallation(owner, target, {
      requestKey: 'native-agent',
      appId: product!.app.id,
      versionId: product!.version.id,
      configuration: {}
    });
    expect(installation.observedState).not.toBe('ready');
    installation = await service.bindConnection(owner, installation.id, {
      expectedRevision: installation.controlRevision,
      key: 'local-codex',
      authority: { service: 'keeco.external-agents', reference: 'codex' },
      configuration: {}
    });
    const capabilities = await service.capabilities(owner, installation.id, 'session');
    expect(capabilities).toHaveLength(1);
    const principal: ExecutionPrincipal = {
      tenantId: newEntityId(),
      workspaceId: 'test',
      subject: { kind: 'user', id: newEntityId() },
      source: 'trusted-local',
      delegatedBy: null
    };
    let authorized = true;
    const authority = new ApplicationSessionAuthority({
      applications: service,
      owner: async () => owner,
      authorize: async () => authorized,
      metadata: (capability) => adapters.metadata(capability)!
    });
    const selection = [
      {
        installationId: installation.id,
        revisionId: capabilities[0]!.installationRevisionId,
        capabilityIds: [capabilities[0]!.id]
      }
    ];
    const [bound] = await authority.resolve(principal, selection);
    expect(bound).toMatchObject({
      capability: 'external.codex.run',
      applicationAgent: 'codex',
      capabilityVersion: '1.0.0',
      operations: ['external.codex.run']
    });
    expect(bound?.schemaDigest).toBe(
      executorSealFacts([], {
        inputSchema: z.toJSONSchema(tools[0]!.schema, { io: 'input' })
      }).schemaDigest
    );
    expect(run).not.toHaveBeenCalled();
    authorized = false;
    await expect(authority.revalidate(principal, bound!)).rejects.toThrow('permission');
    authorized = true;
    revision = 'configured-2';
    await expect(authority.revalidate(principal, bound!)).rejects.toThrow();
    revision = 'configured-1';
    installation = (await service.installations.get(owner, installation.id))!;
    await service.unbindConnection(
      owner,
      installation.id,
      'local-codex',
      installation.controlRevision
    );
    await expect(authority.revalidate(principal, bound!)).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
  } finally {
    await service?.dispose();
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
