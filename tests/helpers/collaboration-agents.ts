import {
  AgentPlatformError,
  type AgentLifecycleService,
  type CandidateConfigurationService
} from '@keeco/agent-platform';
import type { BranchPluginBinding, PublishedAgentResolver } from './retired-collaboration/index.js';

/**
 * Published-agent resolver for the collaboration fan-out (O04) — the
 * transitional test authority's copy (US11 slice (d): moved from
 * `apps/api/src/collaboration-agents.ts` when the API dropped its
 * `@keeco/collaboration` dependency; the in-repo package remains the six
 * store-seed PG suites' outer-run authority, and this helper proves branch
 * agent ids exactly like the execution binding authority's agent port).
 * Every branch agent id is proven through the real admission chain —
 * installation → releaseId pin (revocation checked) → revision digest
 * cross-proof → candidate → live decision. An agent that cannot prove the
 * chain resolves to null, which refuses the submission; the default
 * stand-in (outer prompt, no tools, no pin) never runs in the authenticated
 * profile.
 *
 * The branch prompt binds the published system instruction ahead of the user
 * message; wire tools are NOT duplicated here — the inner submission carries
 * the installation pin and the binding authority seals the release's
 * model/skill/plugin closure from the durable configuration.
 */
export function publishedAgentResolverOf(
  lifecycle: AgentLifecycleService,
  configurations: CandidateConfigurationService | null = null
): PublishedAgentResolver {
  return {
    async resolve({ agentId, scope, outerPrompt }) {
      let resolved;
      try {
        resolved = await lifecycle.resolveInstalledConfig({
          tenantId: scope.tenantId,
          agentId
        });
      } catch (error) {
        // Domain refusals (unknown/uninstalled/revoked/drift/unapproved) mean
        // "this agent id cannot be bound" — the submission is refused. Any
        // other failure propagates and fails the submission closed.
        if (error instanceof AgentPlatformError) return null;
        throw error;
      }
      const system = resolved.canonicalSpec.instructions.system.trim();
      let plugins: BranchPluginBinding[] = [];
      if (configurations && resolved.revision.candidateId !== null) {
        try {
          const configuration = await configurations.getCandidateConfiguration(
            { tenantId: scope.tenantId, userId: resolved.installation.installedBy },
            agentId,
            resolved.revision.candidateId
          );
          plugins = configuration.plugins
            .filter((pin) => pin.allowedOperations.length > 0)
            .map((pin) => ({
              pluginKey: pin.pluginKey,
              capability: `plugin.${pin.pluginKey}`,
              definitionRevisionDigest: pin.definitionRevisionDigest,
              providerRevisionId: pin.providerRevisionId,
              providerRevisionDigest: pin.providerRevisionDigest,
              providerKind: pin.providerKind,
              providerProtocol: pin.providerProtocol,
              sourceId: pin.sourceId,
              sourceRevisionId: pin.sourceRevisionId,
              sourceRevisionDigest: pin.sourceRevisionDigest,
              interfaceSchemaDigest: pin.interfaceSchemaDigest,
              policyDigest: pin.policyDigest,
              allowedOperations: [...pin.allowedOperations]
            }));
        } catch (error) {
          if (error instanceof AgentPlatformError) return null;
          throw error;
        }
      }
      return {
        agentId,
        prompt: system ? `${system}\n\n${outerPrompt}` : outerPrompt,
        tools: plugins.map((plugin) => plugin.capability),
        plugins,
        pin: {
          installationId: resolved.installation.id,
          installationVersion: resolved.installation.version,
          releaseId: resolved.release.id,
          revisionId: resolved.revision.id,
          revisionDigest: resolved.revision.revisionDigest
        }
      };
    }
  };
}
