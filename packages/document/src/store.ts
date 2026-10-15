import type {
  DocumentActor,
  DocumentDraftSnapshot,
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
import type { DocumentOperation, DocumentOperationDetails } from './operations.js';
export interface DocumentTransaction {
  operation?(id: string): Promise<DocumentOperation>;
  operationByVersion?(version: number): Promise<DocumentOperation | undefined>;
  revertingOperation?(id: string): Promise<DocumentOperation | undefined>;
  operations?(beforeVersion?: number): Promise<DocumentOperation[]>;
  draftSnapshot?(id: string): Promise<DocumentDraftSnapshot>;
  saveDraftSnapshot?(snapshot: DocumentDraftSnapshot): Promise<void>;
  current(): DocumentRevision;
  revision(version: number): Promise<DocumentRevision>;
  commit(document: DocumentRevision, details?: DocumentOperationDetails): Promise<void>;
  proposal(id: string): Promise<DocumentProposal>;
  saveProposal(proposal: DocumentProposal): Promise<void>;
  proposals(): Promise<DocumentProposal[]>;
}

export interface DocumentStore {
  readOperation?(
    actor: DocumentActor,
    documentId: string,
    operationId: string
  ): Promise<DocumentOperation>;
  listOperations?(
    actor: DocumentActor,
    documentId: string,
    beforeVersion?: number
  ): Promise<DocumentOperation[]>;
  readDraftSnapshot?(
    actor: DocumentActor,
    documentId: string,
    snapshotId: string
  ): Promise<DocumentDraftSnapshot>;
  checkReady(): Promise<void>;
  /** Allocate a backend UUIDv7 once per owner-scoped import/request alias.
   * Existing legacy documents are bound without rewriting any history or reference. */
  resolveDocumentIdentity?(
    actor: DocumentActor,
    alias: string,
    legacyDocumentId: string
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
    fn: (tx: DocumentTransaction) => Promise<unknown>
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
