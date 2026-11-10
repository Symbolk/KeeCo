import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  mkdtemp,
  mkdir,
  readFile,
  utimes,
  readdir,
  rm,
  writeFile,
  rename,
  symlink,
  link
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ProjectGitIndex, type ProjectGitIndexPort } from '@keeco/session';

const execute = promisify(execFile);
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-git-index-'));
  roots.push(root);
  const git = async (
    args: string[],
    indexFile?: string,
    author?: { name: string; email: string }
  ) => {
    try {
      const result = await execute(
        'git',
        [
          '--literal-pathspecs',
          '--no-optional-locks',
          '-c',
          'core.splitIndex=false',
          '-c',
          'core.hooksPath=/dev/null',
          ...args
        ],
        {
          cwd: root,
          env: {
            ...process.env,
            GIT_CONFIG_GLOBAL: '/dev/null',
            ...(author
              ? {
                  GIT_AUTHOR_NAME: author.name,
                  GIT_AUTHOR_EMAIL: author.email,
                  GIT_COMMITTER_NAME: author.name,
                  GIT_COMMITTER_EMAIL: author.email
                }
              : {}),
            ...(indexFile ? { GIT_INDEX_FILE: indexFile } : {})
          }
        }
      );
      return { text: result.stdout, exitCode: 0 };
    } catch (error) {
      const failure = error as { code: number; stdout: string };
      return { text: failure.stdout ?? '', exitCode: failure.code };
    }
  };
  await git(['init', '-b', 'main']);
  const port: ProjectGitIndexPort = {
    root,
    gitDir: join(root, '.git'),
    identity: 'isolated-repository',
    validate: async () => {},
    run: git
  };
  const index = new ProjectGitIndex(port);
  const write = (path: string, content: string) => writeFile(join(root, path), content);
  const commit = () =>
    git([
      '-c',
      'user.name=Isolated',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-qm',
      'initial'
    ]);
  const update = async (action: 'stage' | 'unstage', paths: string[]) =>
    index.update({ action, paths, expectedRevision: (await index.review()).revision });
  return { root, git, port, index, write, commit, update };
}

it('stages and unstages literal Unicode/space paths before the first commit without deleting files', async () => {
  const f = await fixture();
  await f.write('新 文件.ts', 'new source\n');
  await f.update('stage', ['新 文件.ts']);
  expect((await f.git(['show', ':新 文件.ts'])).text).toBe('new source\n');
  await f.update('unstage', ['新 文件.ts']);
  expect((await f.git(['ls-files'])).text).toBe('');
  expect(await readFile(join(f.root, '新 文件.ts'), 'utf8')).toBe('new source\n');
  expect(
    (await readdir(join(f.root, '.git'))).some(
      (name) => name.startsWith('keeco-index-') || name === 'index.lock'
    )
  ).toBe(false);
});

it('preserves other staged files and later working edits when unstaging one path', async () => {
  const f = await fixture();
  // Exercise Git's same-second stat cache even on high-resolution filesystems.
  const timestamp = Math.floor(Date.now() / 1000) - 60;
  await f.git(['config', 'core.trustctime', 'false']);
  await f.git(['config', 'core.checkStat', 'minimal']);
  await f.write('a.ts', 'baseline\n');
  await utimes(join(f.root, 'a.ts'), timestamp, timestamp);
  await f.write('b.ts', 'baseline\n');
  await f.git(['add', '.']);
  await f.commit();
  await f.write('b.ts', 'staged B\n');
  await f.git(['add', 'b.ts']);
  await f.write('a.ts', 'staged A\n');
  await utimes(join(f.root, 'a.ts'), timestamp, timestamp);
  await utimes(join(f.root, '.git', 'index'), timestamp, timestamp);
  await f.update('stage', ['a.ts']);
  expect((await f.git(['show', ':a.ts'])).text).toBe('staged A\n');
  await f.write('a.ts', 'working A\n');
  await f.update('unstage', ['a.ts']);
  expect((await f.git(['show', ':a.ts'])).text).toBe('baseline\n');
  expect((await f.git(['show', ':b.ts'])).text).toBe('staged B\n');
  expect(await readFile(join(f.root, 'a.ts'), 'utf8')).toBe('working A\n');
});

