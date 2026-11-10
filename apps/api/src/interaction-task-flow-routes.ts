/**
 * WP13 step 1 + step 3 — the HTTP surface for browser task flows (flow
 * memory). Thin by design: every route resolves the authoritative owner
 * context from the session principal (accountId → ownerContextOfAccount,
 * the same fail-closed conversion the interaction surface uses), validates,
 * and drives the TaskFlowStore; the Skill system stays the sole revision
 * authority underneath. A session-sourced draft is admitted only after the
 * composition layer PROVES the session belongs to the caller
 * (accountOfAuthentication recheck) — a sessionId from the request body
 * alone proves nothing.
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { browserTaskProfileSchema } from '@keeco/plugins/builtin/browser';
import { SkillError } from '@keeco/plugins/builtin/skills';
import type { InteractionIdentityDirectory } from './interaction-compose.js';
import { TaskFlowError, type TaskFlowStore } from './interaction-task-flows.js';

const paramsSchema = z.strictObject({ skillId: z.string().min(1).max(128) });

const createBodySchema = z.strictObject({
  name: z.string().min(1).max(120),
  description: z.string().max(2_000).default('')
});

const saveDraftBodySchema = z.strictObject({
  profile: browserTaskProfileSchema,
  /** Session provenance — admitted only when the recheck below proves the
   *  session belongs to the calling account. */
  sessionId: z.string().min(1).max(128).optional(),
  expectedContentDigest: z.string().min(1).max(128).nullable().optional()
});

const publishBodySchema = z.strictObject({});

const rollbackBodySchema = z.strictObject({ revisionId: z.string().min(1).max(128) });

const versionsQuerySchema = z.strictObject({});

const readQuerySchema = z.strictObject({
  revisionId: z.string().min(1).max(128).optional(),
  manifestDigest: z.string().min(1).max(128).optional(),
  entryContentDigest: z.string().min(1).max(128).optional()
});

/** The session authenticated but no authoritative account could be resolved
 *  for it (AGENTS.md accountId 边界) — same refusal the interaction surface
 *  makes; never key access by another id space. */
class AccountResolutionRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountResolutionRequiredError';
  }
}

/** The request names a session whose authoritative account is not the
 *  caller — it cannot donate provenance to a draft. */
class SessionNotOwnedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionNotOwnedError';
  }
}

const TASK_FLOW_STATUS: Record<TaskFlowError['code'], number> = {
  task_flow_not_found: 404,
  task_flow_not_published: 404,
  task_flow_not_owner: 403,
  draft_not_a_task_flow: 409,
  draft_missing: 404,
  flow_memory_refused: 422,
  flow_offline_validation_failed: 422,
  task_flow_revision_mismatch: 404
};

const SKILL_STATUS: Partial<Record<SkillError['code'], number>> = {
  skill_not_found: 404,
  revision_not_found: 404,
  skill_conflict: 409,
  skill_archived: 409,
  invalid_draft: 422,
  skill_key_conflict: 409
};

export interface TaskFlowRouteOptions {
  /** The flow store over the pool-backed Skill system; null when the Skill
   *  plane is absent (no database) — routes answer 503 honestly. */
  flows: TaskFlowStore | null;
  directory: InteractionIdentityDirectory | null;
}

