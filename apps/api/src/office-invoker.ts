import type {
  PluginOperation,
  PluginOperationContext,
  PluginOperationExecutor
} from '@keeco/agent-runtime';
import {
  documentDigest,
  type DocumentActor,
  type DocumentAttachments,
  type DocumentStore
} from '@keeco/document';
import {
  FORMATS,
  OfficeServiceError,
  OfficeService,
  OPERATIONS,
  isMutation,
  type AttachmentsPort,
  type InstallationAuthorizer,
  type OfficeErrorCode,
  type OfficeInvocationContext,
  type OfficeServiceOptions,
  type Operation
} from '@keeco/office';
import { PluginToolFailure, type PluginToolInvoker } from './plugin-tools.js';
/**
 * P14-5b — the Office adapter for the E01 plugin execution seam
 * (`agent-runtime/execution/plugin-target.ts`). Everything the model can
 * influence is the JSON arguments; principal, installation identity,
 * cancellation and the idempotency key all come from the core-sealed
 * `PluginOperationContext` and are never read from tool input.
 *
 * The store is a REQUIRED real Document authority — there is no in-memory
 * fallback here. Composition roots that cannot supply one must refuse to
 * create the executor.
 */

/** Registration key on the plugin execution target (`plugin.<pluginKey>`). */
export const OFFICE_PLUGIN_KEY = 'keeco/office';

/** Frontend `invokeOffice` installation id (src/client/shared/api/office.ts). */
export const OFFICE_HTTP_INSTALLATION = 'deployment:keeco.office.office';

const OFFICE_HTTP_ERROR_STATUS: Record<OfficeErrorCode, number> = {
  invalid_request: 400,
  not_found: 404,
  version_conflict: 409,
  idempotency_conflict: 409,
  review_scope_denied: 403,
  unsupported_feature: 400,
  document_invalid: 400,
  target_missing: 400,
  permission_denied: 403,
  compute_unavailable: 503,
  unavailable: 503
};

export function isOfficeOperation(value: string): value is Operation {
  return (OPERATIONS as readonly string[]).includes(value);
}

/** First-party Office: session identity is the HTTP gate; E01 seals agent pins. */
export function firstPartyOfficeAuthorizer(): InstallationAuthorizer {
  return {
    async authorize(installationId, operation) {
      return (
        isOfficeOperation(operation) && installationId.length > 0 && installationId.length <= 256
      );
    }
  };
}

function mediaTypeOfName(name: string): string {
  const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  if (extension === 'svg') return 'image/svg+xml';
  for (const format of Object.values(FORMATS)) {
    if (format.extension.replace(/^\./, '') === extension) return format.mediaType;
  }
  return 'application/octet-stream';
}

/** Bridge Document Host attachments onto the Office AttachmentsPort. */
export function officeAttachmentsFromDocumentHost(host: DocumentAttachments): AttachmentsPort {
  return {
    async read(actor, id) {
      const file = await host.read(actor, id);
      return { name: file.name, content: new Uint8Array(file.content) };
    },
    async publish(actor, id, name, content) {
      const published = await host.publish(actor, {
        id,
        name,
        mediaType: mediaTypeOfName(name),
        content: Buffer.from(content)
      });
      return { id: published.id, name: published.name };
    }
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Legacy frontend envelope (`OfficeDocument`): identity fields at the root,
 * inspect/render extras under `result` (capabilities reads `view.result`).
 */
export function officeHttpEnvelope(payload: unknown): Record<string, unknown> {
  if (!isPlainRecord(payload)) throw new Error('office: service returned a non-object result');
  const { documentId, version, digest, format, sourceName, metadata, proposals, ...rest } = payload;
  const inspect = isPlainRecord(metadata) ? metadata : undefined;
  const result = {
    ...(inspect ?? {}),
    ...rest,
    ...(inspect ? { inspect } : {})
  };
  return {
    ...(typeof documentId === 'string' ? { documentId } : {}),
    ...(typeof version === 'number' ? { version } : {}),
    ...(typeof digest === 'string' ? { digest } : {}),
    ...(typeof format === 'string' ? { format } : {}),
    ...(typeof sourceName === 'string' ? { name: sourceName } : {}),
    ...(Array.isArray(proposals) ? { proposals } : {}),
    result
  };
}

function officeHttpFailure(error: unknown): never {
  if (error instanceof PluginToolFailure) throw error;
  if (error instanceof OfficeServiceError) {
    throw new PluginToolFailure(OFFICE_HTTP_ERROR_STATUS[error.code], error.code, error);
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: string }).name === 'OfficeServiceError' &&
    typeof (error as { code?: unknown }).code === 'string'
  ) {
    const code = (error as { code: string }).code as OfficeErrorCode;
    const status = OFFICE_HTTP_ERROR_STATUS[code] ?? 503;
    throw new PluginToolFailure(status, code, error instanceof Error ? error : undefined);
  }
  throw new PluginToolFailure(
    503,
    'plugin_tool_unavailable',
    error instanceof Error ? error : undefined
  );
}

export interface OfficeExecutorOptions {
  /** Real DocumentStore (PG or the single-node memory store); required. */
  store: DocumentStore;
  attachments: AttachmentsPort;
  compute: OfficeServiceOptions['compute'];
  installationAuthorizer: InstallationAuthorizer;
  /** Defaults to OFFICE_PLUGIN_KEY. */
  pluginKey?: string;
  /** Capability version the target declares; defaults to '1.0.0'. */
  version?: string;
}