it('unstages both sides of a rename and stages deletion without restoring deleted content', async () => {
  const f = await fixture();
  await f.write('old.ts', 'original\n');
  await f.git(['add', '.']);
  await f.commit();
  await rename(join(f.root, 'old.ts'), join(f.root, 'new.ts'));
  await f.git(['add', '-A']);
  expect((await f.index.review()).unstagePaths).toEqual(['new.ts']);
  await f.update('unstage', ['new.ts']);
  expect((await f.git(['ls-files'])).text).toBe('old.ts\n');
  await f.update('stage', ['old.ts']);
  expect((await f.git(['ls-files'])).text).toBe('');
  expect(await readFile(join(f.root, 'new.ts'), 'utf8')).toBe('original\n');
});

it('rejects stale content even when the porcelain status is still M', async () => {
  const f = await fixture();
  await f.write('a.ts', 'initial');
  await f.git(['add', '.']);
  await f.commit();
  await f.write('a.ts', 'first edit');
  const old = await f.index.review();
  await f.write('a.ts', 'second edit');
  await expect(
    f.index.update({ action: 'stage', paths: ['a.ts'], expectedRevision: old.revision })
  ).rejects.toMatchObject({ code: 'project_conflict' });
  expect((await f.git(['show', ':a.ts'])).text).toBe('initial');
});

it('does not publish a prepared index when a file changes during git add', async () => {
  const f = await fixture();
  await f.write('a.ts', 'initial');
  await f.git(['add', '.']);
  await f.commit();
  await f.write('a.ts', 'reviewed');
  f.port.run = async (args, indexFile) => {
    const result = await f.git(args, indexFile);
    if (args[0] === 'add') await f.write('a.ts', 'external edit');
    return result;
  };
  await expect(f.update('stage', ['a.ts'])).rejects.toMatchObject({ code: 'project_conflict' });
  expect((await f.git(['show', ':a.ts'])).text).toBe('initial');
  expect(
    (await readdir(join(f.root, '.git'))).some(
      (name) => name.startsWith('keeco-index-') || name === 'index.lock'
    )
  ).toBe(false);
});

it('respects another Git process lock without removing it or changing the index', async () => {
  const f = await fixture();
  await f.write('a.ts', 'initial');
  await f.write('.git/index.lock', 'other process');
  await expect(f.update('stage', ['a.ts'])).rejects.toMatchObject({ code: 'project_busy' });
  expect(await readFile(join(f.root, '.git/index.lock'), 'utf8')).toBe('other process');
  expect((await f.git(['ls-files'])).text).toBe('');
});

it('does not stage credentials, symlinks or hardlinks', async () => {
  const f = await fixture();
  await f.write('.env', 'secret');
  await mkdir(join(f.root, '.aws'));
  await f.write('.aws/credentials', 'secret');
  await f.write('a.ts', 'source');
  await link(join(f.root, 'a.ts'), join(f.root, 'hard.ts'));
  await symlink('.env', join(f.root, 'link.ts'));
  const review = await f.index.review();
  expect(review.stagePaths).toEqual([]);
  expect(review.blockedPaths).toEqual(
    expect.arrayContaining(['.env', 'a.ts', 'hard.ts', 'link.ts'])
  );
  await expect(f.update('stage', ['.env'])).rejects.toMatchObject({
    code: 'project_file_invalid_path'
  });
  await mkdir(join(f.root, 'normal'));
  await f.write('normal/ok.ts', 'safe');
  await f.update('stage', ['normal/ok.ts']);
  expect((await f.git(['ls-files'])).text).toBe('normal/ok.ts\n');
});

it('invalidates a review when attributes or repository configuration change', async () => {
  const f = await fixture();
  await f.write('a.ts', 'line\r\n');
  const before = await f.index.review();
  await f.write('.git/info/attributes', '*.ts text eol=lf\n');
  await expect(
    f.index.update({ action: 'stage', paths: ['a.ts'], expectedRevision: before.revision })
  ).rejects.toMatchObject({ code: 'project_conflict' });
  const next = await f.index.review();
  f.port.identity = 'changed-configuration';
  await expect(
    f.index.update({ action: 'stage', paths: ['a.ts'], expectedRevision: next.revision })
  ).rejects.toMatchObject({ code: 'project_conflict' });
});

