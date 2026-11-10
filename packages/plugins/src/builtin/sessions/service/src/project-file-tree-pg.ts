import {
  buildProjectTreeTransfer,
  planProjectTreeImport,
  validateProjectRootTransfer,
  type ProjectTreeTransfer
} from './project-tree-transfer.js';
import { createHash } from 'node:crypto';
import { isTextContent } from './project-file-content.js';
import type { PoolClient } from 'pg';
import { newEntityId } from '@keeco/ids';
import type { ProjectFileEntry, ProjectFileMoveResult } from '@keeco/contracts';
import { ProjectError, type ProjectActor } from './projects-pg.js';
import {
  observeProjectTreeNode,
  planProjectDirectoryCreate,
  planProjectTreeMove,
  planProjectTreeCopy,
  projectPathContains,
  projectPathParents,
  projectTreeNodes,
  requireProjectTreePath,
  requireProjectTreeRevision,
  type ProjectTreeDirectory,
  type ProjectTreeState
} from './project-file-tree.js';

/** Uses the project row lock held by the file owner's transaction. */
export class PgProjectFileTree {
  constructor(
    private readonly db: PoolClient,
    private readonly actor: ProjectActor,
    private readonly id: string
  ) {}
  private get scope() {
    return [this.actor.tenantId, this.id];
  }
  async state() {
    const files = await this.db.query<{
      id: string;
      path: string;
      version: number;
      content_digest: string;
      size_bytes: number;
    }>(
      'SELECT id,path,version,content_digest,size_bytes FROM project_files WHERE tenant_id=$1 AND project_id=$2 AND deleted_at IS NULL',
      this.scope
    );
    const directories = await this.db.query<{ id: string; path: string; revision: number }>(
      'SELECT id,path,revision FROM project_directories WHERE tenant_id=$1 AND project_id=$2 AND deleted_at IS NULL',
      this.scope
    );
    return {
      files: files.rows.map((file) => ({
        ...file,
        digest: file.content_digest,
        sizeBytes: Number(file.size_bytes)
      })),
      directories: directories.rows
    };
  }
  private async directories(state: ProjectTreeState, paths: string[]) {
    const known = new Set(state.directories.map((entry) => entry.path));
    const missing = [...new Set(paths)].filter((path) => !known.has(path));
    if (known.size + missing.length > 32_000)
      throw new ProjectError('project_file_quota', '项目文件夹数量超过上限。');
    for (const path of missing)
      await this.db.query(
        'INSERT INTO project_directories(id,tenant_id,project_id,path) VALUES($1,$2,$3,$4)',
        [newEntityId(), ...this.scope, path]
      );
  }
  /** Workspace guards are captured by the owner, never accepted from model parameters. */
  async requireWorkspaceParents(path: string, parents: ProjectTreeDirectory[]) {
    const state = await this.state();
    for (const parent of projectPathParents(path)) {
      const expected = parents.find((entry) => entry.path === parent);
      const current = state.directories.find((entry) => entry.path === parent);
      if (
        !expected ||
        !current ||
        current.id !== expected.id ||
        current.revision !== expected.revision
      )
        throw new ProjectError(
          'project_file_version_conflict',
          '执行期间父文件夹已变化，请核对执行结果。'
        );
    }
  }
  async workspaceDirectories() {
    const state = await this.state();
    await this.directories(
      state,
      [...projectTreeNodes(state)].filter(([, kind]) => kind === 'directory').map(([path]) => path)
    );
    return (await this.state()).directories;
  }
  async syncWorkspaceDirectory(input: {
    path: string;
    expected: ProjectTreeDirectory | null;
    parents: ProjectTreeDirectory[];
    remove?: boolean;
  }): Promise<ProjectTreeDirectory | null> {
    requireProjectTreePath(input.path);
    await this.requireWorkspaceParents(input.path, input.parents);
    const state = await this.state();
    const current = state.directories.find((entry) => entry.path === input.path);
    if (input.expected) {
      if (
        !current ||
        current.id !== input.expected.id ||
        current.revision !== input.expected.revision
      )
        throw new ProjectError(
          'project_file_version_conflict',
          '执行期间文件夹已变化，请核对执行结果。'
        );
    } else {
      if (input.remove || projectTreeNodes(state).has(input.path))
        throw new ProjectError('project_file_exists', '目标位置已存在文件或文件夹。');
      await this.directories(state, [input.path]);
      return (await this.state()).directories.find((entry) => entry.path === input.path)!;
    }
    if (!input.remove) return current!;
    if (
      [...state.files, ...state.directories].some(
        (entry) => entry.path !== input.path && projectPathContains(input.path, entry.path)
      )
    )
      throw new ProjectError('project_file_version_conflict', '文件夹仍有内容，未删除。');
    await this.db.query(
      'UPDATE project_directories SET deleted_at=now(),revision=revision+1,updated_at=now() WHERE id=$1',
      [current!.id]
    );
    return null;
  }
  async prepareWrite(path: string) {
    requireProjectTreePath(path);
    const state = await this.state();
    const nodes = projectTreeNodes(state);
    if (
      nodes.get(path) === 'directory' ||
      projectPathParents(path).some((parent) => nodes.get(parent) === 'file')
    )
      throw new ProjectError('project_file_exists', '该路径与现有文件或文件夹冲突。');
    await this.directories(state, projectPathParents(path));
  }
  async nextVersion(path: string, previous = 0) {
    const row = await this.db.query<{ version: number }>(
      'SELECT version FROM project_file_path_revisions WHERE tenant_id=$1 AND project_id=$2 AND path=$3',
      [...this.scope, path]
    );
    return Math.max(previous, row.rows[0]?.version ?? 0) + 1;
  }
  async recordVersion(path: string, version: number) {
    await this.db.query(
      `INSERT INTO project_file_path_revisions(tenant_id,project_id,path,version) VALUES($1,$2,$3,$4)
      ON CONFLICT(tenant_id,project_id,path) DO UPDATE SET version=greatest(project_file_path_revisions.version,excluded.version)`,
      [...this.scope, path, version]
    );
  }
  async list(prefix = '') {
    const base = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    if (base) requireProjectTreePath(base);
    const state = await this.state();
    const nodes = projectTreeNodes(state);
    if (base && nodes.get(base) !== 'directory')
      throw new ProjectError('project_file_not_found', '文件夹不存在。');
    const head = base ? `${base}/` : '';
    const files = new Map(state.files.map((file) => [file.path, file]));
    const entries: ProjectFileEntry[] = [];
    for (const [path, kind] of [...nodes].sort(([a], [b]) => a.localeCompare(b))) {
      if (!path.startsWith(head)) continue;
      const name = path.slice(head.length);
      if (!name || name.includes('/')) continue;
      const file = files.get(path);
      entries.push({
        name,
        kind,
        version: file?.version ?? null,
        sizeBytes: file?.sizeBytes ?? null
      });
      if (entries.length > 2000) break;
    }
    return { prefix: head, entries: entries.slice(0, 2000), truncated: entries.length > 2000 };
  }
  async observe(path: string): Promise<ReturnType<typeof observeProjectTreeNode>> {
    return observeProjectTreeNode(await this.state(), path);
  }
  async createDirectory(input: {
    path: string;
  }): Promise<ReturnType<typeof observeProjectTreeNode>> {
    const state = await this.state();
    await this.directories(state, planProjectDirectoryCreate(state, input.path));
    return this.observe(input.path);
  }
  async move(input: {
    path: string;
    destination: string;
    expectedRevision: string;
  }): Promise<ProjectFileMoveResult> {
    const state = await this.state();
    const plan = planProjectTreeMove(state, input);
    const result = { source: input.path, destination: input.destination, kind: plan.kind };
    if (input.path === input.destination) return result;
    const explicit = new Set(plan.directories.map((entry) => entry.path));
    const implied = [...projectTreeNodes(state)]
      .filter(
        ([path, kind]) =>
          kind === 'directory' && projectPathContains(input.path, path) && !explicit.has(path)
      )
      .map(([path]) => input.destination + path.slice(input.path.length));
    for (const entry of plan.directories)
      await this.db.query(
        'UPDATE project_directories SET path=$2,revision=revision+1,updated_at=now() WHERE id=$1',
        [entry.id, entry.destination]
      );
    for (const entry of plan.files) {
      const version = await this.nextVersion(entry.destination, entry.version);
      await this.recordVersion(entry.path, entry.version + 1);
      await this.db.query(
        'UPDATE project_files SET path=$2,version=$3,updated_at=now(),written_by=$4 WHERE id=$1',
        [entry.id, entry.destination, version, this.actor.userId]
      );
      await this.recordVersion(entry.destination, version);
    }
    await this.directories(await this.state(), [
      ...projectPathParents(input.path),
      ...projectPathParents(input.destination),
      ...implied
    ]);
    return result;
  }
  async removeNode(input: { path: string; expectedRevision: string }) {
    const state = await this.state();
    const source = requireProjectTreeRevision(state, input.path, input.expectedRevision);
    await this.directories(state, projectPathParents(input.path));
    for (const entry of state.files.filter((file) => projectPathContains(input.path, file.path))) {
      await this.db.query(
        'UPDATE project_files SET deleted_at=now(),updated_at=now(),version=version+1 WHERE id=$1',
        [entry.id]
      );
      await this.recordVersion(entry.path, entry.version + 1);
    }
    for (const entry of state.directories.filter((directory) =>
      projectPathContains(input.path, directory.path)
    ))
      await this.db.query(
        'UPDATE project_directories SET deleted_at=now(),updated_at=now(),revision=revision+1 WHERE id=$1',
        [entry.id]
      );
    return { path: input.path, kind: source.kind };
  }
  async exportTree(input: { path: string; expectedRevision: string }) {
    const state = await this.state();
    requireProjectTreeRevision(state, input.path, input.expectedRevision);
    const rows = await this.db.query<{ path: string; content: Buffer }>(
      `SELECT path,content FROM project_files WHERE tenant_id=$1 AND project_id=$2 AND deleted_at IS NULL AND (path=$3 OR starts_with(path,$3 || '/'))`,
      [...this.scope, input.path]
    );
    return buildProjectTreeTransfer(
      state,
      input,
      new Map(rows.rows.map((row) => [row.path, row.content]))
    );
  }
  async importTree(snapshot: ProjectTreeTransfer, destination: string) {
    const state = await this.state();
    const plan = planProjectTreeImport(state, snapshot, destination);
    await this.importNodes(state, plan.nodes);
    return { source: snapshot.source, destination, kind: plan.kind };
  }
  private async importNodes(state: ProjectTreeState, nodes: ProjectTreeTransfer['nodes']) {
    await this.directories(state, [
      ...nodes.flatMap((node) => projectPathParents(node.path)),
      ...nodes.filter((node) => node.kind === 'directory').map((node) => node.path)
    ]);
    for (const node of nodes) {
      if (node.kind !== 'file') continue;
      const version = await this.nextVersion(node.path);
      const bytes = node.content!;
      await this.db.query(
        `INSERT INTO project_files(id,tenant_id,project_id,path,version,content_digest,content,size_bytes,is_text,written_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          newEntityId(),
          ...this.scope,
          node.path,
          version,
          createHash('sha256').update(bytes).digest('hex'),
          bytes,
          bytes.length,
          isTextContent(bytes),
          this.actor.userId
        ]
      );
      await this.recordVersion(node.path, version);
    }
  }
  /** Initial project contents, under the creator's transaction. No existing nodes may be overwritten. */
  async importRoot(snapshot: ProjectTreeTransfer) {
    const state = await this.state();
    if (state.files.length || state.directories.length)
      throw new ProjectError('project_conflict', '项目已经包含内容，不能重新导入。');
    const plan = validateProjectRootTransfer(snapshot);
    await this.importNodes(state, plan.nodes);
  }

  async copy(input: { path: string; destination: string; expectedRevision: string }) {
    const state = await this.state();
    const plan = planProjectTreeCopy(state, input);
    await this.directories(state, [
      ...projectPathParents(input.destination),
      ...plan.directoryPaths
    ]);
    for (const file of plan.files) {
      const version = await this.nextVersion(file.destination);
      const inserted = await this.db.query(
        `INSERT INTO project_files(id,tenant_id,project_id,path,version,content_digest,content,size_bytes,is_text,written_by)
        SELECT $1,tenant_id,project_id,$2,$3,content_digest,content,size_bytes,is_text,$4
        FROM project_files WHERE id=$5 AND tenant_id=$6 AND project_id=$7 AND version=$8 AND deleted_at IS NULL RETURNING id`,
        [
          newEntityId(),
          file.destination,
          version,
          this.actor.userId,
          file.id,
          ...this.scope,
          file.version
        ]
      );
      if (inserted.rowCount !== 1)
        throw new ProjectError('project_file_version_conflict', '源文件已变化，请重新复制。');
      await this.recordVersion(file.destination, version);
    }
    return { source: input.path, destination: input.destination, kind: plan.kind };
  }
}
