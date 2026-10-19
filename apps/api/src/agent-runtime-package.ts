import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AgentPlatformError,
  PackageManifestIssueError,
  type OCIImageInspection,
  type OCIRegistryCredentials,
  type RuntimePackageDraftService,
  type RuntimePackageDraftView,
  type RuntimePackageImageService
} from '@keeco/plugins/builtin/agents';

/**
 * Runtime package draft REST surface (P12c batch 6 b-3a/b-3c). Paths and wire
 * shapes follow the legacy frontend contract
 * (`/api/v1/agents/runtime-package-draft*`, `/api/v1/runtime-package-images/*`):
 * - `GET /runtime-package-draft?agentId=` returns the stored draft or the
 *   embedded baseline package (source='package', version=0);
 * - `POST /runtime-package-draft/upsert?agentId=` is the admin-only CAS write
 *   ({expectedVersion, manifest} — manifest is the manifest object, or a raw
 *   YAML/JSON string);
 * - `POST /runtime-package-draft/validation?agentId=` runs the admission
 *   decode and reports contract issues as data ({valid, digest,
 *   canonicalJson, issues}), never as a 400;
 * - `POST /runtime-package-draft/compilation?agentId=` compiles the posted
 *   manifest or the current draft view (b-3b);
 * - the image endpoints (b-3c) mirror the legacy inspector/imageSources
 *   ports: without an adapter every capability fails bounded with 503
 *   runtime_package_image_unavailable (the legacy plain
 *   ErrArtifactBuildUnavailable surfaced as a generic 500 — treated as a
 *   legacy defect per the bounded-failure rule). `image-file-inventory`
 *   answers with the legacy TOP-LEVEL {directory, data, truncated} envelope.
 */

export interface AgentRuntimePackageRouteOptions {
  drafts: RuntimePackageDraftService;
  /** Image inspection ports (b-3c); null/absent = bounded 503 on every image path. */
  images?: RuntimePackageImageService | null;
  resolveActor: (
    request: FastifyRequest
  ) =>
    | { tenantId: string; userId: string; admin: boolean }
    | Promise<{ tenantId: string; userId: string; admin: boolean }>;
}

const ERROR_STATUS: Record<string, number> = {
  agent_not_found: 404,
  agent_draft_not_found: 404,
  agent_invalid: 400,
  agent_runtime_package_key_missing: 400,
  agent_runtime_package_manifest_required: 400,
  agent_runtime_package_manifest_invalid: 400,
  agent_authoring_draft_invalid: 400,
  runtime_package_compile_agent_required: 400,
  runtime_package_compile_invalid: 400,
  agent_runtime_package_image_file_source_invalid: 400,
  agent_runtime_package_image_reference_invalid: 400,
  agent_runtime_package_image_registry_unauthorized: 403,
  agent_runtime_package_image_not_found: 404,
  agent_runtime_package_draft_version_conflict: 409,
  agent_runtime_package_draft_digest_mismatch: 409,
  runtime_package_compiler_unavailable: 503,
  runtime_package_image_unavailable: 503,
  agent_runtime_package_image_registry_unavailable: 503,
  construction_unavailable: 503
};

function fail(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  message: string
): FastifyReply {
  return reply.code(status).send({ error: { code, message, requestId: request.id } });
}

function sendError(error: unknown, request: FastifyRequest, reply: FastifyReply): boolean {
  if (error instanceof PackageManifestIssueError) {
    // Legacy mapRuntimePackageManifestError: manifest issues on read/write
    // surface as a 400 with the stable manifest_invalid code.
    fail(reply, request, 400, 'agent_runtime_package_manifest_invalid', error.issueMessage);
    return true;
  }
  if (!(error instanceof AgentPlatformError)) return false;
  fail(reply, request, ERROR_STATUS[error.code] ?? 500, error.code, error.message);
  return true;
}

