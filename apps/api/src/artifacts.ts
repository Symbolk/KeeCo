import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ArtifactError, type ArtifactRecord, type ArtifactService } from '@keeco/artifacts';
import { REPORT_MEDIA_TYPE } from '@keeco/plugins/builtin/research';

/**
 * Artifact REST surface (P13 batch 2). Session-guarded, tenant-scoped: any
 * authenticated principal may upload/read within their own tenant; the tenant
 * boundary is the isolation. Server-side blob keys/paths NEVER appear in
 * responses. Uploads stream the raw body (application/octet-stream passthrough)
 * — no buffering, no size cap here; quota policy belongs to P01/P09 layers.
 */

export interface ArtifactActor {
  readonly tenantId: string;
  readonly userId: string;
}

export interface ArtifactRouteOptions {
  service: ArtifactService;
  resolveActor: (request: FastifyRequest) => ArtifactActor | Promise<ArtifactActor>;
}

const ERROR_STATUS: Record<string, number> = {
  artifact_not_found: 404,
  artifact_gone: 410,
  artifact_digest_mismatch: 422,
  artifact_invalid: 400,
  artifact_write_failed: 500,
  artifact_metadata_commit_failed: 500
};

function toPublic(record: ArtifactRecord) {
  return {
    artifactId: record.id,
    tenantId: record.tenantId,
    name: record.name,
    mediaType: record.mediaType,
    sizeBytes: record.sizeBytes,
    digest: record.digest,
    status: record.status,
    failureReason: record.failureReason,
    createdBy: record.createdBy,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    deletedAt: record.deletedAt?.toISOString() ?? null
  };
}

function fail(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  message: string
): FastifyReply {
  return reply.code(status).send({ error: { code, message, requestId: request.id } });
}

function sendArtifactError(error: unknown, request: FastifyRequest, reply: FastifyReply): boolean {
  if (!(error instanceof ArtifactError)) return false;
  fail(reply, request, ERROR_STATUS[error.code] ?? 500, error.code, error.message);
  return true;
}

async function* streamToIterable(stream: NodeJS.ReadableStream): AsyncIterable<Uint8Array> {
  for await (const chunk of stream) {
    yield typeof chunk === 'string' ? new TextEncoder().encode(chunk) : (chunk as Uint8Array);
  }
}

export function registerArtifactRoutes(app: FastifyInstance, options: ArtifactRouteOptions): void {
  const { service, resolveActor } = options;

  // Raw byte passthrough for uploads; the service streams it to the blob store.
  app.addContentTypeParser('application/octet-stream', (_request, payload, done) => {
    // Function parser (no parseAs): `payload` is the raw request stream; passing
    // it through keeps request.body streaming instead of buffering the upload.
    done(null, payload);
  });

  app.post('/api/v1/artifacts', async (request, reply) => {
    const who = await resolveActor(request);
    const headers = request.headers;
    const name = typeof headers['x-artifact-name'] === 'string' ? headers['x-artifact-name'] : '';
    const mediaType =
      typeof headers['x-artifact-media-type'] === 'string'
        ? headers['x-artifact-media-type']
        : 'application/octet-stream';
    const idempotencyKey =
      typeof headers['x-idempotency-key'] === 'string' ? headers['x-idempotency-key'] : undefined;
    const expectedDigest =
      typeof headers['x-expected-digest'] === 'string' ? headers['x-expected-digest'] : undefined;
    if (name.trim() === '') {
      return fail(reply, request, 400, 'artifact_invalid', 'x-artifact-name header is required');
    }
    if (request.body === undefined || request.body === null) {
      return fail(reply, request, 400, 'artifact_invalid', 'request body bytes are required');
    }
    try {
      const { record, replayed } = await service.put({
        tenantId: who.tenantId,
        name,
        mediaType,
        content: streamToIterable(request.body as NodeJS.ReadableStream),
        createdBy: who.userId,
        ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
        ...(expectedDigest !== undefined ? { expectedDigest } : {})
      });
      return reply.code(replayed ? 200 : 201).send(toPublic(record));
    } catch (error) {
      if (sendArtifactError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.get('/api/v1/artifacts', async (request) => {
    const who = await resolveActor(request);
    const query = request.query as Record<string, string | undefined>;
    const limit = Math.min(Math.max(Number(query['limit'] ?? 50) || 50, 1), 200);
    const status = query['status'];
    const rows = await service.list(who.tenantId, {
      limit,
      ...(status !== undefined ? { status } : {})
    });
    return {
      data: rows
        .filter(
          (record) => record.mediaType !== REPORT_MEDIA_TYPE || record.createdBy === who.userId
        )
        .map(toPublic)
    };
  });

  app.get('/api/v1/artifacts/:artifactId', async (request, reply) => {
    const who = await resolveActor(request);
    const { artifactId } = request.params as { artifactId: string };
    try {
      const record = await service.get(who.tenantId, artifactId);
      if (record.mediaType === REPORT_MEDIA_TYPE && record.createdBy !== who.userId)
        throw new ArtifactError('artifact_not_found', 'Artifact not found');
      return toPublic(record);
    } catch (error) {
      if (sendArtifactError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.get('/api/v1/artifacts/:artifactId/content', async (request, reply) => {
    const who = await resolveActor(request);
    const { artifactId } = request.params as { artifactId: string };
    try {
      const record = await service.get(who.tenantId, artifactId);
      if (record.mediaType === REPORT_MEDIA_TYPE && record.createdBy !== who.userId)
        throw new ArtifactError('artifact_not_found', 'Artifact not found');
      const { stream } = await service.open(who.tenantId, artifactId);
      reply.hijack();
      reply.raw.writeHead(200, {
        'content-type': record.mediaType,
        'content-length': record.sizeBytes,
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(record.name)}`,
        'x-content-sha256': record.digest ?? ''
      });
      for await (const chunk of stream) {
        if (!reply.raw.write(chunk)) {
          await new Promise((resolveDrain) => reply.raw.once('drain', resolveDrain));
        }
      }
      reply.raw.end();
      return reply;
    } catch (error) {
      if (sendArtifactError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.delete('/api/v1/artifacts/:artifactId', async (request, reply) => {
    const who = await resolveActor(request);
    const { artifactId } = request.params as { artifactId: string };
    try {
      const record = await service.get(who.tenantId, artifactId);
      if (record.mediaType === REPORT_MEDIA_TYPE && record.createdBy !== who.userId)
        throw new ArtifactError('artifact_not_found', 'Artifact not found');
      return toPublic(await service.remove(who.tenantId, artifactId));
    } catch (error) {
      if (sendArtifactError(error, request, reply)) return reply;
      throw error;
    }
  });
}
