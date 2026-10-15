import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import { MAX_DOCUMENT_BYTES, documentTransactionLockKey } from '@keeco/document';
import { ComputeHost, resolveImportFormat } from '@keeco/office';
import { FileError, PgFileCatalog } from './files.js';

const inputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine((value) => value !== '.' && value !== '..' && !/[/\\]/.test(value) && ![...value].some(character => character.charCodeAt(0) < 32)),
  content: z
    .instanceof(Buffer)
    .refine((value) => value.length > 0 && value.length <= MAX_DOCUMENT_BYTES),
  parentId: z.string().min(1).max(128).nullable(),
  mode: z.enum(['check', 'keep-both', 'replace']),
  targetId: z.string().min(1).max(128).optional(),
  baseVersion: z.coerce.number().int().positive().optional(),
  baseDigest: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  requestKey: z
    .string()
    .min(1)
    .max(108)
    .regex(/^[\x21-\x7e]+$/)
});
type Actor = { tenantId: string; userId: string };
type ImportResult = {
  id: string;
  kind: 'document';
  name: string;
  version: number;
  digest: string;
  format: string;
  replaced: boolean;
};
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

/** Human file import owns its original revision, placement and receipt atomically. */
export class FileDocumentImporter {
  private readonly compute = new ComputeHost({ maxWorkers: 2, queueLimit: 16 });
  constructor(private readonly pool: Pool) {}
  dispose() {
    return this.compute.dispose();
  }

