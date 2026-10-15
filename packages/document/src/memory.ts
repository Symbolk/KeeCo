import {
  DocumentError,
  validActor,
  validDocumentDigest,
  validDocumentDraftSnapshot,
  validDocumentRevision,
  validId,
  validReceipt,
  validateCommitRequest,
  type DocumentActor,
  type DocumentDraftSnapshot,
  type DocumentCommitRequest,
  type DocumentCommitResult,
  type DocumentProposal,
  type DocumentReceipt,
  type DocumentRevision,
  type DocumentRevisionMetadata,
  type ProposalStatus
} from './types.js';
import type { DocumentStore, DocumentTransaction } from './store.js';
import { newEntityId } from '@keeco/ids';
import {
  newDocumentOperation,
  cloneDocumentOperation,
  type DocumentOperation,
  type DocumentOperationDetails
} from './operations.js';

/**
 * In-memory document store (P14 batch 1, transaction semantics fixed in
 * P14-5b): the same CAS + idempotency-receipt semantics as the PostgreSQL
 * adapter, serialized per (tenant, owner, document) by a promise-chain lock in
 * place of pg_advisory_xact_lock.
 *
 * P14-5b transaction contract:
 * - scope keys are STRUCTURED (JSON arrays), so ids containing spaces can
 *   never collide with each other or with version suffixes;
 * - transactions STAGE writes and apply them atomically after the callback
 *   resolves — a callback failure rolls everything back (no dirty revision,
 *   no receipt), and reads inside the callback see the transaction's own
 *   writes (read-your-writes);
 * - read-only (key === '') transactions reject every mutation, not just
 *   commit;
 * - every value handed out is a deep copy, so callers cannot rewrite stored
 *   history through a returned Buffer;
 * - per-scope lock entries are released when their chain settles, so the lock
 *   table cannot grow without bound.
 */

interface StoredProposal {
  baseVersion: number;
  digest: string;
  content: Buffer;
  metadata: unknown;
  status: ProposalStatus;
}

interface RevisionWrite {
  document: DocumentRevision;
}

interface ProposalWrite {
  proposal: DocumentProposal;
}

/** Unambiguous scope key: plain concatenation let ('tenant a','b') collide
 *  with ('tenant','a b') and document ids ending in digits collide with
 *  version suffixes. */
function scopeKey(actor: DocumentActor, documentId: string): string {
  return JSON.stringify([actor.tenantId, actor.userId, documentId]);
}

function cloneRevision(revision: DocumentRevision): DocumentRevision {
  return { ...revision, content: Buffer.from(revision.content) };
}

function cloneDraftSnapshot(snapshot: DocumentDraftSnapshot): DocumentDraftSnapshot {
  return {
    ...snapshot,
    content: Buffer.from(snapshot.content),
    createdAt: new Date(snapshot.createdAt),
    expiresAt: new Date(snapshot.expiresAt)
  };
}

function cloneProposal(proposal: DocumentProposal): DocumentProposal {
  return {
    ...proposal,
    content: Buffer.from(proposal.content),
    metadata: structuredClone(proposal.metadata)
  };
}

function cloneReceipt(receipt: DocumentReceipt): DocumentReceipt {
  return {
    ...receipt,
    response: structuredClone(receipt.response)
  };
}

function cloneMetadata(metadata: DocumentRevisionMetadata): DocumentRevisionMetadata {
  return {
    ...metadata,
    recordedAt: new Date(metadata.recordedAt.getTime()),
    actor: { ...metadata.actor }
  };
}

/** Legacy reply validity: the callback reply must be JSON-serializable. */
function assertJsonSerializable(reply: unknown): void {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(reply);
  } catch {
    throw new DocumentError('document_invalid', 'document: invalid request');
  }
  if (serialized === undefined)
    throw new DocumentError('document_invalid', 'document: invalid request');
}

/**
 * Staged write transaction. Every mutation lands in `writes`; the store
 * applies them only after the callback resolves successfully, which makes a
 * callback failure a full rollback and gives reads inside the callback their
 * own writes.
 */
