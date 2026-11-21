/**
 * PostgreSQL knowledge repository (P16 batch 3), ported from the legacy Go
 * `knowledge/repository/postgres` (repository.go + deletion.go). Statements
 * are constant, parameterized and byte-aligned with the legacy SQL; the only
 * deliberate adaptation is that the jsonb columns arrive pre-parsed from the
 * pg driver (legacy scanned raw bytes).
 */
import type { Pool, QueryResultRow } from 'pg';
import { KnowledgeError, type KnowledgeBase, type KnowledgeDocument } from './types.js';
import type {
  CreateKnowledgeBaseCommand,
  CreateKnowledgeDocumentCommand,
  KnowledgeListScope,
  KnowledgeRepository,
  KnowledgeWorkflowUsage,
  PendingKnowledgeDocument,
  UpdateKnowledgeBaseCommand,
  UpdateKnowledgeDocumentProgressCommand
} from './ports.js';
import { newKnowledgeId } from './memory.js';

const BASE_COLUMNS =
  'id, tenant_id, owner_user_id, name, description, kind, config, visibility, engine_type, engine_dataset_id, engine_config, status, item_count, enabled, created_at, updated_at';

/** Legacy listSQL. */
const LIST_SQL = `
	SELECT ${BASE_COLUMNS}
	FROM knowledge_bases
	WHERE tenant_id = $1
	  AND ($4 = 'tenant' AND owner_user_id IS NULL
	    OR $4 = 'self' AND owner_user_id = $2)
	ORDER BY created_at DESC
	LIMIT $3`;

/** Legacy getSQL. */
const GET_SQL = `
	SELECT ${BASE_COLUMNS}
	FROM knowledge_bases
	WHERE tenant_id = $1 AND id = $2`;

/** Legacy createSQL. */
const CREATE_SQL = `
	INSERT INTO knowledge_bases (id, tenant_id, owner_user_id, name, description, kind, config, visibility, engine_type, engine_dataset_id, engine_config)
	VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
	RETURNING ${BASE_COLUMNS}`;

/** Legacy updateSQL. */
const UPDATE_SQL = `
	UPDATE knowledge_bases
	SET name = COALESCE($3, name),
		description = COALESCE($4, description),
		kind = COALESCE($5, kind),
		config = COALESCE($6::jsonb, config),
		engine_config = COALESCE($7::jsonb, engine_config),
		enabled = COALESCE($8, enabled),
		updated_at = now()
	WHERE tenant_id = $1 AND id = $2
	RETURNING ${BASE_COLUMNS}`;

/** Legacy bindEngineSQL. */
const BIND_ENGINE_SQL = `
	UPDATE knowledge_bases
	SET engine_type = $3,
		engine_dataset_id = $4,
		status = $5,
		updated_at = now()
	WHERE tenant_id = $1 AND id = $2 AND engine_dataset_id = ''
	RETURNING ${BASE_COLUMNS}`;

/** Legacy deleteSQL. */
const DELETE_SQL = 'DELETE FROM knowledge_bases WHERE tenant_id = $1 AND id = $2';

const DOC_COLUMNS =
  'id, tenant_id, knowledge_base_id, name, mime_type, size_bytes, checksum, uploader_user_id, status, parse_progress, engine_document_id, error, created_at, updated_at';

/** Legacy docListSQL. */
const DOC_LIST_SQL = `
	SELECT ${DOC_COLUMNS}
	FROM knowledge_documents
	WHERE tenant_id = $1 AND knowledge_base_id = $2 AND status <> 'deleted'
	ORDER BY created_at DESC
	LIMIT $3`;

/** Legacy docGetSQL. */
const DOC_GET_SQL = `
	SELECT ${DOC_COLUMNS}
	FROM knowledge_documents
	WHERE tenant_id = $1 AND id = $2 AND status <> 'deleted'`;

/** Legacy docCreateSQL. */
const DOC_CREATE_SQL = `
WITH created AS (
INSERT INTO knowledge_documents (id, tenant_id, knowledge_base_id, name, mime_type, size_bytes, checksum, uploader_user_id)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *
), counted AS (
UPDATE knowledge_bases SET item_count=item_count+1,updated_at=now()
WHERE tenant_id=$2 AND id=$3 AND EXISTS (SELECT 1 FROM created)
) SELECT ${DOC_COLUMNS} FROM created`;

