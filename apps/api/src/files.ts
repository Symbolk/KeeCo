import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import { fileOperation, runFileOperation } from './file-operations.js';
import { FileDocumentImporter } from './file-document-import.js';
import { MAX_DOCUMENT_BYTES } from '@keeco/document';

type Actor = { tenantId: string; userId: string };
const id = z.string().trim().min(1).max(128);
const name = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine(
    (value) =>
      value !== '.' &&
      value !== '..' &&
      !/[/\\]/.test(value) &&
      ![...value].some((character) => character.charCodeAt(0) <= 31)
  );
const browse = z.object({
  parentId: id.optional(),
  query: z.string().max(200).default(''),
  type: z.enum(['all', 'document', 'attachment']).default('all'),
  offset: z.coerce.number().int().min(0).max(100000).default(0)
});
const recentBrowse = z.object({
  limit: z.coerce.number().int().min(1).max(20).default(10)
});
const folder = z.object({ parentId: id.optional(), name });
const placement = z.object({
  kind: z.enum(['attachment', 'document']),
  id,
  parentId: id.nullable(),
  name: name.optional()
});
const entry = z.object({ kind: z.enum(['attachment', 'document']), id });

// Only user-owned Document attachments and working documents are discoverable.
// Internal plugin bundles, trace archives and raw bucket keys are not files.
export const fileSources = `WITH latest_documents AS (
  SELECT DISTINCT ON (document_id) document_id, source_name, format, version,
    octet_length(content)::bigint AS size_bytes, created_at
  FROM document_revisions WHERE tenant_id=$1 AND owner_user_id=$2
  ORDER BY document_id, version DESC
), sources AS (
  SELECT 'attachment'::text AS kind,
    substring(idempotency_key from length('document-host:' || $2 || ':') + 1) AS id,
    name, media_type, size_bytes, NULL::bigint AS version, created_at AS updated_at
  FROM artifacts WHERE tenant_id=$1 AND created_by=$2 AND status='available'
    AND starts_with(idempotency_key, 'document-host:' || $2 || ':')
  UNION ALL
  SELECT 'document', document_id,
    COALESCE(NULLIF(source_name, ''), document_id || CASE WHEN format='' THEN '' ELSE '.' || format END),
    CASE format WHEN 'docx' THEN 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      WHEN 'xlsx' THEN 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      WHEN 'pptx' THEN 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      WHEN 'pdf' THEN 'application/pdf' WHEN 'markdown' THEN 'text/markdown' WHEN 'md' THEN 'text/markdown'
      WHEN 'text' THEN 'text/plain' WHEN 'code' THEN 'text/plain' WHEN 'txt' THEN 'text/plain' ELSE 'application/octet-stream' END,
    size_bytes, version, created_at FROM latest_documents
)`;

const visibleSources = (trashReady: boolean) =>
  trashReady
    ? fileSources.replace('), sources AS (', '), raw_sources AS (') +
      `, sources AS (
      SELECT s.* FROM raw_sources s WHERE NOT EXISTS (
        SELECT 1 FROM file_catalog_trash t WHERE t.tenant_id=$1 AND t.owner_user_id=$2
          AND t.source_kind=s.kind AND t.source_id=s.id))`
    : fileSources;
export class FileError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: Record<string, unknown>
  ) {
    super(message);
  }
}

export class PgFileCatalog {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  databasePool(): Pool {
    const pool = this.pool as Pool;
    if (!pool.connect) throw new FileError(503, '文件操作需要事务支持');
    return pool;
  }

