import type { ProjectTreeTransfer } from './project-tree-transfer.js';
import type { ProjectTreeDirectory } from './project-file-tree.js';
import { PgProjectFileTree } from './project-file-tree-pg.js';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { newEntityId } from '@keeco/ids';
import {
  projectFilePathSchema,
  type ProjectFileEntry,
  type ProjectFileRead,
  type ProjectFileSearchHit,
  type ProjectFileView,
  type ProjectWorkspaceCommandFact,
  type ProjectWorkspaceFactsSnapshot,
  type ProjectWorkspaceStateView
} from '@keeco/contracts';
import {
  ProjectError,
  projectOwnerAccount,
  projectsReady,
  readOwnedProject,
  type ProjectActor
} from './projects-pg.js';

type Query = Pick<Pool, 'query'>;

/** Bounded workspace: small text files, enforced per write inside one transaction. */
export const PROJECT_FILE_MAX_BYTES = 1_048_576;
export const PROJECT_FILE_MAX_FILES = 2_000;
export const PROJECT_FILE_MAX_TOTAL_BYTES = 33_554_432;
/** Reads page like material bodies: bounded text pages, never whole-file dumps. */
const PAGE_CHARACTERS = 20_000;
const SEARCH_FILE_CAP = 200;
const SEARCH_FILE_BYTES = 2_097_152;
const MATCHES_PER_FILE = 3;

type FileRow = {
  path: string;
  version: number;
  content_digest: string;
  size_bytes: number;
  updated_at: Date;
  deleted_at: Date | null;
};

export function fileView(row: FileRow): ProjectFileView {
  return {
    path: row.path,
    version: Number(row.version),
    digest: row.content_digest,
    sizeBytes: Number(row.size_bytes),
    updatedAt: row.updated_at.toISOString(),
    lifecycle: row.deleted_at ? 'deleted' : 'alive'
  };
}

async function filesReady(db: Query): Promise<boolean> {
  const result = await db.query<{ ready: boolean }>(
    "SELECT to_regclass('project_files') IS NOT NULL AS ready"
  );
  return result.rows[0]?.ready === true;
}

const digestOf = (content: Buffer) => createHash('sha256').update(content).digest('hex');
const likeEscaped = (value: string) =>
  value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');

/** True when the bytes are printable UTF-8 text — drives is_text and the read/search text path. */
export function isTextContent(content: Buffer): boolean {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    return false;
  }
  // eslint-disable-next-line no-control-regex -- binary sniffing is the point
  return !/[\u0000-\u0008\u000e-\u001f]/u.test(text);
}

export function requirePath(path: string): void {
  if (!projectFilePathSchema.safeParse(path).success)
    throw new ProjectError('project_file_invalid_path', '无效的项目文件路径。');
}

/** Normalizes a directory prefix: '' = root, otherwise a valid path plus '/'. */
export function normalizePrefix(prefix: string | undefined): string {
  if (!prefix) return '';
  let prefix_ = prefix.startsWith('/') ? prefix.slice(1) : prefix;
  if (prefix_ && !prefix_.endsWith('/')) prefix_ += '/';
  const base = prefix_.endsWith('/') ? prefix_.slice(0, -1) : prefix_;
  if (base && !projectFilePathSchema.safeParse(base).success)
    throw new ProjectError('project_file_invalid_path', '无效的目录前缀。');
  return prefix_;
}

/** Pure edit semantics: a unique anchor, or every occurrence with replaceAll. */
export function applyFileEdit(
  text: string,
  oldString: string,
  newString: string,
  replaceAll: boolean
):
  | { replacements: number; next: string }
  | { error: 'no_match' | 'ambiguous'; occurrences: number } {
  const occurrences = (() => {
    let count = 0;
    let at = text.indexOf(oldString);
    while (at >= 0) {
      count += 1;
      at = text.indexOf(oldString, at + 1);
    }
    return count;
  })();
  if (occurrences === 0) return { error: 'no_match', occurrences };
  if (!replaceAll) {
    if (occurrences > 1) return { error: 'ambiguous', occurrences };
    return { replacements: 1, next: text.replace(oldString, () => newString) };
  }
  // Non-overlapping scan: replaceAll reports the number actually replaced,
  // not the overlapping occurrence count used for the ambiguity check.
  const parts = text.split(oldString);
  return { replacements: parts.length - 1, next: parts.join(newString) };
}

