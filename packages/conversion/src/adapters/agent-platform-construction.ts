import type { AgentLifecycleService } from '@keeco/agent-platform';
import type { ConstructionAgent, ConstructionAgentResolver } from '../ports.js';
import { bindingRef } from '../route.js';
import { ConversionError } from '../types.js';

/**
 * Real `constructionAgents` port over agent-platform (P21e round 2). The
 * legacy module resolved the construction agent from user-scoped agent grants;
 * this repo has NO grant domain (no agent_grants table/API), so the truthful
 * authority is the tenant-scoped verified installation chain:
 * `resolveInstalledConfig` proves release-not-revoked, digest match and a
 * live approving decision. `grantId` maps to the installation id (the closest
 * tenant-scoped authority proof); the composition root pins WHICH agent is
 * the construction agent — this adapter never picks one by listing.
 */

export interface AgentPlatformConstructionOptions {
  /** The installed agent id pinned as the construction agent. Empty means no
   * construction agent is configured — resolution refuses honestly. */
  constructionAgentId: string;
}

const unbound = (): ConversionError =>
  new ConversionError('unavailable', 'workspace_session_unbound', '没有可启动的建设智能体。');

export function createAgentPlatformConstructionResolver(
  lifecycle: AgentLifecycleService,
  options: AgentPlatformConstructionOptions
): ConstructionAgentResolver {
  return {
    async resolve(tenantId, _userId, _kind, decision): Promise<ConstructionAgent> {
      const agentId = options.constructionAgentId.trim();
      if (agentId === '') throw unbound();
      let resolved: Awaited<ReturnType<AgentLifecycleService['resolveInstalledConfig']>>;
      try {
        resolved = await lifecycle.resolveInstalledConfig({ tenantId, agentId });
      } catch {
        // Uninstalled, revoked, digest-mismatched or decision-less — all mean
        // no verified construction agent is available; never fall back to a
        // "latest" or first-listed agent.
        throw unbound();
      }
      const installationId = resolved.installation.id;
      return {
        agentId,
        grantId: installationId,
        route: '',
        bindingRef: bindingRef(
          installationId,
          agentId,
          resolved.installation.releaseId,
          decision.route
        )
      };
    }
  };
}
