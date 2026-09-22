import type { AgentPluginView, PluginAudience, PluginCatalog } from '@keeco/agent-platform';
import { AgentPlatformError } from '@keeco/agent-platform';
import type { StandardPluginStore } from '@keeco/plugin-platform';
import { digest, type InstalledMcpStore } from '@keeco/protocol-mcp';

export interface StandardMcpCatalogOptions {
  standard: StandardPluginStore;
  installed: InstalledMcpStore;
  /** Process ownership is required: a durable `ready` row alone may belong to a crashed process. */
  isOwnedReady(bindingId: string): boolean;
}

const sha256 = (value: unknown): string => `sha256:${digest(value)}`;
const keyPart = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'plugin';

/**
 * Agent-facing projection of the production standard-package + installed-MCP chain.
 *
 * Every returned row is backed by an active StandardPluginService installation,
 * an unreleased acquisition, a current-process ready binding and the exact live
 * approval revision. This adapter never treats imported or merely persisted
 * package metadata as executable.
 */
export class StandardMcpPluginCatalog implements PluginCatalog {
  constructor(private readonly options: StandardMcpCatalogOptions) {}

  async listPlugins(audience: PluginAudience, limit: number): Promise<readonly AgentPluginView[]> {
    if (!Number.isSafeInteger(limit) || limit < 0) {
      throw new AgentPlatformError(
        'plugin_catalog_query_invalid',
        'Plugin catalog query is invalid.'
      );
    }

    const snapshots = await this.options.standard.transactStandard(audience.tenantId, (state) =>
      state.installations
        .filter(
          (installation) =>
            installation.desiredState === 'enabled' && installation.observedState === 'active'
        )
        .map((installation) => ({
          installation,
          revision: state.revisions.find(
            (revision) => revision.packageId === installation.packageId
          ),
          control: state.controls.find((control) => control.installationId === installation.id)
        }))
    );
    const installed = await this.options.installed.transact(audience.tenantId, (state) => ({
      approvals: state.approvals,
      bindings: state.bindings
    }));

    const views: AgentPluginView[] = [];
    for (const snapshot of snapshots) {
      const { installation, revision, control } = snapshot;
      if (!revision || !control || control.phase !== 'idle') continue;
      if (!this.visibleTo(audience, installation.scopeKind, installation.scopeId)) continue;

      for (const component of revision.components) {
        if (component.kind !== 'mcp-server') continue;
        const acquisition = control.acquisitions.find(
          (item) => item.componentId === component.id && !item.released && item.resourceId
        );
        if (!acquisition?.resourceId) continue;
        const binding = installed.bindings.find(
          (item) =>
            item.id === acquisition.resourceId &&
            item.state === 'ready' &&
            item.acquisitionKey === acquisition.key &&
            item.packageKey === revision.packageKey &&
            item.context.installationId === installation.id &&
            item.context.packageId === revision.packageId &&
            item.context.revisionDigest === revision.digest &&
            item.context.controlVersion === installation.controlVersion &&
            item.context.component.id === component.id
        );
        if (!binding || !this.options.isOwnedReady(binding.id)) continue;
        const approval = installed.approvals.find(
          (item) =>
            item.id === binding.approvalId &&
            item.revision === binding.approvalRevision &&
            item.status === 'approved' &&
            item.installationId === installation.id &&
            item.componentId === component.id &&
            item.packageDigest === revision.digest
        );
        if (!approval) continue;
        if (
          !audience.includeAllScopes &&
          (approval.principal.subjectKind !== 'user' ||
            approval.principal.subjectId !== audience.userId)
        )
          continue;

        const tools = binding.tools
          .filter((tool) => approval.tools.includes(tool.name))
          .sort((left, right) => left.name.localeCompare(right.name));
        if (tools.length === 0) continue;
        const pluginKey = `plugin-${keyPart(revision.packageKey)}-${keyPart(component.name)}-${digest(
          [revision.digest, component.id]
        ).slice(0, 32)}`;
        const description =
          typeof revision.originalManifest['description'] === 'string'
            ? revision.originalManifest['description']
            : '';
        views.push({
          installationHandle: installation.id,
          packageKey: revision.packageKey,
          packageVersion:
            revision.originalVersion ??
            `content-${revision.digest.replace(/^sha256:/, '').slice(0, 12)}`,
          pluginKey,
          displayName: component.name,
          description,
          projectionDigest: sha256({
            installationId: installation.id,
            controlVersion: installation.controlVersion,
            revisionDigest: revision.digest,
            component,
            acquisitionKey: acquisition.key,
            bindingFingerprint: binding.fingerprint,
            tools
          }),
          policyReceiptDigest: sha256({
            approvalId: approval.id,
            approvalRevision: approval.revision,
            approvedTools: approval.tools
          }),
          componentKey: component.id,
          componentKind: 'mcp_server',
          definitionRevisionDigest: revision.digest,
          interfaceSchemaDigest: sha256(
            tools.map((tool) => ({
              name: tool.name,
              inputSchema: tool.inputSchema,
              ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {})
            }))
          ),
          operations: tools.map((tool) => tool.name),
          protocol: 'mcp'
        });
      }
    }

    views.sort(
      (left, right) =>
        left.packageKey.localeCompare(right.packageKey) ||
        left.componentKey.localeCompare(right.componentKey) ||
        left.installationHandle.localeCompare(right.installationHandle)
    );
    return limit === 0 ? views : views.slice(0, limit);
  }

  private visibleTo(
    audience: PluginAudience,
    scopeKind: 'tenant' | 'workspace' | 'user',
    scopeId: string | null
  ): boolean {
    if (audience.includeAllScopes || scopeKind === 'tenant') return true;
    if (scopeKind === 'user') return scopeId === audience.userId;
    return scopeId !== null && audience.workspaceIds.includes(scopeId);
  }
}