/** Case-insensitive occurrences with 1-based line/column, capped per file. */
export function matchesIn(text: string, needle: string): ProjectFileSearchHit[] {
  const found: ProjectFileSearchHit[] = [];
  const lowered = text.toLowerCase();
  let at = lowered.indexOf(needle);
  while (at >= 0 && found.length < MATCHES_PER_FILE) {
    const line = text.slice(0, at).split('\n').length;
    const lineStart = text.lastIndexOf('\n', at - 1) + 1;
    const lineEnd = text.indexOf('\n', at);
    const lineText = text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
    found.push({
      path: '',
      line,
      column: at - lineStart + 1,
      excerpt: lineText.trim().slice(0, 300)
    });
    at = lowered.indexOf(needle, at + 1);
  }
  return found;
}

/**
 * Resolves the file workspace a run may touch: session → owned project. The
 * result is rechecked on every tool call; participants of a shared session
 * without the owner identity resolve null and get nothing.
 */
export async function ownedSessionProjectFile(
  db: Query,
  actor: ProjectActor,
  sessionId: string
): Promise<
  | { projectId: string; lifecycle: 'active' | 'archived' }
  | { unavailable: 'projects_unavailable' }
  | null
> {
  if (!(await projectsReady(db)) || !(await filesReady(db)))
    return { unavailable: 'projects_unavailable' };
  const account = await projectOwnerAccount(db, actor);
  if (!account) return null;
  const link = await db.query<{ project_id: string }>(
    'SELECT project_id FROM project_sessions WHERE session_id=$1 AND tenant_id=$2',
    [sessionId, actor.tenantId]
  );
  const projectId = link.rows[0]?.project_id;
  if (!projectId) return null;
  const project = await db.query<{ id: string; lifecycle: 'active' | 'archived' }>(
    'SELECT id,lifecycle FROM projects WHERE tenant_id=$1 AND id=$2 AND owner_user_id=$3 AND owner_account_id=$4',
    [actor.tenantId, projectId, actor.userId, account]
  );
  return project.rows[0]
    ? { projectId: project.rows[0].id, lifecycle: project.rows[0].lifecycle }
    : null;
}

export class PgProjectFiles {
  constructor(private readonly pool: Pool) {}

