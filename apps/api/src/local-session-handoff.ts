import {
  sessionHandoffSnapshot,
  type SessionAuthorityHandoffPort,
  type OwnedHandoffStore,
  type HandoffGovernancePort
} from '@keeco/session';
import { LocalResourceHandoff } from './local-resource-handoff.js';

export class LocalSessionHandoff extends LocalResourceHandoff {
  constructor(deps: {
    store: OwnedHandoffStore;
    sessions: SessionAuthorityHandoffPort;
    nodeId(): string | null;
    governance: HandoffGovernancePort;
  }) {
    super({
      ...deps,
      kind: 'session',
      resources: deps.sessions,
      read: (actor, id) => deps.sessions.read(actor, id),
      describe: (_actor, id, snapshot) => {
        const history = sessionHandoffSnapshot(id, snapshot).history;
        return {
          revision: history.revision,
          dedup: [],
          dependencies: history.contentRefs.map((ref) => ({
            resourceId: ref.resourceId,
            version: String(ref.resourceVersion),
            digest: ref.digest,
            disposition: 'external-authority' as const,
            note: 'artifact-reference'
          }))
        };
      }
    });
  }
}
