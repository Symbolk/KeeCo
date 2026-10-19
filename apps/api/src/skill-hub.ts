import { z } from 'zod';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  SkillError,
  SkillHubError,
  type HubAcquisitionRecord,
  type SkillHubAcquisitionService,
  type SkillHubClient
} from '@keeco/plugins/builtin/skills';

/**
 * Skill Hub REST surface (§7.3 of the 2026-10-01 handoff). These are NEW
 * internal endpoints — they are not upstream hub routes. sourceKey is always
 * a backend-configured source key and remoteAssetId is always an upstream
 * UUID; no arbitrary URL is accepted from the client. Search is a read; an
 * acquisition (preview/confirm) is a workspace content write. Install state
 * comes from local acquisition receipts, never from remote counters.
 */

export interface SkillHubRouteOptions {
  /** Per-tenant factories: the hub API key is a tenant credential, so the
   *  client (and its cache) never crosses tenants. null = unconfigured. */
  clientFor: (tenantId: string) => SkillHubClient | null;
  acquisitionsFor: (tenantId: string) => SkillHubAcquisitionService | null;
  /** Sealed credential writer; null = the admin route answers honestly. */
  credentialWriter: {
    save(tenantId: string, sourceKey: string, apiKey: string): Promise<void>;
    remove(tenantId: string, sourceKey: string): Promise<boolean>;
    preview(tenantId: string, sourceKey: string): Promise<string | null>;
  } | null;
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

const READ = 'workspace.access';
const WRITE = 'workspace.content.manage';

const ERROR_STATUS: Record<string, number> = {
  hub_invalid_request: 400,
  hub_source_not_configured: 404,
  hub_not_found: 404,
  hub_version_not_found: 404,
  hub_rate_limited: 429,
  hub_payload_too_large: 413,
  hub_package_too_large: 413,
  hub_source_conflict: 409,
  hub_archive_unsafe: 422,
  hub_entry_invalid: 422,
  hub_asset_bounds_exceeded: 422,
  hub_timeout: 504,
  hub_unreachable: 502,
  hub_http_error: 502,
  hub_business_error: 502,
  hub_protocol_error: 502,
  hub_redirect_refused: 502,
  hub_digest_mismatch: 502,
  hub_unauthorized: 502,
  hub_forbidden: 502,
  hub_credential_unavailable: 503,
  hub_artifact_unavailable: 503,
  hub_import_failed: 500
};

function fail(reply: FastifyReply, code: string, message: string, status: number): FastifyReply {
  return reply.code(status).send({ error: { code, message } });
}

function sendHubError(error: unknown, reply: FastifyReply): FastifyReply {
  if (error instanceof SkillHubError) {
    return fail(reply, error.code, error.message, ERROR_STATUS[error.code] ?? 500);
  }
  if (error instanceof SkillError) {
    const status =
      error.code === 'skill_not_found' || error.code === 'revision_not_found'
        ? 404
        : error.code === 'skill_revoked'
          ? 409
          : 400;
    return fail(reply, error.code, error.message, status);
  }
  return fail(reply, 'hub_unavailable', 'Skill hub service is unavailable.', 503);
}

function acquisitionWire(record: HubAcquisitionRecord, token?: string): Record<string, unknown> {
  return {
    id: record.id,
    ...(token !== undefined ? { token } : {}),
    status: record.status,
    sourceKey: record.sourceKey,
    remoteAssetId: record.remoteAssetId,
    ...(record.publishSource ? { publishSource: record.publishSource } : {}),
    requestedVersion: record.requestedVersion,
    actualVersion: record.actualVersion,
    archiveDigest: record.archiveDigest,
    manifestDigest: record.manifestDigest,
    entryContentDigest: record.entryContentDigest,
    integrity: record.declaredDigest ? 'declared' : record.archiveDigest ? 'snapshot' : null,
    findings: record.findings,
    failure: record.failure,
    installable: record.installable,
    localSkillId: record.localSkillId,
    localRevisionId: record.localRevisionId,
    publicationDigest: record.publicationDigest,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  };
}

export function registerSkillHubRoutes(app: FastifyInstance, options: SkillHubRouteOptions): void {
  const { clientFor, acquisitionsFor, credentialWriter, authorize, resolveActor } = options;

  const requireActor = async (
    request: FastifyRequest,
    permission: string
  ): Promise<{ tenantId: string; userId: string } | null> => {
    const actor = resolveActor(request);
    if (!actor) return null;
    if (permission !== '' && !(await authorize(actor, permission))) return null;
    return actor;
  };

  const requireClient = (tenantId: string): SkillHubClient => {
    const client = clientFor(tenantId);
    if (client === null)
      throw new SkillHubError('hub_source_not_configured', 'No hub source is configured.');
    return client;
  };

  const requireAcquisitions = (tenantId: string): SkillHubAcquisitionService => {
    const acquisitions = acquisitionsFor(tenantId);
    if (acquisitions === null)
      throw new SkillHubError('hub_source_not_configured', 'Skill hub acquisition is unavailable.');
    return acquisitions;
  };

  const installedIndex = async (
    tenantId: string,
    sourceKey: string
  ): Promise<Map<string, { skillId: string; revisionId: string; version: string | null }>> => {
    const acquisitions = acquisitionsFor(tenantId);
    if (!acquisitions) return new Map();
    const installed = await acquisitions.listInstalled(tenantId);
    const index = new Map<
      string,
      { skillId: string; revisionId: string; version: string | null }
    >();
    for (const { record, skill, revision } of installed) {
      if (record.sourceKey !== sourceKey || !record.localSkillId || !record.localRevisionId)
        continue;
      // A discovery launch must use the installed pin's own lifecycle facts.
      if (
        !skill ||
        skill.status !== 'active' ||
        revision?.id !== record.localRevisionId ||
        revision.status !== 'ready' ||
        revision.revoked
      )
        continue;
      // The owner lists newest receipts first. Older valid installations must
      // remain selectable in history without replacing the discovery launch.
      if (index.has(record.remoteAssetId)) continue;
      index.set(record.remoteAssetId, {
        skillId: record.localSkillId,
        revisionId: record.localRevisionId,
        version: record.actualVersion
      });
    }
    return index;
  };

  // ---- sources / search ----
  app.get('/api/v1/skills/hub/sources', async (request, reply) => {
    try {
      const actor = await requireActor(request, READ);
      if (!actor) return fail(reply, 'skill_unauthorized', 'Authentication is required.', 401);
      const client = clientFor(actor.tenantId);
      if (!client)
        return fail(reply, 'hub_source_not_configured', 'No hub source is configured.', 404);
      return reply.send({
        data: client.listSources().map((source) => ({ key: source.key, origin: source.origin }))
      });
    } catch (error) {
      return sendHubError(error, reply);
    }
  });

  app.post('/api/v1/skills/hub/search', async (request, reply) => {
    try {
      const actor = await requireActor(request, READ);
      if (!actor) return fail(reply, 'skill_unauthorized', 'Authentication is required.', 401);
      const parsed = z
        .strictObject({
          sourceKey: z.string().min(1).max(64),
          page: z.number().int().min(1).max(100_000).optional(),
          rows: z.number().int().min(1).max(1_000).optional(),
          queryInfo: z.string().min(1).max(128).optional(),
          publishSource: z
            .enum(['skillhub', 'clawhub', 'community', 'linkee-kaiwu', 'linkee-zhiyu', 'linkee'])
            .optional(),
          assetTagIds: z.array(z.string().min(1).max(64)).max(20).optional()
        })
        .safeParse(request.body);
      if (!parsed.success)
        return fail(reply, 'hub_invalid_request', 'Search request is invalid.', 400);
      const installed = await installedIndex(actor.tenantId, parsed.data.sourceKey);
      const page = await requireClient(actor.tenantId).search(parsed.data.sourceKey, {
        page: parsed.data.page,
        rows: parsed.data.rows,
        queryInfo: parsed.data.queryInfo,
        publishSource: parsed.data.publishSource,
        assetTagIds: parsed.data.assetTagIds
      });
      return reply.send({
        data: {
          ...page,
          // Each item carries the source it was found through: the drawer
          // addresses detail/filesystem/preview by the item's own source,
          // and a federated client never has to guess it from context.
          items: page.items.map((item) => ({
            ...item,
            sourceKey: parsed.data.sourceKey,
            installed: installed.get(item.remoteAssetId) ?? null
          }))
        }
      });
    } catch (error) {
      return sendHubError(error, reply);
    }
  });

  app.get('/api/v1/skills/hub/:sourceKey/items/:remoteAssetId', async (request, reply) => {
    try {
      const actor = await requireActor(request, READ);
      if (!actor) return fail(reply, 'skill_unauthorized', 'Authentication is required.', 401);
      const params = request.params as { sourceKey: string; remoteAssetId: string };
      const [detail, installed] = await Promise.all([
        requireClient(actor.tenantId).detail(params.sourceKey, params.remoteAssetId),
        installedIndex(actor.tenantId, params.sourceKey)
      ]);
      return reply.send({
        data: {
          ...detail,
          installed: installed.get(params.remoteAssetId) ?? null
        }
      });
    } catch (error) {
      return sendHubError(error, reply);
    }
  });

  app.get(
    '/api/v1/skills/hub/:sourceKey/items/:remoteAssetId/filesystem',
    async (request, reply) => {
      try {
        const actor = await requireActor(request, READ);
        if (!actor) return fail(reply, 'skill_unauthorized', 'Authentication is required.', 401);
        const params = request.params as { sourceKey: string; remoteAssetId: string };
        const query = request.query as { version?: string };
        const version = (query.version ?? '').trim();
        if (version === '')
          return fail(reply, 'hub_invalid_request', 'A concrete version is required.', 400);
        // The download URL never reaches the browser; acquisition goes
        // through the server-side preview/confirm exchange.
        const view = await requireClient(actor.tenantId).filesystem(
          params.sourceKey,
          params.remoteAssetId,
          version
        );
        return reply.send({
          data: {
            ...view,
            download: {
              kind: view.download.kind,
              digest: view.download.digest,
              bytes: view.download.bytes
            }
          }
        });
      } catch (error) {
        return sendHubError(error, reply);
      }
    }
  );

  app.get('/api/v1/skills/hub/:sourceKey/items/:remoteAssetId/file', async (request, reply) => {
    try {
      const actor = await requireActor(request, READ);
      if (!actor) return fail(reply, 'skill_unauthorized', 'Authentication is required.', 401);
      const params = request.params as { sourceKey: string; remoteAssetId: string };
      const query = request.query as { version?: string; path?: string };
      const version = (query.version ?? '').trim();
      const path = (query.path ?? '').trim();
      if (version === '' || path === '')
        return fail(reply, 'hub_invalid_request', 'Version and path are required.', 400);
      const preview = await requireClient(actor.tenantId).filePreview(
        params.sourceKey,
        params.remoteAssetId,
        version,
        path
      );
      return reply.send({ data: preview });
    } catch (error) {
      return sendHubError(error, reply);
    }
  });

  // ---- acquisitions ----
  app.post('/api/v1/skills/hub/acquisitions/preview', async (request, reply) => {
    try {
      const actor = await requireActor(request, WRITE);
      if (!actor)
        return fail(reply, 'skill_forbidden', 'Skill management permission is required.', 403);
      const parsed = z
        .strictObject({
          sourceKey: z.string().min(1).max(64),
          remoteAssetId: z
            .string()
            .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
          version: z.string().min(1).max(128)
        })
        .safeParse(request.body);
      if (!parsed.success)
        return fail(reply, 'hub_invalid_request', 'Acquisition preview request is invalid.', 400);
      const preview = await requireAcquisitions(actor.tenantId).preview({
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        sourceKey: parsed.data.sourceKey,
        remoteAssetId: parsed.data.remoteAssetId,
        version: parsed.data.version
      });
      return reply.code(201).send({
        data: {
          ...acquisitionWire(preview.record, preview.record.token),
          entryHead: preview.entryHead,
          files: preview.files,
          alreadyInstalled: preview.alreadyInstalled
            ? {
                skillId: preview.alreadyInstalled.localSkillId,
                revisionId: preview.alreadyInstalled.localRevisionId,
                version: preview.alreadyInstalled.actualVersion
              }
            : null
        }
      });
    } catch (error) {
      return sendHubError(error, reply);
    }
  });

  app.post('/api/v1/skills/hub/acquisitions', async (request, reply) => {
    try {
      const actor = await requireActor(request, WRITE);
      if (!actor)
        return fail(reply, 'skill_forbidden', 'Skill management permission is required.', 403);
      const parsed = z
        .strictObject({
          acquisitionId: z.string().min(1).max(64).optional(),
          token: z.string().min(1).max(128).optional()
        })
        .safeParse(request.body);
      if (!parsed.success || (!parsed.data.acquisitionId && !parsed.data.token))
        return fail(reply, 'hub_invalid_request', 'An acquisition id or token is required.', 400);
      const record = await requireAcquisitions(actor.tenantId).confirm({
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        acquisitionId: parsed.data.acquisitionId,
        token: parsed.data.token
      });
      return reply.code(201).send({ data: acquisitionWire(record) });
    } catch (error) {
      return sendHubError(error, reply);
    }
  });

  app.get('/api/v1/skills/hub/acquisitions/:id', async (request, reply) => {
    try {
      const actor = await requireActor(request, READ);
      if (!actor) return fail(reply, 'skill_unauthorized', 'Authentication is required.', 401);
      const id = (request.params as { id: string }).id;
      const record = await requireAcquisitions(actor.tenantId).status(actor.tenantId, id);
      if (!record) return fail(reply, 'hub_not_found', 'Hub acquisition was not found.', 404);
      return reply.send({ data: acquisitionWire(record) });
    } catch (error) {
      return sendHubError(error, reply);
    }
  });

  app.get('/api/v1/skills/hub/installed', async (request, reply) => {
    try {
      const actor = await requireActor(request, READ);
      if (!actor) return fail(reply, 'skill_unauthorized', 'Authentication is required.', 401);
      const installed = await requireAcquisitions(actor.tenantId).listInstalled(actor.tenantId);
      return reply.send({
        data: installed.map(({ record, skill, revision }) => ({
          acquisitionId: record.id,
          sourceKey: record.sourceKey,
          remoteAssetId: record.remoteAssetId,
          version: record.actualVersion,
          archiveDigest: record.archiveDigest,
          skill,
          revisionId: record.localRevisionId,
          revision,
          publicationDigest: record.publicationDigest,
          installedAt: record.updatedAt
        }))
      });
    } catch (error) {
      return sendHubError(error, reply);
    }
  });

  // ---- credentials (sealed; plaintext never stored or echoed) ----
  app.put('/api/v1/skills/hub/credentials', async (request, reply) => {
    try {
      const actor = await requireActor(request, WRITE);
      if (!actor)
        return fail(reply, 'skill_forbidden', 'Skill management permission is required.', 403);
      const parsed = z
        .strictObject({
          sourceKey: z.string().min(1).max(64),
          apiKey: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/)
        })
        .safeParse(request.body);
      if (!parsed.success)
        return fail(reply, 'hub_invalid_request', 'Credential request is invalid.', 400);
      if (!credentialWriter)
        return fail(reply, 'hub_credential_unavailable', 'Credential storage is unavailable.', 503);
      await credentialWriter.save(actor.tenantId, parsed.data.sourceKey, parsed.data.apiKey);
      return reply.code(204).send();
    } catch (error) {
      return sendHubError(error, reply);
    }
  });

