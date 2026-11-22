import { PluginUnavailableError } from './plugin-errors.js';
import type { DocumentContentStore, DocumentContentReference } from '@keeco/document';
import { FileError } from '@keeco/files';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { pgCoordinatedTransaction, pgExecutor } from '@keeco/storage';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import { listedPublication } from './file-publications.js';
import { fileOperation, runFileOperation } from './file-operations.js';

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
  view: z.literal('library').optional(),
  parentId: id.optional(),
  query: z.string().max(200).default(''),
  type: z.enum(['all', 'document', 'attachment']).default('all'),
  offset: z.coerce.number().int().min(0).max(100000).default(0)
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
    coalesce((content_ref->>'bytes')::bigint,octet_length(content)) AS size_bytes, created_at
  FROM document_revisions WHERE tenant_id=$1 AND owner_user_id=$2
  ORDER BY document_id, version DESC
), sources AS (
  SELECT 'attachment'::text AS kind,
    substring(idempotency_key from length('document-host:' || $2 || ':') + 1) AS id, id AS artifact_id,
    name, media_type, size_bytes, NULL::bigint AS version, created_at AS updated_at
  FROM artifacts WHERE tenant_id=$1 AND created_by=$2 AND status='available'
    AND starts_with(idempotency_key, 'document-host:' || $2 || ':')
  UNION ALL
  SELECT 'document', document_id, NULL::text AS artifact_id,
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
export { FileError } from '@keeco/files';

export class PgFileCatalog {
  constructor(
    private readonly pool: Pool | PoolClient,
    private readonly contentStore?: DocumentContentStore
  ) {}

  private get db() {
    return 'release' in this.pool ? this.pool : pgExecutor(this.pool);
  }

  private withActorWrite<T>(actor: Actor, work: (client: PoolClient) => Promise<T>) {
    // runFileOperation supplies its already locked transaction to its child catalog.
    if ('release' in this.pool) return work(this.pool);
    return pgCoordinatedTransaction(
      this.pool,
      JSON.stringify({ tenantId: actor.tenantId, userId: actor.userId }),
      work
    );
  }

  operate(actor: Actor, input: z.infer<typeof fileOperation>) {
    return this.withActorWrite(actor, (client) =>
      runFileOperation(client, actor, input, this.contentStore)
    );
  }

  async version(actor: Actor): Promise<string> {
    const result = await this.db.query<{ version: string }>(
      `${fileSources}, facts AS (
        SELECT jsonb_build_array('source',kind,id,name,media_type,size_bytes,version) AS fact FROM sources
        UNION ALL SELECT jsonb_build_array('folder',id,parent_id,name) FROM file_directories
          WHERE tenant_id=$1 AND owner_user_id=$2
        UNION ALL SELECT jsonb_build_array('placement',source_kind,source_id,parent_id,name) FROM file_placements
          WHERE tenant_id=$1 AND owner_user_id=$2
        UNION ALL SELECT jsonb_build_array('trash',source_kind,source_id) FROM file_catalog_trash
          WHERE tenant_id=$1 AND owner_user_id=$2
      ) SELECT encode(sha256(convert_to(COALESCE(jsonb_agg(fact ORDER BY fact)::text,'[]'),'UTF8')),'hex') AS version
        FROM facts`,
      [actor.tenantId, actor.userId]
    );
    return result.rows[0]!.version;
  }

  async lookupReceipt(actor: Actor, commandId: string) {
    const prior = await this.db.query<{ result: Record<string, unknown> }>(
      'SELECT result FROM file_command_receipts WHERE tenant_id=$1 AND owner_user_id=$2 AND command_id=$3',
      [actor.tenantId, actor.userId, commandId]
    );
    return prior.rows[0]?.result ?? null;
  }

  command(
    actor: Actor,
    input: { commandId: string; expectedVersion: string; operation: z.infer<typeof fileOperation> }
  ) {
    const operation = fileOperation.parse(input.operation);
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([input.expectedVersion, operation]))
      .digest('hex');
    return this.withActorWrite(actor, async (db) => {
      const key = [actor.tenantId, actor.userId, input.commandId];
      const prior = (
        await db.query<{
          fingerprint: string;
          result: Awaited<ReturnType<typeof runFileOperation>>;
        }>(
          'SELECT fingerprint,result FROM file_command_receipts WHERE tenant_id=$1 AND owner_user_id=$2 AND command_id=$3',
          key
        )
      ).rows[0];
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new FileError(409, '命令内容与原请求不一致');
        return prior.result;
      }
      if ((await this.version(actor)) !== input.expectedVersion)
        throw new FileError(409, '文件目录已变更，请刷新后重试');
      const result = await runFileOperation(db, actor, operation, this.contentStore);
      await db.query(
        'INSERT INTO file_command_receipts(tenant_id,owner_user_id,command_id,fingerprint,result) VALUES($1,$2,$3,$4,$5::jsonb)',
        [...key, fingerprint, JSON.stringify(result)]
      );
      return result;
    });
  }

  async ancestors(actor: Actor, parentId?: string | null) {
    if (!parentId) return [];
    const result = await this.db.query<{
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
    const readiness = await this.db.query<{ ready: boolean; trash_ready: boolean }>(
      "SELECT to_regclass('file_directories') IS NOT NULL AND to_regclass('file_placements') IS NOT NULL AS ready, to_regclass('file_catalog_trash') IS NOT NULL AS trash_ready"
    );
    const directoriesReady = readiness.rows[0]?.ready === true;
    const sources =
      visibleSources(readiness.rows[0]?.trash_ready === true) +
      `, listed AS (SELECT * FROM sources WHERE kind='document' OR ${listedPublication('id')})`;
    if (!directoriesReady && input.parentId) throw new FileError(503, '文件夹管理等待服务升级');
    const ancestors = await this.ancestors(actor, input.parentId);
    const result = await this.db.query<{
      id: string;
      name: string;
      kind: 'folder' | 'attachment' | 'document';
      artifact_id: string | null;
      media_type: string;
      size_bytes: string;
      version: string | null;
      updated_at: Date;
    }>(
      directoriesReady
        ? `${sources}, entries AS (
      SELECT d.id, NULL::text AS artifact_id, d.name, 'folder'::text AS kind, ''::text AS media_type,
        0::bigint AS size_bytes, NULL::bigint AS version, d.created_at AS updated_at
      FROM file_directories d WHERE d.tenant_id=$1 AND d.owner_user_id=$2
        AND ($7 OR d.parent_id IS NOT DISTINCT FROM $3::text)
      UNION ALL
      SELECT s.id, s.artifact_id, COALESCE(p.name, s.name), s.kind, s.media_type, s.size_bytes, s.version, s.updated_at
      FROM listed s LEFT JOIN file_placements p ON p.tenant_id=$1 AND p.owner_user_id=$2
        AND p.source_kind=s.kind AND p.source_id=s.id
      WHERE ($7 OR p.parent_id IS NOT DISTINCT FROM $3::text) AND ($4='all' OR s.kind=$4)
    ) SELECT * FROM entries WHERE strpos(lower(name), lower($5)) > 0
      ORDER BY CASE WHEN $7 THEN updated_at END DESC, (kind='folder') DESC, lower(name), kind, id LIMIT 101 OFFSET $6`
        : `${sources} SELECT * FROM listed WHERE $3::text IS NULL AND ($4='all' OR kind=$4)
        AND strpos(lower(name),lower($5)) > 0 ORDER BY CASE WHEN $7 THEN updated_at END DESC, lower(name),kind,id LIMIT 101 OFFSET $6`,
      [
        actor.tenantId,
        actor.userId,
        input.parentId ?? null,
        input.type,
        input.query,
        input.offset,
        input.view === 'library'
      ]
    );
    return {
      directoriesReady,
      ancestors,
      hasMore: result.rows.length > 100,
      data: result.rows.slice(0, 100).map((row) => ({
        id: row.id,
        ...(row.artifact_id ? { artifactId: row.artifact_id } : {}),
        name: row.name,
        kind: row.kind,
        mediaType: row.media_type,
        sizeBytes: Number(row.size_bytes),
        version: row.version === null ? null : Number(row.version),
        updatedAt: row.updated_at.toISOString()
      }))
    };
  }

  async get(actor: Actor, input: z.infer<typeof entry>) {
    const readiness = await this.db.query<{ ready: boolean; trash_ready: boolean }>(
      "SELECT to_regclass('file_placements') IS NOT NULL AS ready, to_regclass('file_catalog_trash') IS NOT NULL AS trash_ready"
    );
    const sources = visibleSources(readiness.rows[0]?.trash_ready === true);
    const result = await this.db.query<{
      id: string;
      name: string;
      kind: 'attachment' | 'document';
      artifact_id: string | null;
      media_type: string;
      size_bytes: string;
      version: string | null;
      updated_at: Date;
      parent_id: string | null;
    }>(
      readiness.rows[0]?.ready
        ? `${sources}
          SELECT s.id, s.artifact_id, COALESCE(p.name,s.name) AS name, s.kind, s.media_type,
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
      const content = await this.db.query<{
        content: Buffer;
        content_ref: DocumentContentReference | null;
      }>(
        `SELECT content,content_ref FROM (
           SELECT content,content_ref FROM document_revisions
           WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3
           ORDER BY version DESC LIMIT 1
         ) latest WHERE coalesce((content_ref->>'bytes')::bigint,octet_length(content))<=1048576`,
        [actor.tenantId, actor.userId, found.id]
      );
      const row = content.rows[0];
      if (row?.content_ref && !this.contentStore) throw new FileError(503, '文件存储未配置');
      preview = row
        ? (row.content_ref
            ? await this.contentStore!.get(actor, found.id, row.content_ref)
            : row.content
          ).toString('utf8')
        : undefined;
    }
    return {
      id: found.id,
      name: found.name,
      kind: found.kind,
      ...(found.artifact_id ? { artifactId: found.artifact_id } : {}),
      mediaType: found.media_type,
      sizeBytes: Number(found.size_bytes),
      version: found.version === null ? null : Number(found.version),
      updatedAt: found.updated_at.toISOString(),
      parentId: found.parent_id,
      preview
    };
  }

  async createFolder(actor: Actor, input: z.infer<typeof folder>) {
    return this.withActorWrite(actor, async () => {
      if ((await this.ancestors(actor, input.parentId)).length >= 32)
        throw new FileError(400, '目录层级不能超过 32 层');
      const created = { id: newEntityId(), name: input.name };
      await this.db.query(
        'INSERT INTO file_directories (tenant_id,owner_user_id,id,parent_id,name) VALUES ($1,$2,$3,$4,$5)',
        [actor.tenantId, actor.userId, created.id, input.parentId ?? null, input.name]
      );
      return created;
    });
  }

  async place(actor: Actor, input: z.infer<typeof placement>) {
    return this.withActorWrite(actor, async () => {
      await this.ancestors(actor, input.parentId);
      // Source authorization is checked in the same statement as the placement.
      const result = await this.db.query(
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
    });
  }
}

export type FileReadPolicy = <T>(
  request: FastifyRequest,
  actor: Actor,
  capability: 'files.list' | 'files.read',
  read: () => Promise<T>
) => Promise<T>;

export function registerFileRoutes(
  app: FastifyInstance,
  options: {
    catalog: Pick<PgFileCatalog, 'list' | 'get' | 'createFolder' | 'place' | 'operate'> | null;
    resolveActor: (request: FastifyRequest) => Actor | Promise<Actor>;
    withRead?: FileReadPolicy;
    withManage?: <T>(request: FastifyRequest, actor: Actor, write: () => Promise<T>) => Promise<T>;
    commandsForRequest?: (
      request: FastifyRequest
    ) => Pick<
      import('@keeco/files').SqliteFileCatalog,
      'version' | 'command' | 'lookupReceipt'
    >;
    forRequest?: (
      request: FastifyRequest
    ) => Pick<PgFileCatalog, 'list' | 'get' | 'createFolder' | 'place' | 'operate'>;
  }
) {
  const execute = async (
    request: FastifyRequest,
    action: (
      catalog: Pick<PgFileCatalog, 'list' | 'get' | 'createFolder' | 'place' | 'operate'>,
      actor: Actor
    ) => Promise<unknown>,
    capability?: 'files.list' | 'files.read'
  ) => {
    const actor = await options.resolveActor(request);
    const catalog = options.forRequest?.(request) ?? options.catalog;
    if (!catalog) throw new FileError(503, '文件存储尚未配置');
    const read = () => action(catalog, actor);
    if (!capability && options.withManage) return options.withManage(request, actor, read);
    return capability && options.withRead
      ? options.withRead(request, actor, capability, read)
      : read();
  };
  app.register(async (routes) => {
    routes.setErrorHandler((error: unknown, request, reply) => {
      if (error instanceof PluginUnavailableError)
        return reply.code(error.statusCode).send({
          error: { code: error.code, message: error.pluginPublicMessage, requestId: request.id }
        });
      const code = error && typeof error === 'object' && 'code' in error ? error.code : '';
      const publicError =
        error instanceof Error && 'statusCode' in error && 'applicationPublicMessage' in error
          ? (error as Error & { statusCode: number; applicationPublicMessage: string })
          : undefined;
      const status = publicError
        ? publicError.statusCode
        : error instanceof FileError
          ? error.status
          : error instanceof z.ZodError
            ? 400
            : code === '23505'
              ? 409
              : code === '42P01'
                ? 503
                : 500;
      const message = publicError
        ? publicError.applicationPublicMessage
        : error instanceof FileError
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
            requestId: request.id
          }
        });
    });
    if (options.commandsForRequest) {
      routes.get('/api/v1/files/version', async (request) => {
        const actor = await options.resolveActor(request);
        const version = async () => ({
          version: await options.commandsForRequest!(request).version(actor)
        });
        return options.withRead
          ? options.withRead(request, actor, 'files.list', version)
          : version();
      });
      routes.post('/api/v1/files/commands', async (request) => {
        const actor = await options.resolveActor(request);
        const command = z
          .strictObject({
            commandId: z.string().min(1).max(200),
            expectedVersion: z.string().regex(/^[a-f0-9]{64}$/),
            operation: fileOperation
          })
          .parse(request.body);
        const write = () => options.commandsForRequest!(request).command(actor, command);
        return options.withManage ? options.withManage(request, actor, write) : write();
      });
      routes.get('/api/v1/files/commands/:commandId', async (request) => {
        const actor = await options.resolveActor(request);
        const commandId = z
          .string()
          .min(1)
          .max(200)
          .parse((request.params as { commandId: string }).commandId);
        const lookup = () => options.commandsForRequest!(request).lookupReceipt(actor, commandId);
        return options.withManage ? options.withManage(request, actor, lookup) : lookup();
      });
    }
    routes.get('/api/v1/files', (request) =>
      execute(
        request,
        (catalog, actor) => catalog.list(actor, browse.parse(request.query)),
        'files.list'
      )
    );
    routes.get('/api/v1/files/entry', (request) =>
      execute(
        request,
        (catalog, actor) => catalog.get(actor, entry.parse(request.query)),
        'files.read'
      )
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
  });
}
