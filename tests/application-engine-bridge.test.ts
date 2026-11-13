import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { newEntityId } from '@keeco/ids';
import type { InvocationContext } from '@keeco/agent-protocol';
import { ApplicationEngineBridge } from '../apps/api/src/application-engine-bridge.js';

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-engine-test-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const entry = join(root, 'adapter.mjs');
  await writeFile(
    entry,
    `export async function createApplicationEngine() { return { async call(input) {
    await input.assertCurrent();
    return { page: input.page, tool: input.toolName, args: input.arguments };
  }, async dispose() { const {writeFile} = await import('node:fs/promises'); await writeFile(new URL('./disposed', import.meta.url), 'closed'); } }; }`
  );
  const sha256 = createHash('sha256')
    .update(await readFile(entry))
    .digest('hex');
  let allowed = true,
    resourceAllowed = true,
    calls = 0;
  const bridge = new ApplicationEngineBridge({
    registrations: new Map([['compiled-app', { entry, sha256, configuration: {} }]]),
    evidenceDirectory: join(root, 'evidence'),
    withBrowser: async (_input, task) => {
      calls++;
      const check = async () => {
        if (!resourceAllowed) throw Error('resource revoked');
      };
      await check();
      return task({ existingTab: true }, check);
    }
  });
  cleanups.push(() => bridge.close());
  const controller = new AbortController();
  const input = {
    executableId: 'compiled-app',
    installationId: newEntityId(),
    invocation: { callId: newEntityId() } as InvocationContext,
    toolName: 'get_projects',
    arguments: { resourceId: newEntityId(), input: { workspace: 'test' } },
    signal: controller.signal,
    assertCurrent: async () => {
      if (!allowed) throw Error('invocation revoked');
    }
  };
  return {
    bridge,
    input,
    entry,
    controller,
    disposed: () => readFile(join(root, 'disposed'), 'utf8'),
    revoke: () => {
      allowed = false;
    },
    revokeResource: () => {
      resourceAllowed = false;
    },
    calls: () => calls
  };
}
function invoke(metadata: { 'keeco/app-engine': { socket: string; token: string } }, extra = {}) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const socket = createConnection(metadata['keeco/app-engine'].socket);
    let body = '';
    socket.once('connect', () =>
      socket.end(JSON.stringify({ token: metadata['keeco/app-engine'].token, ...extra }) + '\n')
    );
    socket.on('data', (bytes) => {
      body += bytes;
    });
    socket.once('error', reject);
    socket.once('end', () => {
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(error);
      }
    });
  });
}
describe('application-owned engine host bridge', () => {
  it('releases loaded adapter resources when the host closes', async () => {
    const unit = await fixture();
    const grant = await unit.bridge.open(unit.input);
    expect(grant).not.toBeNull();
    await unit.bridge.close();
    expect(await unit.disposed()).toBe('closed');
  });

  it('borrows the host-selected tab and preserves original tool arguments; one use only', async () => {
    const f = await fixture();
    const grant = await f.bridge.open(f.input);
    expect(grant).not.toBeNull();
    const result = await invoke(grant!.metadata);
    expect(result.value).toEqual({
      page: { existingTab: true },
      tool: f.input.toolName,
      args: f.input.arguments
    });
    expect((await invoke(grant!.metadata)).error).toBeDefined();
    expect(f.calls()).toBe(1);
    grant!.close();
  });
  it('does not accept replacement business arguments from an MCP process', async () => {
    const f = await fixture();
    const grant = await f.bridge.open(f.input);
    expect(
      (await invoke(grant!.metadata, { arguments: { input: 'replacement' } })).error
    ).toBeDefined();
    expect(f.calls()).toBe(0);
    grant!.close();
  });
  it('refuses a revoked original invocation before accessing the resource', async () => {
    const f = await fixture();
    const grant = await f.bridge.open(f.input);
    f.revoke();
    expect((await invoke(grant!.metadata)).error).toBeDefined();
    expect(f.calls()).toBe(0);
    grant!.close();
  });
  it('refuses resource withdrawal and cancellation', async () => {
    const f = await fixture();
    const grant = await f.bridge.open(f.input);
    f.revokeResource();
    expect((await invoke(grant!.metadata)).error).toBeDefined();
    grant!.close();
    const g = await fixture();
    const canceled = await g.bridge.open(g.input);
    g.controller.abort();
    expect((await invoke(canceled!.metadata)).error).toBeDefined();
    expect(g.calls()).toBe(0);
  });
  it('rejects changed adapter code and ignores unregistered executables', async () => {
    const f = await fixture();
    expect(await f.bridge.open({ ...f.input, executableId: 'unknown' })).toBeNull();
    await writeFile(f.entry, 'throw Error("must not execute");');
    await expect(f.bridge.open(f.input)).rejects.toThrow('app_engine_adapter_changed');
  });
});
