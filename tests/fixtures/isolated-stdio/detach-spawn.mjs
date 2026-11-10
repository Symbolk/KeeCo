// First-party fixture: try to launch a detached Node sleeper. Under the
// no-fork Seatbelt profile this must fail; a success is a containment leak.
import { spawn } from 'node:child_process';

try {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'], {
    detached: true,
    stdio: 'ignore',
    env: {}
  });
  child.on('error', (error) => {
    process.stdout.write(`denied:${error.code ?? 'error'}\n`);
    process.exit(0);
  });
  child.on('spawn', () => {
    process.stdout.write(`spawned:${child.pid ?? 0}\n`);
    child.unref();
    process.exit(0);
  });
} catch (error) {
  process.stdout.write(`denied:${error.code ?? 'error'}\n`);
  process.exit(0);
}
