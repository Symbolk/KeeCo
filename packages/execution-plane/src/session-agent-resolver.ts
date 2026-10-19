import type { AgentLifecycleService } from '@keeco/plugins/builtin/agents';
import type { AgentSubmissionReference } from '@keeco/agent-runtime';

/** API and workers resolve exactly the same installed revision before Session admission. */
export function createSessionAgentResolver(
  lifecycle: Pick<AgentLifecycleService, 'resolveInstalledConfig'>
) {
  return async (tenantId: string, agentId: string): Promise<AgentSubmissionReference> => {
    const installed = await lifecycle.resolveInstalledConfig({
      tenantId,
      agentId,
      allowGraph: true
    });
    return {
      agentId: installed.installation.agentId,
      installationId: installed.installation.id,
      expected: {
        installationVersion: installed.installation.version,
        releaseId: installed.release.id,
        revisionId: installed.revision.id,
        revisionDigest: installed.revision.revisionDigest
      }
    };
  };
}