  /** One-level directory listing; deeper structure arrives as directory entries. */
  async list(
    actor: ProjectActor,
    projectId: string,
    prefixInput?: string
  ): Promise<{ prefix: string; entries: ProjectFileEntry[]; truncated: boolean }> {
    return this.treeOperation(actor, projectId, false, (tree) => tree.list(prefixInput));
  }
  private treeOperation<T>(
    actor: ProjectActor,
    id: string,
    writable: boolean,
    operation: (tree: PgProjectFileTree) => Promise<T>
  ) {
    return this.transaction(async (db) => {
      await this.requireFiles(db);
      if (writable) await this.requireWritableProject(db, actor, id);
      else {
        await this.requireProject(db, actor, id);
        await db.query('SELECT id FROM projects WHERE tenant_id=$1 AND id=$2 FOR SHARE', [
          actor.tenantId,
          id
        ]);
      }
      return operation(new PgProjectFileTree(db, actor, id));
    });
  }
  observeNode(
    actor: ProjectActor,
    id: string,
    path: string
  ): ReturnType<PgProjectFileTree['observe']> {
    return this.treeOperation(actor, id, false, (tree) => tree.observe(path));
  }
  copy(
    actor: ProjectActor,
    id: string,
    input: { path: string; destination: string; expectedRevision: string }
  ) {
    return this.treeOperation(actor, id, true, (tree) => tree.copy(input));
  }
  exportTree(actor: ProjectActor, id: string, input: { path: string; expectedRevision: string }) {
    return this.treeOperation(actor, id, false, (tree) => tree.exportTree(input));
  }
  importTree(actor: ProjectActor, id: string, snapshot: ProjectTreeTransfer, destination: string) {
    return this.treeOperation(actor, id, true, (tree) => tree.importTree(snapshot, destination));
  }
  createDirectory(
    actor: ProjectActor,
    id: string,
    input: { path: string }
  ): ReturnType<PgProjectFileTree['createDirectory']> {
    return this.treeOperation(actor, id, true, (tree) => tree.createDirectory(input));
  }
  move(
    actor: ProjectActor,
    id: string,
    input: { path: string; destination: string; expectedRevision: string }
  ): ReturnType<PgProjectFileTree['move']> {
    return this.treeOperation(actor, id, true, (tree) => tree.move(input));
  }
  removeNode(actor: ProjectActor, id: string, input: { path: string; expectedRevision: string }) {
    return this.treeOperation(actor, id, true, (tree) => tree.removeNode(input));
  }

