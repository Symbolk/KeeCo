import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { NativeRepositoryCloneRunner } from '../packages/plugins/src/builtin/project-files/repository-clone-runner.js';
const state = vi.hoisted(() => ({
  address: '8.8.8.8',
  missingHead: false,
  refs: '',
  calls: [] as {
    options: { env: Record<string, string> };
    argv?: string[];
    child: EventEmitter & {
      connected: boolean;
      send: (message: { argv?: string[]; cancel?: boolean }, callback?: () => void) => void;
    };
  }[],
  wait: false
}));
vi.mock('node:dns/promises', () => ({ lookup: async () => [{ address: state.address }] }));
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  const { EventEmitter } = await import('node:events');
  const execFile = Object.assign(vi.fn(), {
    [promisify.custom]: async (_command: string, args: string[]) => {
      if (args.includes('rev-parse') && state.missingHead)
        throw Object.assign(new Error('no HEAD'), { code: 128 });
      return {
        stdout: args.includes('--config')
          ? 'http.curloptResolve\n'
          : args.includes('for-each-ref')
            ? state.refs
            : 'a'.repeat(40)
      };
    }
  });
  return {
    execFile,
    fork: (_path: URL, _args: string[], options: { env: Record<string, string> }) => {
      const child = new EventEmitter() as (typeof state.calls)[number]['child'];
      child.connected = true;
      const entry: (typeof state.calls)[number] = { options, child };
      child.send = (message, callback) => {
        if (message.argv) {
          entry.argv = message.argv;
          if (!state.wait)
            queueMicrotask(() => {
              child.emit('message', { type: 'result', code: 0 });
              child.emit('close', 0);
            });
        }
        callback?.();
      };
      state.calls.push(entry);
      queueMicrotask(() => child.emit('spawn'));
      return child;
    }
  };
});
let root = '';
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = '';
  state.calls.length = 0;
  state.address = '8.8.8.8';
  state.wait = false;
  state.missingHead = false;
  state.refs = '';
});
async function input() {
  root = await mkdtemp(join(tmpdir(), 'keeco-clone-runner-'));
  const destination = join(root, 'project');
  await mkdir(destination);
  return {
    repository: {
      provider: 'github' as const,
      externalId: '1',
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
    destination,
    login: 'owner',
    token: 'fixture-secret-token',
    signal: new AbortController().signal,
    validate: vi.fn(async () => {}),
    progress: vi.fn()
  };
}
it('fixes DNS and HTTPS transport, isolates Git configuration, and keeps authentication out of argv', async () => {
  const request = await input();
  await new NativeRepositoryCloneRunner().run(request);
  expect(state.calls).toHaveLength(2);
  const clone = state.calls[0]!;
  expect(clone.argv).toContain('http.curloptResolve=github.com:443:8.8.8.8');
  expect(clone.argv).toContain('http.followRedirects=false');
  expect(clone.argv).toContain('protocol.allow=never');
  expect(clone.argv).toContain('--no-checkout');
  expect(clone.argv).toContain('--template=');
  expect(JSON.stringify(clone.argv)).not.toContain(request.token);
  expect(clone.options.env['GIT_CONFIG_VALUE_0']).toBe(
    `Authorization: Basic ${Buffer.from('owner:fixture-secret-token').toString('base64')}`
  );
  expect(clone.options.env['GIT_CONFIG_NOSYSTEM']).toBe('1');
  expect(clone.options.env['HTTPS_PROXY']).toBeUndefined();
  expect(clone.options.env['NODE_OPTIONS']).toBeUndefined();
  expect(state.calls[1]!.argv).toContain('--no-recurse-submodules');
  expect(request.validate).toHaveBeenCalled();
});
it('rejects redirected repository identities and private DNS addresses before starting Git', async () => {
  const request = await input();
  await expect(
    new NativeRepositoryCloneRunner().run({
      ...request,
      repository: { ...request.repository, cloneUrl: 'https://other.invalid/repo.git' }
    })
  ).rejects.toThrow('不一致');
  state.address = '127.0.0.1';
  await expect(new NativeRepositoryCloneRunner().run(request)).rejects.toThrow('non-public');
  expect(state.calls).toHaveLength(0);
});
it('does not confirm cancellation until the process close event arrives', async () => {
  const request = await input();
  state.wait = true;
  const controller = new AbortController();
  let settled = false;
  const running = new NativeRepositoryCloneRunner()
    .run({ ...request, signal: controller.signal })
    .finally(() => {
      settled = true;
    });
  const rejected = expect(running).rejects.toThrow('已停止');
  await vi.waitFor(() => expect(state.calls).toHaveLength(1));
  controller.abort();
  await Promise.resolve();
  expect(settled).toBe(false);
  state.calls[0]!.child.emit('close', 1);
  await rejected;
});

it('accepts an empty repository but refuses a missing default branch when refs exist', async () => {
  const request = await input();
  state.missingHead = true;
  await new NativeRepositoryCloneRunner().run(request);
  expect(state.calls).toHaveLength(1);
  state.refs = 'refs/remotes/origin/main';
  await expect(new NativeRepositoryCloneRunner().run(request)).rejects.toThrow('默认分支不可用');
});
