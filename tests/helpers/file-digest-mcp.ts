import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Server, createMcpHandler } from '@modelcontextprotocol/server';

/** Actual SDK tool reading a bounded file in a caller-owned temporary directory; no model service. */
export async function fileDigestMcp(root: string, port = 0) {
  const received: unknown[] = [];
  const handler = createMcpHandler(
    () => {
      const server = new Server(
        { name: 'isolated-file-digest', version: '1.0.0' },
        { capabilities: { tools: {} } }
      );
      server.setRequestHandler('tools/list', async () => ({
        tools: [
          {
            name: 'file_digest',
            inputSchema: {
              type: 'object',
              properties: {
                name: { type: 'string', enum: ['material.bin'] },
                operation: { type: 'string', enum: ['sha256'] }
              },
              required: ['name', 'operation'],
              additionalProperties: false
            }
          }
        ]
      }));
      server.setRequestHandler('tools/call', async (request) => {
        const args = request.params.arguments;
        if (
          request.params.name !== 'file_digest' ||
          args?.name !== 'material.bin' ||
          args.operation !== 'sha256'
        )
          throw new Error('invalid_file_digest_request');
        received.push(structuredClone(args));
        const digest = createHash('sha256')
          .update(await readFile(join(root, 'material.bin')))
          .digest('hex');
        return { content: [{ type: 'text', text: digest }] };
      });
      return server;
    },
    { keepAliveMs: 0 }
  );
  const server = createServer(async (request, response) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks).toString();
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers))
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(',') : value);
      const controller = new AbortController();
      response.once('close', () => controller.abort());
      const result = await handler.fetch(
        new Request(`http://127.0.0.1${request.url}`, {
          method: request.method!,
          headers,
          ...(body ? { body } : {}),
          signal: controller.signal
        })
      );
      response.writeHead(result.status, Object.fromEntries(result.headers));
      if (result.body)
        for await (const chunk of result.body)
          if (!response.write(chunk)) await once(response, 'drain');
      response.end();
    } catch {
      response.destroy();
    }
  });
  const close = async () => {
    await handler.close();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  };
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
  return { url, received, close };
}