  async read(
    actor: ProjectActor,
    projectId: string,
    path: string,
    offset = 0,
    expectedVersion?: number
  ): Promise<ProjectFileRead> {
    await this.requireFiles(this.pool);
    await this.requireProject(this.pool, actor, projectId);
    requirePath(path);
    const result = await this.pool.query<FileRow & { content: Buffer }>(
      'SELECT path,version,content_digest,size_bytes,updated_at,deleted_at,content FROM project_files WHERE tenant_id=$1 AND project_id=$2 AND path=$3 ORDER BY (deleted_at IS NULL) DESC,version DESC LIMIT 1',
      [actor.tenantId, projectId, path]
    );
    const row = result.rows[0];
    if (!row || row.deleted_at) throw new ProjectError('project_file_not_found', '文件不存在。');
    if (expectedVersion !== undefined && expectedVersion !== row.version)
      throw new ProjectError(
        'project_file_version_conflict',
        `文件已是版本 ${row.version}，请重新读取后再修改。`
      );
    const file = fileView(row);
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(row.content);
    } catch {
      return {
        file,
        formatClass: 'binary',
        contentLength: row.content.length,
        note: '内容不是有效 UTF-8 文本，无法分页读取。'
      };
    }
    // eslint-disable-next-line no-control-regex -- binary sniffing is the point
    if (/[\u0000-\u0008\u000e-\u001f]/u.test(text))
      return {
        file,
        formatClass: 'binary',
        contentLength: row.content.length,
        note: '内容包含二进制字节，无法分页读取。'
      };
    const at = Math.max(0, Math.min(offset, text.length));
    return {
      file,
      formatClass: 'text',
      offset: at,
      text: text.slice(at, at + PAGE_CHARACTERS),
      totalCharacters: text.length,
      nextOffset: at + PAGE_CHARACTERS < text.length ? at + PAGE_CHARACTERS : null
    };
  }

  async search(
    actor: ProjectActor,
    projectId: string,
    input: { query: string; prefix?: string; limit?: number }
  ): Promise<{ hits: ProjectFileSearchHit[]; scannedFiles: number; truncated: boolean }> {
    await this.requireFiles(this.pool);
    await this.requireProject(this.pool, actor, projectId);
    const prefix = normalizePrefix(input.prefix);
    const limit = Math.min(Math.max(input.limit ?? 20, 1), 50);
    // is_text=false rows (binary bytes stored by workspace sync-back) are
    // filtered out before convert_from, so the UTF-8 cast below only ever sees
    // rows the text sniff already accepted.
    const result = await this.pool.query<{ path: string; text: string }>(
      `SELECT path,convert_from(content,'UTF8') AS text FROM project_files
       WHERE tenant_id=$1 AND project_id=$2 AND deleted_at IS NULL AND is_text AND path LIKE $3 ESCAPE '\\'
         AND size_bytes <= $4 AND strpos(lower(convert_from(content,'UTF8')),lower($5))>0
       ORDER BY updated_at DESC,path LIMIT $6`,
      [
        actor.tenantId,
        projectId,
        likeEscaped(prefix) + '%',
        SEARCH_FILE_BYTES,
        input.query,
        SEARCH_FILE_CAP + 1
      ]
    );
    const scannedFiles = result.rows.length;
    const truncated = scannedFiles > SEARCH_FILE_CAP;
    const hits: ProjectFileSearchHit[] = [];
    const needle = input.query.toLowerCase();
    for (const row of result.rows.slice(0, SEARCH_FILE_CAP)) {
      for (const hit of matchesIn(row.text, needle)) {
        if (hits.length >= limit) break;
        hits.push({ ...hit, path: row.path });
      }
      if (hits.length >= limit) break;
    }
    return { hits, scannedFiles, truncated };
  }

  /** Conditional create/overwrite for model-facing string writes: expectedVersion 0 = new file, N = replace version N. */
  async write(
    actor: ProjectActor,
    projectId: string,
    input: { path: string; content: string; expectedVersion: number }
  ): Promise<ProjectFileView> {
    return this.store(actor, projectId, {
      path: input.path,
      content: Buffer.from(input.content, 'utf8'),
      expectedVersion: input.expectedVersion
    });
  }

  /**
   * Buffer-level conditional store — the single write authority shared by the
   * write/edit tools and workspace sync-back. Binary content is accepted and
   * marked is_text=false so text search skips it; the same expectedVersion CAS
   * rules apply, so a process writing over a file the database moved during a
   * command surfaces as a version conflict instead of a silent overwrite.
   */
  async store(
    actor: ProjectActor,
    projectId: string,
    input: {
      path: string;
      content: Buffer;
      expectedVersion: number;
      workspaceParents?: ProjectTreeDirectory[];
    }
  ): Promise<ProjectFileView> {
    return this.transaction(async (db) => {
      await this.requireFiles(db);
      await this.requireWritableProject(db, actor, projectId);
      requirePath(input.path);
      const content = input.content;
      if (content.length > PROJECT_FILE_MAX_BYTES)
        throw new ProjectError(
          'project_file_too_large',
          `文件超过 ${PROJECT_FILE_MAX_BYTES} 字节上限。`
        );
      const isText = isTextContent(content);
      const locked = await this.lockRow(db, actor.tenantId, projectId, input.path);
      const tree = new PgProjectFileTree(db, actor, projectId);
      if (input.workspaceParents)
        await tree.requireWorkspaceParents(input.path, input.workspaceParents);
      await tree.prepareWrite(input.path);
      const version = await tree.nextVersion(input.path, locked?.version);
      await tree.recordVersion(input.path, version);
      const alive = !!locked && !locked.deleted_at;
      await this.checkQuota(db, actor.tenantId, projectId, {
        replacedBytes: alive ? Number(locked!.size_bytes) : 0,
        addedFiles: alive ? 0 : 1,
        newBytes: content.length
      });
      if (!locked) {
        if (input.expectedVersion !== 0)
          throw new ProjectError(
            'project_file_not_found',
            '文件不存在；创建新文件请传 expectedVersion 0。'
          );
        const inserted = await db.query<FileRow>(
          `INSERT INTO project_files(id,tenant_id,project_id,path,version,content_digest,content,size_bytes,is_text,written_by)
           VALUES ($1,$2,$3,$4,$10,$5,$6,$7,$8,$9)
           RETURNING path,version,content_digest,size_bytes,updated_at,deleted_at`,
          [
            newEntityId(),
            actor.tenantId,
            projectId,
            input.path,
            digestOf(content),
            content,
            content.length,
            isText,
            actor.userId,
            version
          ]
        );
        return fileView(inserted.rows[0]!);
      }
      if (locked.deleted_at) {
        if (input.expectedVersion !== 0)
          throw new ProjectError(
            'project_file_version_conflict',
            `文件已删除（历史版本 ${locked.version}）；重建请传 expectedVersion 0。`
          );
      } else if (input.expectedVersion === 0)
        throw new ProjectError(
          'project_file_exists',
          `文件已存在（当前版本 ${locked.version}）；覆盖请传当前版本。`
        );
      else if (input.expectedVersion !== locked.version)
        throw new ProjectError(
          'project_file_version_conflict',
          `文件已被修改，当前版本 ${locked.version}；请重新读取后再写。`
        );
      const updated = await db.query<FileRow>(
        `UPDATE project_files SET version=$9,content_digest=$4,content=$5,size_bytes=$6,is_text=$7,
           written_by=$8,updated_at=now(),deleted_at=NULL
         WHERE tenant_id=$1 AND project_id=$2 AND id=$3
         RETURNING path,version,content_digest,size_bytes,updated_at,deleted_at`,
        [
          actor.tenantId,
          projectId,
          locked.id,
          digestOf(content),
          content,
          content.length,
          isText,
          actor.userId,
          version
        ]
      );
      return fileView(updated.rows[0]!);
    });
  }

  /** Anchor-based edit: the old string must be unique (or replaceAll), then version-checked. */
  async edit(
    actor: ProjectActor,
    projectId: string,
    input: {
      path: string;
      oldString: string;
      newString: string;
      expectedVersion: number;
      replaceAll: boolean;
    }
  ): Promise<{ file: ProjectFileView; replacements: number }> {
    return this.transaction(async (db) => {
      await this.requireFiles(db);
      await this.requireWritableProject(db, actor, projectId);
      requirePath(input.path);
      if (input.oldString === input.newString)
        throw new ProjectError('project_conflict', '新内容与原内容相同，无需修改。');
      const locked = await this.lockRow(db, actor.tenantId, projectId, input.path);
      if (!locked || locked.deleted_at)
        throw new ProjectError('project_file_not_found', '文件不存在。');
      if (input.expectedVersion !== locked.version)
        throw new ProjectError(
          'project_file_version_conflict',
          `文件已被修改，当前版本 ${locked.version}；请重新读取后再编辑。`
        );
      const applied = applyFileEdit(
        locked.content.toString('utf8'),
        input.oldString,
        input.newString,
        input.replaceAll
      );
      if ('error' in applied)
        throw new ProjectError(
          applied.error === 'no_match'
            ? 'project_file_edit_no_match'
            : 'project_file_edit_ambiguous',
          applied.error === 'no_match'
            ? '未找到要替换的内容；请重新读取文件确认原文。'
            : `要替换的内容出现 ${applied.occurrences} 次；扩大上下文使其唯一或使用 replaceAll。`
        );
      const content = Buffer.from(applied.next, 'utf8');
      if (content.length > PROJECT_FILE_MAX_BYTES)
        throw new ProjectError(
          'project_file_too_large',
          `修改后文件超过 ${PROJECT_FILE_MAX_BYTES} 字节上限。`
        );
      await this.checkQuota(db, actor.tenantId, projectId, {
        replacedBytes: Number(locked.size_bytes),
        addedFiles: 0,
        newBytes: content.length
      });
      const updated = await db.query<FileRow>(
        `UPDATE project_files SET version=version+1,content_digest=$4,content=$5,size_bytes=$6,
           written_by=$7,updated_at=now()
         WHERE tenant_id=$1 AND project_id=$2 AND id=$3
         RETURNING path,version,content_digest,size_bytes,updated_at,deleted_at`,
        [
          actor.tenantId,
          projectId,
          locked.id,
          digestOf(content),
          content,
          content.length,
          actor.userId
        ]
      );
      await new PgProjectFileTree(db, actor, projectId).recordVersion(
        input.path,
        updated.rows[0]!.version
      );
      return { file: fileView(updated.rows[0]!), replacements: applied.replacements };
    });
  }

  /** Tombstones keep version history monotonic; removing twice is idempotent. */
  async remove(
    actor: ProjectActor,
    projectId: string,
    input: { path: string; expectedVersion: number; workspaceParents?: ProjectTreeDirectory[] }
  ): Promise<ProjectFileView> {
    return this.transaction(async (db) => {
      await this.requireFiles(db);
      await this.requireWritableProject(db, actor, projectId);
      requirePath(input.path);
      const locked = await this.lockRow(db, actor.tenantId, projectId, input.path);
      if (!locked) throw new ProjectError('project_file_not_found', '文件不存在。');
      if (locked.deleted_at) return fileView(locked);
      if (input.expectedVersion !== locked.version)
        throw new ProjectError(
          'project_file_version_conflict',
          `文件已是版本 ${locked.version}，请重新读取后再删除。`
        );
      const tree = new PgProjectFileTree(db, actor, projectId);
      if (input.workspaceParents)
        await tree.requireWorkspaceParents(input.path, input.workspaceParents);
      await tree.prepareWrite(input.path);
      const updated = await db.query<FileRow>(
        `UPDATE project_files SET deleted_at=now(),version=version+1,updated_at=now()
         WHERE tenant_id=$1 AND project_id=$2 AND id=$3
         RETURNING path,version,content_digest,size_bytes,updated_at,deleted_at`,
        [actor.tenantId, projectId, locked.id]
      );
      await tree.recordVersion(input.path, updated.rows[0]!.version);
      return fileView(updated.rows[0]!);
    });
  }

  private async lockRow(db: Query, tenantId: string, projectId: string, path: string) {
    const result = await db.query<FileRow & { id: string; content: Buffer }>(
      'SELECT id,path,version,content_digest,size_bytes,updated_at,deleted_at,content FROM project_files WHERE tenant_id=$1 AND project_id=$2 AND path=$3 ORDER BY (deleted_at IS NULL) DESC,version DESC LIMIT 1 FOR UPDATE',
      [tenantId, projectId, path]
    );
    return result.rows[0] ?? null;
  }

  private async checkQuota(
    db: Query,
    tenantId: string,
    projectId: string,
    delta: { replacedBytes: number; addedFiles: number; newBytes: number }
  ): Promise<void> {
    const usage = await db.query<{ files: string; bytes: string }>(
      'SELECT count(*) AS files,coalesce(sum(size_bytes),0) AS bytes FROM project_files WHERE tenant_id=$1 AND project_id=$2 AND deleted_at IS NULL',
      [tenantId, projectId]
    );
    const files = Number(usage.rows[0]!.files) + delta.addedFiles;
    const bytes = Number(usage.rows[0]!.bytes) - delta.replacedBytes + delta.newBytes;
    if (files > PROJECT_FILE_MAX_FILES)
      throw new ProjectError(
        'project_file_quota',
        `项目文件数超过 ${PROJECT_FILE_MAX_FILES} 个上限。`
      );
    if (bytes > PROJECT_FILE_MAX_TOTAL_BYTES)
      throw new ProjectError(
        'project_file_quota',
        `项目文件总量超过 ${PROJECT_FILE_MAX_TOTAL_BYTES} 字节上限。`
      );
  }

  private async requireFiles(db: Query): Promise<void> {
    if (!(await filesReady(db)))
      throw new ProjectError('project_unavailable', '项目文件等待服务更新。');
  }

  private async requireProject(db: Query, actor: ProjectActor, projectId: string): Promise<void> {
    const project = await readOwnedProject(db, actor, projectId);
    if (!project) throw new ProjectError('project_denied', '项目不存在或不可访问。');
  }

  /** Writes keep the project active; reads, listing and search stay open on archived projects. */
  private async requireWritableProject(
    db: Query,
    actor: ProjectActor,
    projectId: string
  ): Promise<void> {
    // One statement does the ownership check and takes the project row
    // exclusively. A SHARE-then-UPDATE upgrade deadlocks two concurrent
    // writers; the single exclusive lock makes a same-path create race
    // surface as project_file_exists with the current version (never a raw
    // unique-index failure) and lets the quota check see committed state.
    const accountId = await projectOwnerAccount(db, actor);
    if (!accountId) throw new ProjectError('project_denied', '项目不存在或不可访问。');
    const result = await db.query<{ lifecycle: string }>(
      'SELECT lifecycle FROM projects WHERE id=$1 AND tenant_id=$2 AND owner_user_id=$3 AND owner_account_id=$4 FOR UPDATE',
      [projectId, actor.tenantId, actor.userId, accountId]
    );
    const row = result.rows[0];
    if (!row) throw new ProjectError('project_denied', '项目不存在或不可访问。');
    if (row.lifecycle !== 'active')
      throw new ProjectError('project_archived', '项目已归档，恢复后才能修改文件。');
  }

  private async transaction<T>(work: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const result = await work(db);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }

  /** A coherent tree snapshot under the same project lock used by file mutations. */
  async snapshotForWorkspace(actor: ProjectActor, projectId: string) {
    return this.transaction(async (db) => {
      await this.requireFiles(db);
      await this.requireWritableProject(db, actor, projectId);
      const directories = await new PgProjectFileTree(db, actor, projectId).workspaceDirectories();
      const result = await db.query<{ path: string; version: number; content: Buffer }>(
        'SELECT path,version,content FROM project_files WHERE tenant_id=$1 AND project_id=$2 AND deleted_at IS NULL ORDER BY path',
        [actor.tenantId, projectId]
      );
      return {
        directories,
        files: result.rows.map((row) => ({
          path: row.path,
          version: Number(row.version),
          content: row.content
        }))
      };
    });
  }

  syncWorkspaceDirectory(
    actor: ProjectActor,
    projectId: string,
    input: Parameters<PgProjectFileTree['syncWorkspaceDirectory']>[0]
  ) {
    return this.treeOperation(actor, projectId, true, (tree) => tree.syncWorkspaceDirectory(input));
  }

  /** Alive row metadata without bytes (sync-back compares digests, not contents). */
  async aliveVersions(actor: ProjectActor, projectId: string): Promise<Map<string, number>> {
    await this.requireFiles(this.pool);
    await this.requireProject(this.pool, actor, projectId);
    const result = await this.pool.query<{ path: string; version: number }>(
      'SELECT path,version FROM project_files WHERE tenant_id=$1 AND project_id=$2 AND deleted_at IS NULL',
      [actor.tenantId, projectId]
    );
    return new Map(result.rows.map((row) => [row.path, Number(row.version)]));
  }
}

