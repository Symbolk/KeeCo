import { AgentPlatformError, type AgentLifecycleService } from '@keeco/agent-platform';
import type { PublishedAgentResolver } from '@keeco/collaboration';

/**
 * Production published-agent resolver for the collaboration fan-out (O04).
 * Every branch agent id is proven through the real admission chain —
 * installation → releaseId pin (revocation checked) → revision digest
 * cross-proof → candidate → live decision — exactly like the execution
 * binding authority's agent port (agentPinAuthorityOf). An agent that cannot
 * prove the chain resolves to null, which refuses the submission; the
 * default stand-in (outer prompt, no tools, no pin) never runs in the
 * authenticated profile.
 *
 * The branch prompt binds the published system instruction ahead of the user
 * message; wire tools are NOT duplicated here — the inner submission carries
 * the installation pin and the binding authority seals the release's
 * model/skill/plugin closure from the durable configuration.
 */
export function publishedAgentResolverOf(lifecycle: AgentLifecycleService): PublishedAgentResolver {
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
      return {
        agentId,
        prompt: system ? `${system}\n\n${outerPrompt}` : outerPrompt,
        tools: [],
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
