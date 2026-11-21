import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { APPWEAVE_ENGINE_HOST } from './appweave-mcp-engines.js';

// The upstream entry binds all interfaces. Mount its routes and matching Fastify
// dependencies in the same worker, with the loopback address used by KeeCo.
const entry = pathToFileURL(process.argv[2]!);
const fromEngine = createRequire(entry);
const server = fromEngine('fastify')({
  logger: { level: process.argv[4] ?? 'info' },
  bodyLimit: 16 * 1024 * 1024
});
await server.register(fromEngine('@fastify/cors'), { origin: true });
const { registerBuildRoutes } = await import(new URL('./routes/build.js', entry).href);
const { registerIngestRoutes } = await import(new URL('./routes/ingest.js', entry).href);
registerBuildRoutes(server);
registerIngestRoutes(server);
await server.listen({ host: APPWEAVE_ENGINE_HOST, port: Number(process.argv[3]) });
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => void server.close());
