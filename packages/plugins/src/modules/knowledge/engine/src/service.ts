/**
 * Knowledge service (P16 batch 3), ported from the legacy Go
 * `knowledge/service/service.go`: tenant/authorization/input invariants ahead
 * of persistence and the pluggable retrieval engine. A null engine is the
 * legacy degraded mode — base CRUD works while ingestion, chunk editing and
 * retrieval answer the stable knowledge_engine_unavailable fault; no recall is
 * ever fabricated.
 */
import {
  isTerminalKnowledgeDocumentStatus,
  KnowledgeError,
  type KnowledgeBase,
  type KnowledgeDocument
} from './types.js';
import {
  knowledgeActorHasPermission,
  KNOWLEDGE_PERM_CONTENT_MANAGE,
  type CreateKnowledgeBaseCommand,
  type CreateKnowledgeDocumentCommand,
  type KnowledgeActor,
  type KnowledgeChunk,
  type KnowledgeChunkContent,
  type KnowledgeEngineAdapter,
  type KnowledgeListScope,
  type KnowledgeRepository,
  type KnowledgeRetrievalHit,
  type KnowledgeRetrievalQuery,
  type KnowledgeWorkflowUsage,
  type PendingKnowledgeDocument,
  type UpdateKnowledgeBaseCommand
} from './ports.js';

const DEFAULT_LIST_LIMIT = 50;
const MAXIMUM_LIST_LIMIT = 200;
const DEFAULT_TOP_K = 5;
const MAXIMUM_TOP_K = 20;
const DEFAULT_CHUNK_LIMIT = 50;
const MAXIMUM_CHUNK_LIMIT = 200;
const MAXIMUM_CHUNK_CONTENT_LENGTH = 65536;

/** Legacy requireTenant. */
function requireTenant(tenantId: string): void {
  if (tenantId.trim() === '') {
    throw new KnowledgeError('tenant_context_required', 'Tenant context is required.');
  }
}

/** Legacy canRead: tenant bases member-readable, private bases owner-only. */
function canRead(base: KnowledgeBase, actor: KnowledgeActor): boolean {
  if (base.tenantId !== actor.tenantId || actor.userId.trim() === '') return false;
  if (base.visibility === 'tenant') return true;
  return (
    base.visibility === 'private' && base.ownerUserId !== '' && base.ownerUserId === actor.userId
  );
}

/** Legacy canWrite: tenant bases need content-manage, private need ownership. */
function canWrite(base: KnowledgeBase, actor: KnowledgeActor): boolean {
  if (base.tenantId !== actor.tenantId || actor.userId.trim() === '') return false;
  if (base.visibility === 'tenant') {
    return knowledgeActorHasPermission(actor, KNOWLEDGE_PERM_CONTENT_MANAGE);
  }
  return (
    base.visibility === 'private' && base.ownerUserId !== '' && base.ownerUserId === actor.userId
  );
}

/** Legacy validateChunkContent. */
function validateChunkContent(content: KnowledgeChunkContent): void {
  if (content.content.trim() === '') {
    throw new KnowledgeError('chunk_content_required', 'Chunk content is required.');
  }
  if (content.content.length > MAXIMUM_CHUNK_CONTENT_LENGTH) {
    throw new KnowledgeError(
      'chunk_content_too_large',
      'Chunk content exceeds the maximum length.'
    );
  }
}

export class KnowledgeService {
  constructor(
    private readonly repository: KnowledgeRepository,
    private readonly engine: KnowledgeEngineAdapter | null
  ) {}

  /** Legacy SupportsRetrieval preflight. */
  supportsRetrieval(base: KnowledgeBase): boolean {
    return (
      this.engine !== null &&
      base.enabled &&
      base.status === 'ready' &&
      base.engineDatasetId.trim() !== '' &&
      base.engineType === this.engine.type
    );
  }

  /** Legacy List: the two scopes are deliberately disjoint. */
  async list(
    actor: KnowledgeActor,
    scope: KnowledgeListScope,
    limit: number
  ): Promise<KnowledgeBase[]> {
    requireTenant(actor.tenantId);
    const normalizedScope = scope === 'self' ? 'self' : 'tenant';
    let normalizedLimit = limit;
    if (normalizedLimit <= 0) normalizedLimit = DEFAULT_LIST_LIMIT;
    else if (normalizedLimit > MAXIMUM_LIST_LIMIT) normalizedLimit = MAXIMUM_LIST_LIMIT;
    return this.repository.list(actor.tenantId, actor.userId, normalizedScope, normalizedLimit);
  }

