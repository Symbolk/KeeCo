import { seedTrustedPluginFixture } from './helpers/plugin-trust-fixture.js';
import { describe, expect, it } from 'vitest';
import {
  AgentAuthoringService,
  AgentLifecycleService,
  CandidatePluginResolutionService,
  InMemoryAgentPlatformStore
} from '@keeco/agent-platform';
import { OPERATIONS } from '@keeco/office';
import { InMemoryPluginPlatformStore, PluginPlatformService } from '@keeco/plugin-platform';
import { FirstPartyOfficeCatalog } from '../apps/api/src/first-party-office-catalog.js';
import { bundledPluginCatalog } from '../apps/api/src/bundled-plugin-catalog.js';
import { cordisAgentItems, cordisSessionItems } from '../apps/api/src/cordis-plugin-views.js';
import {
  OFFICE_COMPONENT_KEY,
  OFFICE_PACKAGE_DIGEST,
  OFFICE_PACKAGE_KEY,
  OFFICE_PACKAGE_NAMESPACE,
  OFFICE_PACKAGE_VERSION
} from '../apps/api/src/first-party-office-package.js';

const executor = {
  pluginKey: OFFICE_PACKAGE_KEY,
  version: OFFICE_PACKAGE_VERSION,
  inputSchema: { type: 'object' },
  operations: OPERATIONS.map((name) => ({ name }))
};
const audience = {
  tenantId: 'tenant-a',
  userId: 'user-a',
  workspaceIds: [],
  includeAllScopes: false
};

