import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { MeetingActor, MeetingService } from '@keeco/plugins/builtin/meeting';
import { DocumentError } from '@keeco/document';
import type { SessionMeeting } from '@keeco/contracts';

// Full successful snapshots are read on demand, not with every live transcript poll.
function liveMeeting(result: { meeting: SessionMeeting | null }) {
  if (!result.meeting) return result;
  const { revisions: _revisions, ...meeting } = result.meeting;
  return { meeting };
}

/** HTTP authentication stays in the host; each call resolves the current plugin. */
export function mountSessionMeetings(
  app: FastifyInstance,
  resolve: () => MeetingService | undefined,
  resolveActor: (request: FastifyRequest) => MeetingActor | null
) {
  const service = () => {
    const current = resolve();
    if (!current) throw Object.assign(new Error('会议服务暂不可用。'), { statusCode: 503 });
    return current;
  };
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
      const result = await service().get(actor, request.params.sessionId);
      return request.query.history === '1' ? result : liveMeeting(result);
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
      try {
        return liveMeeting(await service().command(actor, request.params.sessionId, request.body));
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
