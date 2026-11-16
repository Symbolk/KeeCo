import { PluginUnavailableError } from './plugin-errors.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { MeetingActor, MeetingService } from '@keeco/plugins/builtin/meeting';
import { DocumentError } from '@keeco/document';
import {
  meetingReadCursorSchema,
  meetingSnapshot,
  type MeetingActionSelection,
  type MeetingCatalogQuery
} from '@keeco/contracts';

const cursorOf = (query: unknown) => {
  const parsed = meetingReadCursorSchema.safeParse(query);
  if (!parsed.success) throw Object.assign(new Error('转写读取位置无效。'), { statusCode: 400 });
  return parsed.data;
};

/** HTTP authentication stays in the host; each call resolves the current plugin. */
export function mountSessionMeetings(
  app: FastifyInstance,
  resolve: () => MeetingService | undefined,
  resolveActor: (request: FastifyRequest) => MeetingActor | null
) {
  const service = () => {
    const current = resolve();
    if (!current) throw new PluginUnavailableError('会议插件');
    return current;
  };
  app.get<{ Querystring: MeetingCatalogQuery }>('/api/v1/meetings', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    const actor = resolveActor(request);
    if (!actor) throw Object.assign(new Error('需要有效账号。'), { statusCode: 401 });
    return service().catalog(actor, request.query);
  });
  app.get<{ Querystring: { after?: string } }>(
    '/api/v1/meeting-research',
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const actor = resolveActor(request);
      if (!actor) throw Object.assign(new Error('需要有效账号。'), { statusCode: 401 });
      return service().overview(actor, request.query.after);
    }
  );
  app.get<{ Params: { sessionId: string }; Querystring: { history?: string } }>(
    '/api/v1/sessions/:sessionId/meeting',
    async (request) => {
      const actor = resolveActor(request);
      if (!actor) throw Object.assign(new Error('需要有效账号。'), { statusCode: 401 });
      const cursor = cursorOf(request.query);
      const history = request.query.history === '1';
      const result = await service().get(actor, request.params.sessionId, history);
      return meetingSnapshot(result, cursor, history);
    }
  );
  app.post<{ Params: { sessionId: string } }>(
    '/api/v1/sessions/:sessionId/meeting',
    async (request) => {
      let sameOrigin = false;
      try {
        sameOrigin =
          Boolean(request.headers.origin) &&
          new URL(request.headers.origin!).origin ===
            new URL(`${request.protocol}://${request.host}`).origin;
      } catch {
        // Invalid origins cannot authorize a cookie-authenticated mutation.
      }
      if (!sameOrigin) throw Object.assign(new Error('需要有效应用来源。'), { statusCode: 403 });
      const actor = resolveActor(request);
      if (!actor) throw Object.assign(new Error('需要有效账号。'), { statusCode: 401 });
      const cursor = cursorOf(request.query);
      try {
        return meetingSnapshot(
          await service().command(actor, request.params.sessionId, request.body),
          cursor
        );
      } catch (error) {
        if (
          error instanceof DocumentError &&
          ['document_not_found', 'document_invalid'].includes(error.code)
        )
          throw Object.assign(new Error('录音附件不可用或无权访问。'), {
            statusCode: error.code === 'document_invalid' ? 400 : 404
          });
        throw error;
      }
    }
  );
  return {
    withAction<T>(
      request: FastifyRequest,
      subjectId: string,
      selection: MeetingActionSelection,
      consume: (
        point: import('@keeco/contracts').MeetingDigest['actions'][number],
        origin: import('@keeco/contracts').MeetingActionPosition
      ) => Promise<T>
    ) {
      const actor = resolveActor(request);
      if (!actor) throw Object.assign(new Error('需要有效身份。'), { statusCode: 401 });
      return service().withAction(actor, subjectId, selection, consume);
    },
    async notices(actor: MeetingActor, sessionId: string) {
      const current = resolve();
      if (!current) return [];
      return current.notices(actor, sessionId);
    },
    async context(actor: MeetingActor, sessionId: string): Promise<readonly string[]> {
      // Optional plugin context must not become a dependency of ordinary chat.
      const current = resolve();
      if (!current) return [];
      try {
        return await current.context(actor, sessionId);
      } catch (error) {
        if (error && typeof error === 'object' && 'statusCode' in error && error.statusCode === 503)
          return [];
        throw error;
      }
    }
  };
}