  app.delete('/api/v1/skills/hub/credentials', async (request, reply) => {
    try {
      const actor = await requireActor(request, WRITE);
      if (!actor)
        return fail(reply, 'skill_forbidden', 'Skill management permission is required.', 403);
      const sourceKey = ((request.query as { sourceKey?: string }).sourceKey ?? '').trim();
      if (sourceKey === '')
        return fail(reply, 'hub_invalid_request', 'sourceKey is required.', 400);
      if (!credentialWriter)
        return fail(reply, 'hub_credential_unavailable', 'Credential storage is unavailable.', 503);
      if (!(await credentialWriter.remove(actor.tenantId, sourceKey)))
        return fail(reply, 'hub_not_found', 'No credential is stored for this source.', 404);
      return reply.code(204).send();
    } catch (error) {
      return sendHubError(error, reply);
    }
  });

  app.get('/api/v1/skills/hub/credentials', async (request, reply) => {
    try {
      const actor = await requireActor(request, WRITE);
      if (!actor)
        return fail(reply, 'skill_forbidden', 'Skill management permission is required.', 403);
      const sourceKey = ((request.query as { sourceKey?: string }).sourceKey ?? '').trim();
      if (sourceKey === '')
        return fail(reply, 'hub_invalid_request', 'sourceKey is required.', 400);
      if (!credentialWriter)
        return fail(reply, 'hub_credential_unavailable', 'Credential storage is unavailable.', 503);
      return reply.send({
        data: { sourceKey, masked: await credentialWriter.preview(actor.tenantId, sourceKey) }
      });
    } catch (error) {
      return sendHubError(error, reply);
    }
  });

