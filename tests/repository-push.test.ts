import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { SqliteDatabase } from '@keeco/storage/local';
import { newEntityId } from '@keeco/ids';
import {
  RepositoryPush,
  RepositoryPushStore,
  repositoryPushSubmissionsTable,
  repositoryPushArguments,
  repositoryPushOutcome,
  type RepositoryPushAccess,
  type RepositoryPushTransport
} from '@keeco/plugins/builtin/project-files';
import type { RemoteRepositoryView } from '@keeco/contracts';
import type { ProjectGitIndexPort, ProjectGitCommandResult } from '@keeco/session';
const execute = promisify(execFile);
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const action of cleanup.splice(0).reverse()) await action();
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-push-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const work = join(root, 'work'),
    remote = join(root, 'remote.git');
  await mkdir(work);
  const run = async (cwd: string, args: string[]): Promise<ProjectGitCommandResult> => {
    try {
      const result = await execute('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
        cwd,
        timeout: 10000,
        maxBuffer: 1024 * 1024,
        env: {
          PATH: process.env.PATH,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_TERMINAL_PROMPT: '0',
          GIT_AUTHOR_NAME: 'Fixture',
          GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
          GIT_COMMITTER_NAME: 'Fixture',
          GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
          LC_ALL: 'C'
        }
      });
      return { text: result.stdout, stderr: result.stderr, exitCode: 0 };
    } catch (error) {
      const failure = error as { code: number; stdout: string; stderr: string };
      return { text: failure.stdout ?? '', stderr: failure.stderr ?? '', exitCode: failure.code };
    }
  };
  const git = (args: string[]) => run(work, args);
  await git(['init', '-b', 'main']);
  await git(['init', '--bare', remote]);
  const commit = async (text: string) => {
    await writeFile(join(work, 'main.ts'), text);
    expect((await git(['add', 'main.ts'])).exitCode).toBe(0);
    expect((await git(['commit', '-qm', text])).exitCode).toBe(0);
    return (await git(['rev-parse', 'HEAD'])).text.trim();
  };
  const first = await commit('initial');
  const databasePath = join(root, 'state.sqlite');
  let db = await SqliteDatabase.open(databasePath);
  cleanup.push(() => db.close());
  await db.query('CREATE TABLE identity_accounts(id TEXT PRIMARY KEY)');
  const accountId = newEntityId(),
    connectionId = newEntityId(),
    projectId = newEntityId();
  await db.query('INSERT INTO identity_accounts(id) VALUES(?)', [accountId]);
  await db.query(repositoryPushSubmissionsTable);
  let store = new RepositoryPushStore(db, 'sqlite');
  const validate = vi.fn(async () => {});
  const access: RepositoryPushAccess = { accountId, connectionId, validate };
  const source: ProjectGitIndexPort = {
    root: work,
    gitDir: join(work, '.git'),
    identity: 'fixture-repository',
    validate: async () => {},
    run: git
  };
  const send = vi.fn<RepositoryPushTransport['send']>(
    async ({ commit, branch, expectedRemote }) => {
      expect(markEffectStarted).toHaveBeenCalled();
      return git(repositoryPushArguments(commit, branch, expectedRemote, remote));
    }
  );
  const head = vi.fn<RepositoryPushTransport['head']>(async (branch) => {
    const result = await git([
      'ls-remote',
      '--exit-code',
      '--refs',
      '--',
      remote,
      `refs/heads/${branch}`
    ]);
    if (result.exitCode === 2) return null;
    if (result.exitCode !== 0) throw new Error('remote unavailable');
    return result.text.split('\t')[0]!.trim();
  });
  const repository: RemoteRepositoryView = {
    provider: 'github',
    externalId: '42',
    owner: 'owner',
    name: 'repo',
    fullName: 'owner/repo',
    description: '',
    private: true,
    archived: false,
    defaultBranch: 'main',
    cloneUrl: 'https://github.com/owner/repo.git',
    webUrl: 'https://github.com/owner/repo',
    updatedAt: null
  };
  const markEffectStarted = vi.fn();
  const engine = () =>
    new RepositoryPush(
      projectId,
      repository,
      access,
      source,
      { head, send },
      store,
      markEffectStarted
    );
  const request = async (branch = 'main') => ({
    projectId,
    owner: 'owner',
    repo: 'repo',
    branch,
    commandKey: `push-${branch}-command`,
    expectedRevision: (await engine().review(branch)).revision
  });
  return {
    root,
    remote,
    work,
    git,
    run,
    commit,
    first,
    source,
    repository,
    access,
    validate,
    head,
    send,
    markEffectStarted,
    engine,
    request,
    get store() {
      return store;
    },
    get db() {
      return db;
    },
    reopen: async () => {
      await db.close();
      db = await SqliteDatabase.open(databasePath);
      store = new RepositoryPushStore(db, 'sqlite');
    }
  };
}

