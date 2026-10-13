import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ProjectWorkspaceManager,
  type WorkspaceSyncReport,
  type CommandOutcome,
  type WorkspaceSession
} from '@keeco/execution-plane';

const exec = promisify(execFile);
const actor = { tenantId: 'tenant', userId: 'owner' };
const roots: string[] = [];
async function temporary() {
  const root = await mkdtemp(path.join(tmpdir(), 'keeco-workspace-review-'));
  roots.push(root);
  const tree = path.join(root, 'tree');
  await mkdir(tree);
  return { root, tree };
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

type Internals = {
  files: {
    aliveVersions: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    store: ReturnType<typeof vi.fn>;
    snapshotForWorkspace: ReturnType<typeof vi.fn>;
  };
  syncback(
    actor: unknown,
    id: string,
    root: string,
    manifest: Record<string, { version: number; digest: string }>
  ): Promise<WorkspaceSyncReport>;
  materialize(actor: unknown, id: string, root: string): Promise<unknown>;
  verifyMaterializedFiles(
    directory: string,
    temporaryRoot: string,
    files: unknown[]
  ): Promise<void>;
};
function fixture(tree: string, versions = new Map([['source.txt', 1]])) {
  const manager = new ProjectWorkspaceManager({} as Pool, { directory: tree });
  const internal = manager as unknown as Internals;
  // Container visibility is covered by the real Git acceptance; these tests
  // isolate manifest/CAS semantics without needing a Docker-shared directory.
  vi.spyOn(internal, 'verifyMaterializedFiles').mockResolvedValue();
  internal.files = {
    aliveVersions: vi.fn().mockResolvedValue(versions),
    remove: vi.fn(),
    store: vi.fn().mockResolvedValue({ version: 1 }),
    snapshotForWorkspace: vi.fn().mockResolvedValue([])
  };
  return { manager, internal };
}

describe('workspace review regressions', () => {
  it('does not publish the manifest when the sandbox cannot read the saved snapshot', async () => {
    const { tree } = await temporary();
    await mkdir(path.join(tree, '.git'));
    const previous = { 'source.txt': { version: 1, digest: 'previous' } };
    await writeFile(`${tree}.manifest.json`, JSON.stringify(previous));
    const { internal } = fixture(tree);
    internal.files.snapshotForWorkspace.mockResolvedValue([
      { path: 'source.txt', content: Buffer.from('saved'), version: 2 }
    ]);
    vi.mocked(internal.verifyMaterializedFiles).mockRejectedValueOnce(new Error('mount mismatch'));
    await expect(internal.materialize(actor, 'project', tree)).rejects.toThrow('mount mismatch');
    expect(JSON.parse(await readFile(`${tree}.manifest.json`, 'utf8'))).toEqual(previous);
    await internal.materialize(actor, 'project', tree);
    expect(internal.verifyMaterializedFiles).toHaveBeenCalledTimes(2);
    expect(JSON.parse(await readFile(`${tree}.manifest.json`, 'utf8'))['source.txt'].version).toBe(
      2
    );
  });

  it('does not infer deletions from a truncated directory walk', async () => {
    const { tree } = await temporary();
    for (let i = 0; i < 5001; i++)
      await writeFile(path.join(tree, `f${String(i).padStart(5, '0')}`), '');
    await writeFile(path.join(tree, 'zz-source.txt'), 'keep');
    const { internal } = fixture(tree, new Map([['zz-source.txt', 1]]));
    const report = await internal.syncback(actor, 'project', tree, {
      'zz-source.txt': { version: 1, digest: 'old' }
    });
    expect(report.scanTruncated).toBe(true);
    expect(internal.files.remove).not.toHaveBeenCalled();
    expect(await readFile(path.join(tree, 'zz-source.txt'), 'utf8')).toBe('keep');
  });

  it('conflicts instead of deleting a concurrent database edit', async () => {
    const { tree } = await temporary();
    const { internal } = fixture(tree, new Map([['source.txt', 2]]));
    const report = await internal.syncback(actor, 'project', tree, {
      'source.txt': { version: 1, digest: 'old' }
    });
    expect(report.conflicts).toEqual([
      { path: 'source.txt', reason: 'database_moved', databaseVersion: 2 }
    ]);
    expect(internal.files.remove).not.toHaveBeenCalled();
  });

  it('does not resurrect a concurrently deleted database file', async () => {
    const { tree } = await temporary();
    await writeFile(path.join(tree, 'source.txt'), 'modified');
    const { internal } = fixture(tree, new Map());
    const report = await internal.syncback(actor, 'project', tree, {
      'source.txt': { version: 1, digest: 'old' }
    });
    expect(report.conflicts).toEqual([{ path: 'source.txt', reason: 'database_moved' }]);
    expect(internal.files.store).not.toHaveBeenCalled();
  });

  it('migrates legacy tracked paths without trusting command-writable versions', async () => {
    const { tree } = await temporary();
    await mkdir(path.join(tree, '.keeco'));
    await mkdir(path.join(tree, '.git')); // no bootstrap needed for this migration check
    await writeFile(
      path.join(tree, '.keeco', 'manifest.json'),
      JSON.stringify({
        'source.txt': { version: 999, digest: 'forged' },
        'deleted.txt': { version: 1, digest: 'old' }
      })
    );
    await writeFile(path.join(tree, 'deleted.txt'), 'must not be resurrected');
    const { internal } = fixture(tree);
    internal.files.snapshotForWorkspace.mockResolvedValue([
      { path: 'source.txt', content: Buffer.from('database'), version: 2 }
    ]);
    const migrated = await internal.materialize(actor, 'project', tree);
    expect(migrated).toMatchObject({ 'source.txt': { version: 2 } });
    await expect(readFile(path.join(tree, 'deleted.txt'))).rejects.toMatchObject({
      code: 'ENOENT'
    });
    expect(JSON.parse(await readFile(`${tree}.manifest.json`, 'utf8'))).toEqual(migrated);
  });

  it('refuses process-created links on materialization and never treats them as deletion', async () => {
    const { root, tree } = await temporary();
    await writeFile(path.join(root, 'outside'), 'canary');
    await symlink(path.join(root, 'outside'), path.join(tree, 'source.txt'));
    const { internal } = fixture(tree);
    internal.files.snapshotForWorkspace.mockResolvedValue([
      { path: 'source.txt', content: Buffer.from('overwrite'), version: 1 }
    ]);
    await expect(internal.materialize(actor, 'project', tree)).rejects.toThrow('unsafe_path');
    expect(await readFile(path.join(root, 'outside'), 'utf8')).toBe('canary');
    await internal.syncback(actor, 'project', tree, {
      'source.txt': { version: 1, digest: 'old' }
    });
    expect(internal.files.remove).not.toHaveBeenCalled();
  });

  it('commits only literal requested paths and preserves unrelated staging', async () => {
    const { tree } = await temporary();
    const env = {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.test',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.test'
    };
    const git = (...args: string[]) => exec('git', args, { cwd: tree, env }).then((r) => r.stdout);
    await git('init', '-q');
    for (const name of ['a.txt', 'b.txt', '*.txt']) await writeFile(path.join(tree, name), 'base');
    await git('add', '-A');
    await git('commit', '-qm', 'base');
    for (const name of ['a.txt', 'b.txt', '*.txt'])
      await writeFile(path.join(tree, name), 'changed');
    await git('add', 'b.txt');
    const manager = new ProjectWorkspaceManager(
      { query: async () => ({ rows: [] }) } as unknown as Pool,
      { directory: tree }
    );
    const segment = (text: string) => ({
      text,
      totalBytes: Buffer.byteLength(text),
      truncated: false
    });
    vi.spyOn(manager, 'withWorkspace').mockImplementation(async (_actor, _id, work) => {
      const value = await work({
        directory: tree,
        lastCommand: null,
        runCommand: async (argv: string[]) => {
          const { stdout, stderr } = await exec(argv[0]!, argv.slice(1), { cwd: tree, env });
          return {
            argv,
            exitCode: 0,
            signal: null,
            timedOut: false,
            canceled: false,
            durationMs: 0,
            stdout: segment(stdout),
            stderr: segment(stderr)
          } satisfies CommandOutcome;
        }
      } satisfies WorkspaceSession);
      return {
        value,
        sync: {
          changed: [],
          created: [],
          removed: [],
          conflicts: [],
          rejected: []
        } as unknown as WorkspaceSyncReport
      };
    });
    await manager.gitCommit(actor, 'project', { message: 'literal', paths: ['*.txt'] });
    expect((await git('show', '--pretty=format:', '--name-only', 'HEAD')).trim()).toBe('*.txt');
    expect((await git('diff', '--cached', '--name-only')).trim()).toBe('b.txt');
    expect((await git('diff', '--name-only')).trim()).toBe('a.txt');
  });
});
