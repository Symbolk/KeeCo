/**
 * US10 real ports for the session dynamic-content surfaces (US09 services):
 * whitelisted GenUI surfaces + one-token actions, resource relations and
 * validation snapshots, and immutable delivery manifests. Thin route
 * modules only validate → map errors → call the service; every fact and
 * permission decision stays in `@keeco/session`.
 *
 * Delivery `execute` reports `no_channel` until the composition root
 * registers production DeliveryChannels (US11 integration) — there is no
 * timer-based auto-success and no fake receipt here.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  surfaceActionRequestSchema,
  type SessionContentRelation,
  type SessionResourceRelation
} from '@keeco/contracts';
import type {
  SessionActorRef,
  SessionDelivery,
  SessionResources,
  SessionSurfaces
} from '@keeco/session';

export interface SessionSurfaceRouteOptions {
  resources: SessionResources;
  surfaces: SessionSurfaces;
  /** Absent when no artifact authority is configured: delivery routes are not registered. */
  delivery?: SessionDelivery;
  workspaceId: string;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

interface RouteFailure {
  status: number;
  code: string;
  message: string;
}

const RELATIONS: readonly SessionResourceRelation[] = [
  'message_reference',
  'working_set',
  'execution_read',
  'artifact_delivery'
];
const CONTENT_RELATIONS: readonly SessionContentRelation[] = [
  'corrects',
  'supersedes',
  'retracts',
  'dependsOn',
  'derivedFrom',
  'validatedAgainst'
];

