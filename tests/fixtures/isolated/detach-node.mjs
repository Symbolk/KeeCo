// Hostile-tool probe: detached Node descendant. OS isolation must deny this.
import { spawn } from 'node:child_process';

export function run() {
  return new Promise((resolve) => {
    try {
      const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'], {
        detached: true,
        stdio: 'ignore',
        env: {}
      });
      child.on('error', (error) => resolve({ spawned: false, code: error.code ?? 'unknown' }));
      child.on('spawn', () => resolve({ spawned: true, pid: child.pid ?? 0 }));
    } catch (error) {
      resolve({ spawned: false, code: error.code ?? 'unknown' });
    }
  });
}
