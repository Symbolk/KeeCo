import { newEntityId, isEntityId } from '@keeco/ids';
import { DocumentError, MAX_CONTROL_BYTES, validId, type DocumentRevision } from './types.js';

export interface DocumentOperationDetails {
  kind: string;
  source: 'human' | 'model' | 'host';
  receiptKey?: string;
  installationId?: string;
  callId?: string;
  turnId?: string;
  commands?: readonly unknown[];
  revertsOperationId?: string;
  reversionDepth?: number;
  /** Trusted inverse engine proved that positional target ordering is retained. */
  preservesAnchors?: boolean;
  proposalId?: string;
  proposalSource?: 'human' | 'model';
}
/** Immutable commit evidence. The owner scope uses the existing Document
 * legacy resource references; it is not an invented unified account identity. */
export interface DocumentOperation extends DocumentOperationDetails {
  readonly id: string;
  readonly documentId: string;
  readonly baseVersion: number;
  readonly baseDigest: string;
  readonly resultVersion: number;
  readonly resultDigest: string;
  readonly createdAt: Date;
}
export function newDocumentOperation(
  before: DocumentRevision,
  after: DocumentRevision,
  details: DocumentOperationDetails
): DocumentOperation {
  if (
    before.id !== after.id ||
    !Number.isSafeInteger(before.version) ||
    before.version < 0 ||
    !Number.isSafeInteger(after.version) ||
    after.version !== before.version + 1 ||
    (details.reversionDepth !== undefined &&
      (!Number.isSafeInteger(details.reversionDepth) || details.reversionDepth < 1))
  )
    throw new DocumentError('document_invalid', 'document: invalid operation evidence');
  if (
    !validId(details.kind) ||
    !['human', 'model', 'host'].includes(details.source) ||
    (details.preservesAnchors !== undefined && typeof details.preservesAnchors !== 'boolean') ||
    (details.revertsOperationId !== undefined && !isEntityId(details.revertsOperationId))
  )
    throw new DocumentError('document_invalid', 'document: invalid operation context');
  let immutable: DocumentOperationDetails;
  try {
    const json = JSON.stringify(details);
    if (Buffer.byteLength(json) > MAX_CONTROL_BYTES) throw Error();
    immutable = JSON.parse(json) as DocumentOperationDetails;
  } catch {
    throw new DocumentError('document_invalid', 'document: invalid operation context');
  }
  return {
    ...immutable,
    id: newEntityId(),
    documentId: after.id,
    baseVersion: before.version,
    baseDigest: before.digest,
    resultVersion: after.version,
    resultDigest: after.digest,
    createdAt: new Date()
  };
}
export function cloneDocumentOperation(operation: DocumentOperation): DocumentOperation {
  return { ...structuredClone(operation), createdAt: new Date(operation.createdAt) };
}
