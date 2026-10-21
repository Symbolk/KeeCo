import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, rm, writeFile, readdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ProjectGitBranches, type ProjectGitIndexPort } from '@keeco/session';
const execute = promisify(execFile);
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-git-branch-'));
  roots.push(root);
  const git = async (args: string[]) => {
    try {
      const result = await execute(
        'git',
        [
          '--no-optional-locks',
          '-c',
          'user.name=Isolated',
          '-c',
          'user.email=test@example.invalid',
          '-c',
          'core.hooksPath=/dev/null',
          ...args
        ],
        {
          cwd: root,
          env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
        }
      );
      return { text: result.stdout, stderr: result.stderr, exitCode: 0 };
    } catch (error) {
      const e = error as { stdout: string; stderr: string; code: number };
      return { text: e.stdout ?? '', stderr: e.stderr ?? '', exitCode: e.code };
    }
  };
  await git(['init', '-b', 'main']);
  const write = (path: string, value: string) => writeFile(join(root, path), value);
  const commit = async () => {
    expect((await git(['add', '-A'])).exitCode).toBe(0);
    expect((await git(['commit', '-qm', 'fixture'])).exitCode).toBe(0);
  };
  const port: ProjectGitIndexPort = {
    root,
    gitDir: join(root, '.git'),
    identity: 'fixture',
    validate: async () => {},
    run: git
  };
  const branches = new ProjectGitBranches(port);
  const change = async (action: 'create' | 'switch', name: string) =>
    branches.change({ action, name, expectedRevision: (await branches.review()).revision });
  return { root, git, write, commit, port, branches, change };
}
it('creates from unborn/current HEAD, carries staged and working edits, and leaves no locks', async () => {
  const f = await fixture();
  await f.write('a.ts', 'initial');
  await f.git(['add', 'a.ts']);
  expect((await f.change('create', 'feature/初稿')).head).toBeNull();
  expect((await f.git(['show', ':a.ts'])).text).toBe('initial');
  await f.commit();
  await f.git(['branch', 'main']);
  await f.write('a.ts', 'staged');
  await f.git(['add', 'a.ts']);
  await f.write('a.ts', 'unsaved on disk');
  await f.change('switch', 'main');
  expect((await f.git(['show', ':a.ts'])).text).toBe('staged');
  expect(await readFile(join(f.root, 'a.ts'), 'utf8')).toBe('unsaved on disk');
  expect(
    (await readdir(join(f.root, '.git/refs/heads'))).some((name) => name.endsWith('.lock'))
  ).toBe(false);
});
it('refuses overwrites of tracked, untracked and ignored files without moving HEAD', async () => {
  const f = await fixture();
  await f.write('a.ts', 'base');
  await f.write('.gitignore', 'ignored.txt\n');
  await f.commit();
  await f.git(['switch', '-c', 'other']);
  await f.write('a.ts', 'other');
  await f.write('new.ts', 'tracked new');
  await f.write('ignored.txt', 'tracked ignored');
  await f.git(['add', '-f', 'ignored.txt']);
  await f.commit();
  await f.git(['switch', 'main']);
  for (const [path, value] of [
    ['a.ts', 'local edit'],
    ['new.ts', 'untracked edit'],
    ['ignored.txt', 'ignored edit']
  ]) {
    await f.write(path!, value!);
    await expect(f.change('switch', 'other')).rejects.toThrow(/覆盖/);
    expect((await f.branches.review()).current).toBe('main');
    expect(await readFile(join(f.root, path!), 'utf8')).toBe(value);
    if (path === 'a.ts') await f.git(['restore', 'a.ts']);
    else await rm(join(f.root, path!));
  }
  expect((await f.change('switch', 'other')).branch).toBe('other');
});
it('updates nested files and handles file-to-directory transitions through native checkout', async () => {
  const f = await fixture();
  await f.write('node', 'old file');
  await f.commit();
  await f.git(['switch', '-c', 'nested']);
  await rm(join(f.root, 'node'));
  await mkdir(join(f.root, 'node'));
  await f.write('node/叶子.ts', 'nested file');
  await f.commit();
  await f.git(['switch', 'main']);
  await f.change('switch', 'nested');
  expect(await readFile(join(f.root, 'node/叶子.ts'), 'utf8')).toBe('nested file');
  await f.change('switch', 'main');
  expect(await readFile(join(f.root, 'node'), 'utf8')).toBe('old file');
});
it('rejects stale reviewed refs/index and never removes a foreign ref lock', async () => {
  const f = await fixture();
  await f.write('a', 'base');
  await f.commit();
  await f.git(['branch', 'other']);
  const review = await f.branches.review();
  await f.write('a', 'next');
  await f.commit();
  await expect(
    f.branches.change({ action: 'switch', name: 'other', expectedRevision: review.revision })
  ).rejects.toThrow(/变化/);
  await writeFile(join(f.root, '.git/refs/heads/other.lock'), 'foreign');
  await expect(f.change('switch', 'other')).rejects.toThrow(/其他 Git 操作/);
  expect(await readFile(join(f.root, '.git/refs/heads/other.lock'), 'utf8')).toBe('foreign');
  expect((await readdir(join(f.root, '.git/refs/heads'))).includes('main.lock')).toBe(false);
});
it('shows other worktree occupancy and allows branching from detached HEAD', async () => {
  const f = await fixture();
  await f.write('a', 'base');
  await f.commit();
  await f.git(['worktree', 'add', '-b', 'linked', join(f.root, 'linked')]);
  expect(
    (await f.branches.review()).branches.find((b) => b.name === 'linked')?.checkedOutElsewhere
  ).toBe(true);
  await expect(f.change('switch', 'linked')).rejects.toThrow(/其他工作树/);
  await f.git(['switch', '--detach']);
  expect((await f.branches.review()).current).toBeNull();
  expect((await f.change('create', 'rescue')).branch).toBe('rescue');
});
it('rejects unsafe targets, symlink paths and required hooks, but not commit signing alone', async () => {
  const f = await fixture();
  await f.write('a', 'base');
  await f.commit();
  await f.git(['switch', '-c', 'protected']);
  await f.write('.env', 'protected');
  await f.commit();
  await f.git(['switch', 'main']);
  await expect(f.change('switch', 'protected')).rejects.toThrow(/受保护文件/);
  await f.git(['switch', '-c', 'linked-file']);
  await symlink('a', join(f.root, 'link'));
  await f.commit();
  await f.git(['switch', 'main']);
  await expect(f.change('switch', 'linked-file')).rejects.toThrow(/符号链接/);
  await f.write('.git/hooks/post-checkout', '#!/bin/sh\nexit 1');
  expect((await f.branches.review()).unavailableReason).toMatch(/钩子/);
  await f.git(['config', 'core.hooksPath', '/dev/null']);
  await f.git(['config', 'commit.gpgsign', 'true']);
  expect((await f.branches.review()).unavailableReason).toBeUndefined();
  await f.change('create', 'allowed');
});
it('pins the existing target against concurrent Git ref updates until checkout finishes', async () => {
  const f = await fixture();
  await f.write('a', 'base');
  await f.commit();
  await f.git(['branch', 'other']);
  const original = (await f.git(['rev-parse', 'HEAD'])).text.trim();
  await f.write('a', 'next');
  await f.commit();
  const next = (await f.git(['rev-parse', 'HEAD'])).text.trim();
  const run = f.port.run;
  let blocked = false;
  f.port.run = async (args, ...rest) => {
    if (args[0] === 'switch')
      blocked = (await f.git(['update-ref', 'refs/heads/other', next])).exitCode !== 0;
    return run(args, ...rest);
  };
  expect((await f.change('switch', 'other')).head).toBe(original);
  expect(blocked).toBe(true);
});
it('validates names and rejects pending operations without changing files', async () => {
  const f = await fixture();
  await f.write('a', 'base');
  await f.commit();
  await expect(f.change('create', 'bad..name')).rejects.toThrow(/名称无效/);
  await expect(f.change('create', '@{-1}')).rejects.toThrow();
  await f.write('.git/MERGE_HEAD', (await f.git(['rev-parse', 'HEAD'])).text);
  await expect(f.change('create', 'new')).rejects.toThrow(/合并/);
  expect((await f.git(['symbolic-ref', '--short', 'HEAD'])).text.trim()).toBe('main');
});