class MemoryWriteTransaction implements DocumentTransaction {
  readonly stagedOperations = new Map<string, DocumentOperation>();
  async operation(id: string): Promise<DocumentOperation> {
    const row = this.stagedOperations.get(id);
    return row
      ? cloneDocumentOperation(row)
      : this.store.readOperation(this.actor, this.documentId, id);
  }
  async operations(beforeVersion?: number): Promise<DocumentOperation[]> {
    return [
      ...(await this.store.listOperations(this.actor, this.documentId, beforeVersion)),
      ...this.stagedOperations.values()
    ]
      .filter((row) => beforeVersion === undefined || row.resultVersion < beforeVersion)
      .sort((a, b) => b.resultVersion - a.resultVersion)
      .slice(0, 50)
      .map(cloneDocumentOperation);
  }
  async operationByVersion(version: number) {
    return (await this.operations(version + 1)).find((row) => row.resultVersion === version);
  }
  async revertingOperation(id: string) {
    return (
      (await this.operations()).find((row) => row.revertsOperationId === id) ??
      this.store.findRevertingOperation(this.actor, this.documentId, id)
    );
  }
  readonly stagedDraftSnapshots = new Map<string, DocumentDraftSnapshot>();
  /** Every staged revision by version - history stays readable inside the
   *  transaction, not just the latest staged value. */
  readonly stagedRevisions = new Map<number, DocumentRevision>();
  /** Current projected proposal state by id: the LAST staged write for an id
   *  is what every read must observe. Values are private copies. */
  readonly stagedProposals = new Map<string, DocumentProposal>();
  private currentRevision: DocumentRevision;

  constructor(
    private readonly store: InMemoryDocumentStore,
    private readonly actor: DocumentActor,
    private readonly documentId: string,
    current: DocumentRevision
  ) {
    this.currentRevision = cloneRevision(current);
  }

  current(): DocumentRevision {
    return cloneRevision(this.currentRevision);
  }

  draftSnapshot(id: string): Promise<DocumentDraftSnapshot> {
    const staged = this.stagedDraftSnapshots.get(id);
    return staged
      ? Promise.resolve(cloneDraftSnapshot(staged))
      : this.store.readDraftSnapshot(this.actor, this.documentId, id);
  }

  async saveDraftSnapshot(snapshot: DocumentDraftSnapshot): Promise<void> {
    if (
      !validDocumentDraftSnapshot(snapshot) ||
      snapshot.documentId !== this.documentId ||
      snapshot.baseVersion !== this.currentRevision.version ||
      snapshot.baseDigest !== this.currentRevision.digest ||
      (this.currentRevision.format !== '' && snapshot.format !== this.currentRevision.format) ||
      snapshot.sourceName !== this.currentRevision.sourceName
    )
      throw new DocumentError('document_version_conflict', 'document: snapshot baseline conflict');
    if (
      this.stagedDraftSnapshots.has(snapshot.id) ||
      this.store.hasDraftSnapshot(this.actor, this.documentId, snapshot.id)
    )
      throw new DocumentError('document_version_conflict', 'document: duplicate draft snapshot');
    if (
      this.store.activeDraftSnapshotCount(this.actor, this.documentId) +
        this.stagedDraftSnapshots.size >=
      8
    )
      throw new DocumentError('document_invalid', 'document: draft snapshot capacity reached');
    this.stagedDraftSnapshots.set(snapshot.id, cloneDraftSnapshot(snapshot));
  }

  revision(version: number): Promise<DocumentRevision> {
    const staged = this.stagedRevisions.get(version);
    if (staged) return Promise.resolve(cloneRevision(staged));
    return this.store.readRevision(this.actor, this.documentId, version);
  }

  async commit(
    document: DocumentRevision,
    details: DocumentOperationDetails = { kind: 'host_commit', source: 'host' }
  ): Promise<void> {
    // Legacy Commit: inherit persistent identity fields when omitted.
    const format = document.format === '' ? this.currentRevision.format : document.format;
    const sourceName =
      document.sourceName === '' ? this.currentRevision.sourceName : document.sourceName;
    const next = { ...document, format, sourceName };
    if (
      next.id !== this.documentId ||
      next.version !== this.currentRevision.version + 1 ||
      !validDocumentRevision(next) ||
      (this.currentRevision.format !== '' && next.format !== this.currentRevision.format) ||
      (this.currentRevision.sourceName !== '' &&
        next.sourceName !== this.currentRevision.sourceName)
    )
      throw new DocumentError('document_version_conflict', 'document: version conflict');
    // Stage a private copy: the caller keeps a mutable reference to the value
    // it passed in, so the staged boundary must snapshot it right now.
    const staged = cloneRevision(next);
    if (details.revertsOperationId) {
      await this.operation(details.revertsOperationId);
      if (await this.revertingOperation(details.revertsOperationId))
        throw new DocumentError(
          'document_version_conflict',
          'document: operation already reverted'
        );
    }
    const operation = newDocumentOperation(this.currentRevision, staged, details);
    this.stagedOperations.set(operation.id, operation);
    this.stagedRevisions.set(next.version, staged);
    this.currentRevision = cloneRevision(staged);
  }

