import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  backupSchema,
  boardError,
  commandSchema,
  type WhiteboardService
} from '@keeco/plugins/builtin/whiteboard';

export function mountWhiteboards(
  app: FastifyInstance,
  resolve: () => WhiteboardService | undefined,
  account: (request: FastifyRequest) => string | undefined,
  authorizeSession: (request: FastifyRequest, sessionId: string) => Promise<void>
) {
  const actor = (request: FastifyRequest) => {
    const accountId = account(request);
    if (!accountId) throw boardError(401, '需要有效账号。');
    return { accountId, source: 'human' as const };
  };
  const service = () => {
    const s = resolve();
    if (!s) throw boardError(503, '白板插件暂不可用。');
    return s;
  };
  const origin = (request: FastifyRequest) => {
    let valid = false;
    try {
      valid =
        Boolean(request.headers.origin) &&
        new URL(request.headers.origin!).origin ===
          new URL(`${request.protocol}://${request.host}`).origin;
    } catch {
      /* invalid origin */
    }
    if (!valid) throw boardError(403, '需要有效应用来源。');
  };
  app.get('/api/v1/whiteboards/capabilities', (request) => {
    actor(request);
    return { available: Boolean(resolve()?.lifecycle.active) };
  });
  app.get('/api/v1/whiteboards', (request) => service().list(actor(request)));
  app.post('/api/v1/whiteboards/import', { bodyLimit: 12_000_000 }, async (request) => {
    origin(request);
    const owner = actor(request);
    const backup = backupSchema.safeParse(request.body);
    if (!backup.success) throw boardError(400, '白板备份格式无效。');
    return service().create(owner, backup.data.title, backup.data.objects);
  });
  app.post('/api/v1/whiteboards', async (request) => {
    origin(request);
    const input = z
      .strictObject({ title: z.string().trim().min(1).max(160) })
      .safeParse(request.body);
    if (!input.success) throw boardError(400, '白板名称无效。');
    return service().create(actor(request), input.data.title);
  });
  app.get<{ Params: { id: string } }>('/api/v1/whiteboards/:id', (request) =>
    service().read(actor(request), request.params.id)
  );
  app.post<{ Params: { id: string } }>(
    '/api/v1/whiteboards/:id',
    { bodyLimit: 3_000_000 },
    async (request) => {
      origin(request);
      const owner = actor(request);
      const command = commandSchema.safeParse(request.body);
      if (!command.success) throw boardError(400, '白板操作参数无效。');
      if (command.data.action === 'scope') await authorizeSession(request, command.data.sessionId);
      return service().command(owner, request.params.id, command.data);
    }
  );
}
