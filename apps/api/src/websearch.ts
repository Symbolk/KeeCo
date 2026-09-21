import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { WebSearchError, type WebSearchActor, type WebSearchService } from '@keeco/websearch';

export interface WebSearchRoutesOptions {
  service: WebSearchService;
  /** Composition root authenticates the actual session/gateway credential; no request actor fields. */
  resolveActor(
    request: FastifyRequest,
    profile: 'session' | 'gateway'
  ): Promise<WebSearchActor | null>;
}
const STATUS = {
  authentication_error: 401,
  invalid_request: 400,
  policy_denied: 403,
  rate_limited: 429,
  semantic_violation: 403,
  dlp_violation: 403,
  upstream_error: 502,
  unavailable: 503,
  cancelled: 499,
  deadline_exceeded: 504,
  queue_full: 503
} as const;
function failure(reply: FastifyReply, error: unknown): FastifyReply {
  const failure = error instanceof WebSearchError ? error : new WebSearchError('unavailable');
  return reply.code(STATUS[failure.code]).send({
    error: {
      code: failure.code,
      message: failure.code === 'upstream_error' ? 'upstream request failed' : failure.code
    }
  });
}
/** All original admin/self/gateway paths; bootstrap owns registration and authentication adapters. */
export function registerWebSearchRoutes(
  app: FastifyInstance,
  options: WebSearchRoutesOptions
): void {
  const register = (
    method: 'GET' | 'POST',
    url: string,
    profile: 'session' | 'gateway',
    action: (actor: WebSearchActor, body: unknown, signal: AbortSignal) => Promise<unknown>
  ): void => {
    app.route({
      method,
      url,
      bodyLimit: 64 * 1024,
      errorHandler: (error, _request, reply) =>
        failure(
          reply,
          new WebSearchError(
            error.statusCode === 400 || error.statusCode === 413 || error.statusCode === 415
              ? 'invalid_request'
              : 'unavailable'
          )
        ),
      handler: async (request, reply) => {
        const controller = new AbortController();
        const abort = (): void => {
          controller.abort();
        };
        const disconnected = (): void => {
          if (!reply.raw.writableEnded) abort();
        };
        request.raw.once('aborted', abort);
        reply.raw.once('close', disconnected);
        try {
          const actor = await options.resolveActor(request, profile);
          if (!actor) throw new WebSearchError('authentication_error');
          const result = await action(actor, request.body, controller.signal);
          return reply.header('cache-control', 'no-store').send(result);
        } catch (error) {
          return failure(reply, error);
        } finally {
          request.raw.removeListener('aborted', abort);
          reply.raw.removeListener('close', disconnected);
        }
      }
    });
  };
  const { service } = options;
  register('GET', '/api/v1/websearch/policy', 'session', (actor, _body, signal) =>
    service.getPolicy(actor, signal)
  );
  register('GET', '/api/v1/websearch/acl', 'session', (actor, _body, signal) =>
    service.getACL(actor, signal)
  );
  register('GET', '/api/v1/websearch/overview', 'session', (actor, _body, signal) =>
    service.overview(actor, signal)
  );
  // The domain schema checks unknown wire fields before using these typed inputs.
  register('POST', '/api/v1/websearch/policy/upsert', 'session', (actor, body, signal) =>
    service.putPolicy(actor, body as Parameters<WebSearchService['putPolicy']>[1], signal)
  );
  register('POST', '/api/v1/websearch/acl/upsert', 'session', (actor, body, signal) =>
    service.putACL(actor, body as Parameters<WebSearchService['putACL']>[1], signal)
  );
  for (const [prefix, profile] of [
    ['/api/self/v1/websearch', 'session'],
    ['/api/gateway/v1/websearch', 'gateway']
  ] as const) {
    register('POST', `${prefix}/search`, profile, (actor, body, signal) =>
      service.search(actor, body as Parameters<WebSearchService['search']>[1], signal)
    );
    register('POST', `${prefix}/fetch`, profile, (actor, body, signal) =>
      service.fetch(actor, body as Parameters<WebSearchService['fetch']>[1], signal)
    );
  }
}
