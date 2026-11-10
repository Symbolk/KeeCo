// Real isolated host, files and Git. The chooser callback is a host protocol
// input, not verification of a native OS dialog or installed desktop package.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('preserves original Git and file authority across revoke, restart and restoration', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-project-workspace-policy-')));
  const repository = join(root, 'repository');
  const gitConfig = join(root, 'git-config');
  const file = join(repository, 'original.txt');
  const key = randomBytes(32);
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  try {
    await mkdir(repository);
    await writeFile(gitConfig, '');
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
    vi.stubEnv('GIT_CONFIG_GLOBAL', gitConfig);
    const execute = promisify(execFile);
    const git = (...args: string[]) =>
      execute('git', args, {
        cwd: repository,
        env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: gitConfig }
      });
    await git('init', '-b', 'main');
    await writeFile(file, 'Original committed content\n');
    await git('add', 'original.txt');
    await git(
      '-c',
      'user.name=Isolated Owner',
      '-c',
      'user.email=owner@example.invalid',
      'commit',
      '-m',
      'Original revision'
    );
    const originalCommit = (await git('rev-parse', 'HEAD')).stdout.trim();
    await writeFile(file, 'Original working content\n');
    const config = configSchema.parse({
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_workspace_policy'
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' }
    });
    const options = {
      admissionRuns: true,
      userTerminalHome: join(root, 'home'),
      hostKey: {
        id: 'isolated-workspace-policy',
        state: async () => 'available' as const,
        current: async () => ({ keyId: 'isolated-workspace-policy', key }),
        historical: async () => null,
        close: async () => {},
        chooseProjectDirectory: async () => repository
      }
    };
    host = await startPersonalLocal(config, options);
    const bootstrap = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    const owner = (await host.owners.current())!;
    const actor = { tenantId: owner.tenantId, userId: owner.userId };
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_workspace_policy=${bootstrap.token}`
    };
    const get = (url: string) => host!.app.inject({ url, headers });
    const post = (url: string, payload: object) =>
      host!.app.inject({ method: 'POST', url, headers, payload });
    const admitted = await host.runtime.context.appStore.projectsHost!.admitted();
    expect(admitted).not.toBeNull();
    const permissionPath = `/api/v1/app-store/items/${admitted!.plan.itemId}/permissions`;
    const set = async (capability: string, mode: 'allow' | 'deny') => {
      const permissions = await get(permissionPath);
      expect(permissions.statusCode, permissions.body).toBe(200);
      const current = permissions
        .json()
        .capabilities.find((entry: { id: string }) => entry.id === capability);
      const saved = await post(`${permissionPath}/mode`, {
        capability,
        mode,
        revision: current.settingsRevision,
        definitionDigest: current.definitionDigest
      });
      expect(saved.statusCode, saved.body).toBe(200);
    };
    const picked = await post('/api/v1/projects/local-folder/choose', {});
    expect(picked.statusCode, picked.body).toBe(200);
    const created = await post('/api/v1/projects/local-folder/create', {
      name: 'Original repository',
      commandKey: 'original-repository',
      selectionToken: picked.json().selection.token
    });
    expect(created.statusCode, created.body).toBe(200);
    const project = created.json().project;
    const base = `/api/v1/projects/${project.id}`;
    const readPath = `${base}/files/entry?path=original.txt`;
    const paths = [
      `${base}/files`,
      readPath,
      `${base}/workspace`,
      `${base}/workspace/diff`,
      `${base}/workspace/log`,
      `${base}/workspace/index`,
      `${base}/workspace/branches`,
      `${base}/workspace/commit-preview`
    ];
    const originalRead = await get(readPath);
    expect(originalRead.statusCode, originalRead.body).toBe(200);
    const originalFile = originalRead.json().file;
    expect(originalRead.json().text).toBe('Original working content\n');
    expect(
      await host.runtime.context.localCoding.files.read(actor, project.id, 'original.txt')
    ).toMatchObject({ text: 'Original working content\n' });
    expect((await get(`${base}/workspace`)).json().status).toMatchObject({
      branch: 'main',
      dirtyFiles: 1
    });
    const patch = (await get(`${base}/workspace/diff`)).json().patch;
    expect(patch).toContain('+Original working content');
    expect((await get(`${base}/workspace/log`)).json().entries.join('\n')).toContain(
      'Original revision'
    );
    const write = () =>
      post(`${base}/files/write`, {
        path: 'original.txt',
        content: 'Authorized updated content\n',
        expectedVersion: originalFile.version
      });
    await set('projects.files.write', 'deny');
    expect((await write()).statusCode).toBe(403);
    expect((await get(readPath)).statusCode).toBe(200);
    await set('projects.files.read', 'deny');
    const expectDenied = async () => {
      for (const path of paths) {
        const denied = await get(path);
        expect(denied.statusCode, `${path}: ${denied.body}`).toBe(403);
        expect(denied.body).not.toContain('Original working content');
        expect(denied.body).not.toContain('Original revision');
      }
      expect((await write()).statusCode).toBe(403);
      await expect(
        host!.runtime.context.localCoding.files.read(actor, project.id, 'original.txt')
      ).rejects.toThrow();
      await expect(
        host!.runtime.context.localProjectFolders.status(actor, project.id)
      ).rejects.toThrow();
      await expect(host!.runtime.context.localCoding.git.diff(actor, project.id)).rejects.toThrow();
      await expect(
        host!.runtime.context.localProjectFolders.log(actor, project.id, 20)
      ).rejects.toThrow();
      expect(await readFile(file, 'utf8')).toBe('Original working content\n');
    };
    await expectDenied();
    await host.close();
    host = await startPersonalLocal(config, options);
    await expect
      .poll(
        async () =>
          (await host!.runtime.context.appStore.projectsHost?.admitted())?.installation
            .admissionOpen
      )
      .toBe(true);
    await expectDenied();
    await set('projects.files.read', 'allow');
    expect((await get(base)).json().project).toMatchObject({
      id: project.id,
      localFolder: { path: repository }
    });
    expect((await get(readPath)).json().file).toMatchObject(originalFile);
    expect((await get(readPath)).json().text).toBe('Original working content\n');
    expect((await get(`${base}/workspace/diff`)).json().patch).toBe(patch);
    expect((await host.runtime.context.localCoding.git.diff(actor, project.id)).patch).toBe(patch);
    expect(
      await host.runtime.context.localCoding.files.read(actor, project.id, 'original.txt')
    ).toMatchObject({ text: 'Original working content\n' });
    expect((await get(`${base}/workspace/log`)).json().entries.join('\n')).toContain(
      'Original revision'
    );
    expect((await write()).statusCode).toBe(403);
    await set('projects.files.write', 'allow');
    const saved = await write();
    expect(saved.statusCode, saved.body).toBe(200);
    expect(await readFile(file, 'utf8')).toBe('Authorized updated content\n');
    expect((await write()).statusCode).toBe(409);
    expect((await git('rev-parse', 'HEAD')).stdout.trim()).toBe(originalCommit);

    const indexPath = `${base}/workspace/index`;
    const branchesPath = `${base}/workspace/branches`;
    const commitPath = `${base}/workspace/commit-staged`;
    const originalIndex = (await get(indexPath)).json();
    expect(originalIndex.stagePaths).toContain('original.txt');
    const stage = {
      action: 'stage' as const,
      paths: ['original.txt'],
      expectedRevision: originalIndex.revision
    };
    const branch = {
      action: 'create' as const,
      name: 'codex/isolated-branch',
      expectedRevision: (await get(branchesPath)).json().revision
    };
    await set('projects.git', 'deny');
    const expectGitDenied = async () => {
      expect((await post(indexPath, stage)).statusCode).toBe(403);
      expect((await post(branchesPath, branch)).statusCode).toBe(403);
      await expect(
        host!.runtime.context.localCoding.git.updateIndex(actor, project.id, stage)
      ).rejects.toThrow();
      await expect(
        host!.runtime.context.localCoding.git.changeBranch(actor, project.id, branch)
      ).rejects.toThrow();
      expect((await get(indexPath)).json()).toEqual(originalIndex);
      expect((await git('diff', '--cached', '--name-only')).stdout.trim()).toBe('');
      expect((await git('rev-parse', 'HEAD')).stdout.trim()).toBe(originalCommit);
      expect((await git('branch', '--list', branch.name)).stdout.trim()).toBe('');
      expect(await readFile(file, 'utf8')).toBe('Authorized updated content\n');
    };
    await expectGitDenied();
    await host.close();
    host = await startPersonalLocal(config, options);
    await expect
      .poll(
        async () =>
          (await host!.runtime.context.appStore.projectsHost?.admitted())?.installation
            .admissionOpen
      )
      .toBe(true);
    await expectGitDenied();
    await set('projects.git', 'allow');
    const staged = await post(indexPath, stage);
    expect(staged.statusCode, staged.body).toBe(200);
    expect((await git('diff', '--cached', '--name-only')).stdout.trim()).toBe('original.txt');
    expect((await post(indexPath, stage)).statusCode).toBe(409);
    const unstage = {
      action: 'unstage' as const,
      paths: ['original.txt'],
      expectedRevision: (await get(indexPath)).json().revision
    };
    await set('projects.git', 'deny');
    expect((await post(indexPath, unstage)).statusCode).toBe(403);
    await expect(
      host.runtime.context.localCoding.git.updateIndex(actor, project.id, unstage)
    ).rejects.toThrow();
    expect((await git('diff', '--cached', '--name-only')).stdout.trim()).toBe('original.txt');
    await set('projects.git', 'allow');
    const unstaged = await post(indexPath, unstage);
    expect(unstaged.statusCode, unstaged.body).toBe(200);
    expect((await git('diff', '--cached', '--name-only')).stdout.trim()).toBe('');
    expect((await post(indexPath, unstage)).statusCode).toBe(409);
    const restaged = await post(indexPath, {
      ...stage,
      expectedRevision: (await get(indexPath)).json().revision
    });
    expect(restaged.statusCode, restaged.body).toBe(200);
    const preview = await get(`${base}/workspace/commit-preview`);
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json().paths).toEqual(['original.txt']);
    const commit = {
      expectedRevision: preview.json().revision,
      message: 'Authorized isolated revision',
      author: { name: 'Isolated Owner', email: 'owner@example.invalid' }
    };
    await set('projects.git', 'deny');
    expect((await post(commitPath, commit)).statusCode).toBe(403);
    await expect(
      host.runtime.context.localCoding.git.commit(actor, project.id, commit)
    ).rejects.toThrow();
    expect((await git('rev-parse', 'HEAD')).stdout.trim()).toBe(originalCommit);
    await set('projects.git', 'allow');
    let objectCreated = false;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const folders = host.runtime.context.localProjectFolders;
    const withGit = folders.withGit.bind(folders);
    let gitFailure: unknown;
    const guard = vi
      .spyOn(folders, 'withGit')
      .mockImplementation((who, id, work, signal, permission) =>
        withGit(
          who,
          id,
          (port) =>
            work({
              ...port,
              run: async (...args) => {
                const result = await port.run(...args);
                if (args[0][0] === 'commit-tree') {
                  objectCreated = true;
                  await held;
                }
                return result;
              }
            }),
          signal,
          permission
        ).catch((error: unknown) => {
          gitFailure = error;
          throw error;
        })
      );
    const pendingCommit = post(commitPath, commit);
    void pendingCommit.catch(() => {});
    let revokedCommit: Awaited<typeof pendingCommit>;
    try {
      await expect.poll(() => objectCreated, { timeout: 10000 }).toBe(true);
      await set('projects.git', 'deny');
    } finally {
      release();
      try {
        revokedCommit = await pendingCommit;
      } finally {
        guard.mockRestore();
      }
    }
    expect.soft(revokedCommit.statusCode, `${revokedCommit.body}; ${String(gitFailure)}`).toBe(403);
    expect((await git('rev-parse', 'HEAD')).stdout.trim()).toBe(originalCommit);
    expect((await git('diff', '--cached', '--name-only')).stdout.trim()).toBe('original.txt');
    expect((await get(`${base}/workspace/commit-preview`)).json().revision).toBe(
      commit.expectedRevision
    );
    await set('projects.git', 'allow');
    const committed = await post(commitPath, commit);
    expect(committed.statusCode, committed.body).toBe(200);
    const newCommit = (await git('rev-parse', 'HEAD')).stdout.trim();
    expect(committed.json().commit).toBe(newCommit);
    expect(newCommit).not.toBe(originalCommit);
    expect((await git('rev-parse', 'HEAD^')).stdout.trim()).toBe(originalCommit);
    expect((await git('show', 'HEAD:original.txt')).stdout).toBe('Authorized updated content\n');
    expect((await post(commitPath, commit)).statusCode).toBe(409);
    const branches = (await get(branchesPath)).json();
    const changed = await post(branchesPath, { ...branch, expectedRevision: branches.revision });
    expect(changed.statusCode, changed.body).toBe(200);
    expect((await git('branch', '--show-current')).stdout.trim()).toBe(branch.name);
    expect((await git('rev-parse', 'HEAD')).stdout.trim()).toBe(newCommit);
    expect(
      (await post(branchesPath, { ...branch, expectedRevision: branches.revision })).statusCode
    ).toBe(409);
    const switchBack = {
      action: 'switch' as const,
      name: 'main',
      expectedRevision: (await get(branchesPath)).json().revision
    };
    await set('projects.git', 'deny');
    expect((await post(branchesPath, switchBack)).statusCode).toBe(403);
    await expect(
      host.runtime.context.localCoding.git.changeBranch(actor, project.id, switchBack)
    ).rejects.toThrow();
    expect((await git('branch', '--show-current')).stdout.trim()).toBe(branch.name);
    await set('projects.git', 'allow');
    const switched = await post(branchesPath, switchBack);
    expect(switched.statusCode, switched.body).toBe(200);
    expect((await git('branch', '--show-current')).stdout.trim()).toBe('main');
    expect((await git('rev-parse', 'HEAD')).stdout.trim()).toBe(newCommit);
    expect((await post(branchesPath, switchBack)).statusCode).toBe(409);

    // Prepare a real merge conflict in this disposable repository. All product
    // reads, resolution, continuation and abort still use the original host.
    const fixtureCommit = async (text: string, message: string) => {
      await writeFile(file, text);
      await git('add', 'original.txt');
      await git(
        '-c',
        'user.name=Isolated Owner',
        '-c',
        'user.email=owner@example.invalid',
        'commit',
        '-m',
        message
      );
      return (await git('rev-parse', 'HEAD')).stdout.trim();
    };
    await git('switch', '-c', 'fixture/incoming');
    const incoming = await fixtureCommit('Incoming branch content\n', 'Incoming change');
    await git('switch', 'main');
    const mainHead = await fixtureCommit('Current branch content\n', 'Current change');
    const startConflict = async () => {
      await expect(
        git(
          '-c',
          'user.name=Isolated Owner',
          '-c',
          'user.email=owner@example.invalid',
          'merge',
          'fixture/incoming'
        )
      ).rejects.toMatchObject({ code: 1 });
      expect((await git('rev-parse', 'MERGE_HEAD')).stdout.trim()).toBe(incoming);
    };
    await startConflict();
    const conflictPath = `${base}/workspace/conflict`;
    const operationPath = `${base}/workspace/operation`;
    const conflictRead = `${conflictPath}?path=original.txt`;
    const conflict = await get(conflictRead);
    expect(conflict.statusCode, conflict.body).toBe(200);
    expect(conflict.json()).toMatchObject({
      base: { text: 'Authorized updated content\n' },
      current: { text: 'Current branch content\n' },
      incoming: { text: 'Incoming branch content\n' }
    });
    const operation = await get(operationPath);
    expect(operation.statusCode, operation.body).toBe(200);
    expect(operation.json()).toMatchObject({ kind: 'merge', conflicts: ['original.txt'] });
    const abort = {
      action: 'abort' as const,
      expectedRevision: operation.json().revision,
      confirmDiscard: true as const
    };
    const pausedState = async () => ({
      head: (await git('rev-parse', 'HEAD')).stdout.trim(),
      mergeHead: (await git('rev-parse', 'MERGE_HEAD')).stdout.trim(),
      index: (await git('ls-files', '--stage')).stdout,
      text: await readFile(file, 'utf8')
    });
    const originalConflict = await pausedState();
    await set('projects.files.read', 'deny');
    expect((await get(conflictRead)).statusCode).toBe(403);
    expect((await get(operationPath)).statusCode).toBe(403);
    await expect(
      host.runtime.context.localCoding.git.conflict(actor, project.id, 'original.txt')
    ).rejects.toThrow();
    await expect(
      host.runtime.context.localCoding.git.operationReview(actor, project.id)
    ).rejects.toThrow();
    await set('projects.files.read', 'allow');
    await set('projects.git', 'deny');
    expect((await post(operationPath, abort)).statusCode).toBe(403);
    await expect(
      host.runtime.context.localCoding.git.operate(actor, project.id, abort)
    ).rejects.toThrow();
    expect(await pausedState()).toEqual(originalConflict);
    await host.close();
    host = await startPersonalLocal(config, options);
    await expect
      .poll(async () => !!(await host!.runtime.context.appStore.projectsHost!.admitted()))
      .toBe(true);
    expect((await post(operationPath, abort)).statusCode).toBe(403);
    expect((await get(operationPath)).json().revision).toBe(abort.expectedRevision);
    expect(await pausedState()).toEqual(originalConflict);
    await set('projects.git', 'allow');
    expect((await post(operationPath, { ...abort, confirmDiscard: false })).statusCode).toBe(400);
    expect(await pausedState()).toEqual(originalConflict);
    const aborted = await post(operationPath, abort);
    expect(aborted.statusCode, aborted.body).toBe(200);
    expect(aborted.json()).toMatchObject({ state: 'complete', review: { kind: null } });
    expect((await git('rev-parse', 'HEAD')).stdout.trim()).toBe(mainHead);
    expect(await readFile(file, 'utf8')).toBe('Current branch content\n');
    expect((await git('ls-files', '--unmerged')).stdout).toBe('');
    expect((await post(operationPath, abort)).statusCode).toBe(409);

    await startConflict();
    const beforeResolve = (await get(conflictRead)).json();
    const conflictedFile = (await get(readPath)).json();
    const resolvedWrite = await post(`${base}/files/write`, {
      path: 'original.txt',
      content: 'Resolved merge content\n',
      expectedVersion: conflictedFile.file.version
    });
    expect(resolvedWrite.statusCode, resolvedWrite.body).toBe(200);
    expect(
      (
        await post(conflictPath, {
          path: 'original.txt',
          expectedRevision: beforeResolve.revision
        })
      ).statusCode
    ).toBe(409);
    const resolve = {
      path: 'original.txt',
      acknowledgeMarkers: false,
      expectedRevision: (await get(conflictRead)).json().revision
    };
    const unresolved = await pausedState();
    await set('projects.git', 'deny');
    expect((await post(conflictPath, resolve)).statusCode).toBe(403);
    await expect(
      host.runtime.context.localCoding.git.resolveConflict(actor, project.id, resolve)
    ).rejects.toThrow();
    expect(await pausedState()).toEqual(unresolved);
    await set('projects.git', 'allow');
    const resolved = await post(conflictPath, resolve);
    expect(resolved.statusCode, resolved.body).toBe(200);
    expect((await git('ls-files', '--unmerged')).stdout).toBe('');
    const continuation = {
      action: 'continue' as const,
      expectedRevision: (await get(operationPath)).json().revision,
      author: { name: 'Isolated Owner', email: 'owner@example.invalid' }
    };
    const ready = await pausedState();
    await set('projects.git', 'deny');
    expect((await post(operationPath, continuation)).statusCode).toBe(403);
    await expect(
      host.runtime.context.localCoding.git.operate(actor, project.id, continuation)
    ).rejects.toThrow();
    expect(await pausedState()).toEqual(ready);
    await set('projects.git', 'allow');
    const continued = await post(operationPath, continuation);
    expect(continued.statusCode, continued.body).toBe(200);
    expect(continued.json()).toMatchObject({ state: 'complete', review: { kind: null } });
    expect((await git('rev-parse', 'HEAD^1')).stdout.trim()).toBe(mainHead);
    expect((await git('rev-parse', 'HEAD^2')).stdout.trim()).toBe(incoming);
    expect((await git('show', 'HEAD:original.txt')).stdout).toBe('Resolved merge content\n');
    expect((await get(readPath)).json().text).toBe('Resolved merge content\n');
    expect((await post(operationPath, continuation)).statusCode).toBe(409);
    expect((await get(base)).json().project).toMatchObject({
      id: project.id,
      localFolder: { path: repository }
    });
    expect(
      (await get('/api/v1/projects')).json().projects.map((value: { id: string }) => value.id)
    ).toEqual([project.id]);
  } finally {
    await host?.close();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
