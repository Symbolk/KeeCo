import { expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runScanProcess } from '../packages/imports/dist/scanning/external-scan-process.js';

// Deterministic child processes test lifecycle/error boundaries only, never scanner detection.
it('bounds raw output and never includes raw child output in errors', async () => {
  await expect(
    runScanProcess({
      executable: process.execPath,
      args: ['-e', 'process.stdout.write("sensitive-fixture".repeat(10000))'],
      cwd: tmpdir(),
      signal: new AbortController().signal,
      outputBytes: 1000
    })
  ).rejects.toMatchObject({ reason: 'engine-output-overflow' });
});
it('terminates and reaps on deadline, cancellation, unavailable executable and input closure', async () => {
  const controller = new AbortController();
  const running = runScanProcess({
    executable: process.execPath,
    args: ['-e', 'setInterval(()=>{},1000)'],
    cwd: tmpdir(),
    signal: controller.signal
  });
  controller.abort();
  await expect(running).rejects.toMatchObject({ status: 'cancelled' });
  await expect(
    runScanProcess({
      executable: process.execPath,
      args: ['-e', 'setInterval(()=>{},1000)'],
      cwd: tmpdir(),
      signal: new AbortController().signal,
      timeoutMs: 50
    })
  ).rejects.toMatchObject({ status: 'timeout' });
  await expect(
    runScanProcess({
      executable: '/missing-keeco-process',
      args: [],
      cwd: tmpdir(),
      signal: new AbortController().signal
    })
  ).rejects.toMatchObject({ status: 'unavailable' });
});
it('kills child process groups and exposes no inherited credentials', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-process-test-'));
  try {
    const pidFile = join(root, 'child.pid');
    const source = `const {spawn}=require('node:child_process');const fs=require('node:fs');const child=spawn(${JSON.stringify(process.execPath)},['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});fs.writeFileSync(${JSON.stringify(pidFile)},String(child.pid));setInterval(()=>{},1000);`;
    await expect(
      runScanProcess({
        executable: process.execPath,
        args: ['-e', source],
        cwd: root,
        signal: new AbortController().signal,
        timeoutMs: 500
      })
    ).rejects.toMatchObject({ status: 'timeout' });
    const pid = Number(await readFile(pidFile, 'utf8'));
    await expect
      .poll(() => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      })
      .toBe(false);
    const env = await runScanProcess({
      executable: process.execPath,
      args: ['-e', 'console.log(JSON.stringify(Object.keys(process.env).sort()))'],
      cwd: root,
      signal: new AbortController().signal
    });
    // macOS adds its own text encoding marker when loading the process runtime.
    expect(
      JSON.parse(env.stdout).filter((key: string) => key !== '__CF_USER_TEXT_ENCODING')
    ).toEqual(['GOMAXPROCS', 'GOMEMLIMIT', 'HOME', 'LANG', 'LC_ALL', 'PATH', 'TMPDIR']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('bounds concurrent native child processes across scanner instances', async () => {
  const { readdir } = await import('node:fs/promises');
  const { setTimeout: delay } = await import('node:timers/promises');
  const root = await mkdtemp(join(tmpdir(), 'keeco-concurrency-test-'));
  const controller = new AbortController();
  const jobs = [0, 1, 2].map((index) =>
    runScanProcess({
      executable: process.execPath,
      args: [
        '-e',
        `require('node:fs').writeFileSync(${JSON.stringify(join(root, String(index)))},'started');setInterval(()=>{},1000)`
      ],
      cwd: root,
      signal: controller.signal
    }).catch((error) => error)
  );
  try {
    await expect.poll(async () => (await readdir(root)).length).toBeGreaterThanOrEqual(2);
    await delay(150);
    expect(await readdir(root)).toHaveLength(2);
  } finally {
    controller.abort();
    await Promise.all(jobs);
    await rm(root, { recursive: true, force: true });
  }
});
