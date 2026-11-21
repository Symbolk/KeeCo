import { createHash } from 'node:crypto';
import { isTextContent } from './project-file-content.js';
import {
  buildProjectTreeTransfer,
  planProjectTreeImport,
  type ProjectTreeTransfer
} from './project-tree-transfer.js';
import { newEntityId } from '@keeco/ids';
import type { ProjectFileEntry, ProjectFileMoveResult } from '@keeco/contracts';
import { ProjectError } from './project-errors.js';
import type { ProjectActor } from './project-store.js';
import type { SessionSqliteDatabase, SessionSqlStatement } from './sqlite.js';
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
  type ProjectTreeState
} from './project-file-tree.js';

const MAX_DIRECTORIES = 32_000;
type Guard = (
  actor: ProjectActor,
  projectId: string,
  writable: boolean
) => Promise<SessionSqlStatement>;
export class SqliteProjectFileTree {
  constructor(
    private readonly db: SessionSqliteDatabase,
    private readonly guard: Guard
  ) {}

  async state(
    actor: ProjectActor,
    id: string
  ): Promise<
    Omit<ProjectTreeState, 'files'> & {
      files: (ProjectTreeState['files'][number] & { sizeBytes: number })[];
    }
  > {
    const [files, directories] = await Promise.all([
      this.db.query(
        'SELECT id,path,version,content_digest,size_bytes FROM project_files WHERE tenant_id=? AND project_id=? AND deleted_at IS NULL',
        [actor.tenantId, id]
      ),
      this.db.query(
        'SELECT id,path,revision FROM project_directories WHERE tenant_id=? AND project_id=? AND deleted_at IS NULL',
        [actor.tenantId, id]
      )
    ]);
    return {
      files: files.rows.map((row) => ({
        id: String(row.id),
        path: String(row.path),
        version: Number(row.version),
        digest: String(row.content_digest),
        sizeBytes: Number(row.size_bytes)
      })),
      directories: directories.rows.map((row) => ({
        id: String(row.id),
        path: String(row.path),
        revision: Number(row.revision)
      }))
    };
  }

  private directories(
    actor: ProjectActor,
    id: string,
    state: ProjectTreeState,
    paths: string[]
  ): SessionSqlStatement[] {
    const known = new Set(state.directories.map((entry) => entry.path));
    const missing = [...new Set(paths)].filter((path) => !known.has(path));
    if (known.size + missing.length > MAX_DIRECTORIES)
      throw new ProjectError('project_file_quota', '项目文件夹数量超过上限。');
    return missing.map((path) => ({
      sql: 'INSERT INTO project_directories(id,tenant_id,project_id,path,revision,updated_at,deleted_at) VALUES(?,?,?,?,1,?,NULL)',
      params: [newEntityId(), actor.tenantId, id, path, Date.now()]
    }));
  }

  /** Called inside the same project-files coordination used by conditional writes. */
  async prepareWrite(actor: ProjectActor, id: string, path: string) {
    requireProjectTreePath(path);
    const state = await this.state(actor, id);
    const nodes = projectTreeNodes(state);
    if (
      nodes.get(path) === 'directory' ||
      projectPathParents(path).some((parent) => nodes.get(parent) === 'file')
    )
      throw new ProjectError('project_file_exists', '该路径与现有文件或文件夹冲突。');
    return this.directories(actor, id, state, projectPathParents(path));
  }

  async pathVersion(actor: ProjectActor, id: string, path: string) {
    const result = await this.db.query(
      'SELECT version FROM project_file_path_revisions WHERE tenant_id=? AND project_id=? AND path=?',
      [actor.tenantId, id, path]
    );
    return Number(result.rows[0]?.version ?? 0);
  }

  recordVersion(
    actor: ProjectActor,
    id: string,
    path: string,
    version: number
  ): SessionSqlStatement {
    return {
      sql: `INSERT INTO project_file_path_revisions(tenant_id,project_id,path,version) VALUES(?,?,?,?)
        ON CONFLICT(tenant_id,project_id,path) DO UPDATE SET version=max(version,excluded.version)`,
      params: [actor.tenantId, id, path, version]
    };
  }

  async list(actor: ProjectActor, id: string, prefix = '') {
    return this.db.coordinate(`project-files:${id}`, async () => {
      await this.guard(actor, id, false);
      const base = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
      if (base) requireProjectTreePath(base);
      const state = await this.state(actor, id);
      const nodes = projectTreeNodes(state);
      if (base && nodes.get(base) !== 'directory')
        throw new ProjectError('project_file_not_found', '文件夹不存在。');
      const head = base ? `${base}/` : '';
      const fileMap = new Map(state.files.map((file) => [file.path, file]));
      const entries: ProjectFileEntry[] = [];
      for (const [path, kind] of [...nodes].sort(([a], [b]) => a.localeCompare(b))) {
        if (!path.startsWith(head)) continue;
        const name = path.slice(head.length);
        if (!name || name.includes('/')) continue;
        const file = fileMap.get(path);
        entries.push({
          name,
          kind,
          version: file?.version ?? null,
          sizeBytes: file?.sizeBytes ?? null
        });
        if (entries.length > 2000) break;
      }
      return { prefix: head, entries: entries.slice(0, 2000), truncated: entries.length > 2000 };
    });
  }