  proposal(id: string): Promise<DocumentProposal> {
    const staged = this.stagedProposals.get(id);
    if (staged) return Promise.resolve(cloneProposal(staged));
    return this.store.readProposal(this.actor, this.documentId, id);
  }

  async proposals(): Promise<DocumentProposal[]> {
    const stored = await this.store.listProposals(this.actor, this.documentId);
    const merged = stored
      .filter((proposal) => !this.stagedProposals.has(proposal.id))
      .map((proposal) => cloneProposal(proposal));
    for (const proposal of this.stagedProposals.values()) merged.push(cloneProposal(proposal));
    merged.sort((left, right) => {
      const pendingLeft = left.status === 'pending' ? 0 : 1;
      const pendingRight = right.status === 'pending' ? 0 : 1;
      if (pendingLeft !== pendingRight) return pendingLeft - pendingRight;
      if (left.baseVersion !== right.baseVersion) return right.baseVersion - left.baseVersion;
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    });
    return merged;
  }

  async saveProposal(proposal: DocumentProposal): Promise<void> {
    if (proposal.status === 'pending') {
      // Legacy INSERT: a duplicate id inside the transaction or the store is a
      // primary-key conflict, not a silent overwrite.
      if (this.stagedProposals.has(proposal.id))
        throw new DocumentError('document_version_conflict', 'document: version conflict');
      if (this.store.hasProposal(this.actor, this.documentId, proposal.id))
        throw new DocumentError('document_version_conflict', 'document: version conflict');
      this.stagedProposals.set(proposal.id, cloneProposal(proposal));
      return;
    }
    // Legacy UPDATE ... WHERE status='pending': the flip must match the current
    // projected state, and only one terminal transition may be staged.
    const projected = this.stagedProposals.get(proposal.id);
    if (projected) {
      if (projected.status !== 'pending')
        throw new DocumentError('document_version_conflict', 'document: version conflict');
      this.stagedProposals.set(proposal.id, {
        ...cloneProposal(projected),
        status: proposal.status
      });
      return;
    }
    const existing = await this.store
      .readProposal(this.actor, this.documentId, proposal.id)
      .catch((error: unknown) => {
        if (error instanceof DocumentError && error.code === 'document_not_found') return null;
        throw error;
      });
    if (!existing || existing.status !== 'pending')
      throw new DocumentError('document_version_conflict', 'document: version conflict');
    this.stagedProposals.set(proposal.id, { ...cloneProposal(existing), status: proposal.status });
  }
}

/**
 * Read-only observe transaction: reads are allowed, and EVERY mutation is
 * refused — commit and saveProposal alike — so a key-less transact can never
 * persist anything through an inherited method.
 */
class MemoryObserveTransaction implements DocumentTransaction {
  operation(id: string) {
    return this.store.readOperation(this.actor, this.documentId, id);
  }
  operations(beforeVersion?: number) {
    return this.store.listOperations(this.actor, this.documentId, beforeVersion);
  }
  async operationByVersion(version: number) {
    return (await this.operations(version + 1)).find((row) => row.resultVersion === version);
  }
  revertingOperation(id: string) {
    return Promise.resolve(this.store.findRevertingOperation(this.actor, this.documentId, id));
  }
  draftSnapshot(id: string): Promise<DocumentDraftSnapshot> {
    return this.store.readDraftSnapshot(this.actor, this.documentId, id);
  }

  saveDraftSnapshot(): Promise<void> {
    return Promise.reject(new DocumentError('document_invalid', 'document: read-only transaction'));
  }
  constructor(
    private readonly store: InMemoryDocumentStore,
    private readonly actor: DocumentActor,
    private readonly documentId: string,
    private readonly currentRevision: DocumentRevision
  ) {}

  current(): DocumentRevision {
    return cloneRevision(this.currentRevision);
  }

  revision(version: number): Promise<DocumentRevision> {
    return this.store.readRevision(this.actor, this.documentId, version);
  }

