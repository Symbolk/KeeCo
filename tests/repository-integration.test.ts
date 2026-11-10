import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  RepositoryIntegration,
  RepositoryComparisonReader,
  repositoryTrackingRef
} from '@keeco/plugins/builtin/project-files';
import { ProjectGitOperation, type ProjectGitIndexPort } from '@keeco/session';
import type { RemoteRepositoryView } from '@keeco/contracts';
const execute = promisify(execFile),
  roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function fixture(mode: 'ff' | 'merge' | 'conflict' = 'ff') {
  const root = await mkdtemp(join(tmpdir(), 'keeco-integrate-'));
  roots.push(root);
  const git: ProjectGitIndexPort['run'] = async (args, index, author) => {
    try {
      const result = await execute('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
        cwd: root,
        timeout: 10000,
        env: {
          PATH: process.env.PATH,
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_EDITOR: 'true',
          GIT_AUTHOR_NAME: author?.name ?? 'Fixture',
          GIT_AUTHOR_EMAIL: author?.email ?? 'fixture@example.invalid',
          GIT_COMMITTER_NAME: author?.name ?? 'Fixture',
          GIT_COMMITTER_EMAIL: author?.email ?? 'fixture@example.invalid',
          ...(index ? { GIT_INDEX_FILE: index } : {})
        }
      });
      return { text: result.stdout, stderr: result.stderr, exitCode: 0 };
    } catch (cause) {
      const error = cause as { stdout?: string; stderr?: string; code: number };
      return { text: error.stdout ?? '', stderr: error.stderr ?? '', exitCode: error.code };
    }
  };
  const run = async (...args: string[]) => {
    const result = await git(args);
    expect(result.exitCode, result.stderr).toBe(0);
    return result.text.trim();
  };
  const write = (path: string, content: string) => writeFile(join(root, path), content);
  const commit = async () => {
    await run('add', '.');
    await run('commit', '-qm', 'change');
  };
  await run('init', '-b', 'main');
  await write('file.ts', 'base\n');
  await commit();
  await run('switch', '-c', 'remote');
  await write('file.ts', 'remote\n');
  await write('new.ts', 'remote-new\n');
  await commit();
  const remoteCommit = await run('rev-parse', 'HEAD');
  await run('switch', 'main');
  if (mode !== 'ff') {
    await write(mode === 'conflict' ? 'file.ts' : 'local.ts', 'local\n');
    await commit();
  }
  const localCommit = await run('rev-parse', 'HEAD');
  const repository = {
    provider: 'github',
    externalId: '42',
    owner: 'owner',
    name: 'app',
    fullName: 'owner/app'
  } as RemoteRepositoryView;
  const ref = repositoryTrackingRef(repository, 'main');
  await run('update-ref', ref, remoteCommit);
  const source: ProjectGitIndexPort = {
    root,
    gitDir: join(root, '.git'),
    identity: root,
    run: git,
    validate: async () => {}
  };
  const request = {
    owner: 'owner',
    repo: 'app',
    projectId: newEntityId(),
    expectedRepositoryId: '42',
    branch: 'main',
    localCommit,
    remoteCommit
  };
  const comparison = await new RepositoryComparisonReader(
    repository,
    source,
    source.validate
  ).compare(request);
  const input = { ...request, expectedComparisonRevision: comparison.revision };
  const engine = new RepositoryIntegration(repository, source, source.validate);
  const apply = async () =>
    engine.integrate({
      ...input,
      expectedRevision: (await engine.review(input)).revision,
      confirm: true
    });
  return { root, git, run, write, commit, source, input, engine, apply, ref, repository };
}
it('fast-forwards only the reviewed commit and rejects replay with the old local observation', async () => {
  const f = await fixture();
  const review = await f.engine.review(f.input);
  expect(review).toMatchObject({
    mode: 'fast-forward',
    localBranch: 'main',
    affectedPaths: ['file.ts', 'new.ts']
  });
  expect((await f.apply()).state).toBe('complete');
  expect(await f.run('rev-parse', 'HEAD')).toBe(f.input.remoteCommit);
  expect(await readFile(join(f.root, 'file.ts'), 'utf8')).toBe('remote\n');
  await expect(f.apply()).rejects.toMatchObject({ code: 'project_conflict' });
});