// ---------------------------------------------------------------------------
// Workspace facts (keeco.project-workspace contributor + owner API projection)
// ---------------------------------------------------------------------------

async function workspaceStateReady(db: Query): Promise<boolean> {
  const result = await db.query<{ ready: boolean }>(
    "SELECT to_regclass('project_workspace_state') IS NOT NULL AS ready"
  );
  return result.rows[0]?.ready === true;
}

/** Upserts the per-project workspace facts after each workspace-touching command. */
export async function recordProjectWorkspaceState(
  db: Query,
  actor: ProjectActor,
  projectId: string,
  state: {
    branch: string | null;
    dirtyFiles: number;
    lastCommand: { command: string; exitCode: number | null } | null;
  }
): Promise<void> {
  if (!(await workspaceStateReady(db))) return;
  const lastCommand =
    state.lastCommand === null
      ? null
      : JSON.stringify({ ...state.lastCommand, at: new Date().toISOString() });
  await db.query(
    `INSERT INTO project_workspace_state(tenant_id,project_id,branch,dirty_files,last_command,updated_at,updated_by)
     VALUES ($1,$2,$3,$4,$5,now(),$6)
     ON CONFLICT(tenant_id,project_id) DO UPDATE SET
       branch=EXCLUDED.branch,dirty_files=EXCLUDED.dirty_files,last_command=EXCLUDED.last_command,
       updated_at=now(),updated_by=EXCLUDED.updated_by`,
    [actor.tenantId, projectId, state.branch, state.dirtyFiles, lastCommand, actor.userId]
  );
}

