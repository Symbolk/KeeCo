import { afterEach, describe, expect, it } from 'vitest';
import { pluginDefinitionDigest } from '@keeco/agent-platform';
import { StandardMcpPluginCatalog } from '../apps/api/src/standard-mcp-catalog.js';
import { actor, activate, harness, loopbackPeer } from './fixtures/mcp-installed/helpers.js';

const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('standard MCP agent catalog projection', () => {
  it('lists only a live, approved, current-process binding and removes it after release', async () => {
    const peer = await loopbackPeer();
    cleanup.push(peer.close);
    const fixture = harness();
    cleanup.push(() => fixture.owner.close());
    const { revision, row } = await activate(fixture, peer);
    const catalog = new StandardMcpPluginCatalog({
      standard: fixture.platformStore,
      installed: fixture.installedStore,
      isOwnedReady: (bindingId) => fixture.owner.isOwnedReady(bindingId)
    });

    const views = await catalog.listPlugins(
      {
        tenantId: actor.tenantId,
        userId: actor.subjectId,
        workspaceIds: [],
        includeAllScopes: false
      },
      0
    );
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({
      installationHandle: row.id,
      packageKey: revision.packageKey,
      componentKey: 'mcp:remote',
      componentKind: 'mcp_server',
      operations: ['confirm', 'echo', 'error', 'hang', 'unapproved', 'whoami'],
      protocol: 'mcp'
    });
    expect(views[0]!.projectionDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(views[0]!.policyReceiptDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(views[0]!.interfaceSchemaDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(views[0]!.definitionRevisionDigest).toBe(
      pluginDefinitionDigest({
        key: views[0]!.pluginKey,
        interfaceSchemaDigest: views[0]!.interfaceSchemaDigest,
        operations: views[0]!.operations
      })
    );

    const source = await catalog.resolvePackageProviderSource(
      { tenantId: actor.tenantId, userId: actor.subjectId },
      {
        installationHandle: views[0]!.installationHandle,
        projectionDigest: views[0]!.projectionDigest,
        componentKey: views[0]!.componentKey,
        definitionRevisionDigest: views[0]!.definitionRevisionDigest
      }
    );
    expect(source).toMatchObject({
      installationHandle: row.id,
      componentKey: 'mcp:remote',
      pluginKey: views[0]!.pluginKey,
      policyDigest: views[0]!.policyReceiptDigest,
      operations: ['confirm', 'echo', 'error', 'hang', 'unapproved', 'whoami'],
      protocol: 'mcp',
      mcp: {
        transport: 'streamable-http',
        allowedMethods: ['confirm', 'echo', 'error', 'hang', 'unapproved', 'whoami']
      }
    });
    await expect(
      catalog.bindPlugin(
        { tenantId: actor.tenantId, userId: actor.subjectId },
        {
          subjectHandle: 'resolution-1',
          subjectDigest: `sha256:${'1'.repeat(64)}`,
          bindingSlot: 'search',
          installationHandle: source.installationHandle,
          projectionDigest: source.projectionDigest,
          policyReceiptDigest: source.policyDigest,
          componentKey: source.componentKey,
          descriptorDigest: source.interfaceSchemaDigest,
          endpoint: source.endpoint,
          pluginKey: source.pluginKey,
          providerRevisionHandle: 'provider-1',
          providerRevisionDigest: `sha256:${'2'.repeat(64)}`,
          allowedOperations: ['echo'],
          protocol: 'mcp'
        }
      )
    ).resolves.toBeUndefined();
    await expect(
      catalog.bindPlugin(
        { tenantId: actor.tenantId, userId: actor.subjectId },
        {
          subjectHandle: 'resolution-1',
          subjectDigest: `sha256:${'1'.repeat(64)}`,
          bindingSlot: 'search',
          installationHandle: source.installationHandle,
          projectionDigest: source.projectionDigest,
          policyReceiptDigest: `sha256:${'3'.repeat(64)}`,
          componentKey: source.componentKey,
          descriptorDigest: source.interfaceSchemaDigest,
          endpoint: source.endpoint,
          pluginKey: source.pluginKey,
          providerRevisionHandle: 'provider-1',
          providerRevisionDigest: `sha256:${'2'.repeat(64)}`,
          allowedOperations: ['echo'],
          protocol: 'mcp'
        }
      )
    ).rejects.toMatchObject({ code: 'plugin_resolution_binding_conflict' });

    expect(
      await catalog.listPlugins(
        {
          tenantId: actor.tenantId,
          userId: 'another-user',
          workspaceIds: [],
          includeAllScopes: false
        },
        0
      )
    ).toEqual([]);
    expect(
      await catalog.listPlugins(
        {
          tenantId: actor.tenantId,
          userId: 'another-user',
          workspaceIds: [],
          includeAllScopes: true
        },
        1
      )
    ).toHaveLength(1);

    await fixture.service.disable(actor, row.id, row.controlVersion);
    expect(
      await catalog.listPlugins(
        {
          tenantId: actor.tenantId,
          userId: actor.subjectId,
          workspaceIds: [],
          includeAllScopes: false
        },
        0
      )
    ).toEqual([]);
    await expect(
      catalog.resolvePackageProviderSource(
        { tenantId: actor.tenantId, userId: actor.subjectId },
        {
          installationHandle: views[0]!.installationHandle,
          projectionDigest: views[0]!.projectionDigest,
          componentKey: views[0]!.componentKey,
          definitionRevisionDigest: views[0]!.definitionRevisionDigest
        }
      )
    ).rejects.toMatchObject({ code: 'plugin_provider_revoked' });
  });

  it('fails closed for stale process ownership and invalid limits', async () => {
    const peer = await loopbackPeer();
    cleanup.push(peer.close);
    const fixture = harness();
    cleanup.push(() => fixture.owner.close());
    await activate(fixture, peer);
    const catalog = new StandardMcpPluginCatalog({
      standard: fixture.platformStore,
      installed: fixture.installedStore,
      isOwnedReady: () => false
    });
    expect(
      await catalog.listPlugins(
        {
          tenantId: actor.tenantId,
          userId: actor.subjectId,
          workspaceIds: [],
          includeAllScopes: false
        },
        0
      )
    ).toEqual([]);
    await expect(
      catalog.listPlugins(
        {
          tenantId: actor.tenantId,
          userId: actor.subjectId,
          workspaceIds: [],
          includeAllScopes: false
        },
        -1
      )
    ).rejects.toMatchObject({ code: 'plugin_catalog_query_invalid' });
  });
});