function queryOf(request: FastifyRequest, field: string): string {
  const query = request.query as Record<string, string | undefined>;
  const value = query[field]?.trim();
  if (!value) {
    throw new AgentPlatformError(
      'agent_runtime_package_manifest_required',
      `${field} query is required`
    );
  }
  return value;
}

/** Wire shape: manifest is the canonical-JSON object, not the text. */
function toDraftView(view: RuntimePackageDraftView) {
  return {
    data: {
      agentId: view.agentId,
      packageKey: view.packageKey,
      manifest: JSON.parse(view.manifest) as unknown,
      digest: view.digest,
      version: view.version,
      source: view.source
    }
  };
}

/** Accept the manifest object (frontend contract) or a raw YAML/JSON string. */
function manifestBody(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  return JSON.stringify(value);
}

/** Legacy mapInspectRuntimePackageImageCredentials. */
function credentialsOf(value: unknown): OCIRegistryCredentials | null {
  if (value === undefined || value === null || typeof value !== 'object') return null;
  const body = value as { username?: unknown; password?: unknown };
  return {
    username: typeof body.username === 'string' ? body.username : '',
    password: typeof body.password === 'string' ? body.password : ''
  };
}

/** Legacy mapRuntimePackageImageInspection (wire shape, camelCase). */
function toInspectionView(view: OCIImageInspection) {
  return {
    requestedReference: view.requestedReference,
    resolvedImageRef: view.resolvedImageRef,
    digest: view.digest,
    architecture: view.architecture,
    os: view.os,
    metadata: {
      manifestMediaType: view.metadata.manifestMediaType,
      manifestSizeBytes: view.metadata.manifestSizeBytes,
      artifactType: view.metadata.artifactType,
      config: {
        digest: view.metadata.config.digest,
        mediaType: view.metadata.config.mediaType,
        sizeBytes: view.metadata.config.sizeBytes
      },
      layers: view.metadata.layers.map((layer) => ({
        position: layer.position,
        digest: layer.digest,
        mediaType: layer.mediaType,
        sizeBytes: layer.sizeBytes
      })),
      compressedLayerSizeBytes: view.metadata.compressedLayerSizeBytes,
      totalDescriptorSizeBytes: view.metadata.totalDescriptorSizeBytes,
      labelCount: view.metadata.labelCount,
      annotationCount: view.metadata.annotationCount,
      historyEntryCount: view.metadata.historyEntryCount,
      createdAt: view.metadata.createdAt,
      author: view.metadata.author,
      variant: view.metadata.variant,
      osVersion: view.metadata.osVersion
    },
    config: {
      exposedPorts: [...view.config.exposedPorts],
      env: [...view.config.env],
      entrypoint: [...view.config.entrypoint],
      cmd: [...view.config.cmd],
      workingDir: view.config.workingDir,
      user: view.config.user,
      stopSignal: view.config.stopSignal,
      volumes: [...view.config.volumes],
      ...(Object.keys(view.config.labels).length > 0 ? { labels: { ...view.config.labels } } : {})
    },
    suggestions: {
      image: { ref: view.suggestions.image.ref },
      process: {
        entrypoint: [...view.suggestions.process.entrypoint],
        arguments: [...view.suggestions.process.arguments],
        workingDirectory: view.suggestions.process.workingDirectory,
        environment: view.suggestions.process.environment.map((item) => ({
          name: item.name,
          source: item.source,
          value: item.value
        }))
      },
      services: view.suggestions.services.map((item) => ({
        name: item.name,
        protocol: item.protocol,
        containerPort: item.containerPort
      })),
      lifecycle: { stopSignal: view.suggestions.lifecycle.stopSignal },
      environments: view.suggestions.environments.map((item) => ({
        key: item.key,
        os: item.os,
        architecture: item.architecture
      }))
    }
  };
}