export function registerSessionSurfaceRoutes(
  app: FastifyInstance,
  options: SessionSurfaceRouteOptions
): void {
  const { resources, surfaces, delivery, workspaceId, resolveActor } = options;

  const actorOf = (request: FastifyRequest): SessionActorRef | null => {
    const principal = resolveActor(request);
    if (!principal) return null;
    return {
      type: 'human',
      id: principal.userId,
      authorityCeiling: {
        tenantId: principal.tenantId,
        workspaceId,
        ...(request.sessionPrincipal?.accountAuthentication ? { accountAuthentication: request.sessionPrincipal.accountAuthentication } : {})
      }
    };
  };

  const sendError = (request: FastifyRequest, reply: FastifyReply, failure: RouteFailure) => {
    reply.code(failure.status).send({
      error: { code: failure.code, message: failure.message, requestId: request.id }
    });
  };

  const requireActor = (
    request: FastifyRequest,
    reply: FastifyReply
  ): SessionActorRef | RouteFailure => {
    const actor = actorOf(request);
    if (!actor) {
      reply.code(401).send({
        error: {
          code: 'AUTHENTICATION_REQUIRED',
          message: '需要登录后使用会话。',
          requestId: request.id
        }
      });
      return { status: 401, code: 'AUTHENTICATION_REQUIRED', message: 'authentication required' };
    }
    return actor;
  };

  const tenantOf = (actor: SessionActorRef): string =>
    (actor.authorityCeiling as { tenantId?: string }).tenantId ?? '';

  // ---- Surfaces (GenUI) ---------------------------------------------------------------

  app.post('/api/v1/sessions/:sessionId/surfaces', async (request, reply) => {
    const actor = requireActor(request, reply);
    if ('status' in actor) return reply;
    const { sessionId } = request.params as { sessionId: string };
    const body = request.body as {
      surfaceId?: unknown;
      rendererKey?: unknown;
      components?: unknown;
      sourceCallId?: unknown;
      actions?: unknown;
    };
    if (
      typeof body.rendererKey !== 'string' ||
      !Array.isArray(body.components) ||
      (body.surfaceId !== undefined && typeof body.surfaceId !== 'string') ||
      (body.sourceCallId !== undefined && typeof body.sourceCallId !== 'string') ||
      (body.actions !== undefined &&
        (!Array.isArray(body.actions) ||
          body.actions.some(
            (a) =>
              typeof a !== 'object' ||
              a === null ||
              typeof (a as { actionKey?: unknown }).actionKey !== 'string' ||
              typeof (a as { label?: unknown }).label !== 'string' ||
              typeof (a as { ttlMs?: unknown }).ttlMs !== 'number'
          )))
    ) {
      return sendError(request, reply, {
        status: 400,
        code: 'invalid_request',
        message: '界面发布请求不合法。'
      });
    }
    const result = await surfaces.publish({ tenantId: tenantOf(actor) }, actor, sessionId, {
      rendererKey: body.rendererKey,
      components: body.components as Parameters<typeof surfaces.publish>[3]['components'],
      ...(body.surfaceId !== undefined ? { surfaceId: body.surfaceId } : {}),
      ...(body.sourceCallId !== undefined ? { sourceCallId: body.sourceCallId } : {}),
      ...(body.actions !== undefined
        ? {
            actions: (body.actions as { actionKey: string; label: string; ttlMs: number }[]).map(
              (a) => ({ actionKey: a.actionKey, label: a.label, ttlMs: a.ttlMs })
            )
          }
        : {})
    });
    if (result.outcome === 'refused') {
      return sendError(request, reply, {
        status:
          result.code === 'session_not_found'
            ? 404
            : result.code === 'permission_denied'
              ? 403
              : 400,
        code: result.code,
        message: result.message
      });
    }
    return reply.code(201).send({ surface: result.surface });
  });

  app.get('/api/v1/surfaces/:surfaceId', async (request, reply) => {
    const actor = requireActor(request, reply);
    if ('status' in actor) return reply;
    const { surfaceId } = request.params as { surfaceId: string };
    const surface = await surfaces.get({ tenantId: tenantOf(actor) }, actor, surfaceId);
    // Unknown AND forbidden answer identically: no existence oracle.
    if (!surface) {
      return sendError(request, reply, {
        status: 404,
        code: 'surface_not_found',
        message: '界面不存在。'
      });
    }
    return reply.send({ surface });
  });

  app.post('/api/v1/surfaces/:surfaceId/actions', async (request, reply) => {
    const actor = requireActor(request, reply);
    if ('status' in actor) return reply;
    const { surfaceId } = request.params as { surfaceId: string };
    const parsed = surfaceActionRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendError(request, reply, {
        status: 400,
        code: 'invalid_request',
        message: '动作请求不合法。'
      });
    }
    const result = await surfaces.act({ tenantId: tenantOf(actor) }, actor, surfaceId, parsed.data);
    if (result.outcome === 'rejected') {
      return sendError(request, reply, {
        status: 403,
        code: 'action_rejected',
        message: '该动作未被准入或令牌已失效。'
      });
    }
    if (result.outcome === 'conflict') {
      // 409 保留: the draft stays client-side; the fresh revision travels back.
      return reply.code(409).send({
        error: {
          code: 'data_revision_conflict',
          message: '界面数据已更新，请基于最新版本重试。',
          requestId: request.id
        },
        dataRevision: result.dataRevision
      });
    }
    return reply.send({ result });
  });

  // ---- Resource relations ----------------------------------------------------------------

  app.post('/api/v1/sessions/:sessionId/resource-links', async (request, reply) => {
    const actor = requireActor(request, reply);
    if ('status' in actor) return reply;
    const { sessionId } = request.params as { sessionId: string };
    const body = request.body as {
      linkId?: unknown;
      relation?: unknown;
      resourceId?: unknown;
      versionRef?: unknown;
      sourceRef?: unknown;
      audience?: unknown;
    };
    if (
      typeof body.relation !== 'string' ||
      !RELATIONS.includes(body.relation as SessionResourceRelation) ||
      typeof body.resourceId !== 'string' ||
      typeof body.versionRef !== 'string' ||
      typeof body.sourceRef !== 'string' ||
      (body.audience !== undefined &&
        (typeof body.audience !== 'string' ||
          !['members', 'editors', 'owner'].includes(body.audience))) ||
      (body.linkId !== undefined && typeof body.linkId !== 'string')
    ) {
      return sendError(request, reply, {
        status: 400,
        code: 'invalid_request',
        message: '资源关系请求不合法。'
      });
    }
    const result = await resources.link({ tenantId: tenantOf(actor) }, actor, sessionId, {
      relation: body.relation as SessionResourceRelation,
      resourceId: body.resourceId,
      versionRef: body.versionRef,
      sourceRef: body.sourceRef,
      audience: (body.audience ?? 'members') as 'members' | 'editors' | 'owner',
      ...(body.linkId !== undefined ? { linkId: body.linkId } : {})
    });
    if (result.outcome === 'refused') {
      return sendError(request, reply, {
        status:
          result.code === 'session_not_found'
            ? 404
            : result.code === 'permission_denied'
              ? 403
              : 400,
        code: result.code,
        message: result.message
      });
    }
    return reply.code(result.outcome === 'linked' ? 201 : 200).send({ link: result.link });
  });

  app.get('/api/v1/sessions/:sessionId/resource-links', async (request, reply) => {
    const actor = requireActor(request, reply);
    if ('status' in actor) return reply;
    const { sessionId } = request.params as { sessionId: string };
    const query = request.query as Record<string, string | undefined>;
    const filter: { relation?: SessionResourceRelation; activeOnly?: boolean } = {};
    if (query['relation'] !== undefined) {
      if (!RELATIONS.includes(query['relation'] as SessionResourceRelation)) {
        return sendError(request, reply, {
          status: 400,
          code: 'invalid_request',
          message: '资源关系类型不合法。'
        });
      }
      filter.relation = query['relation'] as SessionResourceRelation;
    }
    if (query['activeOnly'] === '1' || query['activeOnly'] === 'true') filter.activeOnly = true;
    const result = await resources.list({ tenantId: tenantOf(actor) }, actor, sessionId, filter);
    if (!Array.isArray(result)) {
      return sendError(request, reply, {
        status: result.code === 'session_not_found' ? 404 : 403,
        code: result.code,
        message: result.message
      });
    }
    return reply.send({ links: result });
  });

  app.get('/api/v1/sessions/:sessionId/resource-description', async (request, reply) => {
    const actor = requireActor(request, reply);
    if ('status' in actor) return reply;
    const { sessionId } = request.params as { sessionId: string };
    const query = request.query as Record<string, unknown>;
    if (typeof query['resourceId'] !== 'string' || typeof query['versionRef'] !== 'string')
      return sendError(request, reply, {
        status: 400,
        code: 'invalid_request',
        message: '请选择固定资源版本。'
      });
    const description = await resources.describe(
      { tenantId: tenantOf(actor) },
      actor,
      sessionId,
      query['resourceId'],
      query['versionRef']
    );
    if (!description)
      return sendError(request, reply, {
        status: 404,
        code: 'resource_not_found',
        message: '资源版本不存在或不可读。'
      });
    return reply.header('Cache-Control', 'private, no-store').send(description);
  });

  app.get('/api/v1/sessions/:sessionId/resource-content', async (request, reply) => {
    const actor = requireActor(request, reply);
    if ('status' in actor) return reply;
    const { sessionId } = request.params as { sessionId: string };
    const query = request.query as Record<string, unknown>;
    if (typeof query['resourceId'] !== 'string' || typeof query['versionRef'] !== 'string')
      return sendError(request, reply, {
        status: 400,
        code: 'invalid_request',
        message: '请选择固定资源版本。'
      });
    const content = await resources.read(
      { tenantId: tenantOf(actor) },
      actor,
      sessionId,
      query['resourceId'],
      query['versionRef']
    );
    if (!content)
      return sendError(request, reply, {
        status: 404,
        code: 'resource_not_found',
        message: '资源版本不存在或不可读。'
      });
    return reply
      .header('Content-Type', content.mediaType ?? 'application/octet-stream')
      .header(
        'Content-Disposition',
        content.name
          ? `attachment; filename*=UTF-8''${encodeURIComponent(content.name)}`
          : 'attachment'
      )
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('X-Content-Digest', content.digest)
      .send(Buffer.from(content.bytes));
  });

  app.delete('/api/v1/sessions/:sessionId/resource-links/:linkId', async (request, reply) => {
    const actor = requireActor(request, reply);
    if ('status' in actor) return reply;
    const { sessionId, linkId } = request.params as { sessionId: string; linkId: string };
    const result = await resources.unlink({ tenantId: tenantOf(actor) }, actor, sessionId, linkId);
    if (result.outcome === 'refused') {
      return sendError(request, reply, {
        status:
          result.code === 'session_not_found'
            ? 404
            : result.code === 'permission_denied'
              ? 403
              : 400,
        code: result.code,
        message: result.message
      });
    }
    return reply.code(204).send();
  });

  app.post('/api/v1/sessions/:sessionId/content-relations', async (request, reply) => {
    const actor = requireActor(request, reply);
    if ('status' in actor) return reply;
    const { sessionId } = request.params as { sessionId: string };
    const body = request.body as {
      relation?: unknown;
      fromContentRef?: unknown;
      toContentRef?: unknown;
      reason?: unknown;
    };
    if (
      typeof body.relation !== 'string' ||
      !CONTENT_RELATIONS.includes(body.relation as SessionContentRelation) ||
      typeof body.fromContentRef !== 'string' ||
      typeof body.toContentRef !== 'string' ||
      (body.reason !== undefined && typeof body.reason !== 'string')
    ) {
      return sendError(request, reply, {
        status: 400,
        code: 'invalid_request',
        message: '内容关系请求不合法。'
      });
    }
    const result = await resources.relate({ tenantId: tenantOf(actor) }, actor, sessionId, {
      relation: body.relation as SessionContentRelation,
      fromContentRef: body.fromContentRef,
      toContentRef: body.toContentRef,
      createdBy: `human:${actor.id}`,
      ...(body.reason !== undefined ? { reason: body.reason } : {})
    });
    if (result.outcome === 'refused') {
      return sendError(request, reply, {
        status:
          result.code === 'session_not_found'
            ? 404
            : result.code === 'permission_denied'
              ? 403
              : 400,
        code: result.code,
        message: result.message
      });
    }
    return reply.code(201).send({ staled: result.staled });
  });

  app.get('/api/v1/sessions/:sessionId/validations', async (request, reply) => {
    const actor = requireActor(request, reply);
    if ('status' in actor) return reply;
    const { sessionId } = request.params as { sessionId: string };
    const query = request.query as Record<string, string | undefined>;
    if (typeof query['resourceId'] !== 'string' || typeof query['versionRef'] !== 'string') {
      return sendError(request, reply, {
        status: 400,
        code: 'invalid_request',
        message: '缺少资源版本参数。'
      });
    }
    const listed = await resources.list({ tenantId: tenantOf(actor) }, actor, sessionId, {
      activeOnly: true
    });
    if (!Array.isArray(listed)) {
      return sendError(request, reply, {
        status: listed.code === 'session_not_found' ? 404 : 403,
        code: listed.code,
        message: listed.message
      });
    }
    if (
      !listed.some(
        (link) => link.resourceId === query['resourceId'] && link.versionRef === query['versionRef']
      )
    ) {
      return sendError(request, reply, {
        status: 404,
        code: 'resource_not_found',
        message: '资源版本不存在。'
      });
    }
    const validation = await resources.validation(
      { tenantId: tenantOf(actor) },
      sessionId,
      query['resourceId'],
      query['versionRef']
    );
    return reply.send({ validation });
  });

  // ---- Delivery manifests ------------------------------------------------------------------

  if (delivery) {
    app.post('/api/v1/sessions/:sessionId/delivery-manifests', async (request, reply) => {
      const actor = requireActor(request, reply);
      if ('status' in actor) return reply;
      const { sessionId } = request.params as { sessionId: string };
      const body = request.body as {
        manifestId?: unknown;
        items?: unknown;
        targets?: unknown;
      };
      const items = Array.isArray(body.items) ? body.items : null;
      const targets = Array.isArray(body.targets) ? body.targets : null;
      if (
        !items ||
        !targets ||
        (body.manifestId !== undefined && typeof body.manifestId !== 'string') ||
        items.some(
          (i) =>
            typeof i !== 'object' ||
            i === null ||
            typeof (i as { resourceId?: unknown }).resourceId !== 'string' ||
            typeof (i as { versionRef?: unknown }).versionRef !== 'string' ||
            typeof (i as { digest?: unknown }).digest !== 'string'
        )
      ) {
        return sendError(request, reply, {
          status: 400,
          code: 'invalid_request',
          message: '交付清单请求不合法。'
        });
      }
      const result = await delivery.draft({ tenantId: tenantOf(actor) }, actor, sessionId, {
        items: items as { resourceId: string; versionRef: string; digest: string }[],
        targets: targets as Parameters<typeof delivery.draft>[3]['targets'],
        ...(body.manifestId !== undefined ? { manifestId: body.manifestId } : {})
      });
      if (result.outcome === 'refused') {
        return sendError(request, reply, {
          status:
            result.code === 'session_not_found'
              ? 404
              : result.code === 'permission_denied'
                ? 403
                : result.code === 'digest_mismatch'
                  ? 422
                  : 400,
          code: result.code,
          message: result.message
        });
      }
      return reply.code(201).send({ manifest: result.manifest });
    });

    app.get('/api/v1/delivery-manifests/:manifestId', async (request, reply) => {
      const actor = requireActor(request, reply);
      if ('status' in actor) return reply;
      const { manifestId } = request.params as { manifestId: string };
      const manifest = await delivery.get({ tenantId: tenantOf(actor) }, actor, manifestId);
      if (!manifest) {
        return sendError(request, reply, {
          status: 404,
          code: 'manifest_not_found',
          message: '交付清单不存在。'
        });
      }
      return reply.send({ manifest });
    });

    app.post('/api/v1/delivery-manifests/:manifestId/approval', async (request, reply) => {
      const actor = requireActor(request, reply);
      if ('status' in actor) return reply;
      const { manifestId } = request.params as { manifestId: string };
      const result = await delivery.approve({ tenantId: tenantOf(actor) }, actor, manifestId);
      if (result.outcome === 'not_found' || result.outcome === 'not_pending') {
        return sendError(request, reply, {
          status: result.outcome === 'not_found' ? 404 : 409,
          code: result.outcome,
          message: result.outcome === 'not_found' ? '交付清单不存在。' : '清单不在待审批状态。'
        });
      }
      if (result.outcome === 'refused') {
        return sendError(request, reply, {
          status: 403,
          code: result.code,
          message: result.message
        });
      }
      return reply.send({ manifest: result.manifest });
    });

    app.post('/api/v1/delivery-manifests/:manifestId/execution', async (request, reply) => {
      const actor = requireActor(request, reply);
      if ('status' in actor) return reply;
      const { manifestId } = request.params as { manifestId: string };
      const body = request.body as { targetId?: unknown } | undefined;
      if (typeof body?.targetId !== 'string') {
        return sendError(request, reply, {
          status: 400,
          code: 'invalid_request',
          message: '缺少交付目标。'
        });
      }
      const result = await delivery.execute(
        { tenantId: tenantOf(actor) },
        manifestId,
        body.targetId,
        actor
      );
      if (result.outcome === 'not_found') {
        return sendError(request, reply, {
          status: 404,
          code: 'manifest_not_found',
          message: '交付清单或目标不存在。'
        });
      }
      if (result.outcome === 'not_approved') {
        return sendError(request, reply, {
          status: 409,
          code: 'not_approved',
          message: '清单尚未获批，不能执行。'
        });
      }
      if (result.outcome === 'no_channel') {
        // Honest: no production channel registered for this target yet.
        return sendError(request, reply, {
          status: 501,
          code: 'no_channel',
          message: '该交付目标尚无已接入的真实通道。'
        });
      }
      return reply.send({ manifest: result.manifest });
    });

    app.get('/api/v1/delivery-manifests/:manifestId/content', async (request, reply) => {
      const actor = requireActor(request, reply);
      if ('status' in actor) return reply;
      const { manifestId } = request.params as { manifestId: string };
      const query = request.query as Record<string, string | undefined>;
      if (typeof query['resourceId'] !== 'string') {
        return sendError(request, reply, {
          status: 400,
          code: 'invalid_request',
          message: '缺少资源标识。'
        });
      }
      const result = await delivery.download(
        { tenantId: tenantOf(actor) },
        actor,
        manifestId,
        query['resourceId']
      );
      if (result.outcome === 'not_found') {
        return sendError(request, reply, {
          status: 404,
          code: 'manifest_not_found',
          message: '交付清单或条目不存在。'
        });
      }
      if (result.outcome === 'refused') {
        return sendError(request, reply, {
          status: 403,
          code: result.code,
          message: result.message
        });
      }
      reply.header('content-type', 'application/octet-stream');
      reply.header('x-content-digest', result.digest);
      return reply.send(Buffer.from(result.bytes));
    });
  }
}
