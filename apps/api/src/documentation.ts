import staticFiles from '@fastify/static';
import { realpath, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/** Documentation is a separate authenticated site, never a product SPA fallback. */
export async function registerDocumentation(
  app: FastifyInstance,
  directory: string,
  authenticate: (request: FastifyRequest, reply: FastifyReply) => boolean | Promise<boolean>
): Promise<void> {
  await app.register(async (docs) => {
    docs.addHook('onRequest', async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      if (!(await authenticate(request, reply)) && !reply.sent) {
        return reply.code(401).send({
          error: {
            code: 'AUTHENTICATION_REQUIRED',
            message: 'Authentication required',
            requestId: request.id
          }
        });
      }
    });
    await docs.register(staticFiles, {
      root: directory,
      serve: false,
      dotfiles: 'deny',
      cacheControl: false,
      redirect: false
    });
    docs.get('/docs', (_request, reply) => reply.sendFile('index.html'));
    // Docusaurus emits both app/coding-agent.html and app/coding-agent/.
    // Prefer the page over that directory, including for trailing-slash URLs.
    docs.get<{ Params: { '*': string } }>('/docs/*', async (request, reply) => {
      const relative = request.params['*'].replace(/\/$/, '') || 'index';
      // Compatibility for published documentation permalinks using the retired name.
      if (relative === 'app/aaas') return reply.redirect('/docs/app/agent-catalog', 308);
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
