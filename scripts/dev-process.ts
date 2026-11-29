import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { createServer } from 'node:net';

// Give each service its own POSIX process group, including npm's shell and
// grandchildren. Killing only npm leaves Vite and documentation workers alive.
export function spawnDevelopmentProcess(
  command: string,
  args: string[],
  options: SpawnOptions
): ChildProcess {
  return spawn(command, args, { ...options, detached: process.platform !== 'win32' });
}

export function killDevelopmentProcess(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

// Retain the process group until escalation, even when its leader exits first.
export function stopDevelopmentProcess(child: ChildProcess, graceMs = 10_000): void {
  killDevelopmentProcess(child, 'SIGTERM');
  setTimeout(() => killDevelopmentProcess(child, 'SIGKILL'), graceMs);
}

export async function assertDevelopmentPortAvailable(address: string): Promise<void> {
  const url = new URL(address);
  const port = Number(url.port || 80);
  const hostname = url.hostname.replace(/^\[(.*)\]$/, '$1');
  await new Promise<void>((resolve, reject) => {
    const server = createServer();
    server.once('error', (error) => {
      reject(
        new Error(
          `[dev] Cannot listen on ${url.hostname}:${port} (${(error as NodeJS.ErrnoException).code}). Stop the existing KeeCo development instance or the process using this port, then retry.`
        )
      );
    });
    server.listen(port, hostname, () => server.close(() => resolve()));
  });
}
