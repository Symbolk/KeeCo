// @vitest-environment node
import { createServer } from 'node:http';
import { expect, it } from 'vitest';
import { fetchReadWithRecovery } from './readRecovery';

it('recovers the four page reads across a real HTTP listener restart without replaying writes', async () => {
  let ready = false;
  let commands = 0;
  const reads = new Map<string, number>();
  const server = createServer((request, response) => {
    if (request.method === 'POST') commands++;
    else reads.set(request.url!, (reads.get(request.url!) ?? 0) + 1);
    response.writeHead(ready ? 200 : 503, {
      'content-type': 'application/json',
      connection: 'close'
    });
    response.end(JSON.stringify(ready ? { loaded: request.url } : { error: 'starting' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test listener');
  const origin = `http://127.0.0.1:${address.port}`;
  const paths = [
    '/api/v1/sessions',
    '/api/self/v1/agent-center/agents',
    '/api/self/v1/models',
    '/api/self/v1/models/default'
  ];
  let reopen: ReturnType<typeof setTimeout> | undefined;
  try {
    const write = await fetchReadWithRecovery(origin + '/command', { method: 'POST', body: '{}' });
    expect(write.status).toBe(503);
    const pending = paths.map(async (path) => {
      const response = await fetchReadWithRecovery(origin + path, { method: 'GET' });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ loaded: path });
    });
    // Initial reads receive startup 503, then the listener really disappears.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await new Promise<void>((resolve) => server.close(() => resolve()));
    reopen = setTimeout(() => {
      ready = true;
      server.listen(address.port, '127.0.0.1');
    }, 1900);
    await Promise.all(pending);
    expect(commands).toBe(1);
    expect(paths.every((path) => reads.get(path) === 2)).toBe(true);
  } finally {
    clearTimeout(reopen);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 10000);
