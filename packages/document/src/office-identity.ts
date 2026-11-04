import { documentDigest, type DocumentActor } from './types.js';
import type { DocumentStore } from './store.js';

/** Historical lookup candidate only. New document IDs come from store.resolveIdentity. */
export function officeDocumentId(actor: DocumentActor, identity: string): string {
  return `office-${documentDigest(new TextEncoder().encode(`${actor.tenantId}\x00${actor.userId}\x00${identity}`)).slice(0, 40)}`;
}

/** Shared trusted allocation for Office dispatch and external Host admission. */
export function resolveOfficeDocumentId(
  store: DocumentStore,
  actor: DocumentActor,
  operation: 'create' | 'open',
  identity: string,
  aliases: readonly string[] = []
): Promise<string> {
  return store.resolveIdentity(
    actor,
    documentDigest(new TextEncoder().encode(JSON.stringify(['office', operation, identity]))),
    officeDocumentId(actor, identity),
    aliases.map((alias) => ({
      aliasDigest: documentDigest(
        new TextEncoder().encode(JSON.stringify(['office', operation, alias]))
      ),
      legacyDocumentId: officeDocumentId(actor, alias)
    }))
  );
}
