// Standard MCP stdio facade. The host owns admission and the existing tab;
// neither command-line args nor tool input can choose a browser connection.
import { readFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';

class ApplicationFailure extends Error {}

const catalog = JSON.parse(
  await readFile(new URL('../contracts/catalog.json', import.meta.url), 'utf8')
);
export const tools =
  catalog.kind === 'klein-compiler'
    ? catalog.tools
    : catalog.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: {
          type: 'object',
          properties: {
            resourceId: {
              type: 'string',
              description: 'Existing browser resource in this KeeCo session.'
            },
            input: tool.inputSchema
          },
          required: ['resourceId', 'input'],
          additionalProperties: false
        },
        outputSchema: tool.outputSchema,
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true }
      }));
function invoke(bridge) {
  if (!bridge || typeof bridge.socket !== 'string' || typeof bridge.token !== 'string')
    throw new ApplicationFailure(
      'KLEIN_HOST_BINDING_REQUIRED: run this App from the desktop host with an existing browser tab'
    );
  return new Promise((resolve, reject) => {
    const socket = createConnection(bridge.socket);
    let bytes = 0,
      body = '';
    socket.setTimeout(Math.min(600000, bridge.timeoutMs ?? 35000), () =>
      socket.destroy(Error('Host bridge timed out'))
    );
    socket.once('connect', () => socket.end(JSON.stringify({ token: bridge.token }) + '\n'));
    socket.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > 4 * 1024 * 1024) socket.destroy(Error('Host result exceeds limit'));
      else body += chunk;
    });
    socket.once('error', reject);
    socket.once('end', () => {
      try {
        const result = JSON.parse(body);
        if (result.error) throw new ApplicationFailure(result.error);
        resolve(result.value);
      } catch (error) {
        reject(error);
      }
    });
  });
}
let negotiated = false,
  initialized = false;
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of lines) {
  let request;
  try {
    request = JSON.parse(line);
    if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string')
      throw Error('Invalid JSON-RPC request');
    if (request.id === undefined) {
      if (request.method === 'notifications/initialized' && negotiated) initialized = true;
      continue;
    }
    if (!['string', 'number'].includes(typeof request.id)) throw Error('Invalid request ID');
    if (!['initialize', 'ping'].includes(request.method) && !initialized)
      throw Error('Initialize the MCP session first');
    let result;
    switch (request.method) {
      case 'initialize':
        if (negotiated) throw Error('Session already initialized');
        if (!['2025-11-25', '2026-07-28'].includes(request.params?.protocolVersion))
          throw Error('Unsupported MCP protocol');
        negotiated = true;
        result = {
          protocolVersion: request.params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'klein-generated-app', version: '0.1.0' }
        };
        break;
      case 'ping':
        result = {};
        break;
      case 'tools/list':
        result = { tools };
        break;
      case 'tools/call':
        if (!tools.some((t) => t.name === request.params?.name))
          throw Error('Unknown compiled tool');
        try {
          result = await invoke(request.params?._meta?.['keeco/app-engine']);
        } catch (error) {
          if (!(error instanceof ApplicationFailure)) throw error;
          // An acknowledged application failure is an MCP tool result. A
          // JSON-RPC transport failure would incorrectly make its outcome unknown.
          result = { isError: true, content: [{ type: 'text', text: error.message }] };
        }
        break;
      default:
        process.stdout.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: request.id,
            error: { code: -32601, message: 'Method not found' }
          }) + '\n'
        );
        continue;
    }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\n');
  } catch (error) {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: request?.id ?? null,
        error: { code: -32603, message: error.message }
      }) + '\n'
    );
  }
}
