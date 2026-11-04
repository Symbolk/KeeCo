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
  catalog?: Pick<NativeAgentCatalogLinks, 'sources'>,
  projectFolder?: (
    actor: { tenantId: string; userId: string },
    projectId: string
  ) => Promise<{ path: string; validate(): Promise<void> }>
) {
  const params = z.object({
    provider: z.enum([
      'codex',
      'zcode',
      'workbuddy',
      'deepseek-harness',
      'hermes-agent',
      'cursor',
      'openclaw'
    ]),
    id: z.string().uuid().optional()
  });
  let choosing = false;
  for (const action of ['choose', 'view', 'approve', 'revoke'] as const) {
    app.route({
      method: action === 'view' ? 'GET' : 'POST',
      url: `/api/v1/external-agents/:provider/projects${action === 'choose' ? '/choose' : `/:id${action === 'view' ? '' : `/${action}`}`}`,
      async handler(request, reply) {
        reply.header('Cache-Control', 'no-store');
        const accountId = request.localActor?.ownerId;
        if (!accountId) return reply.code(401).send({ error: { code: 'authentication_required' } });
        if (action !== 'view' && request.headers.origin !== `${request.protocol}://${request.host}`)
          return reply.code(403).send({ error: { code: 'origin_required' } });
        const parsed = params.safeParse(request.params);
        if (
          !parsed.success ||
          (action !== 'view' &&
            !(
              action === 'choose'
                ? z.strictObject({
                    sessionId: z.string().uuid().optional(),
                    projectId: z.string().uuid().optional()
                  })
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
              const { sessionId, projectId } = request.body as {
                sessionId?: string;
                projectId?: string;
              };
              let path: string | null;
              // Continuations must use the host-owned original session directory,
              // even when the UI also supplies its containing project. Never fall
              // back to another directory if that session cannot be resolved.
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
              } else if (projectId) {
                if (!projectFolder) throw new Error('project_folder_unavailable');
                const access = await projectFolder(request.localActor!, projectId);
                await access.validate();
                path = access.path;
              } else path = await pick();
              return {
                grant: path ? await grants.propose(accountId, provider, path, sessionId) : null
              };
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
        } catch (error) {
          const reason = error instanceof Error ? error.message : '';
          const filesystemCode = (error as NodeJS.ErrnoException | undefined)?.code;
          const code =
            filesystemCode === 'ENOENT'
              ? 'project_directory_missing'
              : filesystemCode === 'EACCES' || filesystemCode === 'EPERM'
                ? 'project_directory_inaccessible'
                : reason;
          const messages: Record<string, string> = {
            project_folder_unavailable: '请先在项目中关联可用的文件夹，再授权智能体访问。',
            project_directory_missing:
              '这个目录已移动或删除。请恢复到原路径后重新检查；如需使用其他目录，请新建会话。',
            project_directory_inaccessible:
              'KeeCo 无法读取这个目录。请在系统设置中允许 KeeCo 访问该位置后重新检查。',
            project_directory_denied:
              '此位置不能作为项目目录。请选择普通项目文件夹，不要选择用户主目录、系统目录或应用数据目录。',
            native_session_directory_unavailable:
              '未找到此会话的原项目目录。请重新加载会话；如需使用其他目录，请新建会话。',
            project_grant_expired: '本次确认已过期。请重新检查目录后授权。',
            project_directory_changed: '目录已发生变化。请重新检查并确认当前目录。',
            project_grant_unavailable: '目录授权已失效。请重新选择目录。'
          };
          return reply.code(409).send({
            error: {
              code: messages[code] ? code : 'project_access_unavailable',
              message: messages[code] ?? '暂时无法读取目录授权，请重试。'
            }
          });
        }
      }
    });
  }
}