  async importDocument(actor: Actor, raw: unknown, signal?: AbortSignal): Promise<ImportResult> {
    const parsed = inputSchema.parse(raw);
    const input = { ...parsed, content: Buffer.from(parsed.content) };
    const requestKey = `human-file-import:${input.requestKey}`;
    const alias = digest(requestKey);
    const contentDigest = digest(input.content);
    const requestDigest = digest(JSON.stringify({ ...input, content: contentDigest }));
    const replay = await this.pool.query<{ request_digest: string; response: ImportResult }>(
      `SELECT r.request_digest,r.response FROM document_identity_bindings b
       JOIN document_receipts r ON r.tenant_id=b.tenant_id AND r.owner_user_id=b.owner_user_id AND r.document_id=b.document_id
       WHERE b.tenant_id=$1 AND b.owner_user_id=$2 AND b.alias_digest=$3 AND r.request_key=$4`,
      [actor.tenantId, actor.userId, alias, requestKey]
    );
    if (replay.rows[0]) {
      if (replay.rows[0].request_digest !== requestDigest)
        throw new FileError(409, '此导入请求已提交，不能更改内容后重用');
      return replay.rows[0].response;
    }
    const format = resolveImportFormat(input.content, input.name);
    if (!format)
      throw new FileError(
        400,
        '文件实际格式与扩展名不一致，或该格式尚不支持。旧版 .doc/.xls/.ppt 请先转换为原生 Office 格式。'
      );
    try {
      await this.compute.run({ operation: 'inspect', format, content: input.content }, signal);
    } catch {
      if (signal?.aborted) throw new FileError(409, '导入已取消，未提交文件');
      throw new FileError(400, '文件无法解析：可能已损坏、加密或包含尚不支持的结构。原件未修改。');
    }
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        JSON.stringify(actor)
      ]);
      if (signal?.aborted) throw new FileError(409, '导入已取消，未提交文件');
      const repeated = await db.query<{ request_digest: string; response: ImportResult }>(
        `SELECT r.request_digest,r.response FROM document_identity_bindings b JOIN document_receipts r
         ON r.tenant_id=b.tenant_id AND r.owner_user_id=b.owner_user_id AND r.document_id=b.document_id
         WHERE b.tenant_id=$1 AND b.owner_user_id=$2 AND b.alias_digest=$3 AND r.request_key=$4`,
        [actor.tenantId, actor.userId, alias, requestKey]
      );
      if (repeated.rows[0]) {
        if (repeated.rows[0].request_digest !== requestDigest)
          throw new FileError(409, '此导入请求已提交，不能更改内容后重用');
        await db.query('COMMIT');
        return repeated.rows[0].response;
      }
      const catalog = new PgFileCatalog(db);
      await catalog.ancestors(actor, input.parentId);
      const entries = [];
      for (let offset = 0; ; offset += 100) {
        const page = await catalog.list(actor, {
          parentId: input.parentId ?? undefined,
          type: 'all',
          query: '',
          offset
        });
        entries.push(...page.data);
        if (!page.hasMore) break;
      }
      const occupied = entries.filter((entry) => entry.name === input.name);
      const collisions = await Promise.all(
        occupied.map(async (entry) => {
          if (entry.kind !== 'document') return entry;
          const latest = await db.query<{ format: string; content_digest: string }>(
            'SELECT format,content_digest FROM document_revisions WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 ORDER BY version DESC LIMIT 1',
            [actor.tenantId, actor.userId, entry.id]
          );
          return {
            ...entry,
            format: latest.rows[0]?.format,
            digest: latest.rows[0]?.content_digest
          };
        })
      );
      if (occupied.length && input.mode === 'check')
        throw new FileError(409, '此文件夹已有同名文件，请选择保留两份或更新指定文件', {
          collisions
        });
      let id = newEntityId();
      let version = 1;
      let baseDigest = '';
      let name = input.name;
      let sourceName = input.name;
      if (input.mode === 'replace') {
        const target = occupied.find(
          (entry) => entry.kind === 'document' && entry.id === input.targetId
        );
        if (!target || input.baseVersion === undefined || !input.baseDigest)
          throw new FileError(400, '更新文件需要明确选择同名文档及其当前版本');
        await db.query('SELECT pg_advisory_xact_lock($1)', [
          documentTransactionLockKey(actor, target.id)
        ]);
        const latest = await db.query<{
          version: string;
          content_digest: string;
          format: string;
          source_name: string;
        }>(
          'SELECT version,content_digest,format,source_name FROM document_revisions WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 ORDER BY version DESC LIMIT 1',
          [actor.tenantId, actor.userId, target.id]
        );
        const current = latest.rows[0]!;
        if (
          Number(current.version) !== input.baseVersion ||
          current.content_digest !== input.baseDigest
        )
          throw new FileError(409, '文件已有新版本，请核对后重新确认更新', {
            collisions: collisions.map((entry) =>
              entry.id === target.id && entry.kind === 'document'
                ? {
                    ...entry,
                    version: Number(current.version),
                    digest: current.content_digest,
                    format: current.format
                  }
                : entry
            )
          });
        if (current.format !== format) throw new FileError(400, '新旧文件格式不同，请选择保留两份');
        id = target.id;
        version = Number(current.version) + 1;
        baseDigest = current.content_digest;
        sourceName = current.source_name;
        if (baseDigest === contentDigest) version -= 1;
      } else if (occupied.length) {
        const names = new Set(entries.map((entry) => entry.name));
        const dot = input.name.lastIndexOf('.');
        const stem = dot > 0 ? input.name.slice(0, dot) : input.name;
        const ext = dot > 0 ? input.name.slice(dot) : '';
        let found = false;
        for (let index = 1; index <= 10000; index++) {
          const suffix = ` - 副本${index === 1 ? '' : ` (${index})`}${ext}`;
          name = stem.slice(0, 255 - suffix.length) + suffix;
          if (!names.has(name)) {
            found = true;
            break;
          }
        }
        if (!found) throw new FileError(409, '同名副本过多，请先重新命名');
      }
      if (input.mode !== 'replace') sourceName = name;
      if (signal?.aborted) throw new FileError(409, '导入已取消，未提交文件');
      if (baseDigest !== contentDigest) {
        await db.query(
          `INSERT INTO document_revisions (tenant_id,owner_user_id,document_id,version,content,content_digest,format,source_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [
            actor.tenantId,
            actor.userId,
            id,
            version,
            input.content,
            contentDigest,
            format,
            sourceName
          ]
        );
        await db.query(
          `INSERT INTO document_operations (tenant_id,owner_user_id,document_id,operation_id,base_version,base_digest,result_version,result_digest,details) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            actor.tenantId,
            actor.userId,
            id,
            newEntityId(),
            version - 1,
            baseDigest,
            version,
            contentDigest,
            { kind: 'import', source: 'human', receiptKey: requestKey }
          ]
        );
      }
      await catalog.place(actor, { kind: 'document', id, parentId: input.parentId, name });
      const result: ImportResult = {
        id,
        kind: 'document',
        name,
        version,
        digest: contentDigest,
        format,
        replaced: input.mode === 'replace'
      };
      await db.query(
        'INSERT INTO document_identity_bindings(tenant_id,owner_user_id,alias_digest,document_id) VALUES($1,$2,$3,$4)',
        [actor.tenantId, actor.userId, alias, id]
      );
      await db.query(
        'INSERT INTO document_receipts(tenant_id,owner_user_id,document_id,request_key,request_digest,response) VALUES($1,$2,$3,$4,$5,$6)',
        [actor.tenantId, actor.userId, id, requestKey, requestDigest, result]
      );
      if (signal?.aborted) throw new FileError(409, '导入已取消，未提交文件');
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }
}
