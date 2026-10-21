import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  ExternalProjectGrants,
  NativeAgentCatalogLinks
} from '@keeco/plugins/builtin/external-agents';

/** Mounted only by the local desktop composition; never accepts a caller path. */
export function registerExternalProjectRoutes(
  app: FastifyInstance,
  grants: ExternalProjectGrants,
  pick: () => Promise<string | null>,
  catalog?: Pick<NativeAgentCatalogLinks, 'sources'>
) {
  const params = z.object({
    provider: z.enum(['codex', 'zcode', 'workbuddy', 'deepseek-harness', 'hermes-agent', 'openclaw']),
    id: z.string().uuid().optional()
  });
  let choosing = false;
  for (const action of ['choose', 'view', 'approve', 'revoke'] as const) {
    app.route({
      method: action === 'view' ? 'GET' : 'POST',
      url: `/api/v1/external-agents/:provider/projects${action === 'choose' ? '/choose' : `/:id${action === 'view' ? '' : `/${action}`}`}`,
      async handler(request, reply) {
        reply.header('Cache-Control', 'no-store');
        const accountId = request.localActor?.accountId;
        if (!accountId) return reply.code(401).send({ error: { code: 'authentication_required' } });
        if (action !== 'view' && request.headers.origin !== `${request.protocol}://${request.host}`)
          return reply.code(403).send({ error: { code: 'origin_required' } });
        const parsed = params.safeParse(request.params);
        if (
          !parsed.success ||
          (action !== 'view' &&
            !(
              action === 'choose'
                ? z.strictObject({ sessionId: z.string().uuid().optional() })
                : z.strictObject({})
            ).safeParse(request.body).success)
        )
          return reply.code(400).send({ error: { code: 'invalid_project_request' } });
        const { provider, id } = parsed.data;
        try {
          if (action === 'choose') {
            if (choosing) return reply.code(409).send({ error: { code: 'project_picker_busy' } });
            choosing = true;
            try {
              const sessionId = (request.body as { sessionId?: string }).sessionId;
              let path: string | null;
              if (sessionId) {
                const actor = request.localActor!;
                const source = (
                  await catalog?.sources(
                    { tenantId: actor.tenantId, userId: actor.userId },
                    'session',
                    [sessionId]
                  )
                )?.[sessionId];
                if (!source?.resumeSupported || source.provider !== provider || !source.projectPath)
                  throw new Error('native_session_directory_unavailable');
                path = source.projectPath;
              } else path = await pick();
              return { grant: path ? await grants.propose(accountId, provider, path) : null };
            } finally {
              choosing = false;
            }
          }
          return {
            grant:
              action === 'view'
                ? await grants.view(accountId, provider, id!)
                : await grants.decide(accountId, provider, id!, action === 'approve')
          };
        } catch {
          return reply.code(409).send({
            error: {
              code: 'project_access_unavailable',
              message: '目录选择或授权不可用。请重新选择普通项目目录，并确认桌面宿主已更新。'
            }
          });
        }
      }
    });
  }
}
