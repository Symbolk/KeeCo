import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { SqliteDatabase } from '@keeco/storage';
import type { DataInvocation, VersionRef } from './contracts.js';
import { UnifiedDataStore, textDigest } from './store.js';
import { DataPublications } from './publications.js';
import { parseTable } from './csv.js';
export const dataDirectorySchema = z.strictObject({
  projectPath: z.string().max(1000).default(''),
  recursive: z.boolean().default(false),
  dryRun: z.boolean().default(true),
  collectionId: z.string().uuid().optional()
});
export const dataDirectoryDescription =
  '检查当前项目指定目录的新增、修改、删除与未变来源。默认 dryRun=true；recursive=true 才访问子目录。dryRun=false 接入变化文件、撤回已删除来源并准备冻结构建，另行 publish 才切换集合版本。不删除原文件，不接入不支持格式或越过授权目录；目录截断或变化时拒绝发布。';
export interface DataDirectoryPort {
  target(): Promise<{ projectId: string }>;
  list(path: string): Promise<{ entries: { name: string; kind: string }[]; truncated: boolean }>;
  read(path: string): Promise<{ name: string; text: string; source: VersionRef }>;
}
type Observed = { path: string; source: VersionRef; generationId: string };
export async function syncDataDirectory(
  db: SqliteDatabase,
  data: UnifiedDataStore,
  port: DataDirectoryPort,
  inv: DataInvocation,
  raw: unknown
) {
  const args = dataDirectorySchema.parse(raw);
  if (
    args.projectPath &&
    (args.projectPath.startsWith('/') ||
      args.projectPath.split('/').some((p) => !p || p === '.' || p === '..') ||
      args.projectPath.includes('\\'))
  )
    throw new Error('data_directory_path_invalid');
  await data.authority.authorize(inv, args.dryRun ? 'query' : 'store');
  const target = await port.target();
  await db.migrate('data-directories', 1, [
    {
      sql: 'CREATE TABLE data_directories(account_id TEXT NOT NULL,installation_id TEXT NOT NULL,scope_id TEXT NOT NULL,project_id TEXT NOT NULL,path TEXT NOT NULL,recursive INTEGER NOT NULL,revision INTEGER NOT NULL,sources TEXT NOT NULL,PRIMARY KEY(account_id,installation_id,scope_id,project_id,path,recursive))'
    }
  ]);
  const scope = inv.collectionId ?? inv.sessionId ?? inv.operationId;
  const key = [
    inv.accountId,
    inv.installationId,
    scope,
    target.projectId,
    args.projectPath,
    args.recursive ? 1 : 0
  ];
  return db.coordinate(`data-directory:${JSON.stringify(key)}`, async () => {
    const before = (
      await db.query(
        'SELECT * FROM data_directories WHERE account_id=? AND installation_id=? AND scope_id=? AND project_id=? AND path=? AND recursive=?',
        key
      )
    ).rows[0];
    const previous: Observed[] = before ? JSON.parse(String(before.sources)) : [];
    const enumerate = async () => {
      const paths: string[] = [],
        skipped: string[] = [];
      let entries = 0;
      const walk = async (path: string, depth: number) => {
        inv.signal.throwIfAborted();
        if (depth > 20) throw new Error('data_directory_depth_limit');
        const listing = await port.list(path);
        if (listing.truncated) throw new Error('data_directory_listing_truncated');
        for (const entry of listing.entries) {
          if (++entries > 2000) throw new Error('data_directory_entry_limit');
          if (!entry.name || /[\\/]/.test(entry.name) || ['.', '..'].includes(entry.name))
            throw new Error('data_directory_entry_invalid');
          const child = path ? `${path}/${entry.name}` : entry.name;
          if (entry.kind === 'directory') {
            if (args.recursive) await walk(child, depth + 1);
          } else if (
            entry.kind === 'file' &&
            /\.(txt|md|csv|json|jsonl|ndjson|xlsx|docx|pdf|pptx)$/i.test(child)
          )
            paths.push(child);
          else skipped.push(child);
        }
      };
      await walk(args.projectPath, 0);
      return { paths: paths.sort(), skipped: skipped.sort() };
    };
    const listing = await enumerate();
    if (listing.paths.length > 500) throw new Error('data_directory_source_limit');
    const files: { path: string; name: string; text: string; source: VersionRef }[] = [];
    let bytes = 0;
    for (const path of listing.paths) {
      const file = await port.read(path);
      bytes += Buffer.byteLength(file.text);
      if (bytes > 32 * 1024 * 1024) throw new Error('data_directory_byte_budget');
      files.push({ path, ...file });
    }
    const old = new Map(previous.map((r) => [r.path, r]));
    const changes = {
      added: files.filter((f) => !old.has(f.path)).map((f) => f.path),
      modified: files
        .filter((f) => old.has(f.path) && !isDeepStrictEqual(old.get(f.path)!.source, f.source))
        .map((f) => f.path),
      unchanged: files
        .filter((f) => isDeepStrictEqual(old.get(f.path)?.source, f.source))
        .map((f) => f.path),
      removed: previous.filter((p) => !listing.paths.includes(p.path)).map((p) => p.path)
    };
    const verify = async () => {
      if (
        (await port.target()).projectId !== target.projectId ||
        !isDeepStrictEqual(await enumerate(), listing)
      )
        throw new Error('data_directory_changed');
      for (const f of files)
        if (!isDeepStrictEqual((await port.read(f.path)).source, f.source))
          throw new Error('data_directory_changed');
      await data.authority.authorize(inv, args.dryRun ? 'query' : 'store');
      inv.signal.throwIfAborted();
    };
    await verify();
    if (args.dryRun)
      return { dryRun: true, changes, skipped: listing.skipped, sourceCount: files.length };
    const observed: Observed[] = [];
    for (const file of files) {
      const current = (await data.forResource(inv, file.source)).find(
        (r) =>
          !r.graphEvidence && !r.table && isDeepStrictEqual(r.source.resource, file.source.resource)
      );
      let generationId = current?.id;
      if (!current || !isDeepStrictEqual(current.source, file.source)) {
        const structured = /\.(json|jsonl|ndjson|xlsx)$/i.test(file.path);
        const columns = /\.csv$/i.test(file.path) ? parseTable(file.text).columns : [];
        const kind = columns.length
          ? ['subject', 'relation', 'object'].every((c) => columns.includes(c))
            ? 'graph'
            : 'table'
          : 'document';
        generationId = (
          structured
            ? await data.storeStructured(inv, file.source, file.name, current?.id ?? null)
            : await data.store(inv, file.source, kind, current?.id ?? null, file.name)
        ).generationId;
      }
      observed.push({ path: file.path, source: file.source, generationId: generationId! });
    }
    await verify();
    const identities = new Set(files.map((f) => JSON.stringify(f.source.resource)));
    const selected = (await data.catalog(inv)).filter((r) =>
      identities.has(JSON.stringify(r.source.resource))
    );
    const publications = await DataPublications.open(db, data);
    const build = (await publications.call(inv, 'data.workspace.prepare', {
      generationIds: selected.map((r) => r.id)
    })) as { buildId: string };
    await publications.call(inv, 'data.build.freeze', { buildId: build.buildId });
    for (const removed of previous.filter((p) => changes.removed.includes(p.path))) {
      // Only retract the exact previously observed generation, never a concurrent replacement.
      const current = await data.list(inv, [removed.generationId]);
      if (current.length) await data.forgetSource(inv, removed.generationId);
    }
    await db.transaction([
      {
        sql: 'INSERT INTO data_directories VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(account_id,installation_id,scope_id,project_id,path,recursive) DO UPDATE SET revision=excluded.revision,sources=excluded.sources WHERE data_directories.revision=? RETURNING revision',
        params: [
          ...key,
          Number(before?.revision ?? 0) + 1,
          JSON.stringify(observed),
          Number(before?.revision ?? 0)
        ],
        expectRows: 1
      }
    ]);
    return {
      dryRun: false,
      ...build,
      state: 'frozen',
      changes,
      skipped: listing.skipped,
      sourceCount: files.length,
      observationDigest: textDigest(JSON.stringify(observed)),
      originalResourcesDeleted: false
    };
  });
}