  async observe(actor: ProjectActor, id: string, path: string) {
    return this.db.coordinate(`project-files:${id}`, async () => {
      await this.guard(actor, id, false);
      return observeProjectTreeNode(await this.state(actor, id), path);
    });
  }

  async createDirectory(actor: ProjectActor, id: string, input: { path: string }) {
    return this.db.coordinate(`project-files:${id}`, async () => {
      const guard = await this.guard(actor, id, true);
      const state = await this.state(actor, id);
      const paths = planProjectDirectoryCreate(state, input.path);
      await this.db.transaction([guard, ...this.directories(actor, id, state, paths)]);
      return observeProjectTreeNode(await this.state(actor, id), input.path);
    });
  }

  async move(
    actor: ProjectActor,
    id: string,
    input: { path: string; destination: string; expectedRevision: string }
  ): Promise<ProjectFileMoveResult> {
    return this.db.coordinate(`project-files:${id}`, async () => {
      const guard = await this.guard(actor, id, true);
      const state = await this.state(actor, id);
      const plan = planProjectTreeMove(state, input);
      const result = { source: input.path, destination: input.destination, kind: plan.kind };
      if (input.path === input.destination) return result;
      const statements: SessionSqlStatement[] = [guard];
      // Materialize legacy implied directories so their empty parents survive the move.
      const implied = [...projectTreeNodes(state)]
        .filter(([, kind]) => kind === 'directory')
        .map(([path]) => path);
      const movedExplicit = new Set(plan.directories.map((entry) => entry.path));
      const newDirectories = [
        ...projectPathParents(input.path),
        ...projectPathParents(input.destination),
        ...implied
          .filter((path) => projectPathContains(input.path, path) && !movedExplicit.has(path))
          .map((path) => input.destination + path.slice(input.path.length))
      ];
      for (const entry of plan.directories) {
        statements.push({
          sql: 'UPDATE project_directories SET path=?,revision=revision+1,updated_at=? WHERE id=? AND tenant_id=? AND project_id=? AND revision=? AND deleted_at IS NULL RETURNING id',
          params: [entry.destination, Date.now(), entry.id, actor.tenantId, id, entry.revision],
          expectRows: 1
        });
      }
      for (const entry of plan.files) {
        statements.push(
          this.recordVersion(actor, id, entry.path, entry.version + 1),
          {
            sql: `UPDATE project_files SET path=?,version=max(version+1,coalesce((SELECT version FROM project_file_path_revisions WHERE tenant_id=? AND project_id=? AND path=?),0)+1),updated_at=?,written_by=?
              WHERE id=? AND tenant_id=? AND project_id=? AND version=? AND deleted_at IS NULL RETURNING id`,
            params: [
              entry.destination,
              actor.tenantId,
              id,
              entry.destination,
              Date.now(),
              actor.userId,
              entry.id,
              actor.tenantId,
              id,
              entry.version
            ],
            expectRows: 1
          },
          {
            sql: `INSERT INTO project_file_path_revisions(tenant_id,project_id,path,version)
              SELECT tenant_id,project_id,path,version FROM project_files WHERE id=?
              ON CONFLICT(tenant_id,project_id,path) DO UPDATE SET version=max(version,excluded.version)`,
            params: [entry.id]
          }
        );
      }
      const destinationState = {
        ...state,
        directories: state.directories.map((entry) => {
          const move = plan.directories.find((item) => item.id === entry.id);
          return move ? { ...entry, path: move.destination } : entry;
        })
      };
      statements.push(...this.directories(actor, id, destinationState, newDirectories));
      await this.db.transaction(statements);
      return result;
    });
  }

