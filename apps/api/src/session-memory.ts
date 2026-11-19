import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import type { PeerSessionBinding } from '@keeco/connections';
import { newEntityId } from '@keeco/ids';
import { z } from 'zod';

type Actor = { tenantId: string; userId: string };
export interface SessionMemoryStore {
  read(actor: Actor, sessionId: string): Promise<Record<string, unknown> | null>;
  write(
    actor: Actor,
    sessionId: string,
    input: { text: string; expectedRevision: number },
    peerAccess?: PeerSessionBinding
  ): Promise<Record<string, unknown> | null>;
}
export class PgSessionMemoryStore implements SessionMemoryStore {
  constructor(private readonly pool: Pool) {}
  async read(actor: Actor, sessionId: string) {
    const row = (
      await this.pool.query<{ memory: Record<string, unknown> }>(
        `SELECT s.memory FROM sessions s JOIN session_memberships m ON m.session_id=s.id AND m.tenant_id=s.tenant_id
       WHERE s.id=$1 AND s.tenant_id=$2 AND m.principal_type='human' AND m.principal_id=$3
       AND m.status='active' AND (m.history_grant OR m.role='owner')`,
        [sessionId, actor.tenantId, actor.userId]
      )
    ).rows[0];
    return row?.memory ?? null;
  }
  async write(
    actor: Actor,
    sessionId: string,
    input: { text: string; expectedRevision: number },
    peerAccess?: PeerSessionBinding
  ) {
    const row = (
      await this.pool.query<{ memory: Record<string, unknown> }>(
        `WITH changed AS (UPDATE sessions s SET next_event_seq=next_event_seq+1,
        memory=jsonb_build_object('text',$4::text,'revision',$5::integer+1,'updatedAt',now()),updated_at=now()
       FROM session_memberships m WHERE s.id=$1 AND s.tenant_id=$2 AND s.lifecycle='open'
        AND m.session_id=s.id AND m.tenant_id=s.tenant_id AND m.principal_type='human' AND m.principal_id=$3
        AND m.status='active' AND m.role IN ('owner','editor') AND (m.history_grant OR m.role='owner')
        AND (s.memory->>'revision')::integer=$5 RETURNING s.*), recorded AS (
        INSERT INTO session_events(session_id,seq,event_id,source_kind,source_id,source_event_id,actor_type,actor_id,type,payload,occurred_at)
        SELECT id,next_event_seq-1,$6,'session',id,'memory:'||id||':'||next_event_seq,
        'human',$3,'session.memory.updated',jsonb_build_object('revision',(memory->>'revision')::integer) || $7::jsonb,updated_at FROM changed)
       SELECT memory FROM changed`,
        [
          sessionId,
          actor.tenantId,
          actor.userId,
          input.text,
          input.expectedRevision,
          newEntityId(),
          JSON.stringify({ peerAccess })
        ]
      )
    ).rows[0];
    return row?.memory ?? null;
  }
}

/** Task notes use the same routes, access contract, CAS and durable event on every host. */
export function registerSessionMemoryPortRoutes(
  app: FastifyInstance,
  options: {
    store: SessionMemoryStore;
    resolveActor(request: FastifyRequest): Actor | null;
  }
) {
  app.get('/api/v1/sessions/:sessionId/memory', async (request, reply) => {
    const actor = options.resolveActor(request);
    if (!actor) return reply.code(401).send({ error: { code: 'authentication_required' } });
    const { sessionId } = request.params as { sessionId: string };
    const memory = await options.store.read(actor, sessionId);
    return memory
      ? { sessionId, ...memory }
      : reply.code(404).send({ error: { code: 'session_not_found' } });
  });
  app.post('/api/v1/sessions/:sessionId/memory', { bodyLimit: 1 << 20 }, async (request, reply) => {
    const actor = options.resolveActor(request);
    if (!actor) return reply.code(401).send({ error: { code: 'authentication_required' } });
    const input = z
      .strictObject({ text: z.string().max(131072), expectedRevision: z.number().int().positive() })
      .safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: { code: 'session_memory_invalid' } });
    const { sessionId } = request.params as { sessionId: string };
    const memory = await options.store.write(actor, sessionId, input.data);
    return memory
      ? { sessionId, ...memory }
      : reply.code(409).send({ error: { code: 'session_memory_conflict' } });
  });
}
export function registerSessionMemoryRoutes(app: FastifyInstance, pool: Pool) {
  registerSessionMemoryPortRoutes(app, {
    store: new PgSessionMemoryStore(pool),
    resolveActor: (request) => {
      const user = request.sessionPrincipal?.user;
      return user ? { tenantId: user.tenantId, userId: user.id } : null;
    }
  });
}