  async get(actor: KnowledgeActor, id: string): Promise<KnowledgeBase> {
    requireTenant(actor.tenantId);
    const base = await this.repository.get(actor.tenantId, id);
    if (!canRead(base, actor)) {
      throw new KnowledgeError(
        'knowledge_forbidden',
        'You do not have access to this knowledge base.'
      );
    }
    return base;
  }

  async create(actor: KnowledgeActor, input: CreateKnowledgeBaseCommand): Promise<KnowledgeBase> {
    requireTenant(actor.tenantId);
    const name = input.name.trim();
    if (name === '') {
      throw new KnowledgeError('knowledge_name_required', 'Knowledge base name is required.');
    }
    const kind = input.kind === '' ? 'vector' : input.kind;
    const visibility = input.visibility === '' ? 'tenant' : input.visibility;
    const config = input.config ?? {};
    const engineConfig = input.engineConfig ?? {};

    let ownerUserId = '';
    if (visibility === 'tenant') {
      if (!knowledgeActorHasPermission(actor, KNOWLEDGE_PERM_CONTENT_MANAGE)) {
        throw new KnowledgeError(
          'knowledge_forbidden',
          'Only content managers may create a shared knowledge base.'
        );
      }
    } else if (visibility === 'private') {
      if (actor.userId.trim() === '') {
        throw new KnowledgeError(
          'knowledge_owner_required',
          'A personal knowledge base requires an authenticated owner.'
        );
      }
      ownerUserId = actor.userId;
    } else {
      throw new KnowledgeError(
        'knowledge_visibility_invalid',
        'Visibility must be tenant or private.'
      );
    }

    const created = await this.repository.create(actor.tenantId, {
      name,
      description: input.description,
      kind,
      visibility,
      ownerUserId,
      config,
      engineConfig
    });
    // Legacy: bind a fresh engine dataset so the base is immediately
    // ingestible; a null engine leaves the dataset unbound (degraded mode).
    return this.bindEngineDataset(created);
  }

  /** Legacy bindEngineDataset. */
  private async bindEngineDataset(base: KnowledgeBase): Promise<KnowledgeBase> {
    if (this.engine === null || base.engineDatasetId !== '') return base;
    // Display names are not unique; the engine dataset is named by identity.
    const ref = await this.engine.createDataset({
      name: 'knowledge-' + base.id,
      description: base.description,
      engineConfig: base.engineConfig
    });
    const bound = await this.repository.bindEngineDataset(
      base.tenantId,
      base.id,
      this.engine.type,
      ref.id
    );
    if (bound.engineDatasetId !== ref.id) {
      // A concurrent request won the binding race; remove the unused contender.
      await this.engine.deleteDataset(ref).catch(() => undefined);
    }
    return bound;
  }

  async update(
    actor: KnowledgeActor,
    id: string,
    input: UpdateKnowledgeBaseCommand
  ): Promise<KnowledgeBase> {
    requireTenant(actor.tenantId);
    const base = await this.repository.get(actor.tenantId, id);
    if (!canWrite(base, actor)) {
      throw new KnowledgeError('knowledge_forbidden', 'You may not modify this knowledge base.');
    }
    if (
      input.engineConfig !== undefined &&
      base.engineDatasetId !== '' &&
      (Object.keys(base.engineConfig).length > 0 || Object.keys(input.engineConfig).length > 0) &&
      JSON.stringify(base.engineConfig) !== JSON.stringify(input.engineConfig)
    ) {
      throw new KnowledgeError(
        'knowledge_engine_config_immutable',
        'Index settings are fixed after engine binding. Create a new knowledge base to change embedding or chunking settings.'
      );
    }
    let name = input.name;
    if (name !== undefined) {
      name = name.trim();
      if (name === '') {
        throw new KnowledgeError('knowledge_name_required', 'Knowledge base name is required.');
      }
    }
    return this.repository.update(actor.tenantId, id, {
      ...input,
      ...(name !== undefined ? { name } : {})
    });
  }

