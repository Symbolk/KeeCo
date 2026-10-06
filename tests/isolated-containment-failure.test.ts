import type { ChildProcess } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock('node:child_process');
  vi.resetModules();
});
it('failed ps inspection forces SIGKILL and cannot certify release', async () => {
  vi.doMock('node:child_process', () => ({
    spawn: vi.fn(),
    execFile: (...args: unknown[]) =>
      (args.at(-1) as (error: Error) => void)(new Error('ps unavailable'))
  }));
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true);
  const { terminateProcessGroup } =
    await import('../packages/agent-runtime/src/execution/process-lifecycle.js');
  const child = {
    pid: 9_999_999,
    exitCode: 0,
    signalCode: null,
    stdin: null,
    stdout: null,
    stderr: null,
    stdio: [],
    kill: vi.fn()
  } as unknown as ChildProcess;
  const result = await terminateProcessGroup(child, { graceMs: 0, confirmMs: 0 });
  expect(result).toMatchObject({ released: false, reason: 'process_table_unavailable' });
  expect(kill).toHaveBeenCalledWith(-9_999_999, 'SIGKILL');
});