export function registerInteractionTaskFlowRoutes(
  app: FastifyInstance,
  options: TaskFlowRouteOptions
) {
  app.register(async (routes) => {
    routes.addHook('onRequest', async (request, reply) => {
      if (!request.sessionPrincipal)
        return reply.code(401).send({
          error: { code: 'authentication_required', message: '需要登录。', requestId: request.id }
        });
    });
    routes.setErrorHandler((error: unknown, request, reply) => {
      if (error instanceof TaskFlowError) {
        const status = TASK_FLOW_STATUS[error.code];
        return reply.code(status).send({
          error: {
            code: error.code,
            message: error.message,
            ...(error.detail === undefined ? {} : { detail: error.detail }),
            requestId: request.id
          }
        });
      }
      if (error instanceof SkillError) {
        const status = SKILL_STATUS[error.code] ?? 503;
        return reply
          .code(status)
          .send({ error: { code: error.code, message: error.message, requestId: request.id } });
      }
      if (error instanceof z.ZodError) {
        return reply.code(400).send({
          error: {
            code: 'invalid_request',
            message: '任务流程请求参数无效。',
            requestId: request.id
          }
        });
      }
      if (error instanceof SessionNotOwnedError) {
        return reply.code(403).send({
          error: {
            code: 'session_not_owned',
            message: error.message,
            requestId: request.id
          }
        });
      }
      if (error instanceof AccountResolutionRequiredError) {
        return reply.code(403).send({
          error: {
            code: 'account_resolution_required',
            message: error.message,
            requestId: request.id
          }
        });
      }
      request.log.error({ err: error }, 'task-flow route failure');
      return reply.code(503).send({
        error: {
          code: 'task_flows_unavailable',
          message: '任务流程服务暂时不可用。',
          requestId: request.id
        }
      });
    });

    /** The authoritative account of the caller; refuses when the session has
     *  none (AGENTS.md accountId 边界 — no fallback id space). */
    const accountIdOf = (request: FastifyRequest): string => {
      const accountId = request.sessionPrincipal!.accountId;
      if (!accountId)
        throw new AccountResolutionRequiredError(
          '会话未能解析到权威账号（accountId），任务流程面拒绝访问。'
        );
      return accountId;
    };
    /** accountId → authoritative {userId, tenantId}: the sanctioned compat
     *  conversion; no fallback id space, absent directory refuses. */
    const ownerOf = async (
      request: FastifyRequest
    ): Promise<{ userId: string; tenantId: string }> => {
      const accountId = accountIdOf(request);
      if (!options.directory)
        throw new AccountResolutionRequiredError('账号目录未组合，任务流程面拒绝访问。');
      const owner = await options.directory.ownerContextOfSubject(accountId);
      if (!owner)
        throw new AccountResolutionRequiredError('账号没有可用的属主上下文，任务流程面拒绝访问。');
      return owner;
    };
    const flows = (_request: FastifyRequest): TaskFlowStore => {
      if (!options.flows) throw new Error('task flow store not composed');
      return options.flows;
    };
    const skillIdOf = (request: FastifyRequest): string =>
      paramsSchema.parse(request.params).skillId;

    routes.get('/api/v1/interactions/task-flows', async (request) => {
      const owner = await ownerOf(request);
      const list = await flows(request).listTaskFlows(owner.tenantId);
      return {
        flows: list.map((skill) => ({
          skillId: skill.id,
          key: skill.key,
          i18n: skill.i18n,
          name: skill.name,
          description: skill.description,
          createdBy: skill.createdBy,
          latestRevisionId: skill.latestRevisionId,
          latestRevisionRevoked: skill.latestRevisionRevoked,
          updatedAt: skill.updatedAt.toISOString()
        }))
      };
    });

    routes.post('/api/v1/interactions/task-flows', async (request, reply) => {
      const body = createBodySchema.parse(request.body);
      const owner = await ownerOf(request);
      const skill = await flows(request).createTaskFlow({
        tenantId: owner.tenantId,
        ownerUserId: owner.userId,
        name: body.name,
        description: body.description
      });
      return reply.code(201).send({ skillId: skill.id, key: skill.key });
    });

    routes.get('/api/v1/interactions/task-flows/:skillId/draft', async (request) => {
      const owner = await ownerOf(request);
      return flows(request).readDraft(owner.tenantId, skillIdOf(request), owner.userId);
    });

    routes.put('/api/v1/interactions/task-flows/:skillId/draft', async (request) => {
      const body = saveDraftBodySchema.parse(request.body);
      const owner = await ownerOf(request);
      // The session-provenance proof (composition layer, not the request):
      // the recheck resolves the session to an authoritative account — it
      // must resolve to THIS account or the draft is not session-sourced.
      if (body.sessionId !== undefined) {
        if (!options.directory)
          throw new AccountResolutionRequiredError('账号目录未组合，任务流程面拒绝访问。');
        const accountId = accountIdOf(request);
        const resolved = await options.directory.subjectOfAuthentication({
          kind: 'account-session',
          accountId,
          sessionId: body.sessionId
        });
        if (resolved !== accountId)
          throw new SessionNotOwnedError('会话不属于当前账号，不能作为任务流程草稿来源。');
      }
      const draft = await flows(request).saveDraft({
        tenantId: owner.tenantId,
        ownerUserId: owner.userId,
        skillId: skillIdOf(request),
        profile: body.profile,
        ...(body.sessionId === undefined ? {} : { sessionId: body.sessionId }),
        ...(body.expectedContentDigest === undefined
          ? {}
          : { expectedContentDigest: body.expectedContentDigest })
      });
      return { contentDigest: draft.contentDigest, updatedAt: draft.updatedAt.toISOString() };
    });

    // 发布 = the owner's explicit confirm action; validation recomputes
    // server-side over the draft (优化版经离线测试后生效).
    routes.post('/api/v1/interactions/task-flows/:skillId/publish', async (request) => {
      publishBodySchema.parse(request.body ?? {});
      const owner = await ownerOf(request);
      const result = await flows(request).publishTaskFlow({
        tenantId: owner.tenantId,
        skillId: skillIdOf(request),
        actor: owner.userId
      });
      return {
        revisionId: result.revision.id,
        revisionNumber: result.revision.revisionNumber,
        manifestDigest: result.revision.manifestDigest,
        action: result.action,
        validation: result.validation
      };
    });

    // 回退： revoke a revision; the effective flow falls back to the newest
    // unrevoked revision, sealed pins keep frozen bytes.
    routes.post('/api/v1/interactions/task-flows/:skillId/rollback', async (request) => {
      const body = rollbackBodySchema.parse(request.body);
      const owner = await ownerOf(request);
      const result = await flows(request).rollbackTaskFlow({
        tenantId: owner.tenantId,
        skillId: skillIdOf(request),
        revisionId: body.revisionId,
        actor: owner.userId
      });
      return {
        revisionId: body.revisionId,
        replayed: result.replayed,
        revokedAt: result.revocation.createdAt.toISOString()
      };
    });

    routes.get('/api/v1/interactions/task-flows/:skillId/versions', async (request) => {
      versionsQuerySchema.parse(request.query ?? {});
      const owner = await ownerOf(request);
      return { versions: await flows(request).listVersions(owner.tenantId, skillIdOf(request)) };
    });

    // The effective flow (or an exact / pinned revision — freeze-the-pin for
    // in-flight runs across a rollback).
    routes.get('/api/v1/interactions/task-flows/:skillId/flow', async (request) => {
      const query = readQuerySchema.parse(request.query ?? {});
      const owner = await ownerOf(request);
      const hasPin = query.manifestDigest !== undefined && query.entryContentDigest !== undefined;
      const snapshot = await flows(request).readTaskFlow({
        tenantId: owner.tenantId,
        skillId: skillIdOf(request),
        ...(query.revisionId === undefined ? {} : { revisionId: query.revisionId }),
        ...(hasPin
          ? {
              pinned: {
                manifestDigest: query.manifestDigest!,
                entryContentDigest: query.entryContentDigest!
              }
            }
          : {})
      });
      return {
        profile: snapshot.profile,
        revisionId: snapshot.revisionId,
        revisionNumber: snapshot.revisionNumber,
        manifestDigest: snapshot.manifestDigest
      };
    });
  });
}
