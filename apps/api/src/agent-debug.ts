import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  AgentPlatformError,
  isAgentDebugRevisionExpired,
  type AgentDebugService
} from '@keeco/agent-platform';
import type { AgentPlatformActor } from './agent-platform.js';

/**
 * Agent debug compile + execution admission REST surface (P19 batch 26).
 * Legacy frontend contract (`agentLifecycle.ts`):
 * - `POST /api/v1/agents/debug-snapshots?agentId=` mints a purpose='debug'
 *   snapshot of the current draft;
 * - `POST /api/v1/agents/debug-snapshots/runtime-revisions?agentId=&agentAuthoringSnapshotId=`
 *   compiles the pinned snapshot into a debug runtime revision;
 * - `POST /api/v1/agents/debug-runtime-revisions/executions?agentId=&agentDebugRuntimeRevisionId=`
 *   admits one execution: the revision must exist, must not be expired and
 *   the requested trigger must be admissible. The admission inserts a REAL
 *   tracked row into agent_executions (runtime authority 'debug') that stays
 *   'pending' until a runtime adapter picks it up — exactly like the
 *   production admission plane, and never a faked run.
 */

export interface AgentDebugRouteOptions {
  debug: AgentDebugService;
  pool: Pool;
  resolveActor: (request: FastifyRequest) => AgentPlatformActor | Promise<AgentPlatformActor>;
}

const ERROR_STATUS: Record<string, number> = {
  agent_graph_unsupported: 422,
  agent_not_found: 404,
  agent_draft_not_found: 404,
  agent_snapshot_not_found: 404,
  agent_candidate_not_found: 404,
  agent_debug_revision_not_found: 404,
  agent_debug_revision_expired: 422,
  agent_debug_trigger_not_admissible: 422,
  agent_invalid: 400,
  agent_version_conflict: 409,
  agent_spec_not_valid: 422
};

function sendError(error: unknown, request: FastifyRequest, reply: FastifyReply): boolean {
  if (!(error instanceof AgentPlatformError)) return false;
  void reply
    .code(ERROR_STATUS[error.code] ?? 500)
    .send({ error: { code: error.code, message: error.message, requestId: request.id } });
  return true;
}

function queryOf(request: FastifyRequest, field: string): string {
  const query = request.query as Record<string, string | undefined>;
  const value = query[field]?.trim();
  if (!value) throw new AgentPlatformError('agent_invalid', `${field} query is required`);
  return value;
}

function toSnapshotView(snapshot: {
  id: string;
  agentId: string;
  purpose: string;
  behaviorDigest: string;
  authorityDigest: string;
  workflowBindings: readonly Record<string, unknown>[];
  viewDigest: string;
}) {
  return {
    id: snapshot.id,
    agentId: snapshot.agentId,
    purpose: snapshot.purpose,
    behaviorDigest: snapshot.behaviorDigest,
    authorityDigest: snapshot.authorityDigest,
    workflowBindings: snapshot.workflowBindings.map((binding) => ({ ...binding })),
    viewDigest: snapshot.viewDigest
  };
}

function toRevisionView(revision: {
  id: string;
  agentId: string;
  snapshotId: string;
  behaviorDigest: string;
  revisionDigest: string;
  planDigest: string;
  executionMode: string;
  memoryConfigured: boolean;
  triggers: readonly { triggerId: string; kind: string }[];
  expiresAt: Date;
}) {
  return {
    id: revision.id,
    agentId: revision.agentId,
    agentAuthoringSnapshotId: revision.snapshotId,
    behaviorDigest: revision.behaviorDigest,
    revisionDigest: revision.revisionDigest,
    executionMode: revision.executionMode,
    memoryConfigured: revision.memoryConfigured,
    triggers: revision.triggers.map((trigger) => ({ ...trigger })),
    expiresAt: revision.expiresAt.toISOString()
  };
}