it('stages a hundred explicit paths in bounded commands without including other files', async () => {
  const f = await fixture();
  const paths = Array.from({ length: 100 }, (_, index) => `file${index}.ts`);
  for (const path of paths) await f.write(path, 'content');
  await f.write('untouched.ts', 'keep outside index');
  const run = f.port.run;
  f.port.run = async (args, indexFile) => {
    expect(args.length).toBeLessThan(50);
    return run(args, indexFile);
  };
  await f.update('stage', paths);
  const tracked = (await f.git(['ls-files', '-z'])).text.split('\0').filter(Boolean);
  expect(tracked).toHaveLength(100);
  expect(tracked).not.toContain('untouched.ts');
});

it('leaves unresolved merge stages untouched', async () => {
  const f = await fixture();
  await f.write('a.ts', 'base\n');
  await f.git(['add', '.']);
  await f.commit();
  await f.git(['checkout', '-b', 'other']);
  await f.write('a.ts', 'other\n');
  await f.git(['add', '.']);
  await f.commit();
  await f.git(['checkout', 'main']);
  await f.write('a.ts', 'main\n');
  await f.git(['add', '.']);
  await f.commit();
  await f.git(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'merge', 'other']);
  const before = (await f.git(['ls-files', '--unmerged', '-z'])).text;
  expect(before).not.toBe('');
  const review = await f.index.review();
  expect(review.stagePaths).toEqual([]);
  expect(review.unstagePaths).toEqual([]);
  expect(review.blockedPaths).toContain('a.ts');
  await expect(f.update('stage', ['a.ts'])).rejects.toMatchObject({
    code: 'project_file_invalid_path'
  });
  expect((await f.git(['ls-files', '--unmerged', '-z'])).text).toBe(before);
});

it('commits exactly the staged snapshot with explicit identity and retains working edits', async () => {
  const f = await fixture();
  await f.write('a.ts', 'base');
  await f.git(['add', '.']);
  await f.commit();
  await f.write('a.ts', 'staged');
  await f.update('stage', ['a.ts']);
  await f.write('a.ts', 'working');
  await f.write('later.ts', 'untracked');
  const preview = await f.index.commitReview();
  expect(preview.paths).toEqual(['a.ts']);
  expect(preview.branch).toBe('main');
  expect(preview.unavailableReason).toBeUndefined();
  const result = await f.index.commit({
    expectedRevision: preview.revision,
    message: 'Reviewed update',
    author: { name: 'Reviewer', email: 'reviewer@example.invalid' }
  });
  expect((await f.git(['show', 'HEAD:a.ts'])).text).toBe('staged');
  expect(await readFile(join(f.root, 'a.ts'), 'utf8')).toBe('working');
  expect((await f.git(['show', ':a.ts'])).text).toBe('staged');
  expect((await f.git(['log', '-1', '--format=%an <%ae>%n%s'])).text).toBe(
    'Reviewer <reviewer@example.invalid>\nReviewed update\n'
  );
  expect(result.branch).toBe('main');
  expect(result.commit).toBe((await f.git(['rev-parse', 'HEAD'])).text.trim());
  expect(
    (await readdir(join(f.root, '.git'))).filter(
      (name) => name.endsWith('.lock') || name.startsWith('keeco-index-')
    )
  ).toEqual([]);
});

it('creates the first commit and rejects retrying its old reviewed state', async () => {
  const f = await fixture();
  await f.write('a.ts', 'first');
  await f.update('stage', ['a.ts']);
  const input = {
    expectedRevision: (await f.index.commitReview()).revision,
    message: 'First',
    author: { name: 'Test', email: 'test@example.invalid' }
  };
  await f.index.commit(input);
  expect((await f.git(['rev-list', '--count', 'HEAD'])).text.trim()).toBe('1');
  await expect(f.index.commit(input)).rejects.toMatchObject({ code: 'project_conflict' });
});

it('refuses stale commit scopes and configured hooks/signing without moving HEAD', async () => {
  const f = await fixture();
  await f.write('a.ts', 'base');
  await f.git(['add', '.']);
  await f.commit();
  const head = (await f.git(['rev-parse', 'HEAD'])).text;
  await f.write('a.ts', 'changed');
  await f.update('stage', ['a.ts']);
  const preview = await f.index.commitReview();
  await f.write('b.ts', 'later');
  await f.git(['add', 'b.ts']);
  await expect(
    f.index.commit({
      expectedRevision: preview.revision,
      message: 'No extras',
      author: { name: 'Test', email: 'test@example.invalid' }
    })
  ).rejects.toMatchObject({ code: 'project_conflict' });
  await f.write('.git/hooks/commit-msg', '#!/bin/sh\nexit 99\n');
  expect((await f.index.commitReview()).unavailableReason).toContain('钩子');
  await rm(join(f.root, '.git/hooks/commit-msg'));
  await f.git(['config', 'commit.gpgsign', 'true']);
  expect((await f.index.commitReview()).unavailableReason).toContain('签名');
  expect((await f.git(['rev-parse', 'HEAD'])).text).toBe(head);
});

