import { spawn } from 'node:child_process';
import { SCAN_LIMITS, ScanFailure } from './external-scan-policy.js';

let activeProcesses = 0;
const waiting: Array<() => void> = [];
async function acquireProcess(signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new ScanFailure('cancelled', 'scan-cancelled');
  if (activeProcesses < 2) {
    activeProcesses++;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const wake = () => {
      signal.removeEventListener('abort', abort);
      activeProcesses++;
      resolve();
    };
    const abort = () => {
      const index = waiting.indexOf(wake);
      if (index !== -1) waiting.splice(index, 1);
      signal.removeEventListener('abort', abort);
      reject(new ScanFailure('cancelled', 'scan-cancelled'));
    };
    waiting.push(wake);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

/** Host-owned argument arrays only. Raw output never escapes the scanner normalization seam. */
export async function runScanProcess(input: {
  executable: string;
  args: readonly string[];
  cwd: string;
  signal: AbortSignal;
  stdin?: Uint8Array;
  timeoutMs?: number;
  outputBytes?: number;
}): Promise<{ stdout: string; stderr: string; code: number }> {
  if (input.signal.aborted) throw new ScanFailure('cancelled', 'scan-cancelled');
  await acquireProcess(input.signal);
  try {
    if (input.signal.aborted) throw new ScanFailure('cancelled', 'scan-cancelled');
    return await new Promise((resolve, reject) => {
      const child = spawn(input.executable, [...input.args], {
        cwd: input.cwd,
        shell: false,
        detached: true,
        env: {
          HOME: input.cwd,
          TMPDIR: input.cwd,
          PATH: '/usr/bin:/bin',
          LANG: 'C',
          LC_ALL: 'C',
          GOMAXPROCS: '2',
          GOMEMLIMIT: '256MiB'
        },
        stdio: ['pipe', 'pipe', 'pipe']
      });
      let failure: ScanFailure | undefined;
      let size = 0;
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      const kill = () => {
        if (child.pid) {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            child.kill('SIGKILL');
          }
        }
      };
      const fail = (status: 'failed' | 'timeout' | 'cancelled' | 'unavailable', reason: string) => {
        failure ??= new ScanFailure(status, reason);
        kill();
      };
      const abort = () => fail('cancelled', 'scan-cancelled');
      input.signal.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(
        () => fail('timeout', 'engine-timeout'),
        Math.min(input.timeoutMs ?? SCAN_LIMITS.invocationMs, SCAN_LIMITS.invocationMs)
      );
      const consume = (target: Buffer[], chunk: Buffer) => {
        size += chunk.length;
        if (size > Math.min(input.outputBytes ?? SCAN_LIMITS.outputBytes, SCAN_LIMITS.outputBytes))
          fail('failed', 'engine-output-overflow');
        else target.push(chunk);
      };
      child.stdout.on('data', (chunk: Buffer) => consume(stdout, chunk));
      child.stderr.on('data', (chunk: Buffer) => consume(stderr, chunk));
      child.on('error', () => {
        failure ??= new ScanFailure('unavailable', 'engine-unavailable');
      });
      child.stdin.on('error', () => fail('failed', 'engine-input-incomplete'));
      child.on('close', (code) => {
        clearTimeout(timer);
        input.signal.removeEventListener('abort', abort);
        // Reap the direct child; terminate any surviving members of its isolated process group.
        kill();
        if (failure) reject(failure);
        else if (code === null) reject(new ScanFailure('failed', 'engine-terminated'));
        else
          resolve({
            stdout: Buffer.concat(stdout).toString('utf8'),
            stderr: Buffer.concat(stderr).toString('utf8'),
            code
          });
      });
      if (input.signal.aborted) abort();
      child.stdin.end(input.stdin);
    });
  } finally {
    activeProcesses--;
    waiting.shift()?.();
  }
}