/** Legacy docProgressSQL. */
const DOC_PROGRESS_SQL = `
UPDATE knowledge_documents SET status=COALESCE($3,status),parse_progress=COALESCE($4,parse_progress),
engine_document_id=COALESCE($5,engine_document_id),error=$6,updated_at=now()
WHERE tenant_id=$1 AND id=$2 AND status NOT IN ('deleted','indexed','failed')
RETURNING ${DOC_COLUMNS}`;

/** Legacy docDeleteSQL. */
const DOC_DELETE_SQL = `WITH deleted AS (
UPDATE knowledge_documents SET status='deleted',updated_at=now(),next_poll_at=now()
WHERE tenant_id=$1 AND id=$2 AND status<>'deleted'
RETURNING knowledge_base_id
) UPDATE knowledge_bases SET item_count=GREATEST(0,item_count-1),updated_at=now()
WHERE tenant_id=$1 AND id IN (SELECT knowledge_base_id FROM deleted)`;

/** Legacy pendingDocsSQL. */
const PENDING_DOCS_SQL = `WITH candidates AS (
SELECT d.id FROM knowledge_documents d
WHERE (d.status IN ($2,$3) AND d.engine_document_id<>'' OR d.status='deleted' AND d.remote_deleted_at IS NULL)
AND d.next_poll_at<=now()
ORDER BY d.next_poll_at,d.id LIMIT $1 FOR UPDATE OF d SKIP LOCKED
), claimed AS (
UPDATE knowledge_documents d SET next_poll_at=now()+interval '2 minutes'
FROM candidates WHERE d.id=candidates.id RETURNING d.*
) SELECT d.id,d.tenant_id,d.knowledge_base_id,d.name,d.mime_type,d.size_bytes,d.checksum,d.uploader_user_id,
d.status,d.parse_progress,d.engine_document_id,d.error,d.created_at,d.updated_at,kb.engine_type,kb.engine_dataset_id
FROM claimed d JOIN knowledge_bases kb ON kb.id=d.knowledge_base_id AND kb.tenant_id=d.tenant_id
ORDER BY d.updated_at,d.id`;

/** Legacy incrementSQL. */
const INCREMENT_SQL = `
	UPDATE knowledge_bases
	SET item_count = item_count + $3, updated_at = now()
	WHERE tenant_id = $1 AND id = $2
	RETURNING id`;

/** Legacy workflowUsageInputSQL. */
const WORKFLOW_USAGE_INPUT_SQL = `
	SELECT w.id, w.name, w.version
	FROM workflows w
	JOIN workflow_drafts d ON d.tenant_id = w.tenant_id AND d.workflow_id = w.id
	WHERE w.tenant_id = $1
	  AND jsonb_path_exists(d.spec, '$.**.knowledgeBaseId ? (@ == $kb)', jsonb_build_object('kb', $2::text))`;

/** Legacy deletion.go CompleteDocumentDeletion. */
const COMPLETE_DELETION_SQL = `UPDATE knowledge_documents SET remote_deleted_at=now(),updated_at=now()
 WHERE tenant_id=$1 AND id=$2 AND status='deleted'`;

/** Legacy deletion.go DeletedEngineDocumentIDs. */
const DELETED_ENGINE_IDS_SQL = `SELECT engine_document_id FROM knowledge_documents
 WHERE tenant_id=$1 AND knowledge_base_id=$2 AND status='deleted' AND engine_document_id=ANY($3::text[])`;

interface BaseRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  owner_user_id: string | null;
  name: string;
  description: string;
  kind: string;
  config: Record<string, unknown> | string | null;
  visibility: string;
  engine_type: string;
  engine_dataset_id: string;
  engine_config: Record<string, unknown> | string | null;
  status: string;
  item_count: number;
  enabled: boolean;
  created_at: Date;
  updated_at: Date;
}

interface DocumentRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  knowledge_base_id: string;
  name: string;
  mime_type: string;
  size_bytes: string | number;
  checksum: string;
  uploader_user_id: string;
  status: string;
  parse_progress: number;
  engine_document_id: string;
  error: string;
  created_at: Date;
  updated_at: Date;
}

/** pg returns jsonb already parsed; the legacy driver returned raw bytes. */
function decodeConfig(value: BaseRow['config']): Record<string, unknown> {
  if (value === null || value === undefined || value === '') return {};
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return value;
}

