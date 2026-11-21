import { Server } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';

const server = new Server(
  { name: 'browser-session-fixture', version: '1' },
  { capabilities: { tools: {} } }
);
server.setRequestHandler('tools/list', () => ({
  tools: ['browser_launch', 'browser_list_pages', 'browser_close'].map((name) => ({
    name,
    inputSchema: { type: 'object' }
  }))
}));
server.setRequestHandler('tools/call', (request) => {
  const args = request.params.arguments;
  const text =
    request.params.name === 'browser_launch'
      ? 'CDP 端点: http://127.0.0.1:' +
        (20000 + (process.pid % 30000)) +
        ' profile=' +
        args.userDataDir
      : JSON.stringify({ pid: process.pid, port: args.cdpPort });
  return { content: [{ type: 'text', text }] };
});
await server.connect(new StdioServerTransport());