it('refuses to overwrite a branch advanced by another writer during commit creation', async () => {
  const f = await fixture();
  const author = { name: 'Test', email: 'test@example.invalid' };
  await f.write('a.ts', 'base');
  await f.git(['add', '.']);
  await f.commit();
  const old = (await f.git(['rev-parse', 'HEAD'])).text.trim();
  const tree = (await f.git(['write-tree'])).text.trim();
  const external = (
    await f.git(['commit-tree', tree, '-p', old, '-m', 'external'], undefined, author)
  ).text.trim();
  await f.write('a.ts', 'reviewed');
  await f.update('stage', ['a.ts']);
  const preview = await f.index.commitReview();
  const run = f.port.run;
  f.port.run = async (args, indexFile, identity) => {
    const result = await run(args, indexFile, identity);
    if (args[0] === 'commit-tree')
      await f.git(['update-ref', 'refs/heads/main', external, old], undefined, author);
    return result;
  };
  await expect(
    f.index.commit({ expectedRevision: preview.revision, message: 'ours', author })
  ).rejects.toMatchObject({ code: 'project_conflict' });
  expect((await f.git(['rev-parse', 'HEAD'])).text.trim()).toBe(external);
  expect((await f.git(['show', ':a.ts'])).text).toBe('reviewed');
});

it('uses global identity defaults and refuses their signing or included-policy requirements', async () => {
  const f = await fixture();
  await f.write('a.ts', 'first');
  await f.update('stage', ['a.ts']);
  f.port.commitDefaults = async () => ({
    'user.name': 'Global author',
    'user.email': 'global@example.invalid',
    'commit.gpgsign': ''
  });
  const signed = await f.index.commitReview();
  expect(signed.author.name).toBe('Global author');
  expect(signed.unavailableReason).toContain('签名');
  f.port.commitDefaults = async () => ({ 'include.path': '/external/config' });
  expect((await f.index.commitReview()).unavailableReason).toContain('引用了其他文件');
});

it('does not invalidate a staged-only commit when unrelated working edits change after review', async () => {
  const f = await fixture();
  await f.write('a.ts', 'base');
  await f.git(['add', '.']);
  await f.commit();
  await f.write('a.ts', 'staged');
  await f.update('stage', ['a.ts']);
  const preview = await f.index.commitReview();
  await f.write('a.ts', 'later unsaved-to-index edit');
  await f.write('new.ts', 'untracked');
  await f.index.commit({
    expectedRevision: preview.revision,
    message: 'Index only',
    author: { name: 'Test', email: 'test@example.invalid' }
  });
  expect((await f.git(['show', 'HEAD:a.ts'])).text).toBe('staged');
  expect(await readFile(join(f.root, 'a.ts'), 'utf8')).toBe('later unsaved-to-index edit');
  expect((await f.git(['ls-tree', '-r', '--name-only', 'HEAD'])).text).not.toContain('new.ts');
});

it('respects an explicit disabled hook directory instead of running dormant hooks', async () => {
  const f = await fixture();
  await f.write('a.ts', 'first');
  await f.update('stage', ['a.ts']);
  await f.write('.git/hooks/commit-msg', '#!/bin/sh\nexit 99\n');
  await f.git(['config', 'core.hookspath', '/dev/null']);
  const preview = await f.index.commitReview();
  expect(preview.unavailableReason).toBeUndefined();
  await f.index.commit({
    expectedRevision: preview.revision,
    message: 'Commit',
    author: { name: 'Test', email: 'test@example.invalid' }
  });
  expect((await f.git(['rev-list', '--count', 'HEAD'])).text.trim()).toBe('1');
});

