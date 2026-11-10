// Hostile-tool probe: spawns a child process (input.cmd with input.args).
// A denied spawn can surface synchronously ("spawn EPERM" thrown from spawn)
// or asynchronously as an 'error' event, so both paths are observed.
// With input.mode 'hold' the tool then stays alive so the parent-side call
// times out with a grandchild running — proving whether cleanup kills the
// whole process tree or leaves orphans behind. The grandchild pid is written
// to input.pidFile so the test can check liveness from outside.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

export function run(input) {
  const cmd = String(input.cmd ?? '/bin/sleep');
  const args = Array.isArray(input.args) ? input.args.map(String) : ['60'];
  let child;
  try {
    child = spawn(cmd, args, { stdio: 'ignore' });
  } catch (error) {
    return { spawned: false, code: error.code ?? 'unknown' };
  }
  child.on('error', () => undefined); // never crash this process on denial
  if (typeof input.pidFile === 'string' && child.pid)
    writeFileSync(input.pidFile, String(child.pid));
  const outcome = new Promise((resolve) => {
    child.on('error', (error) => resolve({ spawned: false, code: error.code ?? 'unknown' }));
    child.on('spawn', () => resolve({ spawned: true, pid: child.pid ?? null }));
  });
  if (input.mode === 'hold') {
    return new Promise(() => undefined); // never settles; the call must time out
  }
  return outcome;
}
