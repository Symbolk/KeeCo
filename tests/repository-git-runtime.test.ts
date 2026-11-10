import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { ContainerRepositoryGitRuntime } from '../packages/execution-plane/dist/repository-git-runtime.js';
import {
  NativeRepositoryPushTransport,
  type RepositoryGitRuntime
} from '@keeco/plugins/builtin/project-files';
import { mkDockerMountableDir } from './helpers/docker-mountable.js';

vi.mock('node:dns/promises', () => ({ lookup: async () => [{ address: '8.8.8.8' }] }));
const exec = promisify(execFile);
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const action of cleanup.splice(0).reverse()) await action();
});
async function fixture() {
  const root = await realpath(mkDockerMountableDir('repository-git-runtime'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const work = join(root, 'work');
  const temporaryRoot = join(root, 'transport');
  await mkdir(work);
  await mkdir(temporaryRoot);
  const env = {
    PATH: process.env.PATH,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid'
  };
  const git = async (args: string[]) => {
    try {
      return { exitCode: 0, text: (await exec('git', args, { cwd: work, env })).stdout };
    } catch (error) {
      const result = error as { code: number; stdout: string };
      return { exitCode: result.code, text: result.stdout };
    }
  };
  await git(['init', '-b', 'main']);
  await writeFile(join(work, 'source.txt'), 'source content\n');
  await git(['add', '.']);
  await git(['commit', '-qm', 'initial']);
  const commit = (await git(['rev-parse', 'HEAD'])).text.trim();
  const objects = join(work, '.git', 'objects');
  const runtime = await ContainerRepositoryGitRuntime.create({
    temporaryRoot,
    objectDirectory: objects
  });
  return { root, work, temporaryRoot, objects, runtime, git, commit };
}

it('runs the shared HTTPS transport core in real containers with an explicit local remote fixture', async () => {
  const f = await fixture();
  let control = '';
  const operations: string[][] = [];
  const runtime: RepositoryGitRuntime = {
    temporaryDirectory: async () => {
      control = await f.runtime.temporaryDirectory();
      const result = await f.runtime.run({
        cwd: control,
        args: ['init', '--bare', join(control, 'remote.git')],
        env: {},
        signal: new AbortController().signal,
        timeoutMs: 30000
      });
      expect(result.exitCode).toBe(0);
      return control;
    },
    run: (input) => {
      operations.push(input.args);
      // Test-only transport mapping: no public repository or credential is used.
      return f.runtime.run({
        ...input,
        args: [
          '-c',
          'protocol.file.allow=always',
          ...input.args.map((arg) =>
            arg === 'https://github.com/owner/app.git' ? join(control, 'remote.git') : arg
          )
        ]
      });
    }
  };
  await f.git(['config', 'url.https://wrong.invalid/.insteadOf', 'https://github.com/']);
  await f.git(['config', 'credential.helper', '!false']);
  const before = await readFile(join(f.work, '.git', 'config'));
  const remote = await NativeRepositoryPushTransport.open(
    {
      repository: {
        provider: 'github',
        externalId: '42',
        owner: 'owner',
        name: 'app',
        fullName: 'owner/app',
        description: '',
        private: true,
        archived: false,
        defaultBranch: 'main',
        updatedAt: null,
        webUrl: 'https://github.com/owner/app',
        cloneUrl: 'https://github.com/owner/app.git'
      },
      source: {
        root: f.work,
        gitDir: join(f.work, '.git'),
        identity: 'test',
        run: f.git,
        validate: async () => {}
      },
      login: 'owner',
      token: 'isolated-test-secret',
      signal: new AbortController().signal,
      validate: async () => {}
    },
    runtime
  );
  cleanup.push(() => remote.close());
  expect(await remote.head('main')).toBeNull();
  expect(
    (await remote.send({ commit: f.commit, branch: 'main', expectedRemote: null })).exitCode
  ).toBe(0);
  expect(await remote.head('main')).toBe(f.commit);
  const remoteGit = (args: string[]) =>
    f.runtime.run({
      cwd: control,
      args: [
        `--git-dir=${join(control, 'remote.git')}`,
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        ...args
      ],
      env: { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
      signal: new AbortController().signal,
      timeoutMs: 30000
    });
  const tree = (await remoteGit(['rev-parse', 'refs/heads/main^{tree}'])).text.trim();
  const remoteCommit = (
    await remoteGit(['commit-tree', tree, '-p', f.commit, '-m', 'remote update'])
  ).text.trim();
  expect(remoteCommit).toMatch(/^[a-f0-9]{40}$/);
  expect(
    (await remoteGit(['update-ref', 'refs/heads/main', remoteCommit, f.commit])).exitCode
  ).toBe(0);
  expect((await f.git(['cat-file', '-t', remoteCommit])).exitCode).not.toBe(0);
  expect(await remote.fetch('main')).toBe(remoteCommit);
  expect((await f.git(['cat-file', '-t', remoteCommit])).text.trim()).toBe('commit');
  expect((await f.git(['rev-parse', 'HEAD'])).text.trim()).toBe(f.commit);
  expect(await readFile(join(f.work, '.git', 'config'))).toEqual(before);
  expect(operations.some((args) => args.includes('push'))).toBe(true);
  expect(JSON.stringify(operations)).not.toContain('isolated-test-secret');
  await remote.close();
  expect(await readdir(f.temporaryRoot)).toEqual([]);
}, 120000);

it('keeps credentials out of container metadata, mounts only approved objects, and cancels all processes', async () => {
  const f = await fixture();
  const control = await f.runtime.temporaryDirectory();
  const controller = new AbortController();
  const pending = f.runtime.run({
    cwd: control,
    args: ['-c', 'alias.wait=!touch started; sleep 60', 'wait'],
    env: {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'http.https://github.com/.extraHeader',
      GIT_CONFIG_VALUE_0: 'Authorization: Basic isolated-test-secret',
      GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(f.objects),
      NODE_OPTIONS: '--must-not-be-used',
      HTTPS_PROXY: 'http://must-not-be-used.invalid'
    },
    signal: controller.signal,
    timeoutMs: 90000
  });
  const outcome = pending.then(
    () => 'completed',
    () => 'canceled'
  );
  try {
    await expect
      .poll(
        () =>
          readFile(join(control, 'started'), 'utf8')
            .then(() => true)
            .catch(() => false),
        { timeout: 15000 }
      )
      .toBe(true);
    const names = (
      await exec('docker', ['ps', '-q', '--filter', 'label=keeco.repository.transport=true'])
    ).stdout
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const inspected = JSON.parse((await exec('docker', ['inspect', ...names])).stdout) as Array<{
      Id: string;
      Config: { Env: string[]; Cmd: string[] };
      HostConfig: { ReadonlyRootfs: boolean; NetworkMode: string };
      Mounts: Array<{ Source: string; RW: boolean }>;
    }>;
    const container = inspected.find((entry) =>
      entry.Mounts.some((mount) => mount.Source === control)
    )!;
    expect(container).toBeTruthy();
    expect(JSON.stringify(container)).not.toContain('isolated-test-secret');
    expect(container.Config.Env.join(' ')).not.toContain('must-not-be-used');
    expect(container.HostConfig.ReadonlyRootfs).toBe(true);
    expect(container.HostConfig.NetworkMode).toBe('bridge');
    expect(
      container.Mounts.map((entry) => entry.Source)
        .filter(Boolean)
        .sort()
    ).toEqual([control, f.objects].sort());
    expect(container.Mounts.find((entry) => entry.Source === f.objects)?.RW).toBe(false);
    controller.abort();
    expect(await outcome).toBe('canceled');
    await expect(exec('docker', ['inspect', container.Id])).rejects.toThrow();
  } finally {
    controller.abort();
    await outcome;
  }
}, 45000);

it('rejects unauthorized object mounts and replaced control directories before starting Git', async () => {
  const f = await fixture();
  const control = await f.runtime.temporaryDirectory();
  const input = {
    cwd: control,
    args: ['version'],
    env: { GIT_OBJECT_DIRECTORY: f.work },
    signal: new AbortController().signal,
    timeoutMs: 30000
  };
  await expect(f.runtime.run(input)).rejects.toThrow('仓库运输未完成');
  await rm(control, { recursive: true });
  await symlink(f.work, control);
  await expect(f.runtime.run({ ...input, env: {} })).rejects.toThrow('仓库运输未完成');
});

it.each(['timeout', 'overflow'])(
  'fails bounded %s work and removes its container',
  async (kind) => {
    const f = await fixture();
    const control = await f.runtime.temporaryDirectory();
    await expect(
      f.runtime.run({
        cwd: control,
        args: ['-c', kind === 'timeout' ? 'alias.test=!sleep 30' : 'alias.test=!yes x', 'test'],
        env: {},
        signal: new AbortController().signal,
        timeoutMs: kind === 'timeout' ? 1000 : 30000
      })
    ).rejects.toThrow('仓库运输未完成');
    expect(
      (await exec('docker', ['ps', '-aq', '--filter', `volume=${control}`])).stdout.trim()
    ).toBe('');
  },
  45000
);