it('publishes one reviewed branch, fast-forwards it, preserves files/index and never pushes tags', async () => {
  const f = await fixture();
  await f.git(['tag', 'private-tag']);
  await writeFile(join(f.work, 'main.ts'), 'uncommitted');
  const index = await readFile(join(f.work, '.git/index'));
  const preview = await f.engine().review('feature/中文');
  expect(preview.commits).toEqual([{ commit: f.first, subject: 'initial' }]);
  const result = await f.engine().push(await f.request('feature/中文'));
  expect(result).toMatchObject({
    status: 'succeeded',
    writeAttempt: 'reported',
    sourceCommit: f.first,
    remoteCommit: null
  });
  expect(await f.head('feature/中文')).toBe(f.first);
  expect((await f.run(f.remote, ['tag', '--list'])).text).toBe('');
  expect(await readFile(join(f.work, '.git/index'))).toEqual(index);
  expect(await readFile(join(f.work, 'main.ts'), 'utf8')).toBe('uncommitted');
  const next = await f.commit('second');
  const second = await f
    .engine()
    .push({ ...(await f.request('feature/中文')), commandKey: 'push-second-command' });
  expect(second.status).toBe('succeeded');
  expect(await f.head('feature/中文')).toBe(next);
});

it('claims concurrent requests once and returns the same result after reopening SQLite and changing local HEAD', async () => {
  const f = await fixture(),
    request = await f.request();
  const results = await Promise.all([f.engine().push(request), f.engine().push(request)]);
  expect(new Set(results.map((result) => result.id)).size).toBe(1);
  expect(f.send).toHaveBeenCalledTimes(1);
  await f.commit('later local commit');
  await f.reopen();
  f.source.identity = 'reopened-config';
  expect(await f.engine().push(request)).toMatchObject({
    id: results[0]!.id,
    status: 'succeeded',
    sourceCommit: f.first
  });
  expect(f.send).toHaveBeenCalledTimes(1);
  await expect(f.engine().push({ ...request, branch: 'other' })).rejects.toThrow(/内容已变化/);
});

it('rejects a stale local review and a non-fast-forward before dispatch', async () => {
  const f = await fixture(),
    old = await f.request();
  await f.commit('second');
  await expect(f.engine().push(old)).rejects.toThrow(/已变化/);
  expect(f.markEffectStarted).not.toHaveBeenCalled();
  await f.engine().push(await f.request());
  await f.git(['reset', '--hard', f.first]);
  await f.commit('divergent');
  const preview = await f.engine().review('main');
  expect(preview.unavailableReason).toMatch(/尚未合入/);
  await expect(
    f.engine().push({ ...(await f.request()), commandKey: 'divergent-command' })
  ).rejects.toThrow(/尚未合入/);
  expect(f.send).toHaveBeenCalledTimes(1);
});

it('the real remote lease rejects a branch changed after preflight without overwriting it', async () => {
  const f = await fixture();
  await f.engine().push(await f.request());
  const second = await f.commit('second');
  const request = { ...(await f.request()), commandKey: 'racing-command' };
  const send = f.send.getMockImplementation()!;
  f.send.mockImplementation(async (input) => {
    const outsider = await f.commit('third');
    expect((await f.git(['push', '--', f.remote, `${outsider}:refs/heads/main`])).exitCode).toBe(0);
    return send(input);
  });
  expect((await f.engine().push(request)).status).toBe('rejected');
  expect(await f.head('main')).not.toBe(second);
});

it('keeps an uncertain accepted write across restart and never resends a lost response', async () => {
  const f = await fixture(),
    request = await f.request();
  const send = f.send.getMockImplementation()!;
  f.send.mockImplementation(async (input) => {
    await send(input);
    throw new Error('secret-token must not escape');
  });
  const result = await f.engine().push(request);
  expect(result).toMatchObject({ status: 'unknown', writeAttempt: 'may-have-started' });
  expect(JSON.stringify(result)).not.toContain('secret-token');
  expect(await f.head('main')).toBe(f.first);
  await f.reopen();
  expect((await f.engine().push(request)).status).toBe('unknown');
  expect(f.send).toHaveBeenCalledTimes(1);
});

it('does not resend when persisting the final successful result fails', async () => {
  const f = await fixture(),
    request = await f.request();
  const save = f.store.save.bind(f.store);
  vi.spyOn(f.store, 'save').mockImplementation(async (access, record) => {
    if (record.status === 'succeeded') throw new Error('disk write failed');
    return save(access, record);
  });
  await expect(f.engine().push(request)).rejects.toThrow('disk write failed');
  await f.reopen();
  expect(await f.engine().push(request)).toMatchObject({
    status: 'pending',
    writeAttempt: 'may-have-started'
  });
  expect(f.send).toHaveBeenCalledTimes(1);
});

it('checks authority again after claiming and before sending', async () => {
  const f = await fixture(),
    request = await f.request();
  const claim = f.store.claim.bind(f.store);
  vi.spyOn(f.store, 'claim').mockImplementation(async (...args) => {
    const record = await claim(...args);
    f.validate.mockRejectedValue(new Error('revoked'));
    return record;
  });
  await expect(f.engine().push(request)).rejects.toThrow('revoked');
  expect(f.send).not.toHaveBeenCalled();
  f.validate.mockResolvedValue();
  expect(await f.engine().push(request)).toMatchObject({
    status: 'rejected',
    writeAttempt: 'not-started'
  });
});