export interface OfficeExecutorRuntime {
  /** Register this in the composition root's trusted executor list. */
  executor: PluginOperationExecutor;
  /** The owned service instance (host-path/test entry; same authority). */
  service: OfficeService;
  /** Owned resource: dispose stops the compute host (store is borrowed). */
  close(): Promise<void>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Maps the trusted plugin context onto the Office service context. The plugin
 * path is a MODEL invocation (legacy semantics: models cannot self-approve
 * proposals — confirm is a human operation on the host path). Sealed human
 * review scopes are host payload facts; E01's context does not carry them
 * yet, so this path runs as a plain actor invoke exactly like the legacy
 * empty-grants MCP dispatch, never widening authorization.
 */
function officeContextOf(
  operation: Operation,
  context: PluginOperationContext
): {
  office: OfficeInvocationContext;
  key: string;
} {
  const { invocation, installation, attempt } = context;
  if (!installation)
    throw new Error('office: plugin operation requires the sealed installation pin');
  if (invocation.principal.subjectKind !== 'user' && invocation.principal.subjectKind !== 'service')
    throw new Error('office: plugin invocation has no verifiable principal');
  const actor: DocumentActor = {
    tenantId: invocation.principal.tenantId,
    userId: invocation.principal.subjectId
  };
  // Deterministic per-attempt idempotency key: a retried attempt replays the
  // persisted receipt instead of re-mutating; a different attempt never
  // collides. Length/charset stay inside the Document validId contract.
  const key = `office-${documentDigest(
    Buffer.from(`${invocation.callId}\u0000${attempt.attemptId}`, 'utf8')
  ).slice(0, 40)}`;
  return {
    office: {
      actor,
      installationId: installation.installationId,
      callId: invocation.callId,
      turnId: attempt.attemptId,
      source: 'model',
      ...(context.signal ? { signal: context.signal } : {})
    },
    key: isMutation(operation) ? key : ''
  };
}

async function runOfficeOperation(
  service: OfficeService,
  operation: Operation,
  context: PluginOperationContext
): Promise<Record<string, unknown>> {
  const { office, key } = officeContextOf(operation, context);
  const body = JSON.stringify(context.input ?? {});
  const result = await service.invokeWithContext(office, operation, body, key);
  if (!isPlainObject(result)) throw new Error('office: service returned a non-object result');
  return result;
}

export function createOfficePluginExecutor(options: OfficeExecutorOptions): OfficeExecutorRuntime {
  if (!options.store) throw new Error('office: executor requires the real DocumentStore');
  const service = new OfficeService({
    store: options.store,
    attachments: options.attachments,
    compute: options.compute,
    installationAuthorizer: options.installationAuthorizer
  });
  const operations: PluginOperation[] = OPERATIONS.map((name) => ({
    name,
    // Office effects are first-party: every mutation commits through the
    // Document receipt authority (replay-safe by construction), reads touch
    // nothing. No Office operation leaves an unobservable external effect —
    // export publishes through the attachments port and only reports success
    // after the publish returned — so none of them settles as
    // external-unknown; if a future attachments adapter cannot observe its
    // terminal state, that adapter (not this executor) must surface it via
    // agent-runtime's externalEffectUnknown instead of a plain record.
    sideEffect: isMutation(name) ? 'idempotent' : 'none',
    handler: (context) => runOfficeOperation(service, name, context)
  }));
  return {
    executor: {
      pluginKey: options.pluginKey ?? OFFICE_PLUGIN_KEY,
      version: options.version ?? '1.0.0',
      description:
        'KeeCo first-party Office tools: 16 operations over the Document authority (PPTX engine; other formats pending P14-5c).',
      operations
    },
    service,
    close: () => service.close()
  };
}

/**
 * Frontend plugin-tool invoker. The editor is a human caller (`source:'human'`),
 * so confirm/reject are allowed. Unknown installations stay 404 — this port
 * does not invent results for other plugins.
 */
export function createOfficePluginToolInvoker(service: OfficeService): PluginToolInvoker {
  return {
    async invokePluginTool(invocation) {
      if (invocation.installationId !== OFFICE_HTTP_INSTALLATION) {
        throw new PluginToolFailure(404, 'plugin_tool_not_found');
      }
      if (!isOfficeOperation(invocation.toolName)) {
        throw new PluginToolFailure(404, 'plugin_tool_not_found');
      }
      const mutation = isMutation(invocation.toolName);
      const key = mutation ? invocation.idempotencyKey : '';
      const callId =
        invocation.idempotencyKey !== ''
          ? invocation.idempotencyKey
          : `office-http-${documentDigest(Buffer.from(`${invocation.actorUserId}\u0000${invocation.toolName}`)).slice(0, 24)}`;
      try {
        const payload = await service.invokeWithContext(
          {
            actor: { tenantId: invocation.tenantId, userId: invocation.actorUserId },
            installationId: invocation.installationId,
            callId,
            turnId: callId,
            source: 'human'
          },
          invocation.toolName,
          JSON.stringify(invocation.input),
          key
        );
        return officeHttpEnvelope(payload);
      } catch (error) {
        officeHttpFailure(error);
      }
    }
  };
}
