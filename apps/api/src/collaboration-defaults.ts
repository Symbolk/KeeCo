import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';

/**
 * Legacy collaboration-defaults self surface (`/api/self/v1/collaboration-defaults`)
 * consumed by the imported settings page: the per-user defaults applied when a
 * new collaboration starts (model preference, permission mode, thinking effort,
 * speed preference, pinned collaboration plugins). Persisted per (tenant, user)
 * in `collaboration_defaults` — same ownership rule as `model_preferences`.
 */

const defaultsSchema = z.object({
  modelPreference: z.string().min(1).max(256),
  permissionMode: z.enum(['always_ask', 'on_demand', 'full_access']),
  thinkingEffort: z.enum(['low', 'standard', 'high']),
  speedPreference: z.enum(['fast', 'balanced', 'stable']),
  pluginIds: z.array(z.string().min(1).max(256)).max(64).optional()
});

const DEFAULTS = {
  modelPreference: 'sophnet/qwen3.7-plus',
  permissionMode: 'on_demand',
  thinkingEffort: 'standard',
  speedPreference: 'stable',
  pluginIds: [] as string[]
} as const;

function unauthorized(reply: FastifyReply, request: FastifyRequest): FastifyReply {
  return reply.code(401).send({
    error: { code: 'E100002', message: 'Authentication required', requestId: request.id }
  });
}

function invalid(reply: FastifyReply, request: FastifyRequest): FastifyReply {
  return reply.code(400).send({
    error: {
      code: 'collaboration_defaults_invalid',
      message: 'Collaboration defaults payload is invalid.',
      requestId: request.id
    }
  });
}

interface DefaultsRow {
  model_preference: string;
  permission_mode: string;
  thinking_effort: string;
  speed_preference: string;
  plugin_ids: unknown;
}

export function registerCollaborationDefaultsRoutes(app: FastifyInstance, pool: Pool): void {
  app.get('/api/self/v1/collaboration-defaults', async (request, reply) => {
    const principal = request.sessionPrincipal;
    if (!principal) return unauthorized(reply, request);
    const result = await pool.query<DefaultsRow>(
      `SELECT model_preference, permission_mode, thinking_effort, speed_preference, plugin_ids
       FROM collaboration_defaults WHERE tenant_id = $1 AND user_id = $2`,
      [principal.user.tenantId, principal.user.id]
    );
    const row = result.rows[0];
    if (!row) return reply.send({ ...DEFAULTS });
    const pluginIds = Array.isArray(row.plugin_ids)
      ? row.plugin_ids.filter((id): id is string => typeof id === 'string')
      : [];
    return reply.send({
      modelPreference: row.model_preference,
      permissionMode: row.permission_mode,
      thinkingEffort: row.thinking_effort,
      speedPreference: row.speed_preference,
      pluginIds
    });
  });

  app.post('/api/self/v1/collaboration-defaults/update', async (request, reply) => {
    const principal = request.sessionPrincipal;
    if (!principal) return unauthorized(reply, request);
    const parsed = defaultsSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, request);
    const body = parsed.data;
    await pool.query(
      `INSERT INTO collaboration_defaults
         (tenant_id, user_id, model_preference, permission_mode, thinking_effort,
          speed_preference, plugin_ids, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, now())
       ON CONFLICT (tenant_id, user_id) DO UPDATE SET
         model_preference = EXCLUDED.model_preference,
         permission_mode = EXCLUDED.permission_mode,
         thinking_effort = EXCLUDED.thinking_effort,
         speed_preference = EXCLUDED.speed_preference,
         plugin_ids = EXCLUDED.plugin_ids,
         updated_at = now()`,
      [
        principal.user.tenantId,
        principal.user.id,
        body.modelPreference,
        body.permissionMode,
        body.thinkingEffort,
        body.speedPreference,
        JSON.stringify(body.pluginIds ?? [])
      ]
    );
    return reply.send({
      modelPreference: body.modelPreference,
      permissionMode: body.permissionMode,
      thinkingEffort: body.thinkingEffort,
      speedPreference: body.speedPreference,
      pluginIds: body.pluginIds ?? []
    });
  });
}