  commit(): Promise<void> {
    return Promise.reject(new DocumentError('document_invalid', 'document: invalid request'));
  }

  proposal(id: string): Promise<DocumentProposal> {
    return this.store.readProposal(this.actor, this.documentId, id);
  }

  saveProposal(): Promise<void> {
    return Promise.reject(new DocumentError('document_invalid', 'document: invalid request'));
  }

  proposals(): Promise<DocumentProposal[]> {
    return this.store.listProposals(this.actor, this.documentId);
  }
}

export class InMemoryDocumentStore implements DocumentStore {
  private readonly operationRows = new Map<string, Map<string, DocumentOperation>>();
  async readOperation(
    actor: DocumentActor,
    documentId: string,
    id: string
  ): Promise<DocumentOperation> {
    if (!validActor(actor) || !validId(documentId) || !validId(id))
      throw new DocumentError('document_invalid', 'document: invalid operation request');
    const row = this.operationRows.get(scopeKey(actor, documentId))?.get(id);
    if (!row) throw new DocumentError('document_not_found', 'document: operation not found');
    return cloneDocumentOperation(row);
  }
  async listOperations(
    actor: DocumentActor,
    documentId: string,
    beforeVersion?: number
  ): Promise<DocumentOperation[]> {
    if (
      !validActor(actor) ||
      !validId(documentId) ||
      (beforeVersion !== undefined && (!Number.isSafeInteger(beforeVersion) || beforeVersion < 1))
    )
      throw new DocumentError('document_invalid', 'document: invalid operation request');
    return [...(this.operationRows.get(scopeKey(actor, documentId))?.values() ?? [])]
      .filter((row) => beforeVersion === undefined || row.resultVersion < beforeVersion)
      .sort((a, b) => b.resultVersion - a.resultVersion)
      .slice(0, 50)
      .map(cloneDocumentOperation);
  }
  findRevertingOperation(actor: DocumentActor, documentId: string, id: string) {
    const row = [...(this.operationRows.get(scopeKey(actor, documentId))?.values() ?? [])].find(
      (row) => row.revertsOperationId === id
    );
    return row ? cloneDocumentOperation(row) : undefined;
  }
  private publishOperation(actor: DocumentActor, documentId: string, operation: DocumentOperation) {
    const key = scopeKey(actor, documentId);
    const rows = this.operationRows.get(key) ?? new Map<string, DocumentOperation>();
    rows.set(operation.id, cloneDocumentOperation(operation));
    this.operationRows.set(key, rows);
  }
  private readonly draftSnapshots = new Map<string, Map<string, DocumentDraftSnapshot>>();

  hasDraftSnapshot(actor: DocumentActor, documentId: string, id: string): boolean {
    return this.draftSnapshots.get(scopeKey(actor, documentId))?.has(id) ?? false;
  }

  activeDraftSnapshotCount(actor: DocumentActor, documentId: string): number {
    const snapshots = this.draftSnapshots.get(scopeKey(actor, documentId));
    for (const [id, snapshot] of snapshots ?? [])
      if (snapshot.expiresAt.getTime() <= Date.now()) snapshots!.delete(id);
    return snapshots?.size ?? 0;
  }

  readDraftSnapshot(
    actor: DocumentActor,
    documentId: string,
    id: string
  ): Promise<DocumentDraftSnapshot> {
    if (!validActor(actor) || !validId(documentId) || !validId(id))
      return Promise.reject(
        new DocumentError('document_invalid', 'document: invalid draft snapshot request')
      );
    const snapshot = this.draftSnapshots.get(scopeKey(actor, documentId))?.get(id);
    if (!snapshot || snapshot.expiresAt.getTime() <= Date.now())
      return Promise.reject(
        new DocumentError('document_not_found', 'document: draft snapshot not found or expired')
      );
    if (!validDocumentDraftSnapshot(snapshot))
      return Promise.reject(
        new DocumentError('document_invalid', 'document: invalid draft snapshot')
      );
    return Promise.resolve(cloneDraftSnapshot(snapshot));
  }
  private readonly revisions = new Map<string, Map<number, DocumentRevision>>();
  private readonly revisionTimes = new Map<string, Map<number, Date>>();
  private readonly proposals = new Map<string, Map<string, StoredProposal>>();
  private readonly receipts = new Map<string, Map<string, DocumentReceipt>>();
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly identities = new Map<string, string>();