  async removeNode(
    actor: ProjectActor,
    id: string,
    input: { path: string; expectedRevision: string }
  ) {
    return this.db.coordinate(`project-files:${id}`, async () => {
      const guard = await this.guard(actor, id, true);
      const state = await this.state(actor, id);
      const source = requireProjectTreeRevision(state, input.path, input.expectedRevision);
      const statements: SessionSqlStatement[] = [
        guard,
        ...this.directories(actor, id, state, projectPathParents(input.path))
      ];
      const now = Date.now();
      for (const entry of state.files.filter((entry) =>
        projectPathContains(input.path, entry.path)
      )) {
        statements.push(
          {
            sql: 'UPDATE project_files SET deleted_at=?,updated_at=?,version=version+1 WHERE id=? AND tenant_id=? AND project_id=? AND version=? AND deleted_at IS NULL RETURNING id',
            params: [now, now, entry.id, actor.tenantId, id, entry.version],
            expectRows: 1
          },
          this.recordVersion(actor, id, entry.path, entry.version + 1)
        );
      }
      for (const entry of state.directories.filter((entry) =>
        projectPathContains(input.path, entry.path)
      )) {
        statements.push({
          sql: 'UPDATE project_directories SET deleted_at=?,updated_at=?,revision=revision+1 WHERE id=? AND tenant_id=? AND project_id=? AND revision=? AND deleted_at IS NULL RETURNING id',
          params: [now, now, entry.id, actor.tenantId, id, entry.revision],
          expectRows: 1
        });
      }
      await this.db.transaction(statements);
      return { path: input.path, kind: source.kind };
    });
  }

  async exportTree(
    actor: ProjectActor,
    id: string,
    input: { path: string; expectedRevision: string }
  ) {
    return this.db.coordinate(`project-files:${id}`, async () => {
      const guard = await this.guard(actor, id, false);
      const state = await this.state(actor, id);
      requireProjectTreeRevision(state, input.path, input.expectedRevision);
      const rows = await this.db.query(
        `SELECT path,content FROM project_files WHERE tenant_id=? AND project_id=? AND deleted_at IS NULL AND (path=? OR substr(path,1,length(?)+1)=? || '/')`,
        [actor.tenantId, id, input.path, input.path, input.path]
      );
      const snapshot = buildProjectTreeTransfer(
        state,
        input,
        new Map(rows.rows.map((row) => [String(row.path), Buffer.from(row.content as Uint8Array)]))
      );
      await this.db.transaction([guard]);
      return snapshot;
    });
  }
  async importTree(
    actor: ProjectActor,
    id: string,
    snapshot: ProjectTreeTransfer,
    destination: string
  ) {
    return this.db.coordinate(`project-files:${id}`, async () => {
      const guard = await this.guard(actor, id, true);
      const state = await this.state(actor, id);
      const plan = planProjectTreeImport(state, snapshot, destination);
      const statements: SessionSqlStatement[] = [
        guard,
        ...this.directories(actor, id, state, [
          ...projectPathParents(destination),
          ...plan.nodes.filter((node) => node.kind === 'directory').map((node) => node.path)
        ])
      ];
      for (const node of plan.nodes) {
        if (node.kind !== 'file') continue;
        const version = (await this.pathVersion(actor, id, node.path)) + 1;
        const bytes = node.content!;
        statements.push(
          {
            sql: `INSERT INTO project_files(id,tenant_id,project_id,path,version,content_digest,content,size_bytes,is_text,written_by,updated_at,deleted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL)`,
            params: [
              newEntityId(),
              actor.tenantId,
              id,
              node.path,
              version,
              createHash('sha256').update(bytes).digest('hex'),
              bytes,
              bytes.length,
              isTextContent(bytes) ? 1 : 0,
              actor.userId,
              Date.now()
            ]
          },
          this.recordVersion(actor, id, node.path, version)
        );
      }
      await this.db.transaction(statements);
      return { source: snapshot.source, destination, kind: plan.kind };
    });
  }
  async copy(
    actor: ProjectActor,
    id: string,
    input: { path: string; destination: string; expectedRevision: string }
  ) {
    return this.db.coordinate(`project-files:${id}`, async () => {
      const guard = await this.guard(actor, id, true);
      const state = await this.state(actor, id);
      const plan = planProjectTreeCopy(state, input);
      const statements: SessionSqlStatement[] = [
        guard,
        ...this.directories(actor, id, state, [
          ...projectPathParents(input.destination),
          ...plan.directoryPaths
        ])
      ];
      for (const file of plan.files) {
        const version = (await this.pathVersion(actor, id, file.destination)) + 1;
        statements.push(
          {
            sql: `INSERT INTO project_files(id,tenant_id,project_id,path,version,content_digest,content,size_bytes,is_text,written_by,updated_at,deleted_at)
            SELECT ?,tenant_id,project_id,?,?,content_digest,content,size_bytes,is_text,?,?,NULL
            FROM project_files WHERE id=? AND tenant_id=? AND project_id=? AND version=? AND deleted_at IS NULL RETURNING id`,
            params: [
              newEntityId(),
              file.destination,
              version,
              actor.userId,
              Date.now(),
              file.id,
              actor.tenantId,
              id,
              file.version
            ],
            expectRows: 1
          },
          this.recordVersion(actor, id, file.destination, version)
        );
      }
      await this.db.transaction(statements);
      return { source: input.path, destination: input.destination, kind: plan.kind };
    });
  }
}
