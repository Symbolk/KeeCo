import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rename,
  rm,
  symlink,
  realpath
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  RepositoryComparisonReader,
  repositoryTrackingRef
} from '@keeco/plugins/builtin/project-files';
import type { RemoteRepositoryView } from '@keeco/contracts';
const execute = promisify(execFile);
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function fixture(replaceOriginal = false) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-compare-')));
  roots.push(root);
  const git = async (args: string[]) => {
    try {
      return {
        exitCode: 0,
        text: (
          await execute('git', args, {
            cwd: root,
            timeout: 10000,
            maxBuffer: 2 * 1024 * 1024,
            env: {
              PATH: process.env.PATH,
              GIT_CONFIG_NOSYSTEM: '1',
              GIT_CONFIG_GLOBAL: '/dev/null',
              GIT_ATTR_NOSYSTEM: '1',
              GIT_AUTHOR_NAME: 'Test',
              GIT_AUTHOR_EMAIL: 'test@example.invalid',
              GIT_COMMITTER_NAME: 'Test',
              GIT_COMMITTER_EMAIL: 'test@example.invalid'
            }
          })
        ).stdout
      };
    } catch (error) {
      const value = error as { code: number; stdout?: string };
      return { exitCode: value.code, text: value.stdout ?? '' };
    }
  };
  const command = async (...args: string[]) => {
    const result = await git(args);
    expect(result.exitCode, `${args[0]}: ${result.text}`).toBe(0);
    return result.text.trim();
  };
  await command('init', '-b', 'main');
  await writeFile(join(root, 'old name.txt'), '1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n');
  await writeFile(join(root, 'remove.txt'), 'gone\n');
  await writeFile(join(root, 'modified.txt'), 'base\n');
  await command('add', '.');
  await command('commit', '-qm', 'base');
  const base = await command('rev-parse', 'HEAD');
  await command('switch', '-c', 'incoming');
  await mkdir(join(root, 'src'));
  await rename(join(root, 'old name.txt'), join(root, 'src/新名字.txt'));
  await writeFile(join(root, 'src/新名字.txt'), '1\n2\n3\n4\n5\n6\n7\n8\n9\nchanged\n');
  if (replaceOriginal) await writeFile(join(root, 'old name.txt'), 'replacement-only\n');
  await rm(join(root, 'remove.txt'));
  await writeFile(join(root, 'modified.txt'), 'remote change\n');
  await writeFile(join(root, 'quoted"\t.ts'), 'quoted path\n');
  await writeFile(join(root, ':literal.ts'), 'literal path\n');
  await writeFile(join(root, 'data.bin'), Buffer.from([0, 1, 2, 3]));
  await symlink('/not-an-authorized-file', join(root, 'link'));
  await command('add', '.');
  await command('update-index', '--add', '--cacheinfo', `160000,${'c'.repeat(40)},module`);
  await command('commit', '-qm', 'remote');
  const remoteCommit = await command('rev-parse', 'HEAD');
  await command('switch', 'main');
  await writeFile(join(root, 'local-only.txt'), 'local-only\n');
  await command('add', 'local-only.txt');
  await command('commit', '-qm', 'local');
  const localCommit = await command('rev-parse', 'HEAD');
  await writeFile(join(root, 'modified.txt'), 'unsaved working data\n');
  await writeFile(join(root, '.gitattributes'), '*.txt binary\n');
  const repository = {
    provider: 'github',
    externalId: '42',
    owner: 'owner',
    name: 'app',
    fullName: 'owner/app'
  } as RemoteRepositoryView;
  const ref = repositoryTrackingRef(repository, 'main');
  await command('update-ref', ref, remoteCommit);
  const source = {
    root,
    gitDir: join(root, '.git'),
    identity: 'test-project',
    validate: async () => {},
    run: git
  };
  const reader = new RepositoryComparisonReader(repository, source, source.validate);
  const request = {
    projectId: newEntityId(),
    expectedRepositoryId: '42',
    owner: 'owner',
    repo: 'app',
    branch: 'main',
    localCommit,
    remoteCommit
  };
  return { root, git, command, base, ref, source, reader, request };
}
it('compares incoming trees from the merge base and preserves working files while reviewing renamed paths', async () => {
  const f = await fixture();
  const index = await readFile(join(f.root, '.git/index'));
  const view = await f.reader.compare(f.request);
  expect(view).toMatchObject({ mode: 'incoming', baseCommit: f.base, truncated: false });
  expect(view.files.some((file) => file.path === 'local-only.txt')).toBe(false);
  expect(view.files).toContainEqual({
    path: 'src/新名字.txt',
    previousPath: 'old name.txt',
    status: 'renamed',
    kind: 'file'
  });
  expect(view.files).toContainEqual({
    path: 'remove.txt',
    previousPath: null,
    status: 'removed',
    kind: 'file'
  });
  const patch = (path: string) =>
    f.reader.patch({ ...f.request, path, expectedRevision: view.revision });
  const renamed = await patch('src/新名字.txt');
  expect(renamed.patch).toContain('rename from old name.txt');
  expect(renamed.patch).toContain('+changed');
  expect(renamed.patch).not.toContain('replacement-only');
  expect((await patch('modified.txt')).patch).toContain('+remote change');
  expect((await patch('modified.txt')).patch).not.toContain('unsaved working data');
  expect((await patch('quoted"\t.ts')).patch).toContain('+quoted path');
  expect((await patch(':literal.ts')).patch).toContain('+literal path');
  expect((await patch('data.bin')).patch).toContain('Binary files');
  expect((await patch('link')).file.kind).toBe('symlink');
  expect((await patch('module')).patch).toContain('Subproject commit');
  expect(await readFile(join(f.root, '.git/index'))).toEqual(index);
  expect(await readFile(join(f.root, 'modified.txt'), 'utf8')).toBe('unsaved working data\n');
});
it('refuses stale revisions, missing comparison files, changed local HEAD and changed fetched targets', async () => {
  const f = await fixture(),
    view = await f.reader.compare(f.request);
  const request = { ...f.request, path: 'modified.txt', expectedRevision: view.revision };
  await expect(
    f.reader.patch({ ...request, expectedRevision: '0'.repeat(64) })
  ).rejects.toMatchObject({ code: 'project_conflict' });
  await expect(f.reader.patch({ ...request, path: 'local-only.txt' })).rejects.toMatchObject({
    code: 'project_denied'
  });
  await expect(
    f.reader.compare({ ...f.request, expectedRepositoryId: 'replaced' })
  ).rejects.toMatchObject({ code: 'project_conflict' });
  await f.command('update-ref', 'refs/heads/main', f.base);
  await expect(f.reader.patch(request)).rejects.toMatchObject({ code: 'project_conflict' });
  await f.command('update-ref', 'refs/heads/main', f.request.localCommit);
  await f.command('update-ref', f.ref, f.base);
  await expect(f.reader.patch(request)).rejects.toMatchObject({ code: 'project_conflict' });
});
it('handles an unborn local branch and labels unrelated history as a direct tree comparison', async () => {
  const f = await fixture();
  await f.command('symbolic-ref', 'HEAD', 'refs/heads/unborn');
  const initial = await f.reader.compare({ ...f.request, localCommit: null });
  expect(initial).toMatchObject({ mode: 'initial', baseCommit: null });
  expect(initial.files.every((file) => file.status === 'added')).toBe(true);
  await f.command('symbolic-ref', 'HEAD', 'refs/heads/main');
  const unrelated = await f.command(
    'commit-tree',
    `${f.request.remoteCommit}^{tree}`,
    '-m',
    'unrelated'
  );
  await f.command('update-ref', f.ref, unrelated);
  const view = await f.reader.compare({ ...f.request, remoteCommit: unrelated });
  expect(view).toMatchObject({ mode: 'unrelated', baseCommit: f.request.localCommit });
  expect(view.files).toContainEqual({
    path: 'local-only.txt',
    previousPath: null,
    status: 'removed',
    kind: 'file'
  });
});
it('keeps large files and truncated file ranges explicit instead of returning misleading patches', async () => {
  const f = await fixture();
  await f.command('reset', '--hard');
  await rm(join(f.root, '.gitattributes'));
  await f.command('switch', 'incoming');
  await writeFile(join(f.root, 'large.txt'), 'x'.repeat(530000));
  await mkdir(join(f.root, 'many'));
  await Promise.all(
    Array.from({ length: 501 }, (_, i) =>
      writeFile(join(f.root, 'many', `${String(i).padStart(3, '0')}.txt`), 'file\n')
    )
  );
  await f.command('add', '.');
  await f.command('commit', '-qm', 'many files');
  const remoteCommit = await f.command('rev-parse', 'HEAD');
  await f.command('switch', 'main');
  await f.command('update-ref', f.ref, remoteCommit);
  const request = { ...f.request, remoteCommit },
    view = await f.reader.compare(request);
  expect(view.truncated).toBe(true);
  expect(view.files).toHaveLength(500);
  const patch = await f.reader.patch({
    ...request,
    path: 'large.txt',
    expectedRevision: view.revision
  });
  expect(patch.patch).toBeNull();
  expect(patch.unavailableReason).toContain('512 KiB');
  await expect(
    f.reader.patch({ ...request, path: 'many/500.txt', expectedRevision: view.revision })
  ).rejects.toMatchObject({ code: 'project_denied' });
});

it('follows Git path identity when a moved file is replaced at its original path', async () => {
  const f = await fixture(true),
    view = await f.reader.compare(f.request);
  expect(view.files).toContainEqual({
    path: 'old name.txt',
    previousPath: null,
    status: 'modified',
    kind: 'file'
  });
  expect(view.files).toContainEqual({
    path: 'src/新名字.txt',
    previousPath: null,
    status: 'added',
    kind: 'file'
  });
  const result = await f.reader.patch({
    ...f.request,
    path: 'src/新名字.txt',
    expectedRevision: view.revision
  });
  expect(result.patch).toContain('+changed');
  expect(result.patch).not.toContain('replacement-only');
});
