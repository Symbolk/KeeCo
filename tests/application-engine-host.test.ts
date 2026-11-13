import { it, expect } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InvocationContext } from '@keeco/agent-protocol';
import { newEntityId } from '@keeco/ids';
import { ApplicationEngineBridge } from '../apps/api/src/application-engine-bridge.js';

it('borrows only host ports for a captured call, with no browser or caller-supplied identity', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-host-bridge-'));
  const entry = join(root, 'adapter.mjs');
  const source = `export const createApplicationEngine = () => ({ call: async input => {
    await input.assertCurrent();
    return input.host.call('inspect', { callId: input.invocationId, args: input.arguments });
  }});`;
  await writeFile(entry, source);
  const invocationId = newEntityId();
  let allowed = true,
    uses = 0;
  const bridge = new ApplicationEngineBridge({
    registrations: new Map([
      [
        'knowledge',
        {
          entry,
          sha256: createHash('sha256').update(source).digest('hex'),
          configuration: {},
          resources: 'host',
          timeoutMs: 60000
        }
      ]
    ]),
    evidenceDirectory: root,
    withBrowser: async () => {
      throw Error('must not acquire a browser');
    },
    withHost: async (input, registration, task) => {
      expect(input.invocation.callId).toBe(invocationId);
      expect(registration.resources).toBe('host');
      return task({
        call: async (_operation, args) => {
          uses++;
          await input.assertCurrent();
          return args;
        }
      });
    }
  });
  const input = {
    executableId: 'knowledge',
    installationId: newEntityId(),
    invocation: { callId: invocationId } as InvocationContext,
    toolName: 'knowledge.brief',
    arguments: { request: 'original' },
    signal: new AbortController().signal,
    assertCurrent: async () => {
      if (!allowed) throw Error('revoked');
    }
  };
  const invoke = (grant: NonNullable<Awaited<ReturnType<typeof bridge.open>>>) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const connection = grant.metadata['keeco/app-engine'];
      const socket = createConnection(connection.socket);
      let body = '';
      socket.on('connect', () => socket.end(JSON.stringify({ token: connection.token }) + '\n'));
      socket.on('data', (data) => {
        body += data;
      });
      socket.on('error', reject);
      socket.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    });
  try {
    const grant = (await bridge.open(input))!;
    expect(await invoke(grant)).toEqual({
      value: { callId: invocationId, args: { request: 'original' } }
    });
    expect((await invoke(grant)).error).toBeDefined();
    grant.close();
    const revoked = (await bridge.open(input))!;
    allowed = false;
    expect((await invoke(revoked)).error).toBeDefined();
    expect(uses).toBe(1);
    revoked.close();
  } finally {
    await bridge.close();
    await rm(root, { recursive: true, force: true });
  }
});