it('rechecks a newly installed commit hook before publishing a prepared commit object', async () => {
  const f = await fixture();
  await f.write('a.ts', 'first');
  await f.update('stage', ['a.ts']);
  const preview = await f.index.commitReview();
  const run = f.port.run;
  f.port.run = async (args, indexFile, author) => {
    const result = await run(args, indexFile, author);
    if (args[0] === 'commit-tree') await f.write('.git/hooks/commit-msg', '#!/bin/sh\nexit 99\n');
    return result;
  };
  await expect(
    f.index.commit({
      expectedRevision: preview.revision,
      message: 'First',
      author: { name: 'Test', email: 'test@example.invalid' }
    })
  ).rejects.toMatchObject({ code: 'project_conflict' });
  expect((await f.git(['rev-parse', '--verify', 'HEAD'])).exitCode).not.toBe(0);
  expect((await f.git(['show', ':a.ts'])).text).toBe('first');
});

async function conflictFixture(
  path = '冲突 文件.ts',
  removeIncoming = false,
  versions = { base: 'base\n', current: 'current\n', incoming: 'incoming\n' }
) {
  const f = await fixture();
  await f.git(['config', 'user.name', 'Isolated']);
  await f.git(['config', 'user.email', 'test@example.invalid']);
  await f.write(path, versions.base);
  await f.git(['add', '--', path]);
  await f.commit();
  await f.git(['checkout', '-b', 'incoming']);
  if (removeIncoming) await f.git(['rm', '--', path]);
  else {
    await f.write(path, versions.incoming);
    await f.git(['add', '--', path]);
  }
  await f.commit();
  await f.git(['checkout', 'main']);
  await f.write(path, versions.current);
  await f.git(['add', '--', path]);
  await f.commit();
  expect((await f.git(['merge', 'incoming'])).exitCode).toBe(1);
  return { ...f, path };
}

it('reads actual conflict stages, requires marker acknowledgement, and stages only the reviewed saved result', async () => {
  const f = await conflictFixture();
  const initial = await f.index.conflict(f.path);
  expect(initial.base.text).toBe('base\n');
  expect(initial.current.text).toBe('current\n');
  expect(initial.incoming.text).toBe('incoming\n');
  expect(initial.working.text).toContain('<<<<<<<');
  expect(initial.hasMarkers).toBe(true);
  await expect(
    f.index.resolveConflict({
      path: f.path,
      expectedRevision: initial.revision,
      acknowledgeMarkers: false
    })
  ).rejects.toThrow('冲突标记');
  await expect(f.update('stage', [f.path])).rejects.toThrow('不能执行');
  await f.write(f.path, 'resolved\n');
  await expect(
    f.index.resolveConflict({
      path: f.path,
      expectedRevision: initial.revision,
      acknowledgeMarkers: false
    })
  ).rejects.toThrow('已变化');
  await f.write('unrelated.ts', 'other staged\n');
  await f.git(['add', '--', 'unrelated.ts']);
  await f.write('unrelated.ts', 'other unstaged\n');
  const review = await f.index.conflict(f.path);
  await f.index.resolveConflict({
    path: f.path,
    expectedRevision: review.revision,
    acknowledgeMarkers: false
  });
  expect((await f.git(['ls-files', '--unmerged'])).text).toBe('');
  expect((await f.git(['show', ':' + f.path])).text).toBe('resolved\n');
  expect((await f.git(['show', ':unrelated.ts'])).text).toBe('other staged\n');
  expect(await readFile(join(f.root, 'unrelated.ts'), 'utf8')).toBe('other unstaged\n');
  expect((await f.index.commitReview()).unavailableReason).toBeTruthy();
  await expect(f.index.conflict(f.path)).rejects.toThrow('已变化');
});

it('represents missing conflict sides and explicitly resolves a saved deletion', async () => {
  const f = await conflictFixture('delete.ts', true);
  expect((await f.index.conflict(f.path)).incoming.state).toBe('absent');
  await rm(join(f.root, f.path));
  const review = await f.index.conflict(f.path);
  expect(review.working.state).toBe('absent');
  expect(review.canResolve).toBe(true);
  expect(
    await f.index.resolveConflict({
      path: f.path,
      expectedRevision: review.revision,
      acknowledgeMarkers: false
    })
  ).toEqual({ path: f.path, deleted: true });
  expect((await f.git(['ls-files', '--', f.path])).text).toBe('');
});