  async delete(actor: KnowledgeActor, id: string): Promise<void> {
    requireTenant(actor.tenantId);
    const base = await this.repository.get(actor.tenantId, id);
    if (!canWrite(base, actor)) {
      throw new KnowledgeError('knowledge_forbidden', 'You may not delete this knowledge base.');
    }
    await this.repository.delete(actor.tenantId, id);
    // Legacy: engine cleanup failure is logged, never reverses the deletion.
    if (this.engine !== null && base.engineDatasetId !== '') {
      await this.engine.deleteDataset({ id: base.engineDatasetId }).catch(() => undefined);
    }
  }

  async listDocuments(
    actor: KnowledgeActor,
    knowledgeBaseId: string,
    limit: number
  ): Promise<KnowledgeDocument[]> {
    requireTenant(actor.tenantId);
    await this.requireReadableBase(actor, knowledgeBaseId);
    let normalizedLimit = limit;
    if (normalizedLimit <= 0) normalizedLimit = DEFAULT_LIST_LIMIT;
    else if (normalizedLimit > MAXIMUM_LIST_LIMIT) normalizedLimit = MAXIMUM_LIST_LIMIT;
    return this.repository.listDocuments(actor.tenantId, knowledgeBaseId, normalizedLimit);
  }

  async getDocument(actor: KnowledgeActor, id: string): Promise<KnowledgeDocument> {
    requireTenant(actor.tenantId);
    const document = await this.repository.getDocument(actor.tenantId, id);
    await this.requireReadableBase(actor, document.knowledgeBaseId);
    return document;
  }

  /** Legacy CreateDocument phase 1: durable record, synchronous engine upload,
   * engine identity persisted before any parse handoff. */
  async createDocument(
    actor: KnowledgeActor,
    knowledgeBaseId: string,
    input: CreateKnowledgeDocumentCommand
  ): Promise<KnowledgeDocument> {
    requireTenant(actor.tenantId);
    let base = await this.repository.get(actor.tenantId, knowledgeBaseId);
    if (!canWrite(base, actor)) {
      throw new KnowledgeError(
        'knowledge_forbidden',
        'You may not add documents to this knowledge base.'
      );
    }
    if (this.engine === null) {
      throw new KnowledgeError(
        'knowledge_engine_unavailable',
        'No retrieval engine is configured for document ingestion.'
      );
    }
    const name = input.name.trim();
    if (name === '') {
      throw new KnowledgeError('knowledge_document_name_required', 'Document name is required.');
    }
    // Lazy-bind bases created before auto-provisioning or in degraded mode.
    base = await this.bindEngineDataset(base);
    if (base.engineDatasetId === '') {
      throw new KnowledgeError(
        'knowledge_engine_unavailable',
        'The knowledge base is not bound to a retrieval engine yet.'
      );
    }
    const document = await this.repository.createDocument(actor.tenantId, {
      knowledgeBaseId,
      name,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      checksum: input.checksum,
      uploaderUserId: actor.userId,
      data: input.data
    });
    let ref;
    try {
      ref = await this.engine.uploadDocument(
        { id: base.engineDatasetId },
        { name, mimeType: input.mimeType, data: input.data }
      );
    } catch (error) {
      // Mirror the failure onto the platform record, then surface it.
      await this.repository
        .updateDocumentProgress(actor.tenantId, document.id, {
          status: 'failed',
          error: error instanceof Error ? error.message : String(error)
        })
        .catch(() => undefined);
      throw error;
    }
    try {
      return await this.repository.updateDocumentProgress(actor.tenantId, document.id, {
        status: 'uploaded',
        engineDocumentId: ref.id,
        error: ''
      });
    } catch (error) {
      // No parse has been requested; compensate the upload while the remote
      // identity is still known (legacy errors.Join: both failures surface).
      const cleanupError: unknown = await this.engine
        .deleteDocument({ id: base.engineDatasetId }, ref)
        .catch((cleanup: unknown) => cleanup);
      if (cleanupError !== undefined && cleanupError !== null) {
        throw new Error(
          `${error instanceof Error ? error.message : String(error)}; engine upload compensation failed: ${
            cleanupError instanceof Error ? cleanupError.message : String(cleanupError)
          }`,
          { cause: error }
        );
      }
      throw error;
    }
  }