  // ---- use facts (client may only attest discovery; backend facts come
  // from real dispatch evidence recorded by the execution authority) ----
  app.get('/api/v1/skills/hub/use-facts', async (request, reply) => {
    try {
      const actor = await requireActor(request, READ);
      if (!actor) return fail(reply, 'skill_unauthorized', 'Authentication is required.', 401);
      const query = request.query as Record<string, string | undefined>;
      const useKind = query.useKind;
      if (useKind !== undefined && !['discovered', 'read', 'applied'].includes(useKind))
        return fail(
          reply,
          'hub_invalid_request',
          'useKind must be discovered, read or applied.',
          400
        );
      const limit = Number(query.limit ?? '100');
      if (!Number.isInteger(limit) || limit < 1 || limit > 500)
        return fail(reply, 'hub_invalid_request', 'limit must be an integer in [1, 500].', 400);
      const facts = await requireAcquisitions(actor.tenantId).listUseFacts(actor.tenantId, {
        ...((await authorize(actor, WRITE)) ? {} : { principalUserId: actor.userId }),
        ...(query.skillId ? { skillId: query.skillId } : {}),
        ...(query.sessionId ? { sessionId: query.sessionId } : {}),
        ...(query.runId ? { runId: query.runId } : {}),
        ...(useKind ? { useKind: useKind as 'discovered' | 'read' | 'applied' } : {}),
        limit
      });
      return reply.send({
        data: facts.map((fact) => ({
          id: fact.id,
          principalUserId: fact.principalUserId,
          sessionId: fact.sessionId,
          runId: fact.runId,
          skillId: fact.skillId,
          revisionId: fact.revisionId,
          entryContentDigest: fact.entryContentDigest,
          referenceDigests: fact.referenceDigests,
          useKind: fact.useKind,
          createdAt: fact.createdAt
        }))
      });
    } catch (error) {
      return sendHubError(error, reply);
    }
  });

