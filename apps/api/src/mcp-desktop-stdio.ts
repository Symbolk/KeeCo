// Claude Desktop starts this local adapter using KeeCo's bundled Node executable.
import {
  StreamableHTTPClientTransport,
  isInitializeRequest,
  isJSONRPCRequest
} from '@modelcontextprotocol/client';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';

const url = new URL(process.argv[2] ?? '');
const token = process.env.KEECO_MCP_TOKEN;
if (
  url.protocol !== 'http:' ||
  url.hostname !== '127.0.0.1' ||
  !url.port ||
  !/^\/mcp\/plugins\/[0-9a-f-]{36}$/.test(url.pathname) ||
  url.username ||
  url.password ||
  url.search ||
  url.hash ||
  !token ||
  !/^[A-Za-z0-9_-]{43}$/.test(token)
) {
  throw Error('Invalid local KeeCo MCP connection');
}
const local = new StdioServerTransport();
const remote = new StreamableHTTPClientTransport(url, {
  requestInit: { headers: { Authorization: 'Bearer ' + token }, redirect: 'error' },
  fetch(input, init) {
    if (String(input) !== url.href) throw Error('Unexpected MCP endpoint');
    return fetch(input, { ...init, redirect: 'error' });
  }
});
let initializeId: string | number | undefined;
remote.onmessage = (message) => {
  if (
    'result' in message &&
    message.id === initializeId &&
    typeof message.result.protocolVersion === 'string'
  ) {
    remote.setProtocolVersion(message.result.protocolVersion);
  }
  void local.send(message);
};
local.onmessage = (message) => {
  if (isJSONRPCRequest(message) && isInitializeRequest(message)) initializeId = message.id;
  void remote.send(message).catch(() => {
    if (isJSONRPCRequest(message))
      void local.send({
        jsonrpc: '2.0',
        id: message.id,
        error: {
          code: -32603,
          message: 'KeeCo MCP request failed. Check that KeeCo is running and the grant is active.'
        }
      });
  });
};
local.onclose = () => {
  void remote.close();
};
await remote.start();
await local.start();