  async resolveDocumentIdentity(
    actor: DocumentActor,
    alias: string,
    legacyDocumentId: string
  ): Promise<string> {
    if (!validActor(actor) || !alias || alias.length > 512 || !validId(legacyDocumentId))
      throw new DocumentError('document_invalid', 'document: invalid identity alias');
    const key = scopeKey(actor, alias);
    const existing = this.identities.get(key);
    if (existing) return existing;
    const legacy = this.revisions.get(scopeKey(actor, legacyDocumentId));
    const id = legacy?.size ? legacyDocumentId : newEntityId();
    this.identities.set(key, id);
    return id;
  }

  checkReady(): Promise<void> {
    return Promise.resolve();
  }

  private revisionScope(actor: DocumentActor, documentId: string): Map<number, DocumentRevision> {
    const scope = scopeKey(actor, documentId);
    let revisions = this.revisions.get(scope);
    if (!revisions) {
      revisions = new Map();
      this.revisions.set(scope, revisions);
    }
    return revisions;
  }

  /** Latest (version 0) or exact revision; legacy read validates on load. */
  readRevision(
    actor: DocumentActor,
    documentId: string,
    version: number
  ): Promise<DocumentRevision> {
    const revisions = this.revisions.get(scopeKey(actor, documentId));
    let found: DocumentRevision | undefined;
    if (version === 0) {
      for (const revision of revisions?.values() ?? []) {
        if (found === undefined || revision.version > found.version) found = revision;
      }
    } else {
      found = revisions?.get(version);
    }
    if (!found)
      return Promise.reject(new DocumentError('document_not_found', 'document: not found'));
    if (!validDocumentRevision(found))
      return Promise.reject(new DocumentError('document_invalid', 'document: invalid request'));
    return Promise.resolve(cloneRevision(found));
  }

  /** Legacy insert path used by Transact.Commit (no PK replay protection). */
  insertRevision(actor: DocumentActor, document: DocumentRevision): Promise<void> {
    const scope = scopeKey(actor, document.id);
    this.revisionScope(actor, document.id).set(document.version, cloneRevision(document));
    let times = this.revisionTimes.get(scope);
    if (!times) {
      times = new Map();
      this.revisionTimes.set(scope, times);
    }
    if (!times.has(document.version)) times.set(document.version, new Date());
    return Promise.resolve();
  }

  /**
   * Legacy ReadRevisionMetadata (P14 batch 4): exact-version commit evidence
   * without content bytes. Deviation: recordedAt comes from the in-process
   * clock since the memory adapter has no database DEFAULT now().
   */
  readRevisionMetadata(
    actor: DocumentActor,
    documentId: string,
    version: number
  ): Promise<DocumentRevisionMetadata> {
    if (!validActor(actor) || !validId(documentId) || version < 1)
      return Promise.reject(new DocumentError('document_invalid', 'document: invalid request'));
    const scope = scopeKey(actor, documentId);
    const revision = this.revisions.get(scope)?.get(version);
    const recordedAt = this.revisionTimes.get(scope)?.get(version);
    if (!revision || recordedAt === undefined)
      return Promise.reject(new DocumentError('document_not_found', 'document: not found'));
    if (!validDocumentDigest(revision.digest))
      return Promise.reject(new DocumentError('document_invalid', 'document: invalid request'));
    return Promise.resolve(
      cloneMetadata({ actor, documentId, version, digest: revision.digest, recordedAt })
    );
  }

  async readRevisionMetadataMany(
    actor: DocumentActor,
    references: readonly { documentId: string; version: number }[]
  ): Promise<DocumentRevisionMetadata[]> {
    if (
      !validActor(actor) ||
      references.some(
        (entry) =>
          !validId(entry.documentId) || !Number.isSafeInteger(entry.version) || entry.version < 1
      )
    )
      throw new DocumentError('document_invalid', 'document: invalid request');
    return Promise.all(
      references.map((entry) => this.readRevisionMetadata(actor, entry.documentId, entry.version))
    );
  }

