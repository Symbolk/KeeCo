import { artifactHandoffSnapshot, type ArtifactService } from '@keeco/artifacts';
import type { OwnedHandoffStore, HandoffGovernancePort } from '@keeco/session';
import { LocalResourceHandoff } from './local-resource-handoff.js';

export class LocalArtifactHandoff extends LocalResourceHandoff {
  constructor(deps: {
    store: OwnedHandoffStore;
    artifacts: ArtifactService;
    nodeId(): string | null;
    governance: HandoffGovernancePort;
    authorizeSource?<T>(
      actor: { tenantId: string; userId: string },
      id: string,
      task: () => Promise<T>
    ): Promise<T>;
  }) {
    const resources = deps.artifacts.authorityHandoff;
    if (!resources) throw new Error('artifact_handoff_unavailable');
    super({
      ...deps,
      kind: 'artifact',
      resources,
      read: async (actor, id) => {
        const record = await deps.artifacts.get(actor.tenantId, id);
        if (record.createdBy !== actor.userId || record.status !== 'available')
          throw new Error('artifact_handoff_unavailable');
        return record;
      },
      describe: (_actor, id, snapshot) => {
        artifactHandoffSnapshot(id, snapshot);
        return { revision: 1, dedup: [] };
      }
    });
  }
}
