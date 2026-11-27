import type {
  ProjectFileStore,
  FileSearch,
  FileWrite,
  FileEdit,
  FileRemove
} from './project-file-store.js';
import type { ProjectTreeTransfer } from './project-tree-transfer.js';
import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { ProjectFileSearchHit } from '@keeco/contracts';
import { migrateProjectFileTree } from './project-file-tree-migration.js';
import { SqliteProjectFileTree } from './project-file-tree-sqlite.js';
import { SqliteProjects } from './projects-sqlite.js';
import { ProjectError } from './project-errors.js';
import { lineChangeStat } from './project-line-changes.js';
import type { ProjectActor } from './project-store.js';
import {
  applyFileEdit,
  fileView,
  isTextContent,
  matchesIn,
  normalizePrefix,
  requirePath,
  PROJECT_FILE_MAX_BYTES,
  PROJECT_FILE_MAX_FILES,
  PROJECT_FILE_MAX_TOTAL_BYTES,
  readProjectFileContent
} from './project-file-content.js';
import type { SessionSqliteDatabase, SessionSqlStatement, SessionSqlValue } from './sqlite.js';

type Row = Record<string, SessionSqlValue>;
const view = (r: Row) =>
  fileView({
    path: String(r.path),
    version: Number(r.version),
    content_digest: String(r.content_digest),
    size_bytes: Number(r.size_bytes),
    updated_at: new Date(Number(r.updated_at)),
    deleted_at: r.deleted_at === null ? null : new Date(Number(r.deleted_at))
  });
