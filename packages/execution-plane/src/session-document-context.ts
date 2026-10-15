import { sessionDocumentReferenceSchema, type SessionDocumentReference } from '@keeco/contracts';
import { DocumentError, type DocumentActor, type DocumentStore } from '@keeco/document';
import { reviewScopeValid, reviewScopeIntentsCompatible, type ReviewScope } from '@keeco/office';

export function documentReviewScope(
  selection: SessionDocumentReference['selection'],
  annotations?: SessionDocumentReference['annotations'],
  intent?: SessionDocumentReference['intent'],
  snapshot?: Pick<SessionDocumentReference, 'snapshotId' | 'savedDigest' | 'draftSequence'>
): ReviewScope {
  const { documentId, version, digest, format } = selection;
  const scope: ReviewScope = { documentId, version, digest, format };
  if (intent) scope.intent = intent;
  if (snapshot?.snapshotId)
    Object.assign(scope, {
      snapshotId: snapshot.snapshotId,
      savedDigest: snapshot.savedDigest,
      draftSequence: snapshot.draftSequence
    });
  for (const key of [
    'slideId',
    'elementId',
    'blockId',
    'sheetId',
    'cell',
    'range',
    'startCharacter',
    'endCharacter',
    'page',
    'region',
    'annotationId'
  ] as const) {
    if (selection[key] !== undefined) Object.assign(scope, { [key]: selection[key] });
  }
  if (annotations)
    scope.reviewAnnotations = annotations.map(({ id, updatedAt }) => ({ id, updatedAt }));
  return scope;
}

/** A browser selection narrows access only after ownership and current revision checks. */
export async function verifySessionDocumentReferences(
  store: Pick<DocumentStore, 'readDocument' | 'readDraftSnapshot'>,
  actor: DocumentActor,
  references: readonly SessionDocumentReference[]
): Promise<SessionDocumentReference[]> {
  const verified: SessionDocumentReference[] = [];
  for (const raw of references) {
    const parsed = sessionDocumentReferenceSchema.safeParse(raw);
    if (
      !parsed.success ||
      !reviewScopeValid(
        documentReviewScope(parsed.data.selection, undefined, parsed.data.intent, parsed.data)
      )
    )
      throw new Error('document_selection_invalid');
    const reference = parsed.data;
    let document;
    try {
      document = await store.readDocument(actor, reference.selection.documentId, 0);
    } catch (error) {
      if (error instanceof DocumentError && error.code === 'document_not_found')
        throw new Error('document_selection_not_authorized', { cause: error });
      throw error;
    }
    const { selection } = reference;
    if (reference.snapshotId) {
      if (!store.readDraftSnapshot || reference.intent === 'direct')
        throw new Error('document_snapshot_not_authorized');
      const snapshot = await store.readDraftSnapshot(
        actor,
        selection.documentId,
        reference.snapshotId
      );
      const base = await store.readDocument(actor, selection.documentId, snapshot.baseVersion);
      if (
        snapshot.baseVersion !== selection.version ||
        snapshot.digest !== selection.digest ||
        snapshot.format !== selection.format ||
        snapshot.baseDigest !== reference.savedDigest ||
        snapshot.draftSequence !== reference.draftSequence ||
        base.digest !== snapshot.baseDigest
      )
        throw new Error('document_snapshot_mismatch');
      if (
        reference.intent !== 'analysis' &&
        (document.version !== snapshot.baseVersion || document.digest !== snapshot.baseDigest)
      )
        throw new Error('document_selection_stale');
      document = {
        ...base,
        format: snapshot.format,
        digest: snapshot.digest,
        content: snapshot.content
      };
    } else if (reference.savedDigest !== undefined) throw new Error('document_snapshot_mismatch');
    if (
      document.version !== selection.version ||
      document.digest !== selection.digest ||
      document.format !== selection.format
    )
      throw new Error('document_selection_stale');
    const scopeKeys = [
      'documentId',
      'version',
      'digest',
      'format',
      'slideId',
      'elementId',
      'blockId',
      'sheetId',
      'cell',
      'range',
      'startCharacter',
      'endCharacter',
      'page',
      'region',
      'annotationId'
    ] as const;
    if (
      reference.annotations.some(
        (annotation) =>
          annotation.status !== 'open' ||
          scopeKeys.some(
            (key) => JSON.stringify(annotation.selection[key]) !== JSON.stringify(selection[key])
          )
      )
    )
      throw new Error('document_annotation_selection_mismatch');
    // Names are presentation, never caller-supplied authority or model content.
    verified.push({
      ...reference,
      selection: { ...selection, name: document.sourceName || selection.name }
    });
  }
  if (
    !reviewScopeIntentsCompatible(
      verified.map((reference) =>
        documentReviewScope(reference.selection, reference.annotations, reference.intent, reference)
      )
    )
  )
    throw new Error('document_reference_intent_conflict');
  return verified;
}