/** Owner-facing projection of the recorded workspace state row. */
export async function readProjectWorkspaceState(
  db: Query,
  actor: ProjectActor,
  projectId: string
): Promise<ProjectWorkspaceStateView | null> {
  const project = await readOwnedProject(db, actor, projectId);
  if (!project) throw new ProjectError('project_denied', '项目不存在或不可访问。');
  if (!(await workspaceStateReady(db))) return null;
  const result = await db.query<{
    branch: string | null;
    dirty_files: number;
    last_command: ProjectWorkspaceCommandFact | null;
    updated_at: Date;
  }>(
    'SELECT branch,dirty_files,last_command,updated_at FROM project_workspace_state WHERE tenant_id=$1 AND project_id=$2',
    [actor.tenantId, projectId]
  );
  const row = result.rows[0];
  return row
    ? {
        branch: row.branch,
        dirtyFiles: Number(row.dirty_files),
        lastCommand: row.last_command ?? null,
        updatedAt: row.updated_at.toISOString()
      }
    : null;
}

/**
 * Bounded workspace facts for a session's owned project. Returns null when the
 * session is not linked to an owner-visible project — same resolution rules as
 * ownedSessionProjectFile. agentsFiles come from project_files (independent of
 * whether any command has run yet), the branch/dirty facts from
 * project_workspace_state when the table and row exist.
 */
