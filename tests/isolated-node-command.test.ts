import { beforeEach, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runIsolatedNodeCommand } from '../packages/agent-runtime/src/execution/isolated-node-command.js';

const execute = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async (original) => {
  const childProcess = await original<typeof import('node:child_process')>();
  const { promisify } = await import('node:util');
  return { ...childProcess, execFile: Object.assign(vi.fn(), { [promisify.custom]: execute }) };
});
vi.mock('../packages/agent-runtime/src/execution/sandbox-policy.js', async (original) => ({
  ...(await original<typeof import('../packages/agent-runtime/src/execution/sandbox-policy.js')>()),
  seatbeltAvailable: () => false
}));

const task = join(tmpdir(), 'weave task');
const input = join(tmpdir(), 'weave,input');
const state = join(tmpdir(), 'weave state');
const options = {
  directory: task,
  inputDirectory: input,
  stateDirectory: state,
  args: [
    join(task, 'scripts', 'run.ts'),
    'run',
    '--state-dir',
    state,
    '--input',
    join(input, 'input.json')
  ]
};

beforeEach(() => {
  execute.mockReset().mockResolvedValue({ stdout: '', stderr: '' });
});

it('mounts only the requested inputs and writable state for an offline Node command', async () => {
  await runIsolatedNodeCommand(options);
  const [create, start, cleanup] = execute.mock.calls;
  expect(create?.[0]).toBe('docker');
  const args = create![1] as string[];
  expect(args).toEqual(
    expect.arrayContaining([
      '--pull=never',
      '--network=none',
      '--read-only',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      'type=bind,"source=' + task + '",target=/task,readonly',
      'type=bind,"source=' + input + '",target=/input,readonly',
      'type=bind,"source=' + state + '",target=/state'
    ])
  );
  expect(args.slice(-7)).toEqual([
    'node',
    '/task/scripts/run.ts',
    'run',
    '--state-dir',
    '/state',
    '--input',
    '/input/input.json'
  ]);
  const owner = args[args.indexOf('--name') + 1];
  expect(start?.[1]).toEqual([...args.slice(0, 2), 'start', '--attach', owner]);
  expect(cleanup?.[1]).toEqual([...args.slice(0, 2), 'rm', '-f', owner]);
});

it('cleans up a failed command and rejects browser access on an offline host', async () => {
  execute
    .mockResolvedValueOnce({ stdout: '', stderr: '' })
    .mockRejectedValueOnce(new Error('failed script'));
  await expect(runIsolatedNodeCommand(options)).rejects.toThrow('failed script');
  expect(execute.mock.calls.at(-1)?.[1]).toContain('rm');
  execute.mockClear();
  await expect(runIsolatedNodeCommand({ ...options, loopbackPort: 12345 })).rejects.toThrow(
    '仅支持离线执行'
  );
  expect(execute).not.toHaveBeenCalled();
});