  async readCurrentMetadataMany(
    actor: DocumentActor,
    documentIds: readonly string[]
  ): Promise<DocumentRevisionMetadata[]> {
    if (!validActor(actor) || documentIds.some((id) => !validId(id)))
      throw new DocumentError('document_invalid', 'document: invalid request');
    return Promise.all(
      documentIds.map((documentId) => {
        const revisions = this.revisions.get(scopeKey(actor, documentId));
        let version = 0;
        for (const candidate of revisions?.keys() ?? []) version = Math.max(version, candidate);
        if (!Number.isSafeInteger(version) || version < 1)
          throw new DocumentError('document_not_found', 'document: not found');
        return this.readRevisionMetadata(actor, documentId, version);
      })
    );
  }

  /** Synchronous existence probe used by staged INSERT conflict checks. */
  hasProposal(actor: DocumentActor, documentId: string, proposalId: string): boolean {
    return this.proposals.get(scopeKey(actor, documentId))?.has(proposalId) ?? false;
  }

  saveProposal(
    actor: DocumentActor,
    documentId: string,
    proposal: DocumentProposal
  ): Promise<void> {
    const scope = scopeKey(actor, documentId);
    let proposals = this.proposals.get(scope);
    if (!proposals) {
      proposals = new Map();
      this.proposals.set(scope, proposals);
    }
    if (proposal.status === 'pending') {
      proposals.set(proposal.id, {
        baseVersion: proposal.baseVersion,
        digest: proposal.digest,
        content: Buffer.from(proposal.content),
        metadata: structuredClone(proposal.metadata),
        status: proposal.status
      });
      return Promise.resolve();
    }
    const existing = proposals.get(proposal.id);
    if (!existing || existing.status !== 'pending')
      return Promise.reject(
        new DocumentError('document_version_conflict', 'document: version conflict')
      );
    existing.status = proposal.status;
    return Promise.resolve();
  }

  private locked<T>(scope: string, fn: () => Promise<T>): Promise<T> {
    const prior = this.locks.get(scope) ?? Promise.resolve();
    const next = prior.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.locks.set(scope, tail);
    // Release the entry once nothing else has chained behind it: a settled
    // tail that is still the registered lock is a leftover, not a waiters
    // queue, and letting it accumulate would grow the map without bound.
    void tail.then(() => {
      if (this.locks.get(scope) === tail) this.locks.delete(scope);
    });
    return next;
  }

  /** Synchronous, infallible publication of staged writes: every conversion
   *  and conflict check has already happened by the time this runs. */
  private applyStaged(actor: DocumentActor, documentId: string, tx: MemoryWriteTransaction): void {
    for (const operation of tx.stagedOperations.values())
      this.publishOperation(actor, documentId, operation);
    if (tx.stagedDraftSnapshots.size) {
      const key = scopeKey(actor, documentId);
      const snapshots = this.draftSnapshots.get(key) ?? new Map<string, DocumentDraftSnapshot>();
      for (const [id, snapshot] of tx.stagedDraftSnapshots)
        snapshots.set(id, cloneDraftSnapshot(snapshot));
      this.draftSnapshots.set(key, snapshots);
    }
    for (const [version, revision] of tx.stagedRevisions) {
      this.applyStagedRevision(actor, documentId, version, revision);
    }
    for (const [id, proposal] of tx.stagedProposals) {
      this.applyStagedProposal(actor, documentId, id, proposal);
    }
  }

  private applyStagedRevision(
    actor: DocumentActor,
    documentId: string,
    version: number,
    revision: DocumentRevision
  ): void {
    const scope = scopeKey(actor, documentId);
    this.revisionScope(actor, documentId).set(version, cloneRevision(revision));
    let times = this.revisionTimes.get(scope);
    if (!times) {
      times = new Map();
      this.revisionTimes.set(scope, times);
    }
    if (!times.has(version)) times.set(version, new Date());
  }

  private applyStagedProposal(
    actor: DocumentActor,
    documentId: string,
    id: string,
    proposal: DocumentProposal
  ): void {
    let proposals = this.proposals.get(scopeKey(actor, documentId));
    if (!proposals) {
      proposals = new Map();
      this.proposals.set(scopeKey(actor, documentId), proposals);
    }
    proposals.set(id, {
      baseVersion: proposal.baseVersion,
      digest: proposal.digest,
      content: Buffer.from(proposal.content),
      metadata: structuredClone(proposal.metadata),
      status: proposal.status
    });
  }

  /** PostgreSQL JSON response semantics: the reply is stored as JSON, so the
   *  normalized value is computed before any write. Throws on non-JSON input
   *  (BigInt, cycles) while the store is still untouched. */
  private normalizeReply(reply: unknown): unknown {
    assertJsonSerializable(reply);
    return JSON.parse(JSON.stringify(reply));
  }