  async deleteDocument(actor: KnowledgeActor, id: string): Promise<void> {
    requireTenant(actor.tenantId);
    const document = await this.repository.getDocument(actor.tenantId, id);
    const base = await this.repository.get(actor.tenantId, document.knowledgeBaseId);
    if (!canWrite(base, actor)) {
      throw new KnowledgeError('knowledge_forbidden', 'You may not delete this document.');
    }
    await this.repository.deleteDocument(actor.tenantId, id);
    // Legacy: the tombstone is durable; cleanup failure defers to the poller.
    if (this.engine !== null) {
      await this.cleanDeletedDocument({
        document: { ...document, status: 'deleted' },
        engineType: base.engineType,
        engineDatasetId: base.engineDatasetId
      }).catch(() => undefined);
    }
  }

  /** Legacy SyncDocumentProgress: engine lookup failures are non-fatal. */
  async syncDocumentProgress(actor: KnowledgeActor, id: string): Promise<KnowledgeDocument> {
    requireTenant(actor.tenantId);
    const document = await this.repository.getDocument(actor.tenantId, id);
    const base = await this.requireReadableBase(actor, document.knowledgeBaseId);
    if (
      this.engine === null ||
      base.engineDatasetId === '' ||
      document.engineDocumentId === '' ||
      isTerminalKnowledgeDocumentStatus(document.status)
    ) {
      return document;
    }
    try {
      const status = await this.engine.getDocumentStatus(
        { id: base.engineDatasetId },
        { id: document.engineDocumentId }
      );
      return await this.repository.updateDocumentProgress(actor.tenantId, document.id, {
        status: status.status,
        parseProgress: status.progress,
        error: status.error
      });
    } catch {
      return document;
    }
  }

  /** Legacy PollIngestionProgress (worker-facing sweep). */
  async pollIngestionProgress(limit: number): Promise<number> {
    if (this.engine === null) return 0;
    let normalizedLimit = limit;
    if (normalizedLimit <= 0) normalizedLimit = DEFAULT_LIST_LIMIT;
    normalizedLimit = Math.min(normalizedLimit, MAXIMUM_LIST_LIMIT);
    const pending = await this.repository.listPendingDocuments(normalizedLimit);
    let advanced = 0;
    for (const item of pending) {
      if (item.engineType !== '' && item.engineType !== this.engine.type) continue;
      if (await this.advanceDocument(item)) advanced += 1;
    }
    return advanced;
  }

  /** Legacy advanceDocument. */
  private async advanceDocument(item: PendingKnowledgeDocument): Promise<boolean> {
    if (!this.engine) return false;
    const document = item.document;
    if (document.status === 'deleted') {
      await this.cleanDeletedDocument(item).catch(() => undefined);
      return true;
    }
    if (document.engineDocumentId === '' || item.engineDatasetId === '') return false;
    const dataset = { id: item.engineDatasetId };
    const ref = { id: document.engineDocumentId };
    const status = await this.engine.getDocumentStatus(dataset, ref).catch(() => null);
    if (status === null) return false;
    let nextStatus = status.status;
    if (document.status === 'uploaded' && status.status === 'uploaded') {
      try {
        await this.engine.parseDocument(dataset, ref);
      } catch {
        await this.repository
          .updateDocumentProgress(document.tenantId, document.id, {
            status: 'uploaded',
            error: 'Document parsing will be retried.'
          })
          .catch(() => undefined);
        return false;
      }
      nextStatus = 'parsing';
    }
    await this.repository
      .updateDocumentProgress(document.tenantId, document.id, {
        status: nextStatus,
        parseProgress: status.progress,
        error: status.error
      })
      .catch(() => undefined);
    return isTerminalKnowledgeDocumentStatus(nextStatus);
  }

