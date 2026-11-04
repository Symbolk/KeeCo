import type { SqliteStatement } from '@keeco/storage';
import type {
  DocumentActor,
  DocumentCommitRequest,
  DocumentCommitResult,
  DocumentProposal,
  DocumentReceipt,
  DocumentRevision,
  DocumentRevisionMetadata
} from './types.js';

/**
 * Document store contract (P14 batch 1), ported from the legacy Go
 * `document/domain.Store` + `Transaction`. The legacy `Transact` (in-process
 * kernel path) is included so the human Invoker endpoint can mount it later;
 * the external Host API uses the explicit read/commit methods.
 */
export interface DocumentTransaction {
  current(): DocumentRevision;
  revision(version: number): Promise<DocumentRevision>;
  commit(document: DocumentRevision): Promise<void>;
  proposal(id: string): Promise<DocumentProposal>;
  saveProposal(proposal: DocumentProposal): Promise<void>;
  proposals(): Promise<DocumentProposal[]>;
}

export interface DocumentIdentityAlias {
  readonly aliasDigest: string;
  readonly legacyDocumentId: string;
}

/** Trusted host composition only; unavailable on hosts without durable authority staging. */
export interface DocumentAuthorityHandoffPort {
  bindAccess(
    check: (actor: DocumentActor, documentId: string, write: boolean) => Promise<void>
  ): void;
  coordinate<T>(actor: DocumentActor, documentId: string, work: () => Promise<T>): Promise<T>;
  snapshot(actor: DocumentActor, documentId: string): Promise<string>;
  assertVacant(actor: DocumentActor, documentId: string): Promise<void>;
  stage(
    actor: DocumentActor,
    documentId: string,
    transferId: string,
    snapshot: string
  ): Promise<string>;
  activation(
    actor: DocumentActor,
    documentId: string,
    transferId: string,
    snapshotDigest: string
  ): Promise<SqliteStatement[]>;
  discard(actor: DocumentActor, transferId: string): Promise<void>;
}

export interface DocumentStore {
  readonly authorityHandoff?: DocumentAuthorityHandoffPort;
  checkReady(): Promise<void>;
  /**
   * Resolve a trusted owner's import/idempotency alias to a durable document ID.
   * The digest is a lookup key, never an entity ID. New bindings allocate UUIDv7;
   * an existing historical revision keeps its original ID and references.
   * A reservation survives failed creation so a retry and plugin remount agree.
   */
  resolveIdentity(
    actor: DocumentActor,
    aliasDigest: string,
    legacyDocumentId: string,
    aliases?: readonly DocumentIdentityAlias[]
  ): Promise<string>;
  /**
   * Legacy Transact: key '' = read-only observe (no lock, commit forbidden);
   * otherwise serialized per (tenant, owner, document) with receipt replay —
   * same key+digest replays the persisted response, same key+different digest
   * fails with document_idempotency_conflict.
   */
  transact(
    actor: DocumentActor,
    documentId: string,
    key: string,
    digest: string,
    fn: (tx: DocumentTransaction) => Promise<unknown>,
    signal?: AbortSignal
  ): Promise<unknown>;
  readDocument(
    actor: DocumentActor,
    documentId: string,
    version: number
  ): Promise<DocumentRevision>;
  readProposal(
    actor: DocumentActor,
    documentId: string,
    proposalId: string
  ): Promise<DocumentProposal>;
  /** Pending first, then base_version DESC, proposal_id; bounded to 50. */
  listProposals(actor: DocumentActor, documentId: string): Promise<DocumentProposal[]>;
  readReceipt(actor: DocumentActor, documentId: string, key: string): Promise<DocumentReceipt>;
  /**
   * Legacy ReadRevisionMetadata: exact-version commit evidence (no content
   * bytes). version must be ≥ 1; a missing row answers document_not_found.
   */
  readRevisionMetadata(
    actor: DocumentActor,
    documentId: string,
    version: number
  ): Promise<DocumentRevisionMetadata>;
  /** Optional batch capability: positional exact-version metadata, including duplicates.
   * Any missing/invalid source rejects the whole read; never returns partial evidence. */
  readRevisionMetadataMany?(
    actor: DocumentActor,
    references: readonly { documentId: string; version: number }[]
  ): Promise<DocumentRevisionMetadata[]>;
  /** Current committed heads, in request order (including duplicates), without content bytes.
   * A missing or invalid source rejects the whole batch. Not a write authorization or CAS token. */
  readCurrentMetadataMany?(
    actor: DocumentActor,
    documentIds: readonly string[]
  ): Promise<DocumentRevisionMetadata[]>;
  /**
   * Legacy CommitBatch: atomically applies one CAS revision, proposal changes
   * and the unique idempotency receipt. Replay with the same key and digest
   * returns the persisted response; reusing the key for other input fails.
   */
  commitBatch(
    actor: DocumentActor,
    documentId: string,
    request: DocumentCommitRequest
  ): Promise<DocumentCommitResult>;
}

/** Trusted composition seam: the caller supplies its original live domain proof, never tool metadata. */
export type DocumentConsumerGuard = <T>(
  actor: { tenantId: string; userId: string },
  operation: 'read' | 'create' | 'edit' | 'export',
  validate: () => Promise<void>,
  action: () => Promise<T>
) => Promise<T>;
