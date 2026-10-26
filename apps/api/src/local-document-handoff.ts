import { documentHandoffState, type DocumentStore } from '@keeco/document';
import type { OwnedHandoffStore, HandoffGovernancePort } from '@keeco/session';
import { LocalResourceHandoff } from './local-resource-handoff.js';

export class LocalDocumentHandoff extends LocalResourceHandoff {
  constructor(deps: {
    store: OwnedHandoffStore;
    documents: DocumentStore;
    nodeId(): string | null;
    governance: HandoffGovernancePort;
  }) {
    const resources = deps.documents.authorityHandoff;
    if (!resources) throw new Error('document_handoff_unavailable');
    super({
      ...deps,
      kind: 'document',
      resources,
      read: (actor, id) => deps.documents.readDocument(actor, id, 0),
      describe: (actor, id, snapshot) => {
        documentHandoffState(actor, id, snapshot);
        const body = JSON.parse(snapshot) as {
          revisions: { version: number }[];
          receipts: { key: string }[];
        };
        return { revision: body.revisions.at(-1)!.version, dedup: body.receipts.map((r) => r.key) };
      }
    });
  }
}
