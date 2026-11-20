import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ProjectGitOperation, type ProjectGitIndexPort } from '@keeco/session';
const execute = promisify(execFile);
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function fixture(kind: 'merge' | 'rebase' | 'cherry-pick' | 'revert' = 'merge') {
  const root = await mkdtemp(join(tmpdir(), 'keeco-git-operation-'));
  roots.push(root);
  const runGit = async (
    args: string[],
    index?: string,
    author?: { name: string; email: string; preserveAuthor?: boolean },
    defaultAuthor = false
  ) => {
    try {
      const result = await execute(
        'git',
        [
          ...(defaultAuthor
            ? ['-c', 'user.name=Original Author', '-c', 'user.email=original@example.invalid']
            : []),
          '-c',
          'core.hooksPath=/dev/null',
          ...args
        ],
        {
          cwd: root,
          env: {
            ...process.env,
            GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_CONFIG_NOSYSTEM: '1',
            GIT_EDITOR: 'true',
            GIT_SEQUENCE_EDITOR: 'true',
            ...(index ? { GIT_INDEX_FILE: index } : {}),
            ...(author
              ? {
                  GIT_COMMITTER_NAME: author.name,
                  GIT_COMMITTER_EMAIL: author.email,
                  ...(author.preserveAuthor
                    ? {}
                    : { GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email })
                }
              : {})
          }
        }
      );
      return { text: result.stdout, exitCode: 0 };
    } catch (error) {
      const e = error as { stdout?: string; code: number };
      return { text: e.stdout ?? '', exitCode: e.code };
    }
  };
  const git: ProjectGitIndexPort['run'] = (args, index, author) =>
    runGit(args, index, author, true);
  const write = (path: string, value: string) => writeFile(join(root, path), value);
  const commit = async () => {
    expect((await git(['add', '-A'])).exitCode).toBe(0);
    expect((await git(['commit', '-qm', 'fixture'])).exitCode).toBe(0);
  };
  await git(['init', '-b', 'main']);
  await write('file.ts', 'base\n');
  await write('untouched.ts', 'unchanged\n');
  await commit();
  await git(['switch', '-c', 'feature']);
  await write('file.ts', 'feature\n');
  await commit();
  const feature = (await git(['rev-parse', 'HEAD'])).text.trim();
  await git(['switch', 'main']);
  await write('file.ts', 'main\n');
  await commit();
  if (kind === 'rebase') {
    await git(['switch', 'feature']);
    expect((await git(['rebase', 'main'])).exitCode).not.toBe(0);
  } else expect((await git([kind, feature])).exitCode).not.toBe(0);
  const port: ProjectGitIndexPort = {
    root,
    gitDir: join(root, '.git'),
    identity: root,
    validate: async () => {},
    run: (args, index, author) => runGit(args, index, author, false)
  };
  const operation = new ProjectGitOperation(port);
  const act = async (action: 'continue' | 'abort') => {
    const expectedRevision = (await operation.review()).revision;
    return operation.act(
      action === 'abort'
        ? { action, expectedRevision, confirmDiscard: true }
        : {
            action,
            expectedRevision,
            author: { name: 'Reviewer', email: 'reviewer@example.invalid' }
          }
    );
  };
  const resolve = async () => {
    await write('file.ts', 'resolved\n');
    await git(['add', 'file.ts']);
  };
  return { root, git, write, commit, port, operation, act, resolve, feature };
}
it.each(['merge', 'rebase', 'cherry-pick', 'revert'] as const)(
  'continues a real %s and retains original authors for replayed commits',
  async (kind) => {
    const f = await fixture(kind);
    expect(await f.operation.review()).toMatchObject({ kind, conflicts: ['file.ts'] });
    await expect(f.act('continue')).rejects.toThrow(/冲突/);
    await f.resolve();
    const review = await f.operation.review();
    expect(review.continueUnavailable).toBeUndefined();
    expect(await f.act('continue')).toMatchObject({ state: 'complete', review: { kind: null } });
    expect((await f.git(['log', '-1', '--format=%an <%ae> | %cn <%ce>'])).text.trim()).toBe(
      `${['merge', 'revert'].includes(kind) ? 'Reviewer <reviewer@example.invalid>' : 'Original Author <original@example.invalid>'} | Reviewer <reviewer@example.invalid>`
    );
  }
);
it.each(['merge', 'rebase', 'cherry-pick', 'revert'] as const)(
  'aborts a real %s only with matching review and explicit confirmation',
  async (kind) => {
    const f = await fixture(kind);
    const review = await f.operation.review();
    expect(review.abortUnavailable).toBeUndefined();
    await expect(
      f.operation.act({ action: 'abort', expectedRevision: review.revision } as never)
    ).rejects.toThrow();
    await f.write('file.ts', 'later saved edit');
    await expect(
      f.operation.act({ action: 'abort', expectedRevision: review.revision, confirmDiscard: true })
    ).rejects.toThrow(/变化/);
    await f.write('untracked.txt', 'preserve');
    expect(await f.act('abort')).toMatchObject({ state: 'complete', review: { kind: null } });
    expect(await readFile(join(f.root, 'file.ts'), 'utf8')).toBe(
      kind === 'rebase' ? 'feature\n' : 'main\n'
    );
    expect(await readFile(join(f.root, 'untracked.txt'), 'utf8')).toBe('preserve');
  }
);
it('pauses at the next conflict in a multi-commit rebase and completes after a second resolution', async () => {
  const f = await fixture('rebase');
  await f.act('abort');
  await f.write('file.ts', 'feature second\n');
  await f.commit();
  await f.git(['rebase', 'main']);
  await f.resolve();
  expect(await f.act('continue')).toMatchObject({
    state: 'paused',
    review: { kind: 'rebase', conflicts: ['file.ts'] }
  });
  await f.resolve();
  // A resolution identical to HEAD creates an empty step. Preserve an actual second change.
  await f.write('file.ts', 'resolved second\n');
  await f.git(['add', 'file.ts']);
  expect(await f.act('continue')).toMatchObject({ state: 'complete', review: { kind: null } });
  expect((await f.git(['symbolic-ref', '--short', 'HEAD'])).text.trim()).toBe('feature');
});
it('refuses executable todo and required hooks/signatures without silently skipping them', async () => {
  const f = await fixture('rebase');
  await f.resolve();
  const todo = '.git/rebase-merge/git-rebase-todo';
  await f.write(todo, 'exec touch should-not-exist\n');
  expect((await f.operation.review()).continueUnavailable).toMatch(/脚本/);
  await expect(f.act('continue')).rejects.toThrow(/脚本/);
  await f.write(todo, '');
  await f.git(['config', 'commit.gpgsign', 'true']);
  await expect(f.act('continue')).rejects.toThrow(/签名/);
  await f.git(['config', '--unset', 'commit.gpgsign']);
  await f.write('.git/hooks/post-rewrite', '#!/bin/sh\ntouch should-not-exist\n');
  await expect(f.act('continue')).rejects.toThrow(/钩子/);
  await expect(readFile(join(f.root, 'should-not-exist'))).rejects.toThrow();
});
it('detects todo metadata changes and reports actual state after an execution response failure', async () => {
  const f = await fixture('rebase');
  await f.resolve();
  const review = await f.operation.review();
  await f.write('.git/rebase-merge/git-rebase-todo', '# changed\n');
  await expect(
    f.operation.act({
      action: 'continue',
      expectedRevision: review.revision,
      author: { name: 'Reviewer', email: 'reviewer@example.invalid' }
    })
  ).rejects.toThrow();
  const run = f.port.run;
  f.port.run = async (...args) => {
    const result = await run(...args);
    if (args[0].includes('rebase') && args[0].includes('--continue'))
      throw new Error('response lost');
    return result;
  };
  expect(await f.act('continue')).toMatchObject({ state: 'unknown', review: { kind: null } });
});
it('refuses to overwrite an untracked file needed by a later rebase step', async () => {
  const f = await fixture('rebase');
  await f.act('abort');
  await f.write('later.ts', 'tracked later\n');
  await f.commit();
  await f.git(['rebase', 'main']);
  await f.resolve();
  await f.write('later.ts', 'my untracked file\n');
  const before = (await f.git(['rev-parse', 'HEAD'])).text;
  await expect(f.act('continue')).rejects.toThrow(/未跟踪/);
  expect((await f.git(['rev-parse', 'HEAD'])).text).toBe(before);
  expect(await readFile(join(f.root, 'later.ts'), 'utf8')).toBe('my untracked file\n');
  await rm(join(f.root, 'later.ts'));
  expect(await f.act('continue')).toMatchObject({ state: 'complete' });
  expect(await readFile(join(f.root, 'later.ts'), 'utf8')).toBe('tracked later\n');
});
it('rejects auto-stash and malformed operation metadata before changing the repository', async () => {
  const f = await fixture('rebase');
  await f.write('.git/rebase-merge/autostash', f.feature);
  await expect(f.act('abort')).rejects.toThrow(/自动保存/);
  await rm(join(f.root, '.git/rebase-merge/autostash'));
  await writeFile(join(f.root, '.git/rebase-merge/message'), Buffer.from([0xff, 0xfe]));
  await expect(f.operation.review()).rejects.toThrow(/有效文本/);
});

it('continues a merge without staging unrelated working edits', async () => {
  const f = await fixture();
  await f.resolve();
  await f.write('untouched.ts', 'local edit\n');
  expect(await f.act('continue')).toMatchObject({ state: 'complete' });
  expect((await f.git(['show', 'HEAD:untouched.ts'])).text).toBe('unchanged\n');
  expect(await readFile(join(f.root, 'untouched.ts'), 'utf8')).toBe('local edit\n');
});
it('invalidates an abort review when the original rebase branch was moved elsewhere', async () => {
  const f = await fixture('rebase');
  const review = await f.operation.review();
  await f.git(['update-ref', 'refs/heads/feature', 'refs/heads/main']);
  await expect(
    f.operation.act({ action: 'abort', expectedRevision: review.revision, confirmDiscard: true })
  ).rejects.toThrow(/变化/);
  expect((await f.git(['rev-parse', 'refs/heads/feature'])).text).toBe(
    (await f.git(['rev-parse', 'refs/heads/main'])).text
  );
});
