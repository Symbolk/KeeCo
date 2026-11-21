import { afterEach, expect, it, vi } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { workspaceMcp } from '../packages/plugins/src/modules/external-agents/workspace-mcp.js';

const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
it('requires invocation authentication, exposes only bounded file tools and closes on revocation', async () => {
  const stop = new AbortController();
  const write = vi.fn(async () => {
    throw new Error('approval_rejected');
  });
  const server = await workspaceMcp({ read: async () => 'original', write }, stop.signal);
  cleanup.push(server.close);
  expect((await fetch(server.url, { method: 'POST', body: '{}' })).status).toBe(403);
  const client = new Client({ name: 'keeco-test', version: '1' });
  const transport = new StreamableHTTPClientTransport(new URL(server.url), {
    requestInit: { headers: { Authorization: `Bearer ${server.secret}` } }
  });
  cleanup.push(() => client.close());
  await client.connect(transport);
  expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual([
    'read_file',
    'write_file'
  ]);
  expect(
    (await client.callTool({ name: 'read_file', arguments: { path: 'file.ts' } })).isError
  ).not.toBe(true);
  expect(
    (await client.callTool({ name: 'write_file', arguments: { path: 'file.ts', content: 'new' } }))
      .isError
  ).toBe(true);
  expect(write).toHaveBeenCalledOnce();
  expect(
    (
      await client.callTool({
        name: 'write_file',
        arguments: { path: 'file.ts', content: 'new', accountId: 'forged' }
      })
    ).isError
  ).toBe(true);
  expect(write).toHaveBeenCalledOnce();
  stop.abort();
  await server.close();
  await expect(fetch(server.url)).rejects.toThrow();
});

it('exposes memory without file access and rejects caller-selected ownership before the owner port', async () => {
  const stop = new AbortController();
  const read = vi.fn(async () => ({ text: 'reference', revision: 2, trust: 'reference' }));
  const write = vi.fn(async () => ({ saved: true, revision: 3 }));
  const server = await workspaceMcp(undefined, stop.signal, { read, write });
  cleanup.push(server.close);
  const client = new Client({ name: 'isolated-memory', version: '1' });
  cleanup.push(() => client.close());
  await client.connect(
    new StreamableHTTPClientTransport(new URL(server.url), {
      requestInit: { headers: { Authorization: `Bearer ${server.secret}` } }
    })
  );
  expect((await client.listTools()).tools.map((t) => t.name)).toEqual([
    'read_memory',
    'write_memory'
  ]);
  expect(
    (
      await client.callTool({
        name: 'read_memory',
        arguments: { scope: 'personal', accountId: 'forged' }
      })
    ).isError
  ).toBe(true);
  expect(read).not.toHaveBeenCalled();
  expect(
    (await client.callTool({ name: 'read_memory', arguments: { scope: 'project' } })).isError
  ).not.toBe(true);
  expect(read).toHaveBeenCalledWith({ scope: 'project' });
  expect(
    (
      await client.callTool({
        name: 'write_memory',
        arguments: { scope: 'personal', text: 'new', expectedRevision: -1, requestKey: 'write' }
      })
    ).isError
  ).toBe(true);
  expect(write).not.toHaveBeenCalled();
  stop.abort();
  await server.close();
  await expect(fetch(server.url)).rejects.toThrow();
});