it('treats already-current branches as no-op and refuses mismatched project/repository requests', async () => {
  const f = await fixture();
  await f.engine().push(await f.request());
  const request = { ...(await f.request()), commandKey: 'already-current-command' };
  expect(await f.engine().push(request)).toMatchObject({
    status: 'succeeded',
    writeAttempt: 'not-started'
  });
  await expect(f.engine().push({ ...request, repo: 'another' })).rejects.toThrow(/不一致/);
  await expect(f.engine().push({ ...request, projectId: newEntityId() })).rejects.toThrow(/不一致/);
  expect(f.send).toHaveBeenCalledTimes(1);
});

it('cannot force updates or invent success from incomplete or mismatched porcelain', () => {
  for (const branch of ['-bad', 'a..b', 'HEAD:refs/tags/v1', 'a\nb', '../secret'])
    expect(() => repositoryPushArguments('a'.repeat(40), branch, null, 'fixed')).toThrow();
  expect(repositoryPushOutcome({ exitCode: 0, text: 'Done\n' }, 'main', 'a'.repeat(40))).toBe(
    'unknown'
  );
  expect(
    repositoryPushOutcome(
      { exitCode: 0, text: '+\tcommit:refs/heads/main\tforced\nDone\n' },
      'main',
      'a'.repeat(40)
    )
  ).toBe('unknown');
  expect(
    repositoryPushOutcome(
      { exitCode: 0, text: '*\tcommit:refs/heads/other\tnew\n' },
      'main',
      'a'.repeat(40)
    )
  ).toBe('unknown');
  expect(
    repositoryPushOutcome(
      { exitCode: 1, text: '*\tcommit:refs/heads/main\tnew\n' },
      'main',
      'a'.repeat(40)
    )
  ).toBe('unknown');
});

it('rejects incomplete history, unknown remote commits and detached HEAD without sending', async () => {
  const f = await fixture();
  f.head.mockResolvedValue('f'.repeat(40));
  expect((await f.engine().review('main')).unavailableReason).toMatch(/尚未读取/);
  f.head.mockResolvedValue(null);
  await writeFile(join(f.work, '.git/shallow'), f.first + '\n');
  expect((await f.engine().review('main')).unavailableReason).toMatch(/不完整/);
  await rm(join(f.work, '.git/shallow'));
  await f.git(['checkout', '--detach', f.first]);
  await expect(f.engine().review('main')).rejects.toThrow(/本地分支/);
  expect(f.send).not.toHaveBeenCalled();
});

it('does not use replacement objects to justify overwriting a divergent branch', async () => {
  const f = await fixture();
  await f.engine().push(await f.request());
  const remote = await f.commit('remote-side');
  await f.git(['push', '--', f.remote, `${remote}:refs/heads/main`]);
  await f.git(['reset', '--hard', f.first]);
  const local = await f.commit('local-side');
  await f.git(['replace', remote, local]);
  expect((await f.engine().review('main')).unavailableReason).not.toBeNull();
  expect(f.send).toHaveBeenCalledTimes(1);
});

it('a newly created remote branch wins over a racing first publication', async () => {
  const f = await fixture(),
    request = await f.request();
  const send = f.send.getMockImplementation()!;
  f.send.mockImplementation(async (input) => {
    const outsider = await f.commit('other publication');
    await f.git(['push', '--', f.remote, `${outsider}:refs/heads/main`]);
    return send(input);
  });
  expect((await f.engine().push(request)).status).toBe('rejected');
  expect(await f.head('main')).not.toBe(f.first);
});

it('reports an interrupted admission without redispatch after restart and scopes its record to the connection', async () => {
  const f = await fixture(),
    request = await f.request();
  const review = await f.engine().review('main');
  const identity = JSON.stringify([
    f.repository.provider,
    f.repository.externalId,
    f.repository.fullName,
    request.projectId
  ]);
  const claim = await f.store.claim(f.access, request, identity, review);
  expect(claim.claimed).toBe(true);
  await f.reopen();
  expect(await f.engine().push(request)).toMatchObject({
    status: 'pending',
    writeAttempt: 'not-started'
  });
  expect(
    await f.store.find({ ...f.access, connectionId: newEntityId() }, request, identity)
  ).toBeNull();
  expect(
    await f.store.find({ ...f.access, accountId: newEntityId() }, request, identity)
  ).toBeNull();
  expect(f.send).not.toHaveBeenCalled();
});

it('returns a concurrent admission when the peer review observes the completed push', async () => {
  const f = await fixture(),
    request = await f.request();
  const completed = await f.engine().push(request);
  const find = f.store.find.bind(f.store);
  vi.spyOn(f.store, 'find')
    .mockImplementationOnce(async () => null)
    .mockImplementation(find);
  expect(await f.engine().push(request)).toEqual(completed);
  expect(f.send).toHaveBeenCalledTimes(1);
});