function toBase(row: BaseRow): KnowledgeBase {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    ownerUserId: row.owner_user_id ?? '',
    name: row.name,
    description: row.description,
    kind: row.kind,
    config: decodeConfig(row.config),
    visibility: row.visibility,
    engineType: row.engine_type,
    engineDatasetId: row.engine_dataset_id,
    engineConfig: decodeConfig(row.engine_config),
    status: row.status,
    itemCount: row.item_count,
    enabled: row.enabled,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toDocument(row: DocumentRow): KnowledgeDocument {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    knowledgeBaseId: row.knowledge_base_id,
    name: row.name,
    mimeType: row.mime_type,
    sizeBytes: typeof row.size_bytes === 'string' ? Number(row.size_bytes) : row.size_bytes,
    checksum: row.checksum,
    uploaderUserId: row.uploader_user_id,
    status: row.status,
    parseProgress: row.parse_progress,
    engineDocumentId: row.engine_document_id,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/** Legacy infrapostgres.MapError subset for this module's tables. */
function mapError(error: unknown): never {
  const code = (error as { code?: string })?.code;
  if (code === '23505')
    throw new KnowledgeError('resource_conflict', 'Resource already exists.', { cause: error });
  throw error;
}

export class PgKnowledgeRepository implements KnowledgeRepository {
  constructor(private readonly pool: Pool) {}

  async list(
    tenantId: string,
    ownerUserId: string,
    scope: KnowledgeListScope,
    limit: number
  ): Promise<KnowledgeBase[]> {
    const result = await this.pool.query<BaseRow>(LIST_SQL, [tenantId, ownerUserId, limit, scope]);
    return result.rows.map(toBase);
  }

  async get(tenantId: string, id: string): Promise<KnowledgeBase> {
    const result = await this.pool.query<BaseRow>(GET_SQL, [tenantId, id]);
    const row = result.rows[0];
    if (!row) throw new KnowledgeError('resource_not_found', 'Resource not found.');
    return toBase(row);
  }

  async create(tenantId: string, command: CreateKnowledgeBaseCommand): Promise<KnowledgeBase> {
    const id = newKnowledgeId();
    try {
      const result = await this.pool.query<BaseRow>(CREATE_SQL, [
        id,
        tenantId,
        command.ownerUserId === '' ? null : command.ownerUserId,
        command.name,
        command.description,
        command.kind,
        JSON.stringify(command.config ?? {}),
        command.visibility,
        '',
        '',
        JSON.stringify(command.engineConfig ?? {})
      ]);
      return toBase(result.rows[0]!);
    } catch (error) {
      mapError(error);
    }
  }

  async update(
    tenantId: string,
    id: string,
    command: UpdateKnowledgeBaseCommand
  ): Promise<KnowledgeBase> {
    const result = await this.pool.query<BaseRow>(UPDATE_SQL, [
      tenantId,
      id,
      command.name ?? null,
      command.description ?? null,
      command.kind ?? null,
      command.config !== undefined ? JSON.stringify(command.config) : null,
      command.engineConfig !== undefined ? JSON.stringify(command.engineConfig) : null,
      command.enabled ?? null
    ]);
    const row = result.rows[0];
    if (!row) throw new KnowledgeError('resource_not_found', 'Resource not found.');
    return toBase(row);
  }

  async delete(tenantId: string, id: string): Promise<void> {
    const result = await this.pool.query(DELETE_SQL, [tenantId, id]);
    if (result.rowCount === 0)
      throw new KnowledgeError('resource_not_found', 'Resource not found.');
  }

  async bindEngineDataset(
    tenantId: string,
    id: string,
    engineType: string,
    engineDatasetId: string
  ): Promise<KnowledgeBase> {
    const result = await this.pool.query<BaseRow>(BIND_ENGINE_SQL, [
      tenantId,
      id,
      engineType,
      engineDatasetId,
      'ready'
    ]);
    const row = result.rows[0];
    // Legacy: a lost lazy-binding race re-reads the committed winner.
    if (!row) return this.get(tenantId, id);
    return toBase(row);
  }

  async listDocuments(
    tenantId: string,
    knowledgeBaseId: string,
    limit: number
  ): Promise<KnowledgeDocument[]> {
    const result = await this.pool.query<DocumentRow>(DOC_LIST_SQL, [
      tenantId,
      knowledgeBaseId,
      limit
    ]);
    return result.rows.map(toDocument);
  }

  async getDocument(tenantId: string, id: string): Promise<KnowledgeDocument> {
    const result = await this.pool.query<DocumentRow>(DOC_GET_SQL, [tenantId, id]);
    const row = result.rows[0];
    if (!row) throw new KnowledgeError('resource_not_found', 'Resource not found.');
    return toDocument(row);
  }

  async createDocument(
    tenantId: string,
    command: CreateKnowledgeDocumentCommand
  ): Promise<KnowledgeDocument> {
    const id = newKnowledgeId();
    const result = await this.pool.query<DocumentRow>(DOC_CREATE_SQL, [
      id,
      tenantId,
      command.knowledgeBaseId,
      command.name,
      command.mimeType,
      command.sizeBytes,
      command.checksum,
      command.uploaderUserId
    ]);
    const row = result.rows[0];
    if (!row) throw new KnowledgeError('resource_not_found', 'Resource not found.');
    return toDocument(row);
  }

  async updateDocumentProgress(
    tenantId: string,
    id: string,
    command: UpdateKnowledgeDocumentProgressCommand
  ): Promise<KnowledgeDocument> {
    // Legacy optionalString/optionalInt: empty status / zero progress / empty
    // engine document id map to NULL so COALESCE keeps the stored value.
    const result = await this.pool.query<DocumentRow>(DOC_PROGRESS_SQL, [
      tenantId,
      id,
      command.status && command.status !== '' ? command.status : null,
      command.parseProgress !== undefined && command.parseProgress !== 0
        ? command.parseProgress
        : null,
      command.engineDocumentId && command.engineDocumentId !== '' ? command.engineDocumentId : null,
      command.error
    ]);
    const row = result.rows[0];
    if (!row) throw new KnowledgeError('resource_not_found', 'Resource not found.');
    return toDocument(row);
  }

  async deleteDocument(tenantId: string, id: string): Promise<void> {
    const result = await this.pool.query(DOC_DELETE_SQL, [tenantId, id]);
    if (result.rowCount === 0)
      throw new KnowledgeError('resource_not_found', 'Resource not found.');
  }

  async completeDocumentDeletion(tenantId: string, id: string): Promise<void> {
    await this.pool.query(COMPLETE_DELETION_SQL, [tenantId, id]);
  }

  async deletedEngineDocumentIds(
    tenantId: string,
    knowledgeBaseId: string,
    ids: readonly string[]
  ): Promise<ReadonlySet<string>> {
    const result = await this.pool.query<{ engine_document_id: string }>(DELETED_ENGINE_IDS_SQL, [
      tenantId,
      knowledgeBaseId,
      ids
    ]);
    return new Set(result.rows.map((row) => row.engine_document_id));
  }

  async incrementItemCount(tenantId: string, id: string, delta: number): Promise<void> {
    const result = await this.pool.query(INCREMENT_SQL, [tenantId, id, delta]);
    if (result.rowCount === 0)
      throw new KnowledgeError('resource_not_found', 'Resource not found.');
  }

  async listPendingDocuments(limit: number): Promise<PendingKnowledgeDocument[]> {
    const result = await this.pool.query<
      DocumentRow & { engine_type: string; engine_dataset_id: string }
    >(PENDING_DOCS_SQL, [limit, 'uploaded', 'parsing']);
    return result.rows.map((row) => ({
      document: toDocument(row),
      engineType: row.engine_type,
      engineDatasetId: row.engine_dataset_id
    }));
  }

  async listWorkflowUsage(
    tenantId: string,
    knowledgeBaseId: string
  ): Promise<KnowledgeWorkflowUsage[]> {
    const result = await this.pool.query<{ id: string; name: string; version: string | number }>(
      WORKFLOW_USAGE_INPUT_SQL,
      [tenantId, knowledgeBaseId]
    );
    const byId = new Map<string, KnowledgeWorkflowUsage>();
    for (const row of result.rows) {
      byId.set(row.id, {
        workflowId: row.id,
        name: row.name,
        version: typeof row.version === 'string' ? Number(row.version) : row.version,
        source: 'input'
      });
    }
    return [...byId.values()].sort(
      (a, b) => a.name.localeCompare(b.name) || a.workflowId.localeCompare(b.workflowId)
    );
  }
}