  async operate(actor: Actor, input: z.infer<typeof fileOperation>) {
    const pool = this.pool as Pool;
    if (!pool.connect) throw new FileError(503, '文件操作需要事务支持');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        JSON.stringify(actor)
      ]);
      const result = await runFileOperation(client, actor, input);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async ancestors(actor: Actor, parentId?: string | null) {
    if (!parentId) return [];
    const result = await this.pool.query<{
      id: string;
      name: string;
      parent_id: string | null;
      depth: number;
    }>(
      `WITH RECURSIVE ancestors AS (
        SELECT id, name, parent_id, 0 AS depth FROM file_directories
        WHERE tenant_id=$1 AND owner_user_id=$2 AND id=$3
        UNION ALL SELECT d.id, d.name, d.parent_id, a.depth+1 FROM file_directories d
          JOIN ancestors a ON d.id=a.parent_id
          WHERE d.tenant_id=$1 AND d.owner_user_id=$2 AND a.depth<32
      ) SELECT * FROM ancestors ORDER BY depth DESC`,
      [actor.tenantId, actor.userId, parentId]
    );
    if (!result.rows.length) throw new FileError(404, '目录不存在或不可访问');
    return result.rows.map(({ id, name }) => ({ id, name }));
  }

  async list(actor: Actor, input: z.infer<typeof browse>) {
    const readiness = await this.pool.query<{ ready: boolean; trash_ready: boolean }>(
      "SELECT to_regclass('file_directories') IS NOT NULL AND to_regclass('file_placements') IS NOT NULL AS ready, to_regclass('file_catalog_trash') IS NOT NULL AS trash_ready"
    );
    const directoriesReady = readiness.rows[0]?.ready === true;
    const sources = visibleSources(readiness.rows[0]?.trash_ready === true);
    if (!directoriesReady && input.parentId) throw new FileError(503, '文件夹管理等待服务升级');
    const ancestors = await this.ancestors(actor, input.parentId);
    const result = await this.pool.query<{
      id: string;
      name: string;
      kind: 'folder' | 'attachment' | 'document';
      media_type: string;
      size_bytes: string;
      version: string | null;
      updated_at: Date;
    }>(
      directoriesReady
        ? `${sources}, entries AS (
      SELECT d.id, d.name, 'folder'::text AS kind, ''::text AS media_type,
        0::bigint AS size_bytes, NULL::bigint AS version, d.created_at AS updated_at
      FROM file_directories d WHERE d.tenant_id=$1 AND d.owner_user_id=$2
        AND d.parent_id IS NOT DISTINCT FROM $3::text
      UNION ALL
      SELECT s.id, COALESCE(p.name, s.name), s.kind, s.media_type, s.size_bytes, s.version, s.updated_at
      FROM sources s LEFT JOIN file_placements p ON p.tenant_id=$1 AND p.owner_user_id=$2
        AND p.source_kind=s.kind AND p.source_id=s.id
      WHERE p.parent_id IS NOT DISTINCT FROM $3::text AND ($4='all' OR s.kind=$4)
    ) SELECT * FROM entries WHERE strpos(lower(name), lower($5)) > 0
      ORDER BY (kind='folder') DESC, lower(name), kind, id LIMIT 101 OFFSET $6`
        : `${sources} SELECT * FROM sources WHERE $3::text IS NULL AND ($4='all' OR kind=$4)
        AND strpos(lower(name),lower($5)) > 0 ORDER BY lower(name),kind,id LIMIT 101 OFFSET $6`,
      [actor.tenantId, actor.userId, input.parentId ?? null, input.type, input.query, input.offset]
    );
    return {
      directoriesReady,
      ancestors,
      hasMore: result.rows.length > 100,
      data: result.rows.slice(0, 100).map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        mediaType: row.media_type,
        sizeBytes: Number(row.size_bytes),
        version: row.version === null ? null : Number(row.version),
        updatedAt: row.updated_at.toISOString()
      }))
    };
  }

  // Recency is the authoritative latest-revision (or attachment publish) time;
  // no separate activity log is consulted, so the list never leaks more than
  // the same account-scoped, trash-excluded sources the directory shows.
  async recent(actor: Actor, input: z.infer<typeof recentBrowse>) {
    const readiness = await this.pool.query<{ ready: boolean; trash_ready: boolean }>(
      "SELECT to_regclass('file_placements') IS NOT NULL AS ready, to_regclass('file_catalog_trash') IS NOT NULL AS trash_ready"
    );
    const sources = visibleSources(readiness.rows[0]?.trash_ready === true);
    const result = await this.pool.query<{
      id: string;
      name: string;
      kind: 'attachment' | 'document';
      media_type: string;
      size_bytes: string;
      version: string | null;
      updated_at: Date;
      parent_id: string | null;
      folder_name: string | null;
    }>(
      `${sources}
      SELECT s.id, COALESCE(p.name, s.name) AS name, s.kind, s.media_type, s.size_bytes,
        s.version, s.updated_at, p.parent_id, d.name AS folder_name
      FROM sources s
      LEFT JOIN file_placements p ON p.tenant_id=$1 AND p.owner_user_id=$2
        AND p.source_kind=s.kind AND p.source_id=s.id
      LEFT JOIN file_directories d ON d.tenant_id=$1 AND d.owner_user_id=$2 AND d.id=p.parent_id
      ORDER BY s.updated_at DESC LIMIT $3`,
      [actor.tenantId, actor.userId, input.limit]
    );
    return {
      data: result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        mediaType: row.media_type,
        sizeBytes: Number(row.size_bytes),
        version: row.version === null ? null : Number(row.version),
        updatedAt: row.updated_at.toISOString(),
        parentId: row.parent_id,
        folderName: row.folder_name
      }))
    };
  }

  async get(actor: Actor, input: z.infer<typeof entry>) {
    const readiness = await this.pool.query<{ ready: boolean; trash_ready: boolean }>(
      "SELECT to_regclass('file_placements') IS NOT NULL AS ready, to_regclass('file_catalog_trash') IS NOT NULL AS trash_ready"
    );
    const sources = visibleSources(readiness.rows[0]?.trash_ready === true);
    const result = await this.pool.query<{
      id: string;
      name: string;
      kind: 'attachment' | 'document';
      media_type: string;
      size_bytes: string;
      version: string | null;
      updated_at: Date;
      parent_id: string | null;
    }>(
      readiness.rows[0]?.ready
        ? `${sources}
          SELECT s.id, COALESCE(p.name,s.name) AS name, s.kind, s.media_type,
            s.size_bytes, s.version, s.updated_at, p.parent_id
          FROM sources s LEFT JOIN file_placements p ON p.tenant_id=$1 AND p.owner_user_id=$2
            AND p.source_kind=s.kind AND p.source_id=s.id
          WHERE s.kind=$3 AND s.id=$4 LIMIT 1`
        : `${sources}
          SELECT s.*, NULL::text AS parent_id FROM sources s
          WHERE s.kind=$3 AND s.id=$4 LIMIT 1`,
      [actor.tenantId, actor.userId, input.kind, input.id]
    );
    const found = result.rows[0];
    if (!found) throw new FileError(404, '文件不存在或不可访问');
    let preview: string | undefined;
    if (found.kind === 'document' && ['text/plain', 'text/markdown'].includes(found.media_type)) {
      const content = await this.pool.query<{ content: Buffer }>(
        `SELECT content FROM (
           SELECT content FROM document_revisions
           WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3
           ORDER BY version DESC LIMIT 1
         ) latest WHERE octet_length(content)<=1048576`,
        [actor.tenantId, actor.userId, found.id]
      );
      preview = content.rows[0]?.content.toString('utf8');
    }
    return {
      id: found.id,
      name: found.name,
      kind: found.kind,
      mediaType: found.media_type,
      sizeBytes: Number(found.size_bytes),
      version: found.version === null ? null : Number(found.version),
      updatedAt: found.updated_at.toISOString(),
      parentId: found.parent_id,
      preview
    };
  }

  async createFolder(actor: Actor, input: z.infer<typeof folder>) {
    if ((await this.ancestors(actor, input.parentId)).length >= 32)
      throw new FileError(400, '目录层级不能超过 32 层');
    const created = { id: newEntityId(), name: input.name };
    await this.pool.query(
      'INSERT INTO file_directories (tenant_id,owner_user_id,id,parent_id,name) VALUES ($1,$2,$3,$4,$5)',
      [actor.tenantId, actor.userId, created.id, input.parentId ?? null, input.name]
    );
    return created;
  }

  async place(actor: Actor, input: z.infer<typeof placement>) {
    await this.ancestors(actor, input.parentId);
    // Source authorization is checked in the same statement as the placement.
    const result = await this.pool.query(
      `${fileSources}
      INSERT INTO file_placements (tenant_id,owner_user_id,source_kind,source_id,parent_id,name)
      SELECT $1,$2,kind,id,$5,$6 FROM sources WHERE kind=$3 AND id=$4
      ON CONFLICT (tenant_id,owner_user_id,source_kind,source_id) DO UPDATE
        SET parent_id=EXCLUDED.parent_id, name=COALESCE(EXCLUDED.name,file_placements.name)
      RETURNING source_id`,
      [actor.tenantId, actor.userId, input.kind, input.id, input.parentId, input.name ?? null]
    );
    if (!result.rowCount) throw new FileError(404, '文件不存在或不可访问');
    return { id: input.id };
  }
}