  /** Legacy cleanDeletedDocument. */
  private async cleanDeletedDocument(item: PendingKnowledgeDocument): Promise<void> {
    if (!this.engine) return;
    if (item.document.engineDocumentId !== '' && item.engineDatasetId !== '') {
      await this.engine
        .deleteDocument({ id: item.engineDatasetId }, { id: item.document.engineDocumentId })
        .catch((error: unknown) => {
          if (error instanceof KnowledgeError && error.code === 'resource_not_found') return;
          throw error;
        });
    }
    await this.repository.completeDocumentDeletion(item.document.tenantId, item.document.id);
  }

  /** Legacy Retrieve: never fabricates recall; deleted sources are excluded. */
  async retrieve(
    actor: KnowledgeActor,
    knowledgeBaseId: string,
    query: KnowledgeRetrievalQuery
  ): Promise<KnowledgeRetrievalHit[]> {
    requireTenant(actor.tenantId);
    const base = await this.requireReadableBase(actor, knowledgeBaseId);
    if (this.engine === null) {
      throw new KnowledgeError(
        'knowledge_engine_unavailable',
        'No retrieval engine is configured.'
      );
    }
    if (!base.enabled || base.status === 'disabled') {
      throw new KnowledgeError('knowledge_disabled', 'This knowledge base is disabled.');
    }
    if (!this.supportsRetrieval(base)) {
      throw new KnowledgeError(
        'knowledge_index_unavailable',
        'This knowledge base has no ready index for the configured engine.'
      );
    }
    if (query.query.trim() === '') {
      throw new KnowledgeError('knowledge_query_required', 'A retrieval query is required.');
    }
    let topK = query.topK;
    if (topK <= 0) topK = DEFAULT_TOP_K;
    else if (topK > MAXIMUM_TOP_K) topK = MAXIMUM_TOP_K;
    let results: KnowledgeRetrievalHit[];
    try {
      results = await this.engine.retrieve({ id: base.engineDatasetId }, { ...query, topK });
    } catch (error) {
      throw new KnowledgeError(
        'knowledge_retrieval_failed',
        'The retrieval engine could not complete this query.',
        { cause: error }
      );
    }
    const ids: string[] = [];
    for (const hit of results) {
      if (hit.engineDocumentId === '') {
        throw new KnowledgeError(
          'knowledge_source_identity_missing',
          'The retrieval engine did not identify a source document.'
        );
      }
      ids.push(hit.engineDocumentId);
    }
    const deleted = await this.repository.deletedEngineDocumentIds(
      actor.tenantId,
      knowledgeBaseId,
      ids
    );
    const visible: KnowledgeRetrievalHit[] = [];
    for (const hit of results) {
      if (!Number.isFinite(hit.score)) {
        throw new KnowledgeError(
          'knowledge_result_invalid',
          'The retrieval engine returned an invalid score.'
        );
      }
      if (deleted.has(hit.engineDocumentId) || hit.text.trim() === '') continue;
      const metadata: Record<string, unknown> = { ...hit.metadata };
      metadata['title'] = hit.sourceRef;
      metadata['knowledgeBaseId'] = base.id;
      const scope = base.visibility === 'private' ? 'self' : 'tenant';
      // Legacy url.Values.Encode sorts keys alphabetically: id before scope.
      metadata['uri'] = `/knowledge?id=${encodeURIComponent(base.id)}&scope=${scope}`;
      visible.push({
        ...hit,
        metadata,
        sourceRef: `knowledge:${base.id}/document:${hit.engineDocumentId}`
      });
      if (visible.length >= topK) break;
    }
    return visible;
  }

  /** Legacy requireReadableBase. */
  private async requireReadableBase(actor: KnowledgeActor, id: string): Promise<KnowledgeBase> {
    const base = await this.repository.get(actor.tenantId, id);
    if (!canRead(base, actor)) {
      throw new KnowledgeError(
        'knowledge_forbidden',
        'You do not have access to this knowledge base.'
      );
    }
    return base;
  }

  /** Legacy resolveChunkTarget. */
  private async resolveChunkTarget(
    actor: KnowledgeActor,
    knowledgeBaseId: string,
    documentId: string,
    write: boolean
  ): Promise<{ base: KnowledgeBase; document: KnowledgeDocument }> {
    requireTenant(actor.tenantId);
    const base = await this.repository.get(actor.tenantId, knowledgeBaseId);
    const authorized = write ? canWrite(base, actor) : canRead(base, actor);
    if (!authorized) {
      throw new KnowledgeError(
        'knowledge_forbidden',
        'You do not have access to this knowledge base.'
      );
    }
    const document = await this.repository.getDocument(actor.tenantId, documentId);
    if (document.knowledgeBaseId !== base.id) {
      throw new KnowledgeError(
        'knowledge_document_not_found',
        'The document does not belong to this knowledge base.'
      );
    }
    return { base, document };
  }

