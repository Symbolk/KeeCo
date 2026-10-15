import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import { createBlankOfficeDocument } from '@keeco/office';
import { FileError, PgFileCatalog } from './files.js';

const filename = z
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
const source = z.object({
  kind: z.enum(['folder', 'document', 'attachment']),
  id: z.string().min(1).max(128)
});
export const fileOperation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create-folder'), parentId: z.string().nullable(), name: filename }),
  z.object({ action: z.literal('create-file'), parentId: z.string().nullable(), name: filename }),
  z.object({ action: z.literal('rename'), source, name: filename }),
  z.object({ action: z.enum(['copy', 'move']), source, parentId: z.string().nullable() }),
  z.object({ action: z.literal('delete'), source })
]);
type Actor = { tenantId: string; userId: string };
type Source = z.infer<typeof source>;

export async function runFileOperation(
  db: PoolClient,
  actor: Actor,
  input: z.infer<typeof fileOperation>
) {
  const catalog = new PgFileCatalog(db);
  const who = [actor.tenantId, actor.userId];
  let copied = 0;
  async function info(item: Source) {
    if (item.kind !== 'folder') return catalog.get(actor, { kind: item.kind, id: item.id });
    const result = await db.query<{ id: string; name: string; parent_id: string | null }>(
      'SELECT id,name,parent_id FROM file_directories WHERE tenant_id=$1 AND owner_user_id=$2 AND id=$3',
      [...who, item.id]
    );
    const row = result.rows[0];
    if (!row) throw new FileError(404, '文件夹不存在或不可访问');
    return { ...row, parentId: row.parent_id };
  }
  async function all(parentId: string | null) {
    const entries = [];
    for (let offset = 0; ; offset += 100) {
      const page = await catalog.list(actor, {
        parentId: parentId ?? undefined,
        offset,
        query: '',
        type: 'all'
      });
      entries.push(...page.data);
      if (!page.hasMore) return entries;
    }
  }
  async function available(
    parentId: string | null,
    name: string,
    except?: Source,
    duplicate = false
  ) {
    const entries = await all(parentId);
    const occupied = new Set(
      entries
        .filter((item) => item.id !== except?.id || item.kind !== except.kind)
        .map((item) => item.name)
    );
    if (!occupied.has(name)) return name;
    if (!duplicate) throw new FileError(409, '此文件夹已存在同名项目');
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let index = 1; index < 10000; index++) {
      const suffix = ` - 副本${index === 1 ? '' : ` (${index})`}${ext}`;
      const next = stem.slice(0, 255 - suffix.length) + suffix;
      if (!occupied.has(next)) return next;
    }
    throw new FileError(409, '同名副本过多');
  }
  async function clone(
    item: Source,
    parentId: string | null,
    override?: string
  ): Promise<{ id: string; kind: Source['kind']; name: string }> {
    if (++copied > 2000) throw new FileError(400, '一次最多复制 2000 个项目，请分批操作');
    const original = await info(item);
    const name = override ?? (await available(parentId, original.name, undefined, true));
    if (item.kind === 'folder') {
      const created = await catalog.createFolder(actor, { parentId: parentId ?? undefined, name });
      for (const child of await all(item.id)) await clone(child, created.id, child.name);
      return { ...created, kind: 'folder' };
    }
    const id = newEntityId();
    if (item.kind === 'document') {
      await db.query(
        `INSERT INTO document_revisions
        (tenant_id,owner_user_id,document_id,version,content,content_digest,format,source_name)
        SELECT tenant_id,owner_user_id,$4,1,content,content_digest,format,$5 FROM document_revisions
        WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 ORDER BY version DESC LIMIT 1`,
        [...who, item.id, id, name]
      );
    } else {
      // Blob storage is content-addressed; the new metadata row pins these immutable bytes for GC.
      await db.query(
        `INSERT INTO artifacts
        (id,tenant_id,created_by,name,media_type,size_bytes,digest,status,blob_key,idempotency_key)
        SELECT $4,tenant_id,created_by,$5,media_type,size_bytes,digest,status,blob_key,$6 FROM artifacts
        WHERE tenant_id=$1 AND created_by=$2 AND idempotency_key=$3 AND status='available'`,
        [
          ...who,
          `document-host:${actor.userId}:${item.id}`,
          newEntityId(),
          name,
          `document-host:${actor.userId}:${id}`
        ]
      );
    }
    await catalog.place(actor, { kind: item.kind, id, parentId });
    return { id, kind: item.kind, name };
  }
  if (input.action === 'create-folder' || input.action === 'create-file') {
    await catalog.ancestors(actor, input.parentId);
    await available(input.parentId, input.name);
    if (input.action === 'create-folder')
      return {
        ...(await catalog.createFolder(actor, {
          parentId: input.parentId ?? undefined,
          name: input.name
        })),
        kind: 'folder'
      };
    const extension = input.name.split('.').at(-1)?.toLowerCase();
    const format = extension === 'md' ? 'markdown' : extension === 'txt' ? 'text' : extension;
    if (
      format !== 'docx' &&
      format !== 'xlsx' &&
      format !== 'pptx' &&
      format !== 'markdown' &&
      format !== 'text'
    )
      throw new FileError(400, '新建文件请使用 .docx、.xlsx、.pptx、.md 或 .txt 扩展名');
    const content = Buffer.from(createBlankOfficeDocument(format, input.name));
    const digest = createHash('sha256').update(content).digest('hex');
    const id = newEntityId();
    await db.query(
      `INSERT INTO document_revisions
      (tenant_id,owner_user_id,document_id,version,content,content_digest,format,source_name)
      VALUES ($1,$2,$3,1,$4,$5,$6,$7)`,
      [...who, id, content, digest, format, input.name]
    );
    await db.query(
      `INSERT INTO document_operations
      (tenant_id,owner_user_id,document_id,operation_id,base_version,base_digest,result_version,result_digest,details)
      VALUES ($1,$2,$3,$4,0,'',1,$5,$6)`,
      [...who, id, newEntityId(), digest, { kind: 'create', source: 'human' }]
    );
    await catalog.place(actor, { kind: 'document', id, parentId: input.parentId });
    return { id, kind: 'document', name: input.name };
  }
  const original = await info(input.source);
  if (input.action === 'rename') {
    await available(original.parentId, input.name, input.source);
    if (input.source.kind === 'folder')
      await db.query(
        'UPDATE file_directories SET name=$4 WHERE tenant_id=$1 AND owner_user_id=$2 AND id=$3',
        [...who, input.source.id, input.name]
      );
    else
      await catalog.place(actor, {
        ...input.source,
        kind: input.source.kind,
        parentId: original.parentId,
        name: input.name
      });
    return { id: input.source.id };
  }
  if (input.action === 'copy' || input.action === 'move') {
    const ancestors = await catalog.ancestors(actor, input.parentId);
    if (input.source.kind === 'folder' && ancestors.some((item) => item.id === input.source.id))
      throw new FileError(400, '不能将文件夹放入自身或其子文件夹');
    if (input.action === 'copy') return clone(input.source, input.parentId);
    await available(input.parentId, original.name, input.source);
    if (input.source.kind === 'folder') {
      // Enforce the depth of the entire subtree, not just the moved root.
      const depth = await db.query<{ depth: number }>(
        `WITH RECURSIVE tree AS (
        SELECT id,0 AS depth FROM file_directories WHERE tenant_id=$1 AND owner_user_id=$2 AND id=$3
        UNION ALL SELECT d.id,t.depth+1 FROM file_directories d JOIN tree t ON d.parent_id=t.id
        WHERE d.tenant_id=$1 AND d.owner_user_id=$2) SELECT max(depth)::int AS depth FROM tree`,
        [...who, input.source.id]
      );
      if (ancestors.length + 1 + depth.rows[0]!.depth > 32)
        throw new FileError(400, '目录层级不能超过 32 层');
      await db.query(
        'UPDATE file_directories SET parent_id=$4 WHERE tenant_id=$1 AND owner_user_id=$2 AND id=$3',
        [...who, input.source.id, input.parentId]
      );
    } else
      await catalog.place(actor, {
        ...input.source,
        kind: input.source.kind,
        parentId: input.parentId
      });
    return { id: input.source.id };
  }
  async function remove(item: Source): Promise<void> {
    if (++copied > 2000) throw new FileError(400, '一次最多删除 2000 个项目，请分批操作');
    if (item.kind === 'folder') {
      for (const child of await all(item.id)) await remove(child);
      await db.query(
        'DELETE FROM file_placements WHERE tenant_id=$1 AND owner_user_id=$2 AND parent_id=$3',
        [...who, item.id]
      );
      await db.query(
        'DELETE FROM file_directories WHERE tenant_id=$1 AND owner_user_id=$2 AND id=$3',
        [...who, item.id]
      );
    } else {
      await db.query(
        `INSERT INTO file_catalog_trash (tenant_id,owner_user_id,source_kind,source_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [...who, item.kind, item.id]
      );
    }
  }
  await remove(input.source);
  return { id: input.source.id };
}