export function registerFileRoutes(
  app: FastifyInstance,
  options: {
    catalog: PgFileCatalog | null;
    resolveActor: (request: FastifyRequest) => Actor | Promise<Actor>;
  }
) {
  const importer = options.catalog
    ? new FileDocumentImporter(options.catalog.databasePool())
    : null;
  app.addHook('onClose', async () => importer?.dispose());
  const execute = async (
    request: FastifyRequest,
    action: (catalog: PgFileCatalog, actor: Actor) => Promise<unknown>
  ) => {
    const actor = await options.resolveActor(request);
    if (!options.catalog) throw new FileError(503, '文件存储尚未配置');
    return action(options.catalog, actor);
  };
  app.register(async (routes) => {
    routes.setErrorHandler((error: unknown, request, reply) => {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : '';
      const status =
        error instanceof FileError
          ? error.status
          : error instanceof z.ZodError
            ? 400
            : code === '23505'
              ? 409
              : code === '42P01'
                ? 503
                : 500;
      const message =
        error instanceof FileError
          ? error.message
          : status === 400
            ? '目录或文件参数无效'
            : status === 409
              ? '同名目录已存在'
              : status === 503
                ? '文件目录尚未初始化，请完成数据库升级'
                : '文件操作失败';
      if (status === 500) request.log.error({ err: error }, 'file operation failed');
      return reply
        .code(status)
        .send({
          error: {
            code: 'file_operation_failed',
            message,
            requestId: request.id,
            ...(error instanceof FileError && error.details ? { details: error.details } : {})
          }
        });
    });
    routes.get('/api/v1/files', (request) =>
      execute(request, (catalog, actor) => catalog.list(actor, browse.parse(request.query)))
    );
    routes.get('/api/v1/files/recent', (request) =>
      execute(request, (catalog, actor) => catalog.recent(actor, recentBrowse.parse(request.query)))
    );
    routes.get('/api/v1/files/entry', (request) =>
      execute(request, (catalog, actor) => catalog.get(actor, entry.parse(request.query)))
    );
    routes.post('/api/v1/files/folders', (request) =>
      execute(request, (catalog, actor) => catalog.createFolder(actor, folder.parse(request.body)))
    );
    routes.post('/api/v1/files/placement', (request) =>
      execute(request, (catalog, actor) => catalog.place(actor, placement.parse(request.body)))
    );
    routes.post('/api/v1/files/operations', (request) =>
      execute(request, (catalog, actor) =>
        catalog.operate(actor, fileOperation.parse(request.body))
      )
    );
    routes.post('/api/v1/files/import', async (request, reply) => {
      const actor = await options.resolveActor(request);
      if (!importer) throw new FileError(503, '文件存储尚未配置');
      const controller = new AbortController();
      const cancel = () => {
        if (!reply.raw.writableEnded) controller.abort();
      };
      reply.raw.on('close', cancel);
      try {
        if (!Buffer.isBuffer(request.body)) throw new FileError(400, '请选择本地文件');
        let form: FormData;
        try {
          form = await new Response(new Uint8Array(request.body), {
            headers: { 'content-type': String(request.headers['content-type'] ?? '') }
          }).formData();
        } catch {
          throw new FileError(400, '文件上传内容无效');
        }
        const file = form.get('file');
        if (!(file instanceof File)) throw new FileError(400, '请选择本地文件');
        if (!file.size || file.size > MAX_DOCUMENT_BYTES)
          throw new FileError(400, '文件为空或超过 20 MiB 导入上限');
        return await importer.importDocument(
          actor,
          {
            name: file.name,
            content: Buffer.from(await file.arrayBuffer()),
            parentId: form.get('parentId') || null,
            mode: form.get('mode') || 'check',
            targetId: form.get('targetId') || undefined,
            baseVersion: form.get('baseVersion') || undefined,
            baseDigest: form.get('baseDigest') || undefined,
            requestKey: request.headers['idempotency-key']
          },
          controller.signal
        );
      } finally {
        reply.raw.off('close', cancel);
      }
    });
  });
}
