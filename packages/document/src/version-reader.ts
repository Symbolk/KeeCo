import type { DocumentStore } from './store.js';
import { DocumentError, type DocumentActor } from './types.js';

/**
 * Version evidence reader (P14 batch 4), ported from the legacy Go
 * `integration/orchestration/version_events.go` DocumentVersionReader: an
 * owner-scoped, exact-version read of immutable commit evidence for consumers
 * (orchestration / collaboration) that need proof a revision existed without
 * loading its bytes. A missing row answers null rather than an error, exactly
 * like the legacy bridge's (zero value, false, nil) triple.
 */
export interface DocumentVersionEvidence {
  readonly actor: DocumentActor;
  readonly documentId: string;
  readonly version: number;
  readonly digest: string;
  readonly recordedAt: Date;
}

export type DocumentVersionReader = (
  actor: DocumentActor,
  documentId: string,
  version: number
) => Promise<DocumentVersionEvidence | null>;

export function createDocumentVersionReader(store: DocumentStore): DocumentVersionReader {
  return async (actor, documentId, version) => {
    try {
      const metadata = await store.readRevisionMetadata(actor, documentId, version);
      return {
        actor: metadata.actor,
        documentId: metadata.documentId,
        version: metadata.version,
        digest: metadata.digest,
        recordedAt: metadata.recordedAt
      };
    } catch (error) {
      if (error instanceof DocumentError && error.code === 'document_not_found') return null;
      throw error;
    }
  };
}
