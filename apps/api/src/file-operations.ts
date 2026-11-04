import type { DocumentContentStore } from '@keeco/document';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import {
  fileOperation,
  runFileOperationWithStore,
  type FileOperationStore
} from '@keeco/plugins/builtin/files';
import { FileError, PgFileCatalog } from './files.js';
export { fileOperation };
/** PostgreSQL persistence adapter for the shared directory operation flow. */
export async function runFileOperation(
  db: PoolClient,
  actor: { tenantId: string; userId: string },
  input: z.infer<typeof fileOperation>,
  contentStore?: DocumentContentStore
) {
  const catalog = new PgFileCatalog(db, contentStore),
    who = [actor.tenantId, actor.userId];
  const store: FileOperationStore = {
    async info(item) {
      if (item.kind !== 'folder') return catalog.get(actor, { kind: item.kind, id: item.id });
      const row = (
        await db.query(
          'SELECT id,name,parent_id FROM file_directories WHERE tenant_id=$1 AND owner_user_id=$2 AND id=$3',
          [...who, item.id]
        )
      ).rows[0];
      if (!row) throw new FileError(404, '文件夹不存在或不可访问');
      return { ...row, kind: 'folder', parentId: row.parent_id };
    },
    async all(parentId) {
      const entries = [];
      for (let offset = 0; ; offset += 100) {
        const page = await catalog.list(actor, {
          parentId: parentId ?? undefined,
          offset,
          query: '',
          type: 'all'
        });
        entries.push(...page.data.map((e) => ({ ...e, parentId })));
        if (!page.hasMore) return entries;
      }
    },
    ancestors: (parent) => catalog.ancestors(actor, parent),
    createFolder: (parentId, name) =>
      catalog.createFolder(actor, { parentId: parentId ?? undefined, name }),
    async createDocument(parentId, name) {
      const id = newEntityId(),
        content = Buffer.from('\n');
      if (!contentStore) throw new FileError(503, '文件存储未配置');
      await db.query(
        'INSERT INTO document_revisions(tenant_id,owner_user_id,document_id,version,content_ref,content_digest,format,source_name) VALUES($1,$2,$3,1,$4,$5,$6,$7)',
        [
          ...who,
          id,
          JSON.stringify(await contentStore.put(actor, id, content)),
          createHash('sha256').update(content).digest('hex'),
          name.toLowerCase().endsWith('.md') ? 'markdown' : 'text',
          name
        ]
      );
      await catalog.place(actor, { kind: 'document', id, parentId });
      return { id, kind: 'document' };
    },
    async copyFile(item, parentId, name) {
      const id = newEntityId();
      if (item.kind === 'document') {
        if (!contentStore) throw new FileError(503, '文件存储未配置');
        const original = (
          await db.query(
            'SELECT content,content_ref,content_digest,format FROM document_revisions WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 ORDER BY version DESC LIMIT 1',
            [...who, item.id]
          )
        ).rows[0];
        if (!original) throw new FileError(404, '文件不存在或不可访问');
        const bytes = original.content_ref
          ? await contentStore.get(actor, item.id, original.content_ref)
          : (original.content as Buffer);
        const ref = await contentStore.put(actor, id, bytes);
        await db.query(
          'INSERT INTO document_revisions(tenant_id,owner_user_id,document_id,version,content_ref,content_digest,format,source_name) VALUES($1,$2,$3,1,$4,$5,$6,$7)',
          [...who, id, JSON.stringify(ref), original.content_digest, original.format, name]
        );
      } else
        await db.query(
          "INSERT INTO artifacts(id,tenant_id,created_by,name,media_type,size_bytes,digest,status,blob_key,idempotency_key) SELECT $4,tenant_id,created_by,$5,media_type,size_bytes,digest,status,blob_key,$6 FROM artifacts WHERE tenant_id=$1 AND created_by=$2 AND idempotency_key=$3 AND status='available'",
          [
            ...who,
            `document-host:${actor.userId}:${item.id}`,
            newEntityId(),
            name,
            `document-host:${actor.userId}:${id}`
          ]
        );
      await catalog.place(actor, { kind: item.kind as 'document' | 'attachment', id, parentId });
      return { id, kind: item.kind };
    },
    async rename(item, name) {
      if (item.kind === 'folder')
        await db.query(
          'UPDATE file_directories SET name=$4 WHERE tenant_id=$1 AND owner_user_id=$2 AND id=$3',
          [...who, item.id, name]
        );
      else
        await catalog.place(actor, {
          ...item,
          kind: item.kind,
          parentId: (await store.info(item)).parentId,
          name
        });
    },
    async move(item, parentId) {
      if (item.kind === 'folder')
        await db.query(
          'UPDATE file_directories SET parent_id=$4 WHERE tenant_id=$1 AND owner_user_id=$2 AND id=$3',
          [...who, item.id, parentId]
        );
      else await catalog.place(actor, { ...item, kind: item.kind, parentId });
    },
    async remove(item) {
      if (item.kind === 'folder') {
        await db.query(
          'DELETE FROM file_placements WHERE tenant_id=$1 AND owner_user_id=$2 AND parent_id=$3',
          [...who, item.id]
        );
        await db.query(
          'DELETE FROM file_directories WHERE tenant_id=$1 AND owner_user_id=$2 AND id=$3',
          [...who, item.id]
        );
      } else
        await db.query(
          'INSERT INTO file_catalog_trash(tenant_id,owner_user_id,source_kind,source_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          [...who, item.kind, item.id]
        );
    },
    async subtreeDepth(id) {
      return (
        await db.query(
          'WITH RECURSIVE tree AS (SELECT id,0 AS depth FROM file_directories WHERE tenant_id=$1 AND owner_user_id=$2 AND id=$3 UNION ALL SELECT d.id,t.depth+1 FROM file_directories d JOIN tree t ON d.parent_id=t.id WHERE d.tenant_id=$1 AND d.owner_user_id=$2) SELECT max(depth)::int AS depth FROM tree',
          [...who, id]
        )
      ).rows[0].depth;
    }
  };
  return runFileOperationWithStore(store, input);
}
