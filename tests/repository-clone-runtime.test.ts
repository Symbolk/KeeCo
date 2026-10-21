import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  cp,
  mkdir,
  readFile,
  readdir,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import {
  ContainerRepositoryCloneRunner,
  ContainerRepositoryGitRuntime,
  type RepositoryCloneContainer
} from '@keeco/execution-plane';
import type {
  RepositoryCloneRunner,
  RepositoryGitCommand
} from '@keeco/plugins/builtin/project-files';
import { mkDockerMountableDir } from './helpers/docker-mountable.js';

vi.mock('node:dns/promises', () => ({ lookup: async () => [{ address: '8.8.8.8' }] }));
const execute = promisify(execFile);
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function fixture(provider: 'github' | 'gitee' = 'github', empty = false) {
  const root = await realpath(mkDockerMountableDir('repository-clone-runtime'));
  roots.push(root);
  const source = join(root, 'source'),
    destination = join(root, 'destination');
  await mkdir(source);
  await mkdir(destination);
  const env = {
    PATH: process.env.PATH,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Clone fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Clone fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.invalid'
  };
  const git = (cwd: string, args: string[]) => execute('git', args, { cwd, env });
  await git(source, ['init', '-b', 'main']);
  let commit = '';
  if (!empty) {
    await mkdir(join(source, '目录'));
    await writeFile(join(source, '目录', 'code.ts'), 'export const answer = 42;\n');
    await writeFile(join(source, '.gitattributes'), '*.ts filter=unexpected\n');
    await symlink('../outside', join(source, 'link'));
    await git(source, ['add', '.']);
    await git(source, ['commit', '-qm', 'Initial']);
    commit = (await git(source, ['rev-parse', 'HEAD'])).stdout.trim();
  }
  await git(source, ['config', 'filter.unexpected.smudge', '!false']);
  await writeFile(join(root, 'outside'), 'must remain unchanged');
  const host = provider === 'github' ? 'github.com' : 'gitee.com';
  const input: Parameters<RepositoryCloneRunner['run']>[0] = {
    repository: {
      provider,
      externalId: '42',
      owner: 'owner',
      name: 'app',
      fullName: 'owner/app',
      description: '',
      private: true,
      archived: false,
      defaultBranch: 'main',
      updatedAt: null,
      webUrl: `https://${host}/owner/app`,
      cloneUrl: `https://${host}/owner/app.git`
    },
    destination,
    login: 'owner',
    token: 'isolated-container-clone-token',
    signal: new AbortController().signal,
    validate: vi.fn(async () => {}),
    progress: vi.fn()
  };
  const commands: { command: RepositoryGitCommand; network: string }[] = [];
  let control = '';
  const runtimeFactory = async (): Promise<RepositoryCloneContainer> => {
    const container = await ContainerRepositoryGitRuntime.create({
      temporaryRoot: destination,
      objectDirectory: destination,
      maximumTimeoutMs: 600_000
    });
    return {
      temporaryDirectory: async () => {
        control = await container.temporaryDirectory();
        await cp(source, join(control, 'fixture'), { recursive: true });
        return control;
      },
      run: async (command, network) => {
        commands.push({ command, network });
        return container.run(
          {
            ...command,
            args: [
              '-c',
              'protocol.file.allow=always',
              ...command.args.map((arg) =>
                arg === input.repository.cloneUrl && command.args.includes('clone')
                  ? join(control, 'fixture')
                  : arg
              )
            ]
          },
          network
        );
      }
    };
  };
  return {
    root,
    source,
    destination,
    git,
    commit,
    input,
    commands,
    runtimeFactory,
    control: () => control
  };
}

it.each(['github', 'gitee'] as const)(
  'clones %s in containers and publishes real files and Git history without checkout credentials',
  async (provider) => {
    const f = await fixture(provider);
    await new ContainerRepositoryCloneRunner({ runtime: f.runtimeFactory }).run(f.input);
    expect(await readFile(join(f.destination, '目录', 'code.ts'), 'utf8')).toContain('answer = 42');
    expect(await readlink(join(f.destination, 'link'))).toBe('../outside');
    expect(await readFile(join(f.root, 'outside'), 'utf8')).toBe('must remain unchanged');
    expect((await f.git(f.destination, ['rev-parse', 'HEAD'])).stdout.trim()).toBe(f.commit);
    const config = await readFile(join(f.destination, '.git', 'config'), 'utf8');
    expect(config).toContain(f.input.repository.cloneUrl);
    expect(config).not.toContain(f.input.token);
    expect(config).not.toContain('filter.unexpected');
    expect((await readdir(f.destination)).sort()).toEqual([
      '.git',
      '.gitattributes',
      'link',
      '目录'
    ]);
    const download = f.commands.find(({ command }) => command.args.includes('clone'))!;
    expect(download.network).toBe('bridge');
    expect(download.command.env.GIT_CONFIG_VALUE_0).toContain('Authorization: Basic');
    for (const { command, network } of f.commands) {
      expect(JSON.stringify(command.args)).not.toContain(f.input.token);
      if (!command.args.includes('clone')) {
        expect(network).toBe('none');
        expect(command.env.GIT_CONFIG_VALUE_0).toBeUndefined();
        expect(command.env.GIT_CONFIG_COUNT).toBeUndefined();
      }
    }
    expect(f.input.progress).toHaveBeenCalledWith('receiving', null);
    expect(f.input.progress).toHaveBeenCalledWith('checkout', null);
  },
  60_000
);