  app.post('/api/v1/skills/hub/use-facts', async (request, reply) => {
    try {
      const actor = await requireActor(request, READ);
      if (!actor) return fail(reply, 'skill_unauthorized', 'Authentication is required.', 401);
      const parsed = z
        .strictObject({
          skillId: z.string().min(1).max(64),
          revisionId: z.string().min(1).max(64).optional(),
          sessionId: z.string().min(1).max(64).optional(),
          // Absent means discovered — the only kind the client may attest.
          useKind: z.literal('discovered').optional()
        })
        .safeParse(request.body);
      if (!parsed.success)
        return fail(
          reply,
          'hub_invalid_request',
          'Only discovery can be attested from the client; read and applied facts are recorded by the backend from real evidence.',
          400
        );
      const result = await requireAcquisitions(actor.tenantId).recordUse({
        tenantId: actor.tenantId,
        principalUserId: actor.userId,
        skillId: parsed.data.skillId,
        revisionId: parsed.data.revisionId ?? null,
        sessionId: parsed.data.sessionId ?? null,
        useKind: 'discovered',
        dedupeKey: `discovered:${actor.userId}:${parsed.data.skillId}:${
          parsed.data.sessionId ?? 'none'
        }`
      });
      return reply.code(result === 'created' ? 201 : 200).send({ data: { result } });
    } catch (error) {
      return sendHubError(error, reply);
    }
  });
}