/** SQLite persistence for the existing project-file plugin. No host filesystem paths. */
export class SqliteProjectFiles implements ProjectFileStore {
  private readonly projects: SqliteProjects;
  private readonly tree: SqliteProjectFileTree;
  constructor(private readonly db: SessionSqliteDatabase) {
    this.projects = new SqliteProjects(db);
    this.tree = new SqliteProjectFileTree(db, (actor, id, writable) =>
      this.guard(actor, id, writable)
    );
  }
  static async open(db: SessionSqliteDatabase) {
    const version = Number(
      (
        await db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
          'project-files'
        ])
      ).rows[0]?.version ?? 0
    );
    if (version <= 1)
      await db.migrate('project-files', 1, [
        {
          sql: `CREATE TABLE project_files(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,project_id TEXT NOT NULL REFERENCES projects(id),path TEXT NOT NULL,version INTEGER NOT NULL,content_digest TEXT NOT NULL,content BLOB NOT NULL,size_bytes INTEGER NOT NULL,is_text INTEGER NOT NULL,written_by TEXT NOT NULL,updated_at INTEGER NOT NULL,deleted_at INTEGER,UNIQUE(tenant_id,project_id,path))`
        }
      ]);
    await migrateProjectFileTree(db);
    return new SqliteProjectFiles(db);
  }
  async target(actor: ProjectActor, sessionId: string) {
    const row = (
      await this.db.query(
        `SELECT ps.project_id FROM project_sessions ps JOIN sessions s ON s.id=ps.session_id AND s.tenant_id=ps.tenant_id WHERE ps.session_id=? AND ps.tenant_id=? AND s.owner_type='human' AND s.owner_id=? AND s.lifecycle<>'tombstoned'`,
        [sessionId, actor.tenantId, actor.userId]
      )
    ).rows[0];
    if (!row) throw new Error('project_session_required');
    const p = await this.projects.get(actor, String(row.project_id));
    return { projectId: p.id, lifecycle: p.lifecycle };
  }
  async guard(
    actor: ProjectActor,
    projectId: string,
    writable: boolean
  ): Promise<SessionSqlStatement> {
    const p = await this.projects.get(actor, projectId);
    if (p.localFolder)
      throw new ProjectError(
        'project_unavailable',
        '本地代码文件读写尚未启用；不会将操作转写到项目资料文件区。'
      );
    if (writable && p.lifecycle !== 'active')
      throw new ProjectError('project_archived', '项目已归档，恢复后才能修改文件。');
    return this.projects.accessGuard(actor, projectId, p.revision, writable);
  }
  private async row(actor: ProjectActor, id: string, path: string) {
    requirePath(path);
    return (
      await this.db.query(
        'SELECT * FROM project_files WHERE tenant_id=? AND project_id=? AND path=? ORDER BY (deleted_at IS NULL) DESC,version DESC LIMIT 1',
        [actor.tenantId, id, path]
      )
    ).rows[0];
  }
  list(actor: ProjectActor, id: string, prefix?: string) {
    return this.tree.list(actor, id, prefix);
  }
  observeNode(actor: ProjectActor, id: string, path: string) {
    return this.tree.observe(actor, id, path);
  }
  copy(
    actor: ProjectActor,
    id: string,
    input: { path: string; destination: string; expectedRevision: string }
  ) {
    return this.tree.copy(actor, id, input);
  }
  exportTree(actor: ProjectActor, id: string, input: { path: string; expectedRevision: string }) {
    return this.tree.exportTree(actor, id, input);
  }
  importTree(actor: ProjectActor, id: string, snapshot: ProjectTreeTransfer, destination: string) {
    return this.tree.importTree(actor, id, snapshot, destination);
  }
  createDirectory(actor: ProjectActor, id: string, input: { path: string }) {
    return this.tree.createDirectory(actor, id, input);
  }
  move(
    actor: ProjectActor,
    id: string,
    input: { path: string; destination: string; expectedRevision: string }
  ) {
    return this.tree.move(actor, id, input);
  }
  removeNode(actor: ProjectActor, id: string, input: { path: string; expectedRevision: string }) {
    return this.tree.removeNode(actor, id, input);
  }
  async sourcePath(actor: ProjectActor, projectId: string, fileId: string) {
    const guard = await this.guard(actor, projectId, false);
    const [, files] = await this.db.transaction([
      guard,
      {
        sql: 'SELECT path FROM project_files WHERE tenant_id=? AND project_id=? AND id=? AND deleted_at IS NULL',
        params: [actor.tenantId, projectId, fileId]
      }
    ]);
    if (!files?.rows[0])
      throw new ProjectError('project_file_not_found', '项目来源文件不存在或不可访问。');
    return String(files.rows[0].path);
  }
  async readBytes(actor: ProjectActor, id: string, path: string, expectedVersion?: number) {
    requirePath(path);
    const guard = await this.guard(actor, id, false);
    const [, files] = await this.db.transaction([
      guard,
      {
        sql: 'SELECT * FROM project_files WHERE tenant_id=? AND project_id=? AND path=? AND deleted_at IS NULL',
        params: [actor.tenantId, id, path]
      }
    ]);
    const row = files?.rows[0];
    if (!row) throw new ProjectError('project_file_not_found', '文件不存在。');
    const file = view(row);
    if (expectedVersion !== undefined && expectedVersion !== file.version)
      throw new ProjectError('project_file_version_conflict', '文件已变化，请重新读取。');
    return { file, fileId: String(row.id), bytes: Buffer.from(row.content as Uint8Array) };
  }
  async read(
    actor: ProjectActor,
    id: string,
    path: string,
    offset = 0,
    expectedVersion?: number,
    lines?: import('@keeco/contracts').ProjectFileLineRange
  ) {
    const { file, fileId, bytes } = await this.readBytes(actor, id, path, expectedVersion);
    return { ...readProjectFileContent(file, bytes, offset, lines), fileId, projectId: id };
  }
  async search(actor: ProjectActor, id: string, input: FileSearch) {
    await this.guard(actor, id, false);
    const prefix = normalizePrefix(input.prefix);
    const limit = Math.min(Math.max(input.limit ?? 20, 1), 50);
    const rows = (
      await this.db.query(
        `SELECT path,content FROM project_files WHERE tenant_id=? AND project_id=? AND deleted_at IS NULL AND is_text=1 AND substr(path,1,?)=? AND size_bytes<=2097152 ORDER BY updated_at DESC,path LIMIT 201`,
        [actor.tenantId, id, prefix.length, prefix]
      )
    ).rows;
    const hits: ProjectFileSearchHit[] = [];
    let truncated = rows.length > 200;
    for (const r of rows.slice(0, 200))
      for (const hit of matchesIn(
        Buffer.from(r.content as Uint8Array).toString('utf8'),
        input.query.toLowerCase()
      )) {
        if (hits.length >= limit) {
          truncated = true;
          break;
        }
        hits.push({ ...hit, path: String(r.path) });
      }
    return { hits, scannedFiles: rows.length, truncated };
  }
  async write(actor: ProjectActor, id: string, input: FileWrite) {
    return this.mutate(actor, id, input.path, async (r) => {
      if (!r && input.expectedVersion !== 0)
        throw new ProjectError('project_file_not_found', '创建文件请传 expectedVersion 0。');
      if (r && r.deleted_at === null && input.expectedVersion === 0)
        throw new ProjectError('project_file_exists', '文件已存在，请读取当前版本后修改。');
      if (r && input.expectedVersion !== (r.deleted_at === null ? Number(r.version) : 0))
        throw new ProjectError('project_file_version_conflict', '文件已变化，请重新读取。');
      return { content: Buffer.from(input.content, 'utf8') };
    });
  }
  async edit(actor: ProjectActor, id: string, input: FileEdit) {
    let replacements = 0;
    const file = await this.mutate(actor, id, input.path, async (r) => {
      if (!r || r.deleted_at !== null)
        throw new ProjectError('project_file_not_found', '文件不存在。');
      if (Number(r.version) !== input.expectedVersion)
        throw new ProjectError('project_file_version_conflict', '文件已变化，请重新读取。');
      if (input.oldString === input.newString)
        throw new ProjectError('project_conflict', '新内容与原内容相同。');
      const applied = applyFileEdit(
        Buffer.from(r.content as Uint8Array).toString('utf8'),
        input.oldString,
        input.newString,
        input.replaceAll
      );
      if ('error' in applied)
        throw new ProjectError(
          applied.error === 'no_match'
            ? 'project_file_edit_no_match'
            : 'project_file_edit_ambiguous',
          '请重新读取文件，提供唯一的待替换内容。'
        );
      replacements = applied.replacements;
      return { content: Buffer.from(applied.next, 'utf8') };
    });
    return { file, replacements };
  }
  async remove(actor: ProjectActor, id: string, input: FileRemove) {
    return this.mutate(actor, id, input.path, async (r) => {
      if (!r) throw new ProjectError('project_file_not_found', '文件不存在。');
      if (r.deleted_at !== null) return { unchanged: true };
      if (Number(r.version) !== input.expectedVersion)
        throw new ProjectError('project_file_version_conflict', '文件已变化，请重新读取。');
      return { remove: true };
    });
  }
  private async mutate(
    actor: ProjectActor,
    id: string,
    path: string,
    plan: (
      r: Row | undefined
    ) => Promise<{ content?: Buffer; remove?: boolean; unchanged?: boolean }>,
    writable = true
  ) {
    return this.db.coordinate(`project-files:${id}`, async () => {
      const guard = await this.guard(actor, id, writable);
      const prior = await this.row(actor, id, path);
      const next = await plan(prior);
      if (next.unchanged) return view(prior!);
      // The lines this mutation added and removed, when both sides are text. A deleted or
      // binary predecessor has no text to compare, so the write counts as a creation.
      const text = (bytes: Buffer) => bytes.toString('utf8');
      const live = prior && prior.deleted_at === null ? prior : undefined;
      const previous =
        live && Number(live.is_text) === 1 ? text(Buffer.from(live.content as Uint8Array)) : null;
      const changes = next.remove
        ? previous === null
          ? undefined
          : lineChangeStat(previous, null)
        : isTextContent(next.content!)
          ? lineChangeStat(previous, text(next.content!))
          : undefined;
      const now = Date.now();
      const parents = await this.tree.prepareWrite(actor, id, path);
      const version =
        Math.max(Number(prior?.version ?? 0), await this.tree.pathVersion(actor, id, path)) + 1;
      let statement: SessionSqlStatement;
      if (next.remove)
        statement = {
          sql: 'UPDATE project_files SET deleted_at=?,updated_at=?,version=? WHERE tenant_id=? AND project_id=? AND id=? AND version=? RETURNING *',
          params: [now, now, version, actor.tenantId, id, prior!.id!, Number(prior!.version)],
          expectRows: 1
        };
      else {
        const content = next.content!;
        if (content.length > PROJECT_FILE_MAX_BYTES)
          throw new ProjectError('project_file_too_large', '文件超过 1 MiB 上限。');
        const quota = (
          await this.db.query(
            'SELECT count(*) AS files,coalesce(sum(size_bytes),0) AS bytes FROM project_files WHERE project_id=? AND deleted_at IS NULL',
            [id]
          )
        ).rows[0]!;
        const alive = prior && prior.deleted_at === null;
        if (
          Number(quota.files) + (alive ? 0 : 1) > PROJECT_FILE_MAX_FILES ||
          Number(quota.bytes) - (alive ? Number(prior.size_bytes) : 0) + content.length >
            PROJECT_FILE_MAX_TOTAL_BYTES
        )
          throw new ProjectError('project_file_quota', '项目文件数量或总大小超过上限。');
        const digest = createHash('sha256').update(content).digest('hex');
        statement = prior
          ? {
              sql: 'UPDATE project_files SET version=?,content_digest=?,content=?,size_bytes=?,is_text=?,written_by=?,updated_at=?,deleted_at=NULL WHERE tenant_id=? AND project_id=? AND id=? AND version=? RETURNING *',
              params: [
                version,
                digest,
                content,
                content.length,
                isTextContent(content) ? 1 : 0,
                actor.userId,
                now,
                actor.tenantId,
                id,
                prior.id!,
                Number(prior.version)
              ],
              expectRows: 1
            }
          : {
              sql: 'INSERT INTO project_files VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL) RETURNING *',
              params: [
                newEntityId(),
                actor.tenantId,
                id,
                path,
                version,
                digest,
                content,
                content.length,
                isTextContent(content) ? 1 : 0,
                actor.userId,
                now
              ],
              expectRows: 1
            };
      }
      const result = await this.db.transaction([
        guard,
        ...parents,
        statement,
        this.tree.recordVersion(actor, id, path, version)
      ]);
      const stored = view(result[1 + parents.length]!.rows[0]!);
      return changes ? { ...stored, changes } : stored;
    });
  }
}