export async function projectWorkspaceFacts(
  db: Query,
  actor: ProjectActor,
  sessionId: string
): Promise<ProjectWorkspaceFactsSnapshot | { unavailable: 'projects_unavailable' } | null> {
  const resolved = await ownedSessionProjectFile(db, actor, sessionId);
  if (!resolved || 'unavailable' in resolved) return resolved;
  const snapshot: ProjectWorkspaceFactsSnapshot = {
    format: 'keeco.project-workspace.v1',
    projectId: resolved.projectId,
    branch: null,
    dirtyFiles: 0,
    lastCommand: null,
    updatedAt: null,
    agentsFiles: []
  };
  const agents = await db.query<{ path: string }>(
    `SELECT path FROM project_files
     WHERE tenant_id=$1 AND project_id=$2 AND deleted_at IS NULL AND (path='AGENTS.md' OR path LIKE '%/AGENTS.md')
     ORDER BY path LIMIT 11`,
    [actor.tenantId, resolved.projectId]
  );
  snapshot.agentsFiles = agents.rows.slice(0, 10).map((row) => row.path);
  if (await workspaceStateReady(db)) {
    const state = await db.query<{
      branch: string | null;
      dirty_files: number;
      last_command: ProjectWorkspaceCommandFact | null;
      updated_at: Date;
    }>(
      'SELECT branch,dirty_files,last_command,updated_at FROM project_workspace_state WHERE tenant_id=$1 AND project_id=$2',
      [actor.tenantId, resolved.projectId]
    );
    const row = state.rows[0];
    if (row) {
      snapshot.branch = row.branch;
      snapshot.dirtyFiles = Number(row.dirty_files);
      snapshot.lastCommand = row.last_command ?? null;
      snapshot.updatedAt = row.updated_at.toISOString();
    }
  }
  return snapshot;
}
