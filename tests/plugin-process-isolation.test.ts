import { it, expect } from 'vitest';
import { startPluginHost } from '../apps/api/src/process-supervisor.js';
import type { AddressInfo } from 'node:net';

it.each([false, true])(
  'preserves a Windows plugin child IPC shutdown receipt (failure=%s)',
  async (failure) => {
    const host = await startPluginHost({
      entry: new URL('./fixtures/plugin-host-child.mjs', import.meta.url),
      args: failure ? ['--fail-shutdown'] : [],
      host: '127.0.0.1',
      port: 0,
      platform: 'win32'
    });
    try {
      const url = `http://127.0.0.1:${(host.server.address() as AddressInfo).port}`;
      await expect.poll(async () => (await fetch(url)).ok).toBe(true);
      const pid = host.childPid!;
      if (failure) await expect(host.close()).rejects.toThrow('plugin_host_shutdown_failed');
      else await host.close();
      expect(() => process.kill(pid, 0)).toThrow();
    } finally {
      await host.close().catch(() => undefined);
    }
  }
);

it('kills a CPU-stalled plugin host, keeps admission alive, and replaces only after exit', async () => {
  const host = await startPluginHost({
    entry: new URL('./fixtures/plugin-host-child.mjs', import.meta.url),
    args: [],
    host: '127.0.0.1',
    port: 0,
    heartbeatMs: 500,
    startupMs: 5000,
    heapMb: 64
  });
  try {
    const url = `http://127.0.0.1:${(host.server.address() as AddressInfo).port}`;
    const read = async () => {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      return response.ok ? ((await response.json()) as { pid: number; peer: string }) : undefined;
    };
    let initial: Awaited<ReturnType<typeof read>>;
    await expect
      .poll(async () => {
        initial = await read();
        return initial?.pid;
      })
      .toBeTruthy();
    expect(initial!.pid).not.toBe(process.pid);
    expect(initial!.peer).toMatch(/127\.0\.0\.1/);
    const blocked = fetch(url + '/block', { signal: AbortSignal.timeout(4000) }).catch(
      () => undefined
    );
    let ticks = 0;
    const timer = setInterval(() => ticks++, 20);
    await expect
      .poll(
        async () => {
          try {
            const current = await read();
            return current?.pid !== initial!.pid && current?.pid;
          } catch {
            return false;
          }
        },
        { timeout: 5000 }
      )
      .toBeTruthy();
    clearInterval(timer);
    await blocked;
    expect(ticks).toBeGreaterThan(10);
    expect(() => process.kill(initial!.pid, 0)).toThrow();
  } finally {
    await host.close();
  }
});
