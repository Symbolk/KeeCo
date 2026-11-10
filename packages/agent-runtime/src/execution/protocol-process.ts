import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { spawnOwned, terminateProcessGroup } from './process-lifecycle.js';
import type { CleanupResult } from './process-lifecycle.js';

/** Lifecycle ownership for a trusted host's explicitly configured external
 * protocol executable. This is not an OS sandbox or a trust classification. */
export function spawnProtocolProcess(input: {
  command: string;
  args: readonly string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}): {
  child: ChildProcessWithoutNullStreams;
  close(): Promise<CleanupResult>;
} {
  if (process.platform === 'win32')
    throw new Error('protocol_process_cleanup_unavailable_on_windows');
  const child = spawnOwned([input.command, ...input.args], {
    cwd: input.cwd,
    env: input.env,
    shell: false,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  }) as ChildProcessWithoutNullStreams;
  let closing: Promise<CleanupResult> | null = null;
  return {
    child,
    close() {
      return (closing ??= (async () => {
        child.stdin.end();
        // Give the official server an opportunity to flush its own state.
        await new Promise<void>((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null) {
            resolve();
            return;
          }
          const done = () => {
            clearTimeout(timer);
            child.off('exit', done);
            resolve();
          };
          const timer = setTimeout(done, 200);
          child.once('exit', done);
        });
        return terminateProcessGroup(child, { graceMs: 300, confirmMs: 2000 });
      })());
    }
  };
}
