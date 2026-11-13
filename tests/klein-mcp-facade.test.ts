import { expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';

it('returns an acknowledged Klein application failure as a tool error, not a transport error', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-klein-facade-'));
  await mkdir(join(root, 'engine'));
  await mkdir(join(root, 'contracts'));
  await copyFile(
    new URL('../integrations/klein/engine/server.mjs', import.meta.url),
    join(root, 'engine/server.mjs')
  );
  await writeFile(
    join(root, 'contracts/catalog.json'),
    JSON.stringify({
      kind: 'klein-compiler',
      tools: [{ name: 'klein.inspect', inputSchema: { type: 'object', properties: {} } }]
    })
  );
  const child = spawn(process.execPath, [join(root, 'engine/server.mjs')], {
    stdio: ['pipe', 'pipe', 'pipe']
  });
  const lines = createInterface({ input: child.stdout });
  const request = async (id: number, method: string, params?: object) => {
    const response = once(lines, 'line');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    return JSON.parse(String((await response)[0]));
  };
  try {
    expect(
      (await request(1, 'initialize', { protocolVersion: '2025-11-25' })).result.protocolVersion
    ).toBe('2025-11-25');
    child.stdin.write(
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n'
    );
    const tools = await request(2, 'tools/list');
    expect(tools.result.tools[0].inputSchema.properties).not.toHaveProperty('operation');
    const failed = await request(3, 'tools/call', { name: 'klein.inspect', arguments: {} });
    expect(failed.error).toBeUndefined();
    expect(failed.result.isError).toBe(true);
    expect(failed.result.content[0].text).toContain('KLEIN_HOST_BINDING_REQUIRED');
    const disconnected = await request(4, 'tools/call', {
      name: 'klein.inspect',
      arguments: {},
      _meta: { 'keeco/app-engine': { socket: join(root, 'missing.sock'), token: 'test' } }
    });
    expect(disconnected.error).toBeDefined();
    expect(disconnected.result).toBeUndefined();
    expect((await request(5, 'tools/call', { name: 'missing' })).error).toBeDefined();
  } finally {
    const exited = once(child, 'close');
    child.kill();
    await exited;
    lines.close();
    await rm(root, { recursive: true, force: true });
  }
});
