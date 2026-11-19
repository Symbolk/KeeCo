// Claude Desktop starts this local adapter using KeeCo's bundled Node executable.
import { startMcpStdioBridge } from '@keeco/protocol-mcp/stdio-bridge';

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
await startMcpStdioBridge({
  endpoint: url,
  requestInit: { headers: { Authorization: 'Bearer ' + token }, redirect: 'error' },
  fetch(input, init) {
    if (String(input) !== url.href) throw Error('Unexpected MCP endpoint');
    return fetch(input, { ...init, redirect: 'error' });
  }
});
