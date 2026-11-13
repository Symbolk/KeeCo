import { Buffer } from 'node:buffer';
// MCP facade: the single-use host grant identifies the authorized call. Arguments
// and provider credentials are never sent over the host socket by this process.
import { tools as catalog } from './tools.mjs';
import { runtimeTools } from '../runtime/contract.mjs';
import { readFile } from 'node:fs/promises';
const component = process.argv[2];
if (!['engine', 'browser', 'runtime'].includes(component))
  throw Error('Expected engine or browser');
const tools =
  component === 'runtime'
    ? runtimeTools(JSON.parse(await readFile(new URL('../runtime/skill.json', import.meta.url))))
    : catalog
        .filter((t) => t.component === component)
        .map(({ component: _component, ...tool }) => tool);
import { createConnection } from 'node:net';
import { Server } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

const pending = new Map();
function invoke(bridge, id) {
  if (!bridge || typeof bridge.socket !== 'string' || !/^[a-f0-9]{64}$/.test(bridge.token))
    throw Error('请通过 KeeCo 宿主调用已连接的织语应用');
  return new Promise((resolve, reject) => {
    const socket = createConnection(bridge.socket);
    pending.set(id, socket);
    let bytes = 0;
    const chunks = [];
    socket.setTimeout(Math.min(600000, bridge.timeoutMs ?? 35000), () =>
      socket.destroy(Error('宿主调用超时'))
    );
    socket.once('connect', () => socket.end(JSON.stringify({ token: bridge.token }) + '\n'));
    socket.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > 4 * 1024 * 1024) socket.destroy(Error('宿主结果超出上限'));
      else chunks.push(chunk);
    });
    socket.once('error', reject);
    socket.once('close', () => pending.delete(id));
    socket.once('end', () => {
      try {
        const result = JSON.parse(Buffer.concat(chunks).toString());
        if (result.error) throw Error(result.error);
        resolve(result.value);
      } catch (error) {
        reject(error);
      }
    });
  });
}
serveStdio(() => {
  const server = new Server(
    { name: 'keeco-appweave', version: '0.1.0' },
    { capabilities: { tools: {} } }
  );
  server.setRequestHandler('tools/list', async () => ({ tools }));
  server.setRequestHandler('tools/call', async (request, context) => {
    if (!tools.some((t) => t.name === request.params.name)) throw Error('Unknown tool');
    const id = Symbol('call');
    const abort = () => pending.get(id)?.destroy(Error('调用已取消'));
    context.mcpReq.signal.addEventListener('abort', abort, { once: true });
    try {
      context.mcpReq.signal.throwIfAborted();
      return await invoke(request.params._meta?.['keeco/app-engine'], id);
    } finally {
      context.mcpReq.signal.removeEventListener('abort', abort);
    }
  });
  return server;
});
process.stdin.once('end', () => {
  for (const socket of pending.values()) socket.destroy();
});