it('rejects concurrent source edits after preparing a conflict resolution without changing the real index', async () => {
  const f = await conflictFixture();
  await f.write(f.path, 'resolved\n');
  const review = await f.index.conflict(f.path);
  const before = await readFile(join(f.root, '.git/index'));
  const index = new ProjectGitIndex({
    ...f.port,
    run: async (args, indexFile, author) => {
      const result = await f.git(args, indexFile, author);
      if (args[0] === 'add' && indexFile) await f.write(f.path, 'concurrent\n');
      return result;
    }
  });
  await expect(
    index.resolveConflict({
      path: f.path,
      expectedRevision: review.revision,
      acknowledgeMarkers: false
    })
  ).rejects.toThrow('已变化');
  expect(await readFile(join(f.root, '.git/index'))).toEqual(before);
  expect(
    (await readdir(join(f.root, '.git'))).filter(
      (name) => name.startsWith('keeco-index-') || name === 'index.lock'
    )
  ).toEqual([]);
});

it('never follows an unsafe working file and labels binary or oversized versions honestly', async () => {
  const f = await conflictFixture();
  await rm(join(f.root, f.path));
  await symlink(join(f.root, '.git/config'), join(f.root, f.path));
  let review = await f.index.conflict(f.path);
  expect(review.working.state).toBe('unavailable');
  expect(review.canResolve).toBe(false);
  await expect(
    f.index.resolveConflict({
      path: f.path,
      expectedRevision: review.revision,
      acknowledgeMarkers: false
    })
  ).rejects.toThrow('不能安全暂存');
  await rm(join(f.root, f.path));
  await f.write(f.path, '\0binary');
  review = await f.index.conflict(f.path);
  expect(review.working.state).toBe('unavailable');
  expect(review.canResolve).toBe(true);
  await f.write(f.path, 'x'.repeat(1024 * 1024 + 1));
  expect((await f.index.conflict(f.path)).canResolve).toBe(false);
  await expect(f.index.conflict('../outside')).rejects.toThrow('项目路径');
});

it('keeps binary and oversized index versions distinct from absent versions', async () => {
  const binary = await conflictFixture('binary.dat', false, {
    base: '\0base',
    current: '\0current',
    incoming: '\0incoming'
  });
  const binaryReview = await binary.index.conflict(binary.path);
  expect(binaryReview.base.state).toBe('unavailable');
  expect(binaryReview.current.state).toBe('unavailable');
  expect(binaryReview.incoming.reason).toContain('二进制');
  const large = await conflictFixture('large.ts', false, {
    base: 'base\n',
    current: 'current\n',
    incoming: 'x'.repeat(1024 * 1024 + 1)
  });
  const largeReview = await large.index.conflict(large.path);
  expect(largeReview.incoming.reason).toContain('1 MiB');
  expect(largeReview.canResolve).toBe(false);
});

it('rejects incomplete text transport and changes during conflict review', async () => {
  const f = await conflictFixture();
  const incomplete = new ProjectGitIndex({
    ...f.port,
    run: async (args, indexFile, author) => {
      const result = await f.git(args, indexFile, author);
      return args[0] === 'cat-file' && args[1] === 'blob' ? { ...result, text: '' } : result;
    }
  });
  await expect(incomplete.conflict(f.path)).rejects.toThrow('不可用');
  const changed = new ProjectGitIndex({
    ...f.port,
    run: async (args, indexFile, author) => {
      const result = await f.git(args, indexFile, author);
      if (args[0] === 'cat-file' && args[1] === 'blob')
        await f.write(f.path, 'changed during read');
      return result;
    }
  });
  await expect(changed.conflict(f.path)).rejects.toThrow('已变化');
});

it('honors repository conflict marker size and requires explicit retention acknowledgement', async () => {
  const f = await conflictFixture('custom.ts');
  await f.write('.gitattributes', 'custom.ts conflict-marker-size=3\n');
  expect((await f.git(['checkout', '--conflict=merge', '--', f.path])).exitCode).toBe(0);
  const review = await f.index.conflict(f.path);
  expect(review.working.text).toContain('<<< ours');
  expect(review.hasMarkers).toBe(true);
  await expect(
    f.index.resolveConflict({
      path: f.path,
      expectedRevision: review.revision,
      acknowledgeMarkers: false
    })
  ).rejects.toThrow('冲突标记');
  await f.index.resolveConflict({
    path: f.path,
    expectedRevision: review.revision,
    acknowledgeMarkers: true
  });
  expect((await f.git(['show', ':' + f.path])).text).toBe(review.working.text);
  expect((await f.git(['ls-files', '--unmerged'])).text).toBe('');
});
