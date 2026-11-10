import staticFiles from '@fastify/static';
import { realpath, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { SessionGuard } from './session-auth.js';

/** Documentation is a separate authenticated site, never a product SPA fallback. */
export async function registerDocumentation(
  app: FastifyInstance,
  directory: string,
  guard: SessionGuard | null
): Promise<void> {
  await app.register(async (docs) => {
    docs.addHook('onRequest', async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      if (!guard) {
        return reply.code(401).send({
          error: {
            code: 'AUTHENTICATION_REQUIRED',
            message: 'Authentication required',
            requestId: request.id
          }
        });
      }
      await guard.require(request, reply);
    });
    await docs.register(staticFiles, {
      root: directory,
      serve: false,
      dotfiles: 'deny',
      cacheControl: false,
      redirect: false
    });
    docs.get('/docs', (_request, reply) => reply.sendFile('index.html'));
    // Compatibility for published documentation permalinks using the retired name.
    docs.get('/docs/app/aaas', (_request, reply) => reply.redirect('/docs/app/agent-catalog', 308));
    // Docusaurus emits both app/coding-agent.html and app/coding-agent/.
    // Prefer the page over that directory, including for trailing-slash URLs.
    docs.get<{ Params: { '*': string } }>('/docs/*', async (request, reply) => {
      const relative = request.params['*'].replace(/\/$/, '') || 'index';
      if (
        relative.includes('\\') ||
        relative.split('/').some((part) => !part || part.startsWith('.'))
      ) {
        return reply.callNotFound();
      }
      const candidates = extname(relative)
        ? [relative]
        : [`${relative}.html`, `${relative}/index.html`];
      for (const candidate of candidates) {
        try {
          const file = await realpath(resolve(directory, candidate));
          if (!file.startsWith((await realpath(directory)) + sep) || !(await stat(file)).isFile())
            continue;
          return reply.sendFile(candidate);
        } catch (error) {
          if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? ''))
            throw error;
        }
      }
      return reply.callNotFound();
    });
  });
}