  async transact(
    actor: DocumentActor,
    documentId: string,
    key: string,
    digest: string,
    fn: (tx: DocumentTransaction) => Promise<unknown>
  ): Promise<unknown> {
    if (!validActor(actor) || documentId === '')
      throw new DocumentError('document_invalid', 'document: invalid request');
    if (key === '') {
      // Legacy observe: read-only, no lock, every mutation forbidden.
      const current = await this.readRevision(actor, documentId, 0).catch((error: unknown) => {
        if (error instanceof DocumentError && error.code === 'document_not_found') return null;
        throw error;
      });
      const tx = new MemoryObserveTransaction(
        this,
        actor,
        documentId,
        current ?? {
          id: documentId,
          version: 0,
          content: Buffer.alloc(0),
          digest: '',
          format: '',
          sourceName: ''
        }
      );
      const reply = await fn(tx);
      assertJsonSerializable(reply);
      return reply;
    }
    return this.locked(scopeKey(actor, documentId), async () => {
      const receipts = this.receipts.get(scopeKey(actor, documentId));
      const prior = receipts?.get(key);
      if (prior) {
        if (prior.digest !== digest)
          throw new DocumentError(
            'document_idempotency_conflict',
            'document: idempotency key reused with different input'
          );
        return cloneReceipt(prior).response;
      }
      const current = await this.readRevision(actor, documentId, 0).catch((error: unknown) => {
        if (error instanceof DocumentError && error.code === 'document_not_found') return null;
        throw error;
      });
      const tx = new MemoryWriteTransaction(
        this,
        actor,
        documentId,
        current ?? {
          id: documentId,
          version: 0,
          content: Buffer.alloc(0),
          digest: '',
          format: '',
          sourceName: ''
        }
      );
      const reply = await fn(tx);
      // Normalize to the PostgreSQL JSON response semantics BEFORE anything is
      // published: every fallible clone/conversion happens while nothing has
      // been written, so a failure here leaves the store untouched.
      const normalizedReply = this.normalizeReply(reply);
      this.applyStaged(actor, documentId, tx);
      this.receipts.set(
        scopeKey(actor, documentId),
        (this.receipts.get(scopeKey(actor, documentId)) ?? new Map()).set(key, {
          key,
          digest,
          response: structuredClone(normalizedReply)
        })
      );
      return structuredClone(normalizedReply);
    });
  }

  readDocument(
    actor: DocumentActor,
    documentId: string,
    version: number
  ): Promise<DocumentRevision> {
    if (!validActor(actor) || !validId(documentId) || version < 0)
      return Promise.reject(new DocumentError('document_invalid', 'document: invalid request'));
    return this.readRevision(actor, documentId, version);
  }

  readProposal(
    actor: DocumentActor,
    documentId: string,
    proposalId: string
  ): Promise<DocumentProposal> {
    if (!validActor(actor) || !validId(documentId) || !validId(proposalId))
      return Promise.reject(new DocumentError('document_invalid', 'document: invalid request'));
    const stored = this.proposals.get(scopeKey(actor, documentId))?.get(proposalId);
    if (!stored)
      return Promise.reject(new DocumentError('document_not_found', 'document: not found'));
    return Promise.resolve(cloneProposal({ id: proposalId, ...stored }));
  }

  listProposals(actor: DocumentActor, documentId: string): Promise<DocumentProposal[]> {
    if (!validActor(actor) || !validId(documentId))
      return Promise.reject(new DocumentError('document_invalid', 'document: invalid request'));
    const stored = this.proposals.get(scopeKey(actor, documentId));
    const listed: DocumentProposal[] = [];
    for (const [id, proposal] of stored ?? []) {
      listed.push(cloneProposal({ id, ...proposal }));
    }
    listed.sort((left, right) => {
      const pendingLeft = left.status === 'pending' ? 0 : 1;
      const pendingRight = right.status === 'pending' ? 0 : 1;
      if (pendingLeft !== pendingRight) return pendingLeft - pendingRight;
      if (left.baseVersion !== right.baseVersion) return right.baseVersion - left.baseVersion;
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    });
    return Promise.resolve(listed.slice(0, 50));
  }