describe('first-party Office catalog', () => {
  it('projects only an exact, live, process-owned installation and rechecks its binding', async () => {
    const store = new InMemoryPluginPlatformStore();
    const activator = { activate: async () => ({ release: async () => {} }) };
    const service = new PluginPlatformService(store, { activator });
    let officeActive = true;
    const catalog = new FirstPartyOfficeCatalog(service, executor, null, () => officeActive);
    const pkg = await seedTrustedPluginFixture(store, {
      tenantId: audience.tenantId,
      sourceNamespace: OFFICE_PACKAGE_NAMESPACE,
      packageKey: OFFICE_PACKAGE_KEY,
      version: OFFICE_PACKAGE_VERSION,
      digest: OFFICE_PACKAGE_DIGEST,
      kind: 'tool'
    });
    const { installation } = await service.install({
      tenantId: audience.tenantId,
      packageId: pkg.id,
      scopeKind: 'tenant',
      idempotencyKey: 'office-install'
    });
    expect(await catalog.listPlugins(audience, 0)).toEqual([]);

    await service.enable(audience.tenantId, installation.id, installation.controlVersion);
    officeActive = false;
    expect(await catalog.listPlugins(audience, 0)).toEqual([]);
    officeActive = true;
    const [view] = await catalog.listPlugins(audience, 0);
    expect(view).toMatchObject({
      installationHandle: installation.id,
      pluginKey: OFFICE_PACKAGE_KEY,
      protocol: 'builtin',
      operations: [...OPERATIONS].sort()
    });
    const documents = bundledPluginCatalog([
      { id: 'keeco-office', name: '@keeco/office', active: true }
    ]).map((document) => ({
      ...document,
      native: {
        installationId: installation.id,
        packageId: pkg.id,
        controlVersion: installation.controlVersion,
        desiredState: 'enabled',
        entryId: OFFICE_COMPONENT_KEY
      }
    }));
    expect(cordisAgentItems(documents, [view!])).toEqual([
      { ...view, cordisIdentity: `cordis:bundled:office:${installation.id}`, selectable: true }
    ]);
    expect(cordisAgentItems(documents, [])).toEqual([
      expect.objectContaining({ selectable: false, operations: [], installationHandle: '' })
    ]);
    expect(cordisSessionItems(documents, [view!])[0]?.workbench).toEqual({
      kind: 'office',
      href: '/office'
    });
    expect(cordisSessionItems(documents, [])[0]?.workbench).toBeUndefined();
    const bundled = bundledPluginCatalog([{ id: 'keeco-office', name: '@keeco/office', active: true, session: { entryId: 'keeco-office', name: '@keeco/office', capabilities: ['session.office'], inject: [], provide: ['office'], configurable: false } }]);
    expect(cordisSessionItems(bundled, [])[0]?.workbench).toEqual({ kind: 'office', href: '/office' });
    const source = await catalog.resolvePackageProviderSource(audience, {
      installationHandle: view!.installationHandle,
      componentKey: view!.componentKey,
      projectionDigest: view!.projectionDigest,
      definitionRevisionDigest: view!.definitionRevisionDigest
    });
    expect(source.providerKind).toBe('platform');
    expect(source.protocol).toBe('builtin');
    const agentStore = new InMemoryAgentPlatformStore();
    const authoring = new AgentAuthoringService(agentStore);
    const lifecycle = new AgentLifecycleService(agentStore);
    const { agent } = await authoring.createAgent({
      tenantId: audience.tenantId,
      name: 'Office Agent',
      actor: audience.userId,
      spec: {
        apiVersion: 'agent.tlaic.io/v1alpha1',
        kind: 'Agent',
        metadata: { key: 'office-agent', name: 'Office Agent' },
        instructions: { system: 'Create documents using the bound Office tool.' },
        pluginBindings: [
          { id: 'office-binding', pluginDependencyId: OFFICE_PACKAGE_KEY, operations: ['create'] }
        ],
        dependencyRequirements: [
          {
            id: OFFICE_PACKAGE_KEY,
            kind: 'plugin',
            revisionDigest: view!.definitionRevisionDigest
          }
        ]
      }
    });
    const { candidate } = await lifecycle.createCandidate({
      tenantId: audience.tenantId,
      agentId: agent.id,
      requiredSuites: ['office-smoke'],
      actor: audience.userId
    });
    const resolutions = new CandidatePluginResolutionService(agentStore, {
      packageSources: catalog,
      binder: catalog
    });
    const [resolution] = await resolutions.resolveCandidatePlugins(audience, {
      agentId: agent.id,
      candidateId: candidate.id,
      selections: [
        {
          bindingId: 'office-binding',
          package: {
            installationHandle: view!.installationHandle,
            componentKey: view!.componentKey,
            projectionDigest: view!.projectionDigest,
            definitionRevisionDigest: view!.definitionRevisionDigest
          }
        }
      ]
    });
    expect(resolution).toMatchObject({
      pluginKey: OFFICE_PACKAGE_KEY,
      providerKind: 'platform',
      providerProtocol: 'builtin',
      allowedOperations: ['create']
    });
    await catalog.bindPlugin(audience, {
      subjectHandle: 'resolution-a',
      subjectDigest: view!.definitionRevisionDigest,
      bindingSlot: 'office',
      installationHandle: view!.installationHandle,
      projectionDigest: view!.projectionDigest,
      policyReceiptDigest: view!.policyReceiptDigest,
      componentKey: view!.componentKey,
      descriptorDigest: view!.interfaceSchemaDigest,
      endpoint: source.endpoint,
      pluginKey: view!.pluginKey,
      providerRevisionHandle: 'provider-a',
      providerRevisionDigest: view!.definitionRevisionDigest,
      allowedOperations: ['create'],
      protocol: 'builtin'
    });

    const restarted = new PluginPlatformService(store, { activator });
    const restartedCatalog = new FirstPartyOfficeCatalog(restarted, executor, null);
    expect(await restartedCatalog.listPlugins(audience, 0)).toEqual([]);
    await restarted.resumeActive(audience.tenantId, installation.id);
    expect(await restartedCatalog.listPlugins(audience, 0)).toHaveLength(1);
    await restarted.close();
    expect(await restartedCatalog.listPlugins(audience, 0)).toEqual([]);
    await expect(
      restartedCatalog.resolvePackageProviderSource(audience, {
        installationHandle: view!.installationHandle,
        componentKey: view!.componentKey,
        projectionDigest: view!.projectionDigest,
        definitionRevisionDigest: view!.definitionRevisionDigest
      })
    ).rejects.toMatchObject({ code: 'plugin_provider_revoked' });
    expect((await restarted.listInstallations(audience.tenantId))[0]?.observedState).toBe('active');
    const nextProcess = new PluginPlatformService(store, { activator });
    const nextCatalog = new FirstPartyOfficeCatalog(nextProcess, executor, null);
    await nextProcess.resumeActive(audience.tenantId, installation.id);
    const active = (await nextProcess.listInstallations(audience.tenantId))[0]!;
    await nextProcess.disable(audience.tenantId, installation.id, active.controlVersion);
    expect(await nextCatalog.listPlugins(audience, 0)).toEqual([]);
  });
});