/** Legacy NDJSON stream error mapping (image_resolution_failed family). */
function streamErrorOf(error: unknown): { code: string; message: string } {
  if (error instanceof AgentPlatformError) {
    switch (error.code) {
      case 'agent_runtime_package_image_reference_invalid':
        return { code: 'image_reference_invalid', message: 'The OCI image reference is invalid.' };
      case 'agent_runtime_package_image_not_found':
        return { code: 'image_not_found', message: 'The OCI image was not found.' };
      case 'agent_runtime_package_image_registry_unauthorized':
        return {
          code: 'registry_authentication_failed',
          message: 'Registry authentication failed. Check the credentials.'
        };
      case 'agent_runtime_package_image_registry_unavailable':
        return { code: 'registry_unavailable', message: 'The OCI registry is unavailable.' };
      default:
        break;
    }
  }
  return {
    code: 'image_resolution_failed',
    message: 'Failed to resolve the OCI image reference.'
  };
}

export function registerAgentRuntimePackageRoutes(
  app: FastifyInstance,
  options: AgentRuntimePackageRouteOptions
): void {
  const { drafts, resolveActor, images = null } = options;

  app.get('/api/v1/agents/runtime-package-draft', async (request, reply) => {
    const who = await resolveActor(request);
    try {
      const view = await drafts.getDraft(
        { tenantId: who.tenantId, userId: who.userId },
        queryOf(request, 'agentId')
      );
      return reply.send(toDraftView(view));
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.post('/api/v1/agents/runtime-package-draft/upsert', async (request, reply) => {
    const who = await resolveActor(request);
    if (!who.admin) {
      return fail(
        reply,
        request,
        403,
        'runtime_package_draft_unauthorized',
        'Tenant admin scope required'
      );
    }
    const body = (request.body ?? {}) as { expectedVersion?: number; manifest?: unknown };
    try {
      const view = await drafts.upsertDraft(
        { tenantId: who.tenantId, userId: who.userId },
        {
          agentId: queryOf(request, 'agentId'),
          expectedVersion: typeof body.expectedVersion === 'number' ? body.expectedVersion : 0,
          manifest: manifestBody(body.manifest)
        }
      );
      return reply.send(toDraftView(view));
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.post('/api/v1/agents/runtime-package-draft/validation', async (request, reply) => {
    const who = await resolveActor(request);
    const body = (request.body ?? {}) as { manifest?: unknown };
    try {
      const report = await drafts.validateDraft(
        { tenantId: who.tenantId, userId: who.userId },
        { agentId: queryOf(request, 'agentId'), manifest: manifestBody(body.manifest) }
      );
      return reply.send({
        data: {
          valid: report.valid,
          digest: report.digest,
          canonicalJson: report.canonicalJson,
          issues: report.issues.map((issue) => ({
            code: issue.code,
            path: issue.path,
            message: issue.message
          }))
        }
      });
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  /**
   * Compilation (b-3b): member-readable like the legacy workspace.access
   * gate; an absent manifest compiles the current draft view.
   */
  app.post('/api/v1/agents/runtime-package-draft/compilation', async (request, reply) => {
    const who = await resolveActor(request);
    const body = (request.body ?? {}) as { manifest?: unknown };
    try {
      const result = await drafts.compileDraft(
        { tenantId: who.tenantId, userId: who.userId },
        { agentId: queryOf(request, 'agentId'), manifest: manifestBody(body.manifest) }
      );
      return reply.send({
        data: {
          digest: result.digest,
          compiler: result.compiler,
          outputs: result.outputs.map((output) => ({
            target: output.target,
            format: output.format,
            content: output.content,
            valid: output.valid,
            executable: output.executable,
            ...(output.reasonCode !== undefined && output.reasonCode !== ''
              ? { reasonCode: output.reasonCode }
              : {})
          })),
          compatibility: result.compatibility.map((notice) => ({
            target: notice.target,
            level: notice.level,
            code: notice.code,
            message: notice.message
          }))
        }
      });
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  /**
   * Image inspection (b-3c). All six legacy endpoints are member-readable
   * (workspace.access). Without an inspector/imageSources adapter every
   * capability fails bounded with 503 runtime_package_image_unavailable.
   */
  app.post('/api/v1/agents/runtime-package-draft/image-inspection', async (request, reply) => {
    const who = await resolveActor(request);
    const body = (request.body ?? {}) as { imageReference?: string; credentials?: unknown };
    try {
      if (!images) {
        throw new AgentPlatformError(
          'runtime_package_image_unavailable',
          'Runtime package image inspection is unavailable in this profile.'
        );
      }
      const inspection = await images.inspectImage(
        { tenantId: who.tenantId, userId: who.userId },
        queryOf(request, 'agentId'),
        typeof body.imageReference === 'string' ? body.imageReference : '',
        credentialsOf(body.credentials)
      );
      return reply.send({ data: toInspectionView(inspection) });
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.post('/api/v1/agents/runtime-package-draft/image-files', async (request, reply) => {
    const who = await resolveActor(request);
    const body = (request.body ?? {}) as {
      imageReference?: string;
      query?: string;
      source?: string;
      credentials?: unknown;
    };
    try {
      if (!images) {
        throw new AgentPlatformError(
          'runtime_package_image_unavailable',
          'Runtime package image inspection is unavailable in this profile.'
        );
      }
      const matches = await images.lookupImageFiles(
        { tenantId: who.tenantId, userId: who.userId },
        queryOf(request, 'agentId'),
        {
          imageReference: typeof body.imageReference === 'string' ? body.imageReference : '',
          query: typeof body.query === 'string' ? body.query : '',
          source: typeof body.source === 'string' ? body.source : '',
          credentials: credentialsOf(body.credentials)
        }
      );
      return reply.send({
        data: matches.map((match) => ({ path: match.path, content: match.content }))
      });
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  // Legacy envelope is TOP-LEVEL {directory, data, truncated} — not wrapped.
  app.post('/api/v1/agents/runtime-package-draft/image-file-inventory', async (request, reply) => {
    const who = await resolveActor(request);
    const body = (request.body ?? {}) as {
      imageReference?: string;
      directory?: string;
      source?: string;
      credentials?: unknown;
    };
    try {
      if (!images) {
        throw new AgentPlatformError(
          'runtime_package_image_unavailable',
          'Runtime package image inspection is unavailable in this profile.'
        );
      }
      const inventory = await images.listImageFiles(
        { tenantId: who.tenantId, userId: who.userId },
        queryOf(request, 'agentId'),
        {
          imageReference: typeof body.imageReference === 'string' ? body.imageReference : '',
          directory: typeof body.directory === 'string' ? body.directory : '',
          source: typeof body.source === 'string' ? body.source : '',
          credentials: credentialsOf(body.credentials)
        }
      );
      return reply.send({
        directory: inventory.directory,
        data: inventory.entries.map((entry) => ({
          path: entry.path,
          name: entry.name,
          kind: entry.kind,
          sizeBytes: entry.sizeBytes,
          editable: entry.editable
        })),
        truncated: inventory.truncated
      });
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  /**
   * Agent-less registry resolution. Accept: application/x-ndjson streams
   * {type:'output'|'result'|'error'} lines; the resolver-absent check runs
   * BEFORE the stream branch, so an unavailable port always answers 503 JSON.
   */
  app.post('/api/v1/runtime-package-images/inspection', async (request, reply) => {
    const who = await resolveActor(request);
    const body = (request.body ?? {}) as { imageReference?: string; credentials?: unknown };
    const imageReference = typeof body.imageReference === 'string' ? body.imageReference : '';
    const credentials = credentialsOf(body.credentials);
    const wantsStream = request.headers.accept === 'application/x-ndjson';
    if (!images || !images.inspectorAvailable) {
      return fail(
        reply,
        request,
        503,
        'runtime_package_image_unavailable',
        'Runtime package image inspection is unavailable in this profile.'
      );
    }
    if (!wantsStream) {
      try {
        const inspection = await images.resolveImage(
          { tenantId: who.tenantId, userId: who.userId },
          imageReference,
          credentials
        );
        return reply.send({ data: toInspectionView(inspection) });
      } catch (error) {
        if (sendError(error, request, reply)) return reply;
        throw error;
      }
    }
    // Legacy streamRuntimePackageImageResolution (without the 2s ticker
    // progress lines — documented deviation; the line protocol is identical).
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform'
    });
    const writeLine = (event: Record<string, unknown>) => {
      reply.raw.write(`${JSON.stringify(event)}\n`);
    };
    writeLine({ type: 'output', text: `received image reference: ${imageReference}\n` });
    writeLine({ type: 'output', text: 'contacting OCI registry and resolving manifest digest\n' });
    try {
      const inspection = await images.resolveImage(
        { tenantId: who.tenantId, userId: who.userId },
        imageReference,
        credentials
      );
      writeLine({
        type: 'output',
        text: `resolved immutable image: ${inspection.resolvedImageRef}\n`
      });
      writeLine({
        type: 'output',
        text: `detected platform: ${inspection.os}/${inspection.architecture}\n`
      });
      writeLine({
        type: 'output',
        text: `manifest media type: ${inspection.metadata.manifestMediaType}\n`
      });
      writeLine({
        type: 'output',
        text: `manifest metadata: ${inspection.metadata.manifestSizeBytes} bytes; config: ${inspection.metadata.config.sizeBytes} bytes\n`
      });
      writeLine({
        type: 'output',
        text: `filesystem layers: ${inspection.metadata.layers.length}; compressed layer data: ${inspection.metadata.compressedLayerSizeBytes} bytes\n`
      });
      writeLine({ type: 'result', data: toInspectionView(inspection) });
    } catch (error) {
      writeLine({ type: 'output', text: 'image resolution failed; see server logs for details\n' });
      writeLine({ type: 'error', ...streamErrorOf(error) });
    }
    reply.raw.end();
    return reply;
  });

  app.get('/api/v1/runtime-package-images/local-catalog', async (request, reply) => {
    const who = await resolveActor(request);
    try {
      if (!images) {
        throw new AgentPlatformError(
          'runtime_package_image_unavailable',
          'Runtime package image inspection is unavailable in this profile.'
        );
      }
      const items = await images.listLocalImages({ tenantId: who.tenantId, userId: who.userId });
      return reply.send({
        data: items.map((item) => ({
          reference: item.reference,
          imageId: item.imageId,
          sizeBytes: item.sizeBytes,
          createdAt: item.createdAt
        }))
      });
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  app.post('/api/v1/runtime-package-images/local-inspection', async (request, reply) => {
    const who = await resolveActor(request);
    const body = (request.body ?? {}) as { imageReference?: string };
    try {
      if (!images) {
        throw new AgentPlatformError(
          'runtime_package_image_unavailable',
          'Runtime package image inspection is unavailable in this profile.'
        );
      }
      const inspection = await images.inspectLocalImage(
        { tenantId: who.tenantId, userId: who.userId },
        typeof body.imageReference === 'string' ? body.imageReference : ''
      );
      return reply.send({ data: toInspectionView(inspection) });
    } catch (error) {
      if (sendError(error, request, reply)) return reply;
      throw error;
    }
  });

  /**
   * Legacy ImportDockerArchive checks the port BEFORE parsing the multipart
   * body, so an absent port never consumes the upload. Multipart parsing
   * itself lands together with the first imageSources adapter.
   */
  app.post('/api/v1/runtime-package-images/archive-inspection', async (request, reply) => {
    await resolveActor(request);
    return fail(
      reply,
      request,
      503,
      'runtime_package_image_unavailable',
      images?.imageSourcesAvailable
        ? 'Docker archive upload parsing is not configured in this profile.'
        : 'Runtime package image inspection is unavailable in this profile.'
    );
  });
}
