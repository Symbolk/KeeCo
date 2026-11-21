import { fork, execFile, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, realpath, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import type {
  RepositoryCloneView,
  RepositoryCloneRecoveryReview,
  ProjectView
} from '@keeco/contracts';

const execute = promisify(execFile);
type Message = {
  type: string;
  stage?: string;
  message?: string;
  job?: RepositoryCloneView;
  clones?: RepositoryCloneView[];
  projects?: ProjectView[];
  receipts?: { id: string; confirmed: number }[];
  integrity?: string;
  recovery?: RepositoryCloneRecoveryReview;
  result?: { clone: RepositoryCloneView; projectReady: boolean } | null;
  repeated?: { clone: RepositoryCloneView } | null;
};
function childHost(root: string, key: string, phase: string) {
  const child = fork(resolve('tests/fixtures/repository-clone-host.mjs'), [], {
    execArgv: [],
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    env: { ...process.env, NODE_OPTIONS: '' }
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => {
    stderr = (stderr + String(chunk)).slice(-6000);
  });
  const messages: Message[] = [];
  const subscribers = new Set<() => void>();
  let ended = false;
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((done) => {
    child.once('exit', (code, signal) => {
      ended = true;
      subscribers.forEach((notify) => notify());
      done({ code, signal });
    });
  });
  child.on('message', (value) => {
    messages.push(value as Message);
    subscribers.forEach((notify) => notify());
  });
  const wait = (type: string) =>
    new Promise<Message>((done, reject) => {
      const timeout = setTimeout(
        () => finish(new Error(`Child timed out waiting for ${type}: ${stderr}`)),
        // Readiness includes the full host migration and shipped plugin preparation.
        type === 'ready' ? 60_000 : 25_000
      );
      const finish = (error?: Error, value?: Message) => {
        clearTimeout(timeout);
        subscribers.delete(check);
        if (error) reject(error);
        else done(value!);
      };
      const check = () => {
        const failure = messages.find((message) => message.type === 'failed');
        const index = messages.findIndex((message) => message.type === type);
        if (failure) finish(new Error(failure.message));
        else if (index >= 0) finish(undefined, messages.splice(index, 1)[0]);
        else if (ended) finish(new Error(`Child exited waiting for ${type}: ${stderr}`));
      };
      subscribers.add(check);
      check();
    });
  child.send({ type: 'initialize', root, key, phase });
  return { child, exit, wait, messages };
}
async function kill(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = new Promise<void>((done) => child.once('exit', () => done()));
  child.kill('SIGKILL');
  await exit;
}

it.each(['unconfirmed', 'downloaded', 'published'] as const)(
  'recovers authoritative native clone state after SIGKILL at %s',
  async (phase) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-clone-process-')));
    const key = randomBytes(32).toString('hex');
    const children: ChildProcess[] = [];
    try {
      const source = join(root, 'source');
      await mkdir(source);
      await mkdir(join(root, 'clones'));
      await execute('git', ['init', '-b', 'main'], { cwd: source });
      await writeFile(join(source, 'main.ts'), 'export const original = true;\n');
      await execute('git', ['add', '--', 'main.ts'], { cwd: source });
      await execute(
        'git',
        [
          '-c',
          'user.name=Fixture',
          '-c',
          'user.email=fixture@example.invalid',
          'commit',
          '-qm',
          'initial'
        ],
        { cwd: source }
      );
      const first = childHost(root, key, phase);
      children.push(first.child);
      await first.wait('ready');
      first.child.send({ type: 'start' });
      const job = (await first.wait('started')).job!;
      expect((await first.wait('boundary')).stage).toBe(phase);
      expect(first.messages.filter((message) => message.type === 'download-started')).toHaveLength(
        1
      );
      await kill(first.child);
      expect((await first.exit).signal).toBe('SIGKILL');
      const file = join(root, 'clones', 'retained', 'main.ts');
      expect(await readFile(file, 'utf8')).toBe('export const original = true;\n');
      await writeFile(file, 'export const retainedUserEdit = true;\n');

      const second = childHost(root, key, 'resume');
      children.push(second.child);
      await second.wait('ready');
      second.child.send({ type: 'inspect' });
      const initial = await second.wait('inspected');
      expect(initial.integrity).toBe('ok');
      expect(initial.clones).toHaveLength(1);
      expect(initial.clones![0]!.id).toBe(job.id);
      expect(initial.clones![0]!.status).toBe(phase === 'published' ? 'completed' : 'interrupted');
      expect(initial.projects).toHaveLength(phase === 'published' ? 1 : 0);
      expect(initial.receipts).toEqual([
        { id: job.id, confirmed: phase === 'unconfirmed' ? 0 : 1 }
      ]);
      second.child.send({ type: 'recover', id: job.id });
      const recovery = await second.wait('recovered');
      if (phase === 'downloaded') {
        expect(recovery.recovery).toMatchObject({
          destinationKind: 'local-folder',
          unavailableReason: null
        });
        expect(recovery.result?.projectReady).toBe(true);
        expect(recovery.repeated?.clone.projectId).toBe(recovery.result?.clone.projectId);
      } else {
        expect(recovery.recovery?.revision).toBeNull();
        expect(recovery.result).toBeNull();
      }
      second.child.send({ type: 'inspect' });
      const final = await second.wait('inspected');
      expect(final.integrity).toBe('ok');
      expect(final.projects).toHaveLength(phase === 'unconfirmed' ? 0 : 1);
      if (phase !== 'unconfirmed') {
        expect(final.clones![0]!.projectId).toBe(final.projects![0]!.id);
        expect(final.projects![0]!.repository).toMatchObject({
          provider: 'github',
          owner: 'fixture',
          repo: 'source'
        });
      }
      if (phase === 'published')
        expect(final.clones![0]!.projectId).toBe(initial.clones![0]!.projectId);
      expect(await readFile(file, 'utf8')).toBe('export const retainedUserEdit = true;\n');
      expect(second.messages.some((message) => message.type === 'download-started')).toBe(false);
      second.child.send({ type: 'close' });
      const { code } = await second.exit;
      expect(code, second.messages.find((message) => message.type === 'failed')?.message).toBe(0);
    } finally {
      await Promise.all(children.map(kill));
      await rm(root, { recursive: true, force: true });
    }
  },
  // Each crash boundary boots two independent native hosts, including recovery.
  120_000
);
