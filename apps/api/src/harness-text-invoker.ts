import { executeAdmittedNativeTool } from './cordis-native-services.js';
import { randomUUID } from 'node:crypto';
import type { HarnessBootstrap, InstallationLifecycleSurface } from '@keeco/execution-plane';
import type { ToolRuntime } from '@keeco/harness/runtime/tools';
import { ToolCallId } from '@keeco/harness/runtime/types';
import type { Pool } from 'pg';
import { PluginToolFailure, type PluginToolInvoker } from './plugin-tools.js';
import {
  TEXT_CONTENT_DIGEST,
  TEXT_PACKAGE_DIGEST,
  TEXT_PACKAGE_VERSION,
  TEXT_TOOL_NAME
} from './first-party-text-package.js';

/** Exact compiled pure operation only. Mutating plugins keep their governed
 * Run/Call/provider path; no new effects ledger or arbitrary HTTP dispatch. */
export function createHarnessTextToolInvoker(options: {
  lifecycle: InstallationLifecycleSurface;
  bootstrap: HarnessBootstrap;
  pool: Pool;
  authorize(tenantId: string, userId: string): Promise<boolean>;
}): PluginToolInvoker {
  return {
    async invokePluginTool(invocation) {
      const installation = await options.lifecycle.store.findInstallation(
        invocation.tenantId,
        invocation.installationId
      );
      if (
        !installation ||
        installation.revokedAt ||
        installation.scopeKind !== 'tenant' ||
        invocation.toolName !== TEXT_TOOL_NAME
      )
        throw new PluginToolFailure(404, 'plugin_tool_not_found');
      if (!(await options.authorize(invocation.tenantId, invocation.actorUserId)))
        throw new PluginToolFailure(403, 'plugin_unauthorized');
      if (
        Object.keys(invocation.input).length !== 1 ||
        typeof invocation.input['text'] !== 'string' ||
        invocation.input['text'].length > 100000
      )
        throw new PluginToolFailure(422, 'plugin_tool_execution_failed');
      const pkg = await options.lifecycle.store.findPackage(
        invocation.tenantId,
        installation.packageId
      );
      if (
        !pkg ||
        pkg.sourceNamespace !== 'keeco' ||
        pkg.packageKey !== 'text-tools' ||
        pkg.version !== TEXT_PACKAGE_VERSION ||
        pkg.digest !== TEXT_PACKAGE_DIGEST ||
        pkg.contentDigest !== TEXT_CONTENT_DIGEST ||
        pkg.trust !== 'trusted'
      )
        throw new PluginToolFailure(404, 'plugin_tool_not_found');
      if (installation.desiredState !== 'enabled')
        throw new PluginToolFailure(409, 'plugin_runtime_not_active');
      const generation = options.bootstrap.installationGeneration(installation.id);
      if (!generation) throw new PluginToolFailure(503, 'plugin_runtime_unavailable');
      const association = await options.pool.query(
        `SELECT 1 FROM plugin_instance_associations a
         JOIN plugin_installations i ON i.id = a.installation_id
         JOIN plugin_configuration_revisions r ON r.installation_id = i.id
         WHERE a.installation_id = $1 AND i.tenant_id = $2 AND i.control_version = $3
           AND i.desired_state = 'enabled' AND a.owner_id = $4 AND a.generation_id = $5
           AND a.publication_id = $6 AND a.state = 'active' AND r.effective_at IS NOT NULL
           AND EXISTS (SELECT 1 FROM plugin_management_operations op
                       WHERE op.installation_id = i.id AND op.result_kind = 'applied'
                         AND op.outcome->>'effectivePublicationId' = $6 AND op.settled_at IS NOT NULL)`,
        [
          installation.id,
          invocation.tenantId,
          installation.controlVersion,
          options.bootstrap.ownerId,
          generation.id,
          generation.publicationId
        ]
      );
      if (!association.rowCount) throw new PluginToolFailure(409, 'plugin_runtime_changed');
      const lease = await options.bootstrap.acquire({
        generationId: generation.id,
        publicationId: generation.publicationId,
        bindingId: `human-read:${invocation.actorUserId}:${installation.id}:${installation.controlVersion}`,
        kind: 'tool'
      });
      try {
        // The acquired immutable generation and its live scoped registry own execution.
        const tools = generation.internalContext().get('tools') as ToolRuntime;
        if (!tools.get(TEXT_TOOL_NAME)) throw new PluginToolFailure(404, 'plugin_tool_not_found');
        const result = await executeAdmittedNativeTool(
          tools,
          {
            tenantId: invocation.tenantId,
            installationId: installation.id,
            publicationId: generation.publicationId
          },
          {
            callId: ToolCallId(`human-read:${randomUUID()}`),
            name: TEXT_TOOL_NAME,
            arguments: invocation.input,
            signal: lease.cancellation.signal
          }
        );
        if (result.isError) throw new PluginToolFailure(422, 'plugin_tool_execution_failed');
        return {
          result: result.value,
          publicationId: generation.publicationId,
          controlVersion: installation.controlVersion
        };
      } finally {
        await lease.release();
      }
    }
  };
}