export function registerAgentDebugRoutes(
  app: FastifyInstance,
  options: AgentDebugRouteOptions
): void {
  const { debug, pool, resolveActor } = options;

  app.post('/api/v1/agents/debug-snapshots', async (request, reply) => {
    const who = await resolveActor(request);
    try {
      const { snapshot, created } = await debug.createDebugSnapshot({
        tenantId: who.tenantId,
        agentId: queryOf(request, 'agentId'),
        actor: who.userId
      });
      return reply.code(created ? 201 : 200).send(toSnapshotView(snapshot));
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.post('/api/v1/agents/debug-snapshots/runtime-revisions', async (request, reply) => {
    const who = await resolveActor(request);
    const query = request.query as Record<string, string | undefined>;
    const body = (request.body ?? {}) as {
      environmentId?: string;
      ttlSeconds?: number;
      candidateId?: string;
    };
    try {
      const snapshotId = query['agentAuthoringSnapshotId']?.trim();
      if (!snapshotId)
        throw new AgentPlatformError('agent_invalid', 'agentAuthoringSnapshotId is required');
      const { revision, created } = await debug.compileDebugRuntimeRevision({
        tenantId: who.tenantId,
        agentId: queryOf(request, 'agentId'),
        snapshotId,
        actor: who.userId,
        ...(body.environmentId !== undefined ? { environmentId: body.environmentId } : {}),
        ...(body.ttlSeconds !== undefined ? { ttlSeconds: body.ttlSeconds } : {}),
        ...(body.candidateId !== undefined ? { candidateId: body.candidateId } : {})
      });
      return reply.code(created ? 201 : 200).send(toRevisionView(revision));
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.post('/api/v1/agents/debug-runtime-revisions/executions', async (request, reply) => {
    const who = await resolveActor(request);
    const body = (request.body ?? {}) as {
      triggerId?: string;
      kind?: string;
      deliveryKey?: string;
      payload?: unknown;
    };
    try {
      const agentId = queryOf(request, 'agentId');
      const revisionId = queryOf(request, 'agentDebugRuntimeRevisionId');
      if (body.payload === undefined)
        throw new AgentPlatformError('agent_invalid', 'payload is required');
      const revision = await debug.getDebugRuntimeRevision(who.tenantId, revisionId);
      if (revision.agentId !== agentId)
        throw new AgentPlatformError('agent_debug_revision_not_found', 'debug revision not found');
      if (isAgentDebugRevisionExpired(revision, new Date()))
        throw new AgentPlatformError(
          'agent_debug_revision_expired',
          'debug runtime revision TTL has passed; recompile before triggering'
        );
      const requestedTriggerId = body.triggerId?.trim() ?? '';
      const trigger =
        requestedTriggerId === ''
          ? revision.triggers[0]!
          : revision.triggers.find((entry) => entry.triggerId === requestedTriggerId);
      if (!trigger)
        throw new AgentPlatformError(
          'agent_debug_trigger_not_admissible',
          'trigger is not admissible for this debug runtime revision'
        );
      if (body.kind !== undefined && body.kind.trim() !== '' && body.kind.trim() !== trigger.kind)
        throw new AgentPlatformError(
          'agent_debug_trigger_not_admissible',
          'trigger kind does not match the admissible trigger'
        );

      const executionId = `aexec_${randomUUID().slice(0, 16)}`;
      await pool.query(
        `INSERT INTO agent_executions
           (id, tenant_id, agent_id, runtime_revision_id, runtime_revision_digest,
            agent_plan_digest, trigger_id, trigger_kind, runtime_authority, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'debug',$9)`,
        [
          executionId,
          who.tenantId,
          agentId,
          revision.id,
          revision.revisionDigest,
          revision.planDigest,
          trigger.triggerId,
          trigger.kind,
          who.userId
        ]
      );
      return reply.code(201).send({
        executionId,
        agentDebugRuntimeRevisionId: revision.id,
        runtimeRevisionDigest: revision.revisionDigest,
        agentPlanDigest: revision.planDigest,
        created: true
      });
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });
}