  readReceipt(actor: DocumentActor, documentId: string, key: string): Promise<DocumentReceipt> {
    if (!validActor(actor) || !validId(documentId) || !validId(key))
      return Promise.reject(new DocumentError('document_invalid', 'document: invalid request'));
    const receipt = this.receipts.get(scopeKey(actor, documentId))?.get(key);
    if (!receipt)
      return Promise.reject(new DocumentError('document_not_found', 'document: not found'));
    if (!validReceipt(receipt))
      return Promise.reject(new DocumentError('document_invalid', 'document: invalid request'));
    return Promise.resolve(cloneReceipt(receipt));
  }

  async commitBatch(
    actor: DocumentActor,
    documentId: string,
    request: DocumentCommitRequest
  ): Promise<DocumentCommitResult> {
    if (!validActor(actor))
      throw new DocumentError('document_invalid', 'document: invalid request');
    validateCommitRequest(documentId, request);
    return this.locked(scopeKey(actor, documentId), async () => {
      const receipts = this.receipts.get(scopeKey(actor, documentId));
      const prior = receipts?.get(request.receipt.key);
      if (prior) {
        if (prior.digest !== request.receipt.digest)
          throw new DocumentError(
            'document_idempotency_conflict',
            'document: idempotency key reused with different input'
          );
        return { receipt: cloneReceipt(prior), replayed: true };
      }
      const current = await this.readRevision(actor, documentId, 0).catch((error: unknown) => {
        if (error instanceof DocumentError && error.code === 'document_not_found') return null;
        throw error;
      });
      const currentVersion = current?.version ?? 0;
      if (currentVersion !== request.expectedVersion)
        throw new DocumentError('document_version_conflict', 'document: version conflict');
      // Stage everything first; a conflict in any proposal leaves the store
      // completely untouched (atomic batch, matching the SQL transaction).
      // The response is normalized BEFORE any write for the same reason.
      const normalizedResponse = this.normalizeReply(request.receipt.response);
      const revisionWrite: RevisionWrite[] = [];
      const proposalWrites: ProposalWrite[] = [];
      const operation = request.revision
        ? newDocumentOperation(
            current ?? {
              id: documentId,
              version: 0,
              digest: '',
              content: Buffer.alloc(0),
              format: '',
              sourceName: ''
            },
            request.revision,
            { kind: 'host_commit', source: 'host', receiptKey: request.receipt.key }
          )
        : undefined;
      if (request.revision !== null)
        revisionWrite.push({ document: cloneRevision(request.revision) });
      for (const proposal of request.proposals) {
        if (proposal.status === 'pending') {
          if (
            request.expectedVersion === 0 ||
            (proposal.baseVersion !== request.expectedVersion &&
              (request.revision === null || proposal.baseVersion !== request.revision.version))
          )
            throw new DocumentError('document_version_conflict', 'document: version conflict');
          // Legacy INSERT: PK replay maps to conflict (23505 → ErrConflict).
          if (this.proposals.get(scopeKey(actor, documentId))?.has(proposal.id))
            throw new DocumentError('document_version_conflict', 'document: version conflict');
          proposalWrites.push({ proposal: cloneProposal(proposal) });
        } else {
          // Legacy UPDATE … WHERE status='pending' with full row identity match.
          const existing = this.proposals.get(scopeKey(actor, documentId))?.get(proposal.id);
          if (
            !existing ||
            existing.status !== 'pending' ||
            existing.baseVersion !== proposal.baseVersion ||
            existing.digest !== proposal.digest ||
            !existing.content.equals(proposal.content) ||
            JSON.stringify(existing.metadata) !== JSON.stringify(proposal.metadata)
          )
            throw new DocumentError('document_version_conflict', 'document: version conflict');
          proposalWrites.push({ proposal: cloneProposal(proposal) });
        }
      }
      for (const write of revisionWrite)
        this.applyStagedRevision(actor, documentId, write.document.version, write.document);
      if (operation) this.publishOperation(actor, documentId, operation);
      for (const write of proposalWrites)
        this.applyStagedProposal(actor, documentId, write.proposal.id, write.proposal);
      this.receipts.set(
        scopeKey(actor, documentId),
        (this.receipts.get(scopeKey(actor, documentId)) ?? new Map()).set(request.receipt.key, {
          key: request.receipt.key,
          digest: request.receipt.digest,
          response: normalizedResponse
        })
      );
      return { receipt: cloneReceipt(request.receipt), replayed: false };
    });
  }
}