  /** Legacy requireChunkEngine. */
  private requireChunkEngine(base: KnowledgeBase, document: KnowledgeDocument): void {
    if (this.engine === null) {
      throw new KnowledgeError(
        'knowledge_engine_unavailable',
        'No retrieval engine is configured for chunk editing.'
      );
    }
    if (base.engineDatasetId.trim() === '' || document.engineDocumentId.trim() === '') {
      throw new KnowledgeError(
        'knowledge_engine_unavailable',
        'The document is not bound to a retrieval engine yet.'
      );
    }
  }

  async listChunks(
    actor: KnowledgeActor,
    knowledgeBaseId: string,
    documentId: string,
    limit: number
  ): Promise<KnowledgeChunk[]> {
    const { base, document } = await this.resolveChunkTarget(
      actor,
      knowledgeBaseId,
      documentId,
      false
    );
    this.requireChunkEngine(base, document);
    let normalizedLimit = limit;
    if (normalizedLimit <= 0) normalizedLimit = DEFAULT_CHUNK_LIMIT;
    else if (normalizedLimit > MAXIMUM_CHUNK_LIMIT) normalizedLimit = MAXIMUM_CHUNK_LIMIT;
    const chunks = await this.engine!.listChunks(
      { id: base.engineDatasetId },
      { id: document.engineDocumentId },
      normalizedLimit
    );
    return chunks.map((chunk) => ({ id: chunk.id, content: chunk.content }));
  }

  async addChunk(
    actor: KnowledgeActor,
    knowledgeBaseId: string,
    documentId: string,
    content: KnowledgeChunkContent
  ): Promise<KnowledgeChunk> {
    const { base, document } = await this.resolveChunkTarget(
      actor,
      knowledgeBaseId,
      documentId,
      true
    );
    this.requireChunkEngine(base, document);
    validateChunkContent(content);
    const created = await this.engine!.addChunk(
      { id: base.engineDatasetId },
      { id: document.engineDocumentId },
      content
    );
    return { id: created.id, content: created.content };
  }

  async updateChunk(
    actor: KnowledgeActor,
    knowledgeBaseId: string,
    documentId: string,
    chunkId: string,
    content: KnowledgeChunkContent
  ): Promise<KnowledgeChunk> {
    if (chunkId.trim() === '') {
      throw new KnowledgeError('chunk_id_required', 'A chunk id is required.');
    }
    const { base, document } = await this.resolveChunkTarget(
      actor,
      knowledgeBaseId,
      documentId,
      true
    );
    this.requireChunkEngine(base, document);
    validateChunkContent(content);
    const updated = await this.engine!.updateChunk(
      { id: base.engineDatasetId },
      { id: document.engineDocumentId },
      { id: chunkId },
      content
    );
    return { id: updated.id, content: updated.content };
  }

  async deleteChunk(
    actor: KnowledgeActor,
    knowledgeBaseId: string,
    documentId: string,
    chunkId: string
  ): Promise<void> {
    if (chunkId.trim() === '') {
      throw new KnowledgeError('chunk_id_required', 'A chunk id is required.');
    }
    const { base, document } = await this.resolveChunkTarget(
      actor,
      knowledgeBaseId,
      documentId,
      true
    );
    this.requireChunkEngine(base, document);
    await this.engine!.deleteChunk(
      { id: base.engineDatasetId },
      { id: document.engineDocumentId },
      { id: chunkId }
    );
  }

  /** Legacy ListWorkflowUsage. */
  async listWorkflowUsage(
    actor: KnowledgeActor,
    knowledgeBaseId: string
  ): Promise<KnowledgeWorkflowUsage[]> {
    await this.requireReadableBase(actor, knowledgeBaseId);
    return this.repository.listWorkflowUsage(actor.tenantId, knowledgeBaseId);
  }
}