it('retains an empty repository with a valid unborn branch', async () => {
  const f = await fixture('github', true);
  await new ContainerRepositoryCloneRunner({ runtime: f.runtimeFactory }).run(f.input);
  expect(await readdir(f.destination)).toEqual(['.git']);
  expect((await f.git(f.destination, ['symbolic-ref', 'HEAD'])).stdout.trim()).toBe(
    'refs/heads/main'
  );
}, 60_000);

it('preserves downloaded objects on cancellation before checkout and never publishes partial files', async () => {
  const f = await fixture();
  const controller = new AbortController();
  const runtime = async () => {
    const delegate = await f.runtimeFactory();
    return {
      ...delegate,
      run: async (command: RepositoryGitCommand, network: 'bridge' | 'none') => {
        const result = await delegate.run(command, network);
        if (command.args.includes('clone')) controller.abort();
        return result;
      }
    };
  };
  await expect(
    new ContainerRepositoryCloneRunner({ runtime }).run({
      ...f.input,
      signal: controller.signal
    })
  ).rejects.toThrow('克隆已停止');
  expect((await f.git(join(f.control(), 'repository'), ['rev-parse', 'HEAD'])).stdout.trim()).toBe(
    f.commit
  );
  expect(f.commands.some(({ command }) => command.args.includes('checkout'))).toBe(false);
  expect(await readdir(f.destination)).toEqual([f.control().split('/').at(-1)]);
}, 60_000);

it('refuses a nonempty or symlink destination before creating a runtime', async () => {
  const f = await fixture();
  const runtime = vi.fn(f.runtimeFactory);
  const runner = new ContainerRepositoryCloneRunner({ runtime });
  await writeFile(join(f.destination, 'existing'), 'keep');
  await expect(runner.run(f.input)).rejects.toThrow('空文件夹');
  const linked = join(f.root, 'linked');
  await symlink(f.destination, linked);
  await expect(runner.run({ ...f.input, destination: linked })).rejects.toThrow('空文件夹');
  expect(runtime).not.toHaveBeenCalled();
  expect(await readFile(join(f.destination, 'existing'), 'utf8')).toBe('keep');
});

it('refuses publication when the target changes and preserves both versions', async () => {
  const f = await fixture();
  const runtime = async () => {
    const delegate = await f.runtimeFactory();
    return {
      ...delegate,
      run: async (command: RepositoryGitCommand, network: 'bridge' | 'none') => {
        const result = await delegate.run(command, network);
        if (command.args.includes('checkout'))
          await writeFile(join(f.destination, 'existing'), 'keep');
        return result;
      }
    };
  };
  await expect(new ContainerRepositoryCloneRunner({ runtime }).run(f.input)).rejects.toThrow(
    '其他内容'
  );
  expect(await readFile(join(f.destination, 'existing'), 'utf8')).toBe('keep');
  expect(await readFile(join(f.control(), 'repository', '目录', 'code.ts'), 'utf8')).toContain(
    'answer = 42'
  );
}, 60_000);

it('does not overwrite a file created during publication and retains the full staged repository', async () => {
  const f = await fixture();
  let raced = false;
  const validate = async () => {
    if (!raced && existsSync(join(f.destination, '.git'))) {
      raced = true;
      await writeFile(join(f.destination, '.gitattributes'), 'concurrent content');
    }
  };
  await expect(
    new ContainerRepositoryCloneRunner({ runtime: f.runtimeFactory }).run({
      ...f.input,
      validate
    })
  ).rejects.toThrow('其他内容');
  expect(raced).toBe(true);
  expect(await readFile(join(f.destination, '.gitattributes'), 'utf8')).toBe('concurrent content');
  expect(await readFile(join(f.control(), 'repository', '.gitattributes'), 'utf8')).toBe(
    '*.ts filter=unexpected\n'
  );
  expect((await f.git(join(f.control(), 'repository'), ['rev-parse', 'HEAD'])).stdout.trim()).toBe(
    f.commit
  );
}, 60_000);

it('keeps the download and reports an unavailable default branch', async () => {
  const f = await fixture();
  await f.git(f.source, ['symbolic-ref', 'HEAD', 'refs/heads/missing']);
  await expect(
    new ContainerRepositoryCloneRunner({ runtime: f.runtimeFactory }).run(f.input)
  ).rejects.toThrow('默认分支不可用');
  expect(await readdir(f.destination)).toEqual([f.control().split('/').at(-1)]);
  expect(
    (
      await f.git(join(f.control(), 'repository'), ['rev-parse', 'refs/remotes/origin/main'])
    ).stdout.trim()
  ).toBe(f.commit);
}, 60_000);
