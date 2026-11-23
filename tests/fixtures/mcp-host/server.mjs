import { Server } from '@modelcontextprotocol/server';
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio';
export function fixtureServer(observe = () => undefined, era = 'modern', catalog = 'normal') {
  const server = new Server(
    { name: 'first-party-mcp-fixture', version: '1.0.0' },
    {
      capabilities: {
        tools: catalog === 'notify' ? { listChanged: true } : {},
        ...(catalog === 'resources' ? { resources: {} } : {})
      }
    }
  );
  server.setRequestHandler('tools/list', async () => ({
    tools: [
      {
        name: 'echo/a:b.c',
        inputSchema: {
          type: 'object',
          properties: { value: { type: 'string' } },
          required: ['value'],
          additionalProperties: false
        }
      },
      { name: 'confirm', inputSchema: { type: 'object', properties: {} } },
      { name: 'progress', inputSchema: { type: 'object', properties: {} } },
      { name: 'hang', inputSchema: { type: 'object', properties: {} } },
      { name: 'error', inputSchema: { type: 'object', properties: {} } }
    ]
  }));
  if (catalog === 'notify') {
    let changed = false;
    server.setRequestHandler('tools/list', async () => {
      if (!changed) {
        changed = true;
        setTimeout(() => void server.sendToolListChanged(), 60);
        return { tools: [{ name: 'first', inputSchema: { type: 'object' } }] };
      }
      return { tools: [{ name: 'second', inputSchema: { type: 'object' } }] };
    });
  }
  if (catalog === 'cycle')
    server.setRequestHandler('tools/list', async () => ({ tools: [], nextCursor: 'same' }));
  if (catalog === 'pages')
    server.setRequestHandler('tools/list', async (request) => ({
      tools: [],
      nextCursor: String(Number(request.params?.cursor || 0) + 1)
    }));
  if (catalog === 'duplicate')
    server.setRequestHandler('tools/list', async () => ({
      tools: [
        { name: 'duplicate', inputSchema: { type: 'object' } },
        { name: 'duplicate', inputSchema: { type: 'object' } }
      ]
    }));
  if (catalog === 'resources') {
    server.setRequestHandler('resources/list', async (request) => {
      const page = Number(request.params?.cursor || 0);
      const pages = [
        {
          resources: [
            { uri: 'fixture://doc/one', name: 'One', description: 'first', mimeType: 'text/plain' },
            { uri: 'fixture://doc/two', name: 'Two', description: 'second', mimeType: 'text/plain' }
          ],
          nextCursor: '1'
        },
        {
          resources: [
            {
              uri: 'fixture://doc/three',
              name: 'Three',
              description: 'third',
              mimeType: 'text/markdown'
            }
          ]
        }
      ];
      return pages[page] ?? { resources: [] };
    });
    server.setRequestHandler('resources/templates/list', async () => ({
      resourceTemplates: [
        {
          uriTemplate: 'fixture://doc/{id}',
          name: 'Doc',
          description: 'by id',
          mimeType: 'text/plain'
        }
      ]
    }));
    server.setRequestHandler('resources/read', async (request) => {
      const uri = request.params.uri;
      if (uri === 'fixture://doc/one')
        return { contents: [{ uri, mimeType: 'text/plain', text: 'resource one' }] };
      throw new Error('Resource not found');
    });
  }
  server.setRequestHandler('tools/call', async (request, ctx) => {
    observe(request, ctx);
    if (request.params.name === 'progress') {
      for (let i = 1; i <= 5; i++)
        await ctx.mcpReq.notify({
          method: 'notifications/progress',
          params: { progressToken: ctx.mcpReq._meta.progressToken, progress: i, total: 5 }
        });
      return { content: [{ type: 'text', text: 'progress done' }] };
    }
    if (request.params.name === 'hang') {
      await new Promise((resolve) =>
        ctx.mcpReq.signal.addEventListener('abort', resolve, { once: true })
      );
      return { content: [] };
    }
    if (request.params.name === 'confirm') {
      if (era === 'legacy') {
        const result = await ctx.mcpReq.elicitInput({
          mode: 'form',
          message: 'Choose',
          requestedSchema: {
            type: 'object',
            properties: { answer: { type: 'string', enum: ['yes', 'no'] } },
            required: ['answer']
          }
        });
        return { content: [], structuredContent: result };
      }
      if (!ctx.mcpReq.inputResponses)
        return {
          resultType: 'input_required',
          requestState: 'opaque-state',
          inputRequests: {
            choice: {
              method: 'elicitation/create',
              params: {
                mode: 'form',
                message: 'Choose',
                requestedSchema: {
                  type: 'object',
                  properties: { answer: { type: 'string', enum: ['yes', 'no'] } },
                  required: ['answer']
                }
              }
            }
          }
        };
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              response: ctx.mcpReq.inputResponses,
              state: ctx.mcpReq.requestState()
            })
          }
        ],
        structuredContent: [1, 'any-json', null]
      };
    }
    if (request.params.name === 'error')
      return { content: [{ type: 'text', text: 'remote tool error' }], isError: true };
    return {
      content: [{ type: 'text', text: request.params.arguments.value }],
      structuredContent: era === 'modern' ? 42 : { value: 42 }
    };
  });
  return server;
}
if (process.argv[2] === 'stdio') {
  if (process.env.MCP_FIXTURE_LIST_CHANGED)
    await fixtureServer(undefined, 'legacy', 'notify').connect(new StdioServerTransport());
  else serveStdio((ctx) => fixtureServer(undefined, ctx.era));
}

if (process.argv[2] === 'legacy-only')
  await fixtureServer(undefined, 'legacy').connect(new StdioServerTransport());

if (process.argv[2] === 'legacy-silent') {
  const transport = new StdioServerTransport();
  await fixtureServer(undefined, 'legacy').connect(transport);
  const dispatch = transport.onmessage;
  transport.onmessage = (message) => {
    if ('method' in message && message.method === 'server/discover') return;
    dispatch?.(message);
  };
}