it('marks the effect immediately before real Git merge and keeps a lost response uncertain', async () => {
  const f = await fixture();
  const marked = vi.fn();
  const source: ProjectGitIndexPort = {
    ...f.source,
    run: async (...args) => {
      const merging = args[0].includes('merge');
      if (merging) expect(marked).toHaveBeenCalledTimes(1);
      const result = await f.source.run(...args);
      if (merging) throw Error('lost merge response');
      return result;
    }
  };
  const engine = new RepositoryIntegration(f.repository, source, source.validate, marked);
  const review = await engine.review(f.input);
  expect(marked).not.toHaveBeenCalled();
  expect(
    (await engine.integrate({ ...f.input, expectedRevision: review.revision, confirm: true })).state
  ).toBe('unknown');
  expect(await f.run('rev-parse', 'HEAD')).toBe(f.input.remoteCommit);
  expect(marked).toHaveBeenCalledTimes(1);
  await expect(
    engine.integrate({ ...f.input, expectedRevision: review.revision, confirm: true })
  ).rejects.toThrow();
  expect(marked).toHaveBeenCalledTimes(1);
});
it('stops a divergent clean merge before committing and continues with the existing Git operation', async () => {
  const f = await fixture('merge');
  expect((await f.engine.review(f.input)).mode).toBe('merge');
  expect((await f.apply()).state).toBe('paused');
  expect(await f.run('rev-parse', 'HEAD')).toBe(f.input.localCommit);
  expect(await readFile(join(f.root, 'local.ts'), 'utf8')).toBe('local\n');
  const operation = new ProjectGitOperation(f.source),
    review = await operation.review();
  expect(review.kind).toBe('merge');
  expect(review.conflicts).toEqual([]);
  expect(
    (
      await operation.act({
        action: 'continue',
        expectedRevision: review.revision,
        author: { name: 'Fixture', email: 'fixture@example.invalid' }
      })
    ).state
  ).toBe('complete');
  expect((await f.run('rev-list', '--parents', '-n', '1', 'HEAD')).split(' ').slice(1)).toEqual([
    f.input.localCommit,
    f.input.remoteCommit
  ]);
});
it('preserves a conflict for the shared resolver and can abort back to the original local state', async () => {
  const f = await fixture('conflict');
  expect((await f.apply()).state).toBe('paused');
  const operation = new ProjectGitOperation(f.source),
    review = await operation.review();
  expect(review.conflicts).toEqual(['file.ts']);
  expect(
    (
      await operation.act({
        action: 'abort',
        expectedRevision: review.revision,
        confirmDiscard: true
      })
    ).state
  ).toBe('complete');
  expect(await readFile(join(f.root, 'file.ts'), 'utf8')).toBe('local\n');
  expect(await f.run('rev-parse', 'HEAD')).toBe(f.input.localCommit);
});
it('rejects new work or staged edits after review without changing their bytes', async () => {
  const f = await fixture(),
    review = await f.engine.review(f.input);
  await f.write('file.ts', 'unsaved\n');
  expect((await f.engine.review(f.input)).unavailableReason).toContain('工作文件');
  await expect(
    f.engine.integrate({ ...f.input, expectedRevision: review.revision, confirm: true })
  ).rejects.toMatchObject({ code: 'project_conflict' });
  await f.run('add', 'file.ts');
  expect((await f.engine.review(f.input)).mode).toBe('unavailable');
  expect(await readFile(join(f.root, 'file.ts'), 'utf8')).toBe('unsaved\n');
});
it('keeps unrelated untracked files but refuses an ignored collision', async () => {
  const f = await fixture();
  await f.write('notes.txt', 'keep\n');
  await f.apply();
  expect(await readFile(join(f.root, 'notes.txt'), 'utf8')).toBe('keep\n');
  const g = await fixture();
  await g.write('.git/info/exclude', 'new.ts\n');
  await g.write('new.ts', 'private\n');
  expect((await g.engine.review(g.input)).unavailableReason).toContain('未跟踪');
  await expect(g.apply()).rejects.toMatchObject({ code: 'project_conflict' });
  expect(await readFile(join(g.root, 'new.ts'), 'utf8')).toBe('private\n');
});
it('refuses configured merge drivers, merge hooks and affected filesystem links', async () => {
  const f = await fixture();
  await f.run('config', 'merge.custom.driver', 'touch unexpected');
  expect((await f.engine.review(f.input)).unavailableReason).toContain('自定义执行');
  await f.run('config', '--unset', 'merge.custom.driver');
  await f.write('.git/hooks/pre-merge-commit', '#!/bin/sh\ntouch unexpected\n');
  expect((await f.engine.review(f.input)).unavailableReason).toContain('钩子');
  await rm(join(f.root, '.git/hooks/pre-merge-commit'));
  await symlink('/not-authorized', join(f.root, 'new.ts'));
  expect((await f.engine.review(f.input)).unavailableReason).toContain('链接');
});
it('refuses a changed observation, detached HEAD and unrelated history', async () => {
  const f = await fixture();
  await f.run('switch', '--detach', f.input.localCommit);
  expect((await f.engine.review(f.input)).unavailableReason).toContain('本地分支');
  await f.run('switch', 'main');
  await f.run('update-ref', f.ref, f.input.localCommit);
  await expect(f.engine.review(f.input)).rejects.toMatchObject({ code: 'project_conflict' });
  const remoteCommit = await f.run('commit-tree', `${f.input.remoteCommit}^{tree}`, '-m', 'root');
  await f.run('update-ref', f.ref, remoteCommit);
  const request = { ...f.input, remoteCommit };
  const { expectedComparisonRevision: _old, ...comparisonInput } = request;
  const comparison = await new RepositoryComparisonReader(
    f.repository,
    f.source,
    f.source.validate
  ).compare(comparisonInput);
  expect(
    (await f.engine.review({ ...request, expectedComparisonRevision: comparison.revision }))
      .unavailableReason
  ).toContain('没有共同历史');
});

