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
  OfficeService,
  OPERATIONS,
  isMutation,
  type AttachmentsPort,
  type InstallationAuthorizer,
  type OfficeInvocationContext,
  type OfficeServiceOptions,
  type Operation
} from '@keeco/office';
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
export const OFFICE_PLUGIN_KEY = 'keeco-office';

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

export interface OfficeExecutorOptions {
  /** Real DocumentStore (PG or the single-node memory store); required. */
  store: DocumentStore;
  attachments: AttachmentsPort;
  compute: OfficeServiceOptions['compute'];
  installationAuthorizer: InstallationAuthorizer;
  /** Defaults to OFFICE_PLUGIN_KEY. */
  pluginKey?: string;
  /** Capability version the target declares; defaults to '1.1.0'. */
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

export type OfficeInvocationPort = Pick<OfficeService, 'invokeWithContext'>;

/** The Agent adapter borrows a Cordis-owned Office service. */
export interface OfficeExecutorBinding {
  executor: PluginOperationExecutor;
  service: OfficeInvocationPort;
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
  // Recovery creates a new attempt for the SAME logical call. Keep its key
  // stable so a committed document mutation is replayed, never duplicated.
  const key = `office-${documentDigest(
    Buffer.from(`${invocation.runId}\u0000${invocation.callId}`, 'utf8')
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
  service: OfficeInvocationPort,
  operation: Operation,
  context: PluginOperationContext
): Promise<Record<string, unknown>> {
  const { office, key } = officeContextOf(operation, context);
  const args = context.input['arguments'];
  if (!isPlainObject(args)) throw new Error('office: operation arguments must be an object');
  const body = JSON.stringify(args);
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
  const executor = officeExecutor(service, options.pluginKey, options.version);
  return {
    executor,
    service,
    close: () => service.close()
  };
}

/** Binds Agent tool calls to an already mounted Cordis Office service. */
export function createOfficePluginExecutorForHost(
  service: OfficeInvocationPort,
  options: Pick<OfficeExecutorOptions, 'pluginKey' | 'version'> = {}
): OfficeExecutorBinding {
  return {
    executor: officeExecutor(service, options.pluginKey, options.version),
    service
  };
}

function officeExecutor(
  service: OfficeInvocationPort,
  pluginKey = OFFICE_PLUGIN_KEY,
  version = '1.1.0'
): PluginOperationExecutor {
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
    pluginKey,
    version,
    description:
      'KeeCo first-party Office tools over the Document authority. Call capabilities to check which formats and operations are currently available.',
    inputSchema: {
      type: 'object',
      properties: {
        arguments: {
          type: 'object',
          description:
            'Office controls for the selected operation. capabilities: {}; create: {title,theme}; inspect: {documentId}; transact: {documentId,baseVersion,baseDigest,commands}; export: {documentId,baseVersion,baseDigest}. Use capabilities and inspect to discover supported commands and current versions. Identity and installation fields are forbidden.'
        }
      },
      required: ['arguments']
    },
    operations
  };
}