it('rejects a different local branch even when it still points at the same commit', async () => {
  const f = await fixture(),
    review = await f.engine.review(f.input);
  await f.run('switch', '-c', 'other');
  await expect(
    f.engine.integrate({ ...f.input, expectedRevision: review.revision, confirm: true })
  ).rejects.toMatchObject({ code: 'project_conflict' });
  expect(await f.run('rev-parse', 'HEAD')).toBe(f.input.localCommit);
});
it('reports a lost command result as unknown and leaves the applied state available for inspection', async () => {
  const f = await fixture();
  let merges = 0;
  const engine = new RepositoryIntegration(
    f.repository,
    {
      ...f.source,
      run: async (...args) => {
        const value = await f.git(...args);
        if (args[0].includes('merge') && args[0].includes('--ff-only')) {
          merges++;
          throw Error('lost command result');
        }
        return value;
      }
    },
    f.source.validate
  );
  const review = await engine.review(f.input);
  expect(
    (await engine.integrate({ ...f.input, expectedRevision: review.revision, confirm: true })).state
  ).toBe('unknown');
  expect(await f.run('rev-parse', 'HEAD')).toBe(f.input.remoteCommit);
  await expect(
    engine.integrate({ ...f.input, expectedRevision: review.revision, confirm: true })
  ).rejects.toMatchObject({ code: 'project_conflict' });
  expect(merges).toBe(1);
});
it('checks current authority again before any merge command', async () => {
  const f = await fixture();
  let revoked = false;
  const engine = new RepositoryIntegration(f.repository, f.source, async () => {
    if (revoked) throw Error('revoked');
  });
  const review = await engine.review(f.input);
  revoked = true;
  await expect(
    engine.integrate({ ...f.input, expectedRevision: review.revision, confirm: true })
  ).rejects.toThrow('revoked');
  expect(await f.run('rev-parse', 'HEAD')).toBe(f.input.localCommit);
});
