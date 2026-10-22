import { hasPptxTextRange, selectedPptxMetadata, pptxTextBatchCoverage } from './pptx-selection.js';
import {
  documentDigest,
  resolveOfficeDocumentId,
  DocumentError,
  type DocumentActor,
  type DocumentProposal,
  type DocumentRevision,
  type DocumentStore,
  validDocumentSourceName
} from '@keeco/document';
import { inflateRawSync } from 'node:zlib';
import { newEntityId } from '@keeco/ids';
import {
  FORMATS,
  docxEngine,
  xlsxEngine,
  pdfEngine,
  formatForFilename,
  isOfficeFormat,
  isSourceFormat,
  resolveFormat,
  resolveImportFormat,
  type OfficeFormat
} from './formats.js';
import {
  invalidRequest,
  notFound,
  conflict,
  reviewScope,
  OfficeArgumentError,
  OfficeServiceError,
  mapDomainError
} from './errors.js';
import type { ReviewScope } from './review-scope.js';
import type { ComputeJob } from './worker-host.js';
import {
  coveredScopes,
  parsePdfInspectTarget,
  reviewScopeValid,
  resolvePdfReviewTarget,
  scopeCanListProposal,
  scopeMatchesRevision,
  hasDocxTextRange,
  selectedDocxMetadata,
  scopesAuthorize,
  type ScopedCommand
} from './review-scope.js';
import {
  parseInvocation,
  requestDigest,
  type ParsedInvocation,
  type Operation,
  type OfficeArguments
} from './arguments.js';
import {
  applyCommands,
  COMMAND_REGISTRY,
  DECK_THEMES,
  inspectDocument,
  openDocument,
  parseZip,
  SLIDE_LAYOUTS,
  zipFromParts,
  type KernelHost
} from '@keeco/office-kernel';
import {
  GenerationError,
  initialReplacement,
  newGenerationState,
  validateOutline,
  writeGeneration as writeGenerationPart,
  type GenerationOutline,
  type GenerationState
} from './generation.js';

export { OPERATIONS } from './arguments.js';
export type { Operation } from './arguments.js';
export const HANDLER_ID = 'keeco.office.v1';

const GENERATION_PART = 'docProps/keecoGeneration.xml';

function toAssetRecord(assets: Map<string, Uint8Array>): Record<string, Uint8Array> {
  return Object.fromEntries(assets);
}

function cloneOf(revision: DocumentRevision): DocumentRevision {
  return { ...revision, content: Buffer.from(revision.content) };
}

export function isMutation(operation: Operation): boolean {
  return !['capabilities', 'inspect', 'render', 'listproposals'].includes(operation);
}

type MutableRevision = { -readonly [K in keyof DocumentRevision]: DocumentRevision[K] };

// Optional kernel fields must be absent on the wire, including in native
// tool calls that do not pass through Fastify's JSON serializer.
function omitUndefinedFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(omitUndefinedFields);
  if (value && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .map(([key, item]) => [key, omitUndefinedFields(item)])
    );
  return value;
}

function response(
  document: DocumentRevision,
  format: OfficeFormat,
  metadata: unknown,
  extra: Record<string, unknown>
): Record<string, unknown> {
  return {
    documentId: document.id,
    version: document.version,
    digest: document.digest,
    format,
    sourceName: document.sourceName,
    ...(metadata !== null && metadata !== undefined
      ? { metadata: omitUndefinedFields(metadata) }
      : {}),
    ...extra
  };
}

function sourceNameFromTitle(title: string, format: OfficeFormat): string {
  if (format === 'code') {
    const detected = formatForFilename(title);
    if (detected === 'text' || detected === 'markdown')
      throw invalidRequest(
        `This filename requires format '${detected}', not 'code'. Retry create with the same title and format '${detected}'; no document was created.`
      );
    if (
      Buffer.byteLength(title, 'utf8') > 255 ||
      !validDocumentSourceName(title) ||
      detected !== 'code'
    )
      throw invalidRequest('code creation requires a portable source filename');
    return title;
  }
  const extension = FORMATS[format].extension;
  const cleaned = [
    ...Array.from(title, (symbol) => {
      const code = symbol.codePointAt(0)!;
      return code < 32 || code === 127 || '\\/:*?"<>|'.includes(symbol) ? ' ' : symbol;
    })
      .join('')
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/^[. ]+|[. ]+$/g, '')
  ]
    .slice(0, 80)
    .join('');
  let stem = cleaned.toLowerCase().endsWith(extension)
    ? cleaned.slice(0, -extension.length)
    : cleaned;
  while (Buffer.byteLength(stem, 'utf8') + Buffer.byteLength(extension, 'utf8') > 255)
    stem = [...stem].slice(0, -1).join('');
  const name = `${stem || FORMATS[format].title}${extension}`;
  if (!validDocumentSourceName(name)) throw invalidRequest();
  return name;
}

function commandsArray(args: OfficeArguments): unknown[] {
  const value = args['commands'];
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown;
    if (Array.isArray(parsed)) return parsed;
  }
  return [];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Legacy RawMessage dual form: a native JSON object and a JSON string
 *  carrying an object are both accepted; the string is decoded once. */
function decodeRawObject(value: unknown): Record<string, unknown> {
  if (isPlainObject(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (isPlainObject(parsed)) return parsed;
    } catch {
      throw invalidRequest();
    }
  }
  throw invalidRequest();
}

function collectAssetIds(args: OfficeArguments): string[] {
  const ids: string[] = [];
  const push = (value: unknown): void => {
    if (typeof value === 'string' && value !== '') ids.push(value);
  };
  for (const command of commandsArray(args)) {
    if (command && typeof command === 'object') {
      const record = command as Record<string, unknown>;
      if (typeof record['assetId'] === 'string') push(record['assetId']);
    }
  }
  const plan = args['plan'];
  if (isPlainObject(plan) || typeof plan === 'string') {
    const decoded =
      typeof plan === 'string'
        ? (() => {
            try {
              return JSON.parse(plan);
            } catch {
              return null;
            }
          })()
        : plan;
    if (isPlainObject(decoded)) {
      const stack: unknown[] = [decoded];
      while (stack.length > 0) {
        const node = stack.pop();
        if (Array.isArray(node)) {
          for (const item of node) stack.push(item);
        } else if (isPlainObject(node)) {
          for (const [key, item] of Object.entries(node)) {
            if (key === 'assetId') push(item);
            else stack.push(item);
          }
        }
      }
    }
  }
  return ids;
}

function proposalDigestOf(metadata: Record<string, unknown>, document: Uint8Array): string {
  return documentDigest(
    Buffer.concat([
      Buffer.from(JSON.stringify(sortStable(metadata)), 'utf8'),
      Buffer.from(document)
    ])
  );
}

function sortStable(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(sortStable);
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => [k, sortStable(v)])
  );
}

function bytesEqual(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return Buffer.from(a).equals(Buffer.from(b));
}

function isPlainObjectWithPages(value: unknown): value is {
  pages?: Array<{ title?: unknown; purpose?: unknown; layout?: string; templateSlideId?: string }>;
  title?: unknown;
  designMode?: string;
  theme?: string;
  replaceExisting?: boolean;
} {
  return isPlainObject(value);
}

function normalizeOutline(value: unknown): unknown {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      throw invalidRequest();
    }
  }
  return value;
}

function stateOrNull(document: DocumentRevision): GenerationState | null {
  const entry = parseZip(document.content).entries.find((item) => item.name === GENERATION_PART);
  if (!entry) return null;
  let raw: Uint8Array;
  if (entry.compressionMethod === 0) raw = entry.compressedData;
  else
    throw new GenerationError(
      'compute_unavailable',
      'compressed generation part must be read through the worker'
    );
  const text = new TextDecoder().decode(raw);
  const match = /<keecoGeneration[^>]*>([\s\S]*?)<\/keecoGeneration>/.exec(text);
  if (!match) throw new GenerationError('documentInvalid', 'generation part is corrupt');
  try {
    return JSON.parse(
      match[1]!.replace(/\\u003c/g, '<').replace(/\\u003e/g, '>')
    ) as GenerationState;
  } catch {
    throw new GenerationError('documentInvalid', 'generation part is corrupt');
  }
}

function slideIdsOf(document: DocumentRevision): string[] {
  return inspectDocument(openDocument(document.content, nodeHost())).slides.map(
    (slide) => slide.slideId
  );
}

function nodeHost(): KernelHost {
  // Bounded bookkeeping host: generation parse/zip only, no asset access.
  return {
    sha256(data) {
      return documentDigest(Buffer.from(data));
    },
    inflate() {
      throw new GenerationError(
        'compute_unavailable',
        'compressed generation part must be read through the worker'
      );
    }
  };
}

/**
 * Trusted invocation context (P14-5b): supplied by the authenticated host,
 * never decoded from tool arguments. The human/model distinction preserves
 * the legacy approval differences (models cannot self-approve proposals).
 */
export interface OfficeInvocationContext {
  actor: DocumentActor;
  installationId: string;
  callId: string;
  turnId: string;
  /** 'human' invocations may directly save; 'model' invocations must propose. */
  source: 'human' | 'model';
  /** Sealed human review scopes from the host payload, never tool input. */
  reviews?: readonly ReviewScope[];
  /** Cancellation and deadline propagation for the whole call. */
  signal?: AbortSignal;
  deadlineMs?: number;
}

/**
 * The facts an installation authorization decision is pinned to (V86):
 * installation identity, capability, and the authenticated actor — every one
 * sealed by the caller's trusted context, never decoded from tool input.
 */
export interface InstallationAuthorizationRequest {
  readonly installationId: string;
  readonly operation: string;
  readonly actor: DocumentActor;
  /** 'human' invocations may directly save; 'model' invocations must propose. */
  readonly source: 'human' | 'model';
}

/**
 * Installation/operation authorization port: must be supplied by the
 * composition root (E01). Missing authorization is an explicit refusal —
 * the service never defaults to allowed. Called on EVERY invocation before
 * the store or any cached receipt is touched, so a revocation takes effect
 * at the next dispatch.
 */
export interface InstallationAuthorizer {
  authorize(request: InstallationAuthorizationRequest): Promise<boolean>;
}

export interface OfficeServiceOptions {
  store: DocumentStore;
  attachments: AttachmentsPort;
  compute: (
    job: ComputeJob,
    signal?: AbortSignal
  ) => Promise<{ document: Uint8Array; metadata: unknown }>;
  installationAuthorizer: InstallationAuthorizer;
  now?: () => Date;
  /**
   * Fired after a human edit, undo, composition, or confirmation commits a document
   * version. The composition root propagates the commit as a session
   * content relation (supersedes the base version → old validations go
   * stale) and lets the related-artifact drains advance. The document
   * commit precedes this call, so a propagation failure never rolls the
   * version back — adapters that need durability must provide it
   * themselves (outbox/queue), matching how document revision jobs work.
   */
  onHumanVersionCommitted?: (commit: {
    documentId: string;
    previousVersion: number;
    version: number;
    digest: string;
    actor: DocumentActor;
    receiptRef: string;
    partial: boolean;
  }) => Promise<void>;
}

export interface AttachmentsPort {
  read(
    actor: DocumentActor,
    id: string
  ): Promise<{ name: string; content: Uint8Array; importKey?: string; artifactId?: string }>;
  /** Publish once under an owner-scoped key; return the attachment owner's entity ID. */
  publish(
    actor: DocumentActor,
    publicationKey: string,
    name: string,
    content: Uint8Array
  ): Promise<{ id: string; name: string }>;
}

const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const MAX_CONTROL_BYTES = 1_000_000;
const MAX_ASSET_BYTES_TOTAL = 20 * 1024 * 1024;
const MAX_PART_BYTES = 64 * 1024 * 1024;
const MAX_MERGE_PART_BYTES = 128 * 1024 * 1024;
const SERVICE_WINDOW_MS = 75_000;
const MAX_REVIEW_SCOPES = 16;

const RESPONSE_PREFIX = 'sha256:';

/** Transaction boundary handed to runOperation (Document authority). */
interface OfficeTransaction {
  current(): DocumentRevision;
  revision(version: number): Promise<DocumentRevision>;
  commit(document: DocumentRevision): Promise<void>;
  proposal(id: string): Promise<DocumentProposal>;
  saveProposal(proposal: DocumentProposal): Promise<void>;
  proposals(): Promise<DocumentProposal[]>;
}

export class OfficeService {
  private readonly now: () => Date;

  constructor(private readonly options: OfficeServiceOptions) {
    if (
      !options.store ||
      !options.attachments ||
      typeof options.compute !== 'function' ||
      !options.installationAuthorizer
    )
      throw invalidRequest(
        'office: service requires store, attachments, compute and installation authorizer'
      );
    this.now = options.now ?? (() => new Date());
  }

  /** Structured dispose: the compute host is owned; store is borrowed. */
  async close(): Promise<void> {
    const compute = this.options.compute as unknown as { dispose?: () => Promise<void> };
    if (typeof compute?.dispose === 'function') await compute.dispose();
  }

  /** Entry from a plain actor (test / CLI path). Creates a default context. */
  async invoke(
    actor: DocumentActor,
    operation: string,
    body: string,
    key: string
  ): Promise<unknown> {
    return this.invokeWithContext(
      {
        actor,
        installationId: 'local',
        callId: `call-${key}`,
        turnId: `turn-${key}`,
        source: 'human'
      },
      operation,
      body,
      key
    );
  }

  /** Sealed human review scopes entry (legacy InvokeReviews). */
  async invokeWithReviews(
    context: OfficeInvocationContext,
    reviews: readonly ReviewScope[],
    operation: string,
    body: string,
    key: string
  ): Promise<unknown> {
    return this.invokeWithContext({ ...context, reviews }, operation, body, key);
  }

  /** Full trusted-context entry for the host adapter. */
  async invokeWithContext(
    context: OfficeInvocationContext,
    operation: string,
    body: string,
    key: string
  ): Promise<unknown> {
    try {
      return await this.invokeInner(context, operation, body, key);
    } catch (error) {
      mapDomainError(error);
    }
  }

  private async invokeInner(
    context: OfficeInvocationContext,
    operation: string,
    body: string,
    key: string
  ): Promise<unknown> {
    if (!context.actor || !context.installationId || !context.callId) throw invalidRequest();
    if (body.length === 0 || Buffer.byteLength(body, 'utf8') > MAX_CONTROL_BYTES)
      throw invalidRequest();
    // Authorization happens BEFORE touching the store or a cached receipt,
    // and is re-evaluated per dispatch — a revocation lands on the NEXT
    // invocation, never only on process start (V86).
    const allowed = await this.options.installationAuthorizer.authorize({
      installationId: context.installationId,
      operation,
      actor: context.actor,
      source: context.source
    });
    if (!allowed)
      throw new OfficeServiceError(
        'permission_denied',
        `installation ${context.installationId} is not authorized for ${operation}`
      );
    const invocation = parseInvocation(operation, body) as ParsedInvocation;
    const reviews = this.validatedReviews(context.reviews, invocation);
    if (reviews.length > 0) {
      // Legacy reviews.authorize(operation, args) — BEFORE any store access,
      // so cached receipts cannot bypass the sealed selection either.
      const scopeDocumentId = String(invocation.args['documentId'] ?? '');
      if (
        !scopesAuthorize(
          reviews,
          scopeDocumentId,
          operation,
          scopedCommandsOf(operation, invocation.args),
          invocation.args['target'] as Record<string, unknown> | undefined,
          invocation.args['slideId']
        )
      )
        throw reviewScope();
    }
    const mutation = isMutation(operation as Operation);
    if (mutation && key === '') throw invalidRequest();

    // Deadline ownership: the service owns one controller that combines the
    // caller's signal and its own window timer; the caller's signal is never
    // mutated. Cancellation means no later store commit can happen.
    const deadlineMs = context.deadlineMs ?? SERVICE_WINDOW_MS;
    const controller = new AbortController();
    const windowTimer = setTimeout(() => {
      controller.abort(new Error('office: service window exceeded'));
    }, deadlineMs);
    windowTimer.unref?.();
    const onCallerAbort = (): void => {
      controller.abort(new Error('office: invocation aborted'));
    };
    if (context.signal) {
      if (context.signal.aborted)
        throw new OfficeServiceError('compute_unavailable', 'office: invocation aborted');
      context.signal.addEventListener('abort', onCallerAbort, { once: true });
    }
    const signal = controller.signal;
    const guardedCompute = (
      job: Parameters<OfficeServiceOptions['compute']>[0]
    ): ReturnType<OfficeServiceOptions['compute']> =>
      this.options.compute(job, signal) as ReturnType<OfficeServiceOptions['compute']>;

    try {
      // Capabilities is a pure format/engine query: no document, no store.
      if (operation === 'capabilities') {
        if (reviews.length > 0 && reviews.every((scope) => scope.format === 'docx')) {
          const docx = docxEngine.capabilities();
          return {
            ...docx,
            formatCapabilities: [docx],
            note: 'Capabilities for the selected Word document. Use the exact commandSchemas fields. Text ranges count Unicode scalars across paragraph text; images do not contribute characters. The sealed selection still controls read and write authority.'
          };
        }
        return capabilitiesView();
      }
      let requestDigestValue = requestDigest(operation, invocation.args);
      if (reviews.length > 0) {
        // The sealed review policy is part of the request identity: the same
        // key under a different scope set never replays another scope's receipt.
        requestDigestValue = documentDigest(
          Buffer.from(
            `${requestDigestValue}\u0000review\u0000${JSON.stringify(reviews.map(sortStable))}`,
            'utf8'
          )
        );
      }
      let documentId = String(invocation.args['documentId'] ?? '');
      let imported: Awaited<ReturnType<AttachmentsPort['read']>> | undefined;
      if (operation === 'create' || operation === 'open') {
        if (documentId !== '') throw invalidRequest();
        let identity = key;
        const identityAliases: string[] = [];
        if (operation === 'open') {
          const attachmentId = String(invocation.args['attachmentId'] ?? '');
          if (attachmentId === '') throw invalidRequest();
          // Recheck attachment access before a binding or receipt can be reused.
          imported = await this.options.attachments.read(context.actor, attachmentId);
          identityAliases.push(`attachment:${attachmentId}`);
          if (imported.artifactId) identityAliases.push(`attachment:${imported.artifactId}`);
          identity = `attachment:${imported.importKey ?? attachmentId}`;
        } else {
          const requested = String(invocation.args['format'] ?? 'pptx');
          if (!isOfficeFormat(requested)) throw invalidRequest();
          if (!FORMATS[requested].available || requested === 'pdf')
            throw new OfficeServiceError(
              'unsupported_feature',
              `format "${requested}" creation is pending P14-5c`,
              { format: requested }
            );
        }
        // The old hash is only a historical lookup candidate. New persistent
        // IDs are allocated by the Document authority, shared across remounts.
        documentId = await resolveOfficeDocumentId(
          this.options.store,
          context.actor,
          operation,
          identity,
          identityAliases
        );
      }
      const result = await this.options.store.transact(
        context.actor,
        documentId,
        mutation ? key : '',
        requestDigestValue,
        (tx) =>
          this.runOperation(
            tx as OfficeTransaction,
            context,
            reviews,
            operation as Operation,
            invocation,
            documentId,
            guardedCompute,
            imported
          )
      );
      if (
        ['confirm', 'transact', 'undo', 'compose'].includes(operation) &&
        context.source !== 'model' &&
        this.options.onHumanVersionCommitted &&
        result &&
        typeof result === 'object'
      ) {
        const committed = result as Record<string, unknown>;
        if (
          typeof committed['version'] === 'number' &&
          typeof committed['digest'] === 'string' &&
          (operation !== 'confirm' ||
            (typeof committed['proposalId'] === 'string' &&
              ['committed', 'partially_committed'].includes(String(committed['status']))))
        ) {
          await this.options
            .onHumanVersionCommitted({
              documentId,
              previousVersion: committed['version'] - 1,
              version: committed['version'],
              digest: committed['digest'],
              actor: context.actor,
              receiptRef:
                operation === 'confirm'
                  ? `proposal:${String(committed['proposalId'])}`
                  : `document-revision:${documentId}@v${committed['version']}:${committed['digest'].replace(/^sha256:/, '')}`,
              partial: committed['status'] === 'partially_committed'
            })
            .catch(() => undefined); // Durable revision reconciliation repairs callback delivery.
        }
      }
      return result;
    } finally {
      clearTimeout(windowTimer);
      context.signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  /** Legacy InvokeReviews validation: 1–16 valid, deduplicated scopes. */
  private validatedReviews(
    reviews: readonly ReviewScope[] | undefined,
    invocation: ParsedInvocation
  ): ReviewScope[] {
    const list = reviews ?? [];
    if (list.length === 0) return [];
    if (list.length > MAX_REVIEW_SCOPES) throw invalidRequest();
    const seen = new Set<string>();
    for (const scope of list) {
      if (!reviewScopeValid(scope)) throw invalidRequest();
      const canonical = JSON.stringify(sortStable(scope));
      if (seen.has(canonical)) throw invalidRequest();
      seen.add(canonical);
    }
    // Legacy arg-level interplay: partial confirm and source search never run
    // under a sealed scope; preview commands are equally out of scope.
    if (invocation.partialConfirm) throw invalidRequest();
    if (
      invocation.operation === 'render' &&
      invocation.previewRender &&
      invocation.fields.has('commands')
    )
      throw reviewScope();
    if (invocation.operation === 'inspect' && invocation.fields.has('sourceSearch'))
      throw reviewScope();
    return [...list];
  }

  private async runOperation(
    tx: OfficeTransaction,
    context: OfficeInvocationContext,
    reviews: ReviewScope[],
    operation: Operation,
    parsed: ParsedInvocation,
    documentId: string,
    compute: (job: Parameters<OfficeServiceOptions['compute']>[0]) => Promise<{
      document: Uint8Array;
      metadata: unknown;
    }>,
    imported?: Awaited<ReturnType<AttachmentsPort['read']>>
  ): Promise<unknown> {
    const args = parsed.args;
    const creating = operation === 'create' || operation === 'open';
    const current = tx.current();
    if (creating) {
      if (operation === 'open' && current.version !== 0) {
        // Access was checked before identity/receipt lookup. Reopen the saved
        // document head, preserving edits instead of re-importing source bytes.
        const format = resolveFormat(
          current.content,
          current.format === '' ? '' : (current.format as OfficeFormat)
        );
        if (!format) throw invalidRequest();
        const result = await compute({ operation: 'inspect', format, content: current.content });
        return response(current, format, result.metadata, {});
      }
      if (current.version !== 0) throw conflict();
      let content: Uint8Array;
      let sourceName: string;
      let format: OfficeFormat;
      let createdMetadata: unknown;
      if (operation === 'create') {
        const requested = String(args['format'] ?? 'pptx') as OfficeFormat;
        sourceName = sourceNameFromTitle(String(args['title'] ?? ''), requested);
        const created = await compute({
          operation: 'create',
          format: requested,
          title: String(args['title'] ?? ''),
          theme: String(args['theme'] ?? '')
        });
        content = created.document;
        format = requested;
        createdMetadata = created.metadata;
        // Build the complete Word document before committing revision 1. A
        // failed plan must not leave a title-only artifact behind.
        if (args['plan'] !== undefined) {
          if (format !== 'docx')
            throw new OfficeArgumentError('office: create.plan currently requires format docx.');
          const composed = await compute({
            operation: 'compose',
            format,
            content,
            plan: JSON.stringify({ ...decodeRawObject(args['plan']), replaceExisting: true })
          });
          content = composed.document;
          createdMetadata = composed.metadata;
        }
      } else {
        if (!imported) throw invalidRequest();
        const attachment = imported;
        sourceName = attachment.name;
        const detected = resolveImportFormat(attachment.content, attachment.name);
        if (!detected || !FORMATS[detected].available) throw invalidRequest();
        format = detected;
        const inspected = await compute({
          operation: 'inspect',
          format,
          content: attachment.content
        });
        content = inspected.document;
      }
      if (content.length === 0 || content.length > MAX_DOCUMENT_BYTES) throw invalidRequest();
      const document: MutableRevision = {
        id: current.id,
        version: 1,
        content: Buffer.from(content),
        digest: documentDigest(Buffer.from(content)),
        format,
        sourceName
      };
      await tx.commit(document);
      const metadata =
        createdMetadata ??
        (await compute({ operation: 'inspect', format, content: document.content })).metadata;
      return response(document, format, metadata, {});
    }
    if (current.version === 0) throw notFound();
    const document: MutableRevision = { ...current };
    const format = resolveFormat(
      document.content,
      document.format === '' ? '' : (document.format as OfficeFormat)
    );
    if (!format) throw invalidRequest();
    const computeForFormat = (
      job: Parameters<OfficeServiceOptions['compute']>[0]
    ): ReturnType<OfficeServiceOptions['compute']> => compute({ ...job, format });
    if (reviews.length > 0 && (operation === 'inspect' || operation === 'render')) {
      // Sealed scopes pin the exact reviewed revision (task contract): a
      // stale scope never reads a newer document. listproposals filters per
      // proposal instead; propose/transact pin their covered scopes below.
      const primary = reviews.find((scope) => scope.documentId === documentId);
      if (!primary || primary.format !== format) throw reviewScope();
      if (!scopeMatchesRevision(primary, document))
        throw reviewScope('office: selected revision is stale');
    }
    // Native Office changes compare their inspected baseline inside the store transaction.
    // The document lock covers validation, transformation and commit together.
    const providedBase = parsed.fields.has('baseVersion') || parsed.fields.has('baseDigest');
    const nativeWrite =
      ['docx', 'xlsx', 'pptx', 'pdf'].includes(format) &&
      ['transact', 'propose', 'compose', 'undo'].includes(operation);
    if (
      (nativeWrite || (providedBase && (parsed.hasThemeCommand || parsed.hasReplaceAllCommand))) &&
      operation !== 'inspect' &&
      (Number(args['baseVersion'] ?? 0) !== document.version ||
        String(args['baseDigest'] ?? '') !== document.digest)
    ) {
      throw conflict(`base version/digest does not match document version ${document.version}`);
    }

    if (operation === 'inspect') {
      const targetVersion = args['targetVersion'];
      let source = document;
      if (targetVersion !== undefined) {
        // A sealed review grant never expands into historical content access.
        if (reviews.length > 0 && Number(targetVersion) !== document.version) throw reviewScope();
        if (Number(targetVersion) < 1 || Number(targetVersion) > document.version)
          throw invalidRequest();
        if (Number(targetVersion) !== document.version)
          source = cloneOf(await tx.revision(Number(targetVersion)));
      }
      if (isSourceFormat(format)) {
        if (
          parsed.fields.has('target') ||
          parsed.fields.has('offset') ||
          parsed.fields.has('contentOffset') ||
          parsed.fields.has('textSearch') ||
          parsed.fields.has('formulaDependencies')
        )
          throw invalidRequest();
        const search = args['sourceSearch'];
        const offset = args['sourceOffset'] ?? 0;
        if (
          search !== undefined &&
          (typeof search !== 'string' ||
            search === '' ||
            [...search].length > 256 ||
            parsed.fields.has('sourceOffset'))
        )
          throw invalidRequest();
        if (!Number.isInteger(offset) || offset < 0 || offset > MAX_DOCUMENT_BYTES)
          throw invalidRequest();
        const result = await computeForFormat({
          operation: 'inspect',
          content: source.content,
          ...(search !== undefined ? { sourceSearch: search } : { sourceOffset: offset })
        });
        const metadata = result.metadata as Record<string, unknown>;
        const next =
          metadata['partial'] === true
            ? {
                operation: 'inspect',
                input: {
                  documentId: source.id,
                  targetVersion: source.version,
                  sourceOffset: metadata['nextCharacter']
                }
              }
            : undefined;
        return response(source, format, metadata, next ? { next } : {});
      }
      if (format === 'pdf') {
        if (
          parsed.fields.has('sourceOffset') ||
          parsed.fields.has('sourceSearch') ||
          parsed.fields.has('offset') ||
          parsed.fields.has('contentOffset') ||
          parsed.fields.has('textSearch') ||
          parsed.fields.has('formulaDependencies')
        )
          throw invalidRequest();
        const target =
          reviews.length > 0
            ? resolvePdfReviewTarget(reviews, documentId, args['target'])
            : parsePdfInspectTarget(args['target']);
        if (target === undefined) throw reviews.length > 0 ? reviewScope() : invalidRequest();
        const result = await computeForFormat({
          operation: 'inspect',
          content: source.content,
          ...(target ? { pdfTarget: JSON.stringify(target) } : {})
        });
        return response(source, format, result.metadata, {});
      }
      if (format === 'xlsx') {
        if (
          parsed.fields.has('sourceOffset') ||
          parsed.fields.has('sourceSearch') ||
          parsed.fields.has('offset') ||
          parsed.fields.has('contentOffset') ||
          parsed.fields.has('formulaDependencies')
        )
          throw invalidRequest();
        const target = args['target'];
        if (target !== undefined && !isPlainObject(target)) throw invalidRequest();
        const search = args['textSearch'];
        if (search !== undefined && typeof search !== 'string') throw invalidRequest();
        const result = await computeForFormat({
          operation: 'inspect',
          content: source.content,
          ...(target ? { sheetTarget: JSON.stringify(target) } : {}),
          ...(search !== undefined ? { sheetSearch: search } : {})
        });
        return response(source, format, result.metadata, {});
      }
      if (format === 'docx') {
        if (
          parsed.fields.has('sourceOffset') ||
          parsed.fields.has('sourceSearch') ||
          parsed.fields.has('offset') ||
          parsed.fields.has('contentOffset') ||
          parsed.fields.has('formulaDependencies')
        )
          throw invalidRequest();
        const target = args['target'];
        if (
          target !== undefined &&
          (!isPlainObject(target) ||
            Object.keys(target).some((field) => field !== 'blockId') ||
            typeof target['blockId'] !== 'string' ||
            target['blockId'] === '' ||
            (args['textSearch'] === undefined && reviews.length === 0))
        )
          throw invalidRequest();
        if (reviews.some((scope) => scope.blockId) && args['textSearch'] !== undefined)
          throw reviewScope();
        const result = await computeForFormat({
          operation: 'inspect',
          content: source.content,
          ...(args['textSearch'] === undefined
            ? {}
            : {
                wordSearch: args['textSearch'],
                wordTarget: target ? String(target['blockId']) : ''
              })
        });
        const selected = reviews.length
          ? selectedDocxMetadata(
              result.metadata,
              reviews.filter(
                (scope) => !target || scope.blockId === target['blockId'] || !scope.blockId
              )
            )
          : result.metadata;
        if (selected === undefined) throw reviewScope();
        return response(source, format, selected, {});
      }
      if (parsed.fields.has('sourceOffset') || parsed.fields.has('sourceSearch'))
        throw invalidRequest();
      const result = await computeForFormat({ operation: 'inspect', content: source.content });
      const selected =
        format === 'pptx' && reviews.length
          ? selectedPptxMetadata(result.metadata, reviews)
          : result.metadata;
      if (selected === undefined) throw reviewScope();
      return response(source, format, selected, {});
    }
    if (format === 'pdf' && (operation === 'undo' || operation === 'confirm')) {
      const state = await computeForFormat({ operation: 'inspect', content: document.content });
      if (!isPlainObject(state.metadata) || state.metadata['editable'] !== true)
        throw new OfficeServiceError(
          'unsupported_feature',
          'This PDF is read-only; undo and proposal confirmation are unavailable.'
        );
    }
    if (operation === 'render') {
      let source = document;
      if (args.targetVersion !== undefined) {
        if (reviews.length > 0 && args.targetVersion !== document.version) throw reviewScope();
        if (args.targetVersion < 1 || args.targetVersion > document.version) throw invalidRequest();
        if (args.targetVersion !== document.version)
          source = cloneOf(await tx.revision(args.targetVersion));
      }
      const preview = parsed.previewRender;
      if (format === 'docx' && (preview || parsed.fields.has('slideId'))) throw invalidRequest();
      const wordImageTarget = format === 'docx' ? args['target'] : undefined;
      if (
        parsed.fields.has('target') &&
        (!wordImageTarget ||
          !isPlainObject(wordImageTarget) ||
          Object.keys(wordImageTarget).some((key) => !['blockId', 'imageId'].includes(key)) ||
          typeof wordImageTarget['blockId'] !== 'string' ||
          typeof wordImageTarget['imageId'] !== 'string' ||
          !/^p[1-9]\d{0,9}$/.test(wordImageTarget['blockId']) ||
          wordImageTarget['imageId'].length < 1 ||
          wordImageTarget['imageId'].length > 256)
      )
        throw invalidRequest('Choose a Word image blockId and imageId returned by inspect.');
      if (
        wordImageTarget &&
        reviews.length &&
        !reviews.some(
          (scope) =>
            scope.format === 'docx' &&
            scope.documentId === documentId &&
            !scope.blockId &&
            scope.startCharacter === undefined &&
            scope.endCharacter === undefined
        )
      )
        throw reviewScope();
      if (isSourceFormat(format) && (preview || parsed.fields.has('slideId')))
        throw invalidRequest();
      let slideId = String(args['slideId'] ?? '');
      if (reviews.length > 0 && slideId === '') {
        // Legacy scoped render: the primary scope selects the slide.
        const primary = reviews.find((scope) => scope.documentId === documentId);
        slideId = primary?.slideId ?? '';
      }
      let renderContent = source.content;
      let themePreview: Record<string, unknown> | undefined;
      if (preview) {
        // Preview base must match exactly (legacy render CAS).
        if (
          Number(args['baseVersion'] ?? 0) !== document.version ||
          String(args['baseDigest'] ?? '') !== document.digest
        )
          throw conflict();
        const candidateCommands = parsed.fields.has('commands')
          ? (JSON.parse(String(args['commands'])) as unknown[])
          : [{ type: 'applyTheme', theme: String(args['theme']) }];
        const candidate = await computeForFormat({
          operation: 'apply',
          content: document.content,
          commands: JSON.stringify(candidateCommands),
          assets: {}
        });
        renderContent = Buffer.from(candidate.document);
        themePreview = { sourceVersion: document.version };
        if (parsed.fields.has('commands'))
          themePreview['commands'] = JSON.parse(String(args['commands']));
        else themePreview['theme'] = String(args['theme']);
      }
      if (parsed.fields.has('preflight') && args['preflight'] === true) {
        const original = await computeForFormat({
          operation: 'render',
          content: document.content,
          target: slideId
        });
        const candidate = await computeForFormat({
          operation: 'render',
          content: renderContent,
          target: slideId
        });
        const checked = {
          theme: args['theme'] ?? null,
          commands: parsed.fields.has('commands') ? JSON.parse(String(args['commands'])) : null,
          sourceVersion: document.version,
          sourceDigest: document.digest,
          changed: original.metadata !== candidate.metadata
        };
        return response(document, format, { themePreflight: checked }, {});
      }
      const rendered = await computeForFormat({
        operation: 'render',
        content: renderContent,
        target: wordImageTarget ? JSON.stringify(wordImageTarget) : slideId
      });
      const metadata = { ...(rendered.metadata as Record<string, unknown>) };
      if (themePreview) metadata['themePreview'] = themePreview;
      if (isSourceFormat(format) || (format === 'docx' && !wordImageTarget))
        return response(source, format, metadata, {});
      const previewAttachment = await this.publishRenderPreview(context.actor, source, metadata);
      delete metadata['imageBytes'];
      return response(source, format, metadata, { preview: previewAttachment });
    }
    if (operation === 'listproposals') {
      const proposals = await tx.proposals();
      const view: Array<Record<string, unknown>> = [];
      for (const proposal of proposals) {
        const candidate = isPlainObject(proposal.metadata)
          ? (proposal.metadata as Record<string, unknown>)
          : {};
        const proposalScopes = Array.isArray(candidate['reviewScopes'])
          ? (candidate['reviewScopes'] as ReviewScope[])
          : [];
        // Scoped listings show only what the sealed selection may see.
        if (reviews.length > 0 && !scopeCanListProposal(reviews, documentId, proposalScopes))
          continue;
        const entry: Record<string, unknown> = {
          proposalId: proposal.id,
          baseVersion: proposal.baseVersion,
          proposalDigest: proposal.digest,
          status: proposal.status
        };
        if (reviews.length === 0) entry['candidate'] = proposal.metadata;
        if (proposalScopes.length > 0) entry['reviewScopes'] = proposalScopes;
        view.push(entry);
      }
      return response(document, format, null, { proposals: view });
    }
    if (operation === 'export') {
      const targetVersion = args['targetVersion'];
      if (targetVersion !== undefined && Number(targetVersion) !== document.version)
        throw conflict();
      const exported = await computeForFormat({
        operation: 'export',
        content: document.content
      });
      if (exported.document.length > MAX_DOCUMENT_BYTES) throw invalidRequest();
      const publicationId = `office-export-${documentDigest(Buffer.from(`${document.id}\u0000${document.digest}`)).slice(0, 40)}`;
      const generation = format === 'pptx' ? stateOrNull(document) : null;
      const name =
        document.sourceName !== ''
          ? document.sourceName
          : generation && generation.title !== ''
            ? `${generation.title}${FORMATS[format].extension}`
            : `${FORMATS[format].title}${FORMATS[format].extension}`;
      // Failure here propagates: the store transaction rolls the receipt back,
      // so a retry re-exports instead of trusting a fake success.
      const attachment = await this.options.attachments.publish(
        context.actor,
        publicationId,
        name,
        exported.document
      );
      return response(document, format, null, {
        attachmentId: attachment.id,
        name: attachment.name,
        mediaType: FORMATS[format].mediaType,
        sizeBytes: exported.document.length,
        contentDigest: RESPONSE_PREFIX + documentDigest(Buffer.from(exported.document))
      });
    }
    if (operation === 'confirm' || operation === 'reject') {
      return this.runConfirmReject(
        tx,
        context,
        reviews,
        operation,
        parsed,
        document,
        format,
        computeForFormat
      );
    }
    if (operation === 'undo') {
      if (document.version < 2) throw conflict();
      let restore = document.version - 1;
      if (args['targetVersion'] !== undefined) restore = Number(args['targetVersion']);
      if (restore < 1 || restore >= document.version) throw invalidRequest();
      const previous = await tx.revision(restore);
      const restored = resolveFormat(previous.content, previous.format as OfficeFormat);
      if (!restored) throw invalidRequest();
      const inspected = await compute({
        operation: 'inspect',
        format: restored,
        content: previous.content
      });
      document.version += 1;
      document.content = Buffer.from(previous.content);
      document.digest = previous.digest;
      document.format = restored;
      await tx.commit(document);
      return response(document, restored, inspected.metadata, {
        restoredVersion: previous.version
      });
    }
    const assets = await this.commandAssets(context, args, compute);
    if (
      operation === 'startgeneration' ||
      operation === 'updateoutline' ||
      operation === 'generatepage'
    ) {
      return this.runGeneration(
        tx,
        context,
        operation,
        args,
        format,
        document,
        assets,
        computeForFormat
      );
    }
    if (operation === 'compose') {
      // Scoped calls never compose (pre-transact authorize already refused);
      // this branch runs only with an empty scope set.
      const plan = decodeRawObject(args['plan']);
      const result = await computeForFormat({
        operation: 'compose',
        content: document.content,
        plan: JSON.stringify(plan),
        assets: toAssetRecord(assets)
      });
      if (result.document.length > MAX_DOCUMENT_BYTES) throw invalidRequest();
      document.version += 1;
      document.content = Buffer.from(result.document);
      document.digest = documentDigest(document.content);
      await tx.commit(document);
      return response(document, format, result.metadata, {});
    }
    // transact / propose
    const commands: ScopedCommand[] = commandsArray(args).filter(
      (command): command is ScopedCommand => isPlainObject(command)
    );
    const covered = await this.authorizeCommandCoverage(
      reviews,
      documentId,
      commands,
      document,
      format,
      computeForFormat
    );
    const result = await computeForFormat({
      operation: 'apply',
      content: document.content,
      commands: JSON.stringify(commandsArray(args)),
      assets: toAssetRecord(assets)
    });
    if (result.document.length > MAX_DOCUMENT_BYTES) throw invalidRequest();
    if (operation === 'propose') {
      // propose never changes the current version.
      const requestedCommands = commandsArray(args);
      const resolved =
        isSourceFormat(format) && isPlainObject(result.metadata)
          ? result.metadata['resolvedCommands']
          : undefined;
      const candidateMetadata: Record<string, unknown> = {
        ...(result.metadata as Record<string, unknown>),
        commands: Array.isArray(resolved) ? resolved : requestedCommands,
        ...(Array.isArray(resolved) ? { requestedCommands } : {})
      };
      if (covered.length > 0) candidateMetadata['reviewScopes'] = covered;
      const proposal: DocumentProposal = {
        id: newEntityId(),
        baseVersion: document.version,
        content: Buffer.from(result.document),
        metadata: candidateMetadata,
        digest: proposalDigestOf(candidateMetadata, result.document),
        status: 'pending'
      };
      await tx.saveProposal(proposal);
      // Legacy propose receipt: candidate + sealed covered review scopes.
      return response(document, format, null, {
        proposalId: proposal.id,
        proposalDigest: proposal.digest,
        ...(!reviews.some(hasDocxTextRange) ? { candidate: candidateMetadata } : {}),
        status: 'pending',
        reviewScopes: covered
      });
    }
    document.version += 1;
    document.content = Buffer.from(result.document);
    document.digest = documentDigest(document.content);
    await tx.commit(document);
    return response(document, format, reviews.some(hasDocxTextRange) ? null : result.metadata, {});
  }

  /** Legacy confirm/reject: digest/status validation, human-only confirm,
   *  3-way package merge of the sealed candidate, partial selection. */
  private async runConfirmReject(
    tx: OfficeTransaction,
    context: OfficeInvocationContext,
    reviews: ReviewScope[],
    operation: 'confirm' | 'reject',
    parsed: ParsedInvocation,
    document: MutableRevision,
    format: OfficeFormat,
    compute: (job: Parameters<OfficeServiceOptions['compute']>[0]) => Promise<{
      document: Uint8Array;
      metadata: unknown;
    }>
  ): Promise<unknown> {
    void reviews;
    const args = parsed.args;
    const proposalId = String(args['proposalId'] ?? '');
    const proposal = await tx.proposal(proposalId).catch((error: unknown) => {
      if (error instanceof DocumentError && error.code === 'document_not_found') throw notFound();
      throw error;
    });
    if (proposal.status !== 'pending') throw conflict();
    if (
      typeof args['proposalDigest'] === 'string' &&
      args['proposalDigest'] !== '' &&
      args['proposalDigest'] !== proposal.digest
    )
      throw conflict();
    if (operation === 'reject') {
      await tx.saveProposal({ ...proposal, status: 'rejected' });
      const currentView = await compute({ operation: 'inspect', content: document.content });
      return response(document, format, currentView.metadata, {
        proposalId: proposal.id,
        status: 'rejected'
      });
    }
    // Model invocations cannot self-approve (legacy human/model split).
    if (context.source === 'model')
      throw invalidRequest('model invocations cannot confirm proposals');
    const metadata = (proposal.metadata ?? {}) as { commands?: unknown; reviewScopes?: unknown };
    const commands = Array.isArray(metadata.commands) ? metadata.commands : [];
    const sourcePartial = parsed.sourcePartialConfirm && isSourceFormat(format);
    if (parsed.sourcePartialConfirm && !sourcePartial) throw invalidRequest();
    const partial =
      (parsed.commandPartialConfirm || sourcePartial) &&
      Array.isArray(commands) &&
      ((sourcePartial ? args['acceptedPatchIndexes'] : args['acceptedCommandIndexes']) ?? [])
        .length > 0;
    if (
      partial &&
      (Number(args['baseVersion'] ?? 0) !== document.version ||
        String(args['baseDigest'] ?? '') !== document.digest)
    )
      throw conflict();
    let merged: Uint8Array;
    let resultMetadata: unknown;
    let remainingCommands: unknown[] = [];
    let continuationContent: Uint8Array | null = null;
    if (partial) {
      const indexes = (
        sourcePartial ? args['acceptedPatchIndexes'] : args['acceptedCommandIndexes']
      ) as number[];
      if (
        new Set(indexes).size !== indexes.length ||
        indexes.some((index) => index >= commands.length)
      )
        throw invalidRequest();
      if (sourcePartial) {
        if (proposal.baseVersion !== document.version || !sourcePatchCommands(commands))
          throw conflict();
        const full = await compute({
          operation: 'apply',
          content: document.content,
          commands: JSON.stringify(commands),
          assets: {}
        });
        if (!bytesEqual(full.document, proposal.content)) throw conflict();
      }
      const appliedCommands = commands.filter((_, index) => indexes.includes(index));
      if (
        format === 'docx' &&
        commands.some(
          (command) =>
            isPlainObject(command) &&
            (command['type'] === 'replaceTextRange' ||
              command['type'] === 'setHyperlink' ||
              command['type'] === 'splitParagraph' ||
              (command['type'] === 'setRunStyle' && command['start'] !== undefined))
        )
      ) {
        if (
          commands.some(
            (command) =>
              isPlainObject(command) &&
              (command['type'] === 'replaceTextRange' ||
                command['type'] === 'setHyperlink' ||
                command['type'] === 'splitParagraph' ||
                (command['type'] === 'setRunStyle' && command['start'] !== undefined))
          ) &&
          proposal.baseVersion !== document.version
        )
          throw conflict();
        // Native Word offsets are sequential. Accept each paragraph's changes
        // together, never apply a later range edit without its predecessor.
        const selectedBlocks = new Set(
          appliedCommands.flatMap((command) =>
            isPlainObject(command) && typeof command['blockId'] === 'string'
              ? [command['blockId']]
              : []
          )
        );
        if (
          commands.some(
            (command, index) =>
              !indexes.includes(index) &&
              isPlainObject(command) &&
              selectedBlocks.has(command['blockId'] as string)
          )
        )
          throw invalidRequest('Word changes to the same paragraph must be accepted together.');
      }
      const result = await compute({
        operation: 'apply',
        content: document.content,
        commands: JSON.stringify(appliedCommands),
        assets: {}
      });
      merged = result.document;
      resultMetadata = result.metadata;
      remainingCommands = commands.filter((_, index) => !indexes.includes(index));
      if (sourcePartial && remainingCommands.length > 0) {
        const selected = appliedCommands as SourcePatchCommand[];
        remainingCommands = (remainingCommands as SourcePatchCommand[]).map((command) => {
          const delta = selected.reduce(
            (sum, edit) =>
              sum +
              (edit.startCharacter < command.startCharacter
                ? [...edit.replacement].length - (edit.endCharacter - edit.startCharacter)
                : 0),
            0
          );
          return {
            ...command,
            startCharacter: command.startCharacter + delta,
            endCharacter: command.endCharacter + delta
          };
        });
        const continuation = await compute({
          operation: 'apply',
          content: merged,
          commands: JSON.stringify(remainingCommands),
          assets: {}
        });
        if (!bytesEqual(continuation.document, proposal.content)) throw conflict();
        continuationContent = continuation.document;
      }
      if (!sourcePartial && remainingCommands.length > 0) {
        const continuation = await compute({
          operation: 'apply',
          content: merged,
          commands: JSON.stringify(remainingCommands),
          assets: {}
        });
        continuationContent = continuation.document;
      }
    } else {
      const mergedResult = await this.mergeProposalCandidate(tx, proposal, document, compute);
      merged = mergedResult.content;
      resultMetadata = mergedResult.metadata;
    }
    document.version += 1;
    document.content = Buffer.from(merged);
    document.digest = documentDigest(document.content);
    document.format = format;
    await tx.commit(document);
    if (partial) {
      await tx.saveProposal({
        ...proposal,
        status: remainingCommands.length > 0 ? 'partially_committed' : 'committed'
      });
      if (remainingCommands.length > 0) {
        const continuationMetadata = {
          ...metadata,
          commands: remainingCommands,
          ...(sourcePartial
            ? {
                comparisonBase: (await compute({ operation: 'inspect', content: merged })).metadata
              }
            : {})
        };
        const candidate = continuationContent ?? merged;
        const continuation: DocumentProposal = {
          id: newEntityId(),
          baseVersion: document.version,
          content: Buffer.from(candidate),
          metadata: continuationMetadata,
          digest: proposalDigestOf(continuationMetadata, candidate),
          status: 'pending'
        };
        await tx.saveProposal(continuation);
        return response(document, format, resultMetadata, {
          proposalId: proposal.id,
          status: 'partially_committed',
          continuationProposalId: continuation.id,
          ...(sourcePartial
            ? { acceptedPatchIndexes: args['acceptedPatchIndexes'] }
            : { acceptedCommandIndexes: args['acceptedCommandIndexes'] })
        });
      }
      return response(document, format, resultMetadata, {
        proposalId: proposal.id,
        status: 'committed'
      });
    }
    await tx.saveProposal({ ...proposal, status: 'committed' });
    // Confirm must actually change the document: notes/elements move to the
    // candidate content (asserted by behavioral tests on real bytes).
    return response(document, format, resultMetadata, {
      proposalId: proposal.id,
      status: 'committed'
    });
  }

  /** Legacy applyProposal + mergeOfficePackage: merge the sealed candidate
   *  (relative to its base) into the current revision at the ZIP-part level.
   *  Parts touched by all three revisions replay the recorded commands onto
   *  the current document instead (our proposals always carry them); a part
   *  that cannot merge is a conflict, never a silent overwrite. */
  private async mergeProposalCandidate(
    tx: OfficeTransaction,
    proposal: DocumentProposal,
    document: MutableRevision,
    compute: (job: Parameters<OfficeServiceOptions['compute']>[0]) => Promise<{
      document: Uint8Array;
      metadata: unknown;
    }>
  ): Promise<{ content: Uint8Array; metadata: unknown }> {
    const base = await tx.revision(proposal.baseVersion);
    if (isSourceFormat(document.format as OfficeFormat)) {
      // Source ranges are indexed against the sealed base. Replaying them
      // after any intervening revision could target different characters.
      if (
        base.format !== document.format ||
        base.digest !== document.digest ||
        resolveFormat(proposal.content, document.format as OfficeFormat) !== document.format
      )
        throw conflict();
      const inspect = await compute({ operation: 'inspect', content: proposal.content });
      return { content: proposal.content, metadata: inspect.metadata };
    }
    if (bytesEqual(base.content, document.content)) {
      // Document unchanged since the proposal: the candidate IS the result.
      const inspect = await compute({ operation: 'inspect', content: proposal.content });
      return { content: proposal.content, metadata: inspect.metadata };
    }
    if (
      bytesEqual(base.content, proposal.content) ||
      bytesEqual(proposal.content, document.content)
    ) {
      const inspect = await compute({ operation: 'inspect', content: document.content });
      return { content: document.content, metadata: inspect.metadata };
    }
    try {
      const baseParts = partMap(base.content);
      const candidateParts = partMap(proposal.content);
      const currentParts = partMap(document.content);
      const names = new Set([...Object.keys(baseParts), ...Object.keys(candidateParts)]);
      for (const name of names) {
        const b = baseParts[name];
        const p = candidateParts[name];
        if (bytesEqual(b, p)) continue;
        const c = currentParts[name];
        if (bytesEqual(b, c)) {
          if (p) currentParts[name] = p;
          else delete currentParts[name];
          continue;
        }
        if (bytesEqual(p, c)) continue;
        // True three-way divergence on one part: fall back to command replay.
        throw new Error('office: proposal merge needs command replay');
      }
      const mergedBytes = zipFromParts(currentParts);
      const inspect = await compute({ operation: 'inspect', content: mergedBytes });
      return { content: mergedBytes, metadata: inspect.metadata };
    } catch {
      // Part-level merge unavailable (budget or three-way divergence): our
      // proposals always carry their command batch, so replay onto current.
      const commands = (proposal.metadata as { commands?: unknown })?.commands;
      if (!Array.isArray(commands) || commands.length === 0) throw conflict();
      const result = await compute({
        operation: 'apply',
        content: document.content,
        commands: JSON.stringify(commands),
        assets: {}
      });
      return { content: result.document, metadata: result.metadata };
    }
  }

  /**
   * Legacy authorizeDocumentCoverage for propose/transact: inside the
   * transaction, verify every command still sits inside a sealed scope
   * against the REAL document — the scoped slide must exist and element
   * commands must address members of that slide (membership resolved from
   * the document, never model claims). Returns the covered scopes for the
   * proposal receipt.
   */
  private async authorizeCommandCoverage(
    reviews: ReviewScope[],
    documentId: string,
    commands: ScopedCommand[],
    document: DocumentRevision,
    format: OfficeFormat,
    compute: (job: Parameters<OfficeServiceOptions['compute']>[0]) => Promise<{
      document: Uint8Array;
      metadata: unknown;
    }>
  ): Promise<ReviewScope[]> {
    if (reviews.length === 0) return [];
    const matching = reviews.filter((scope) => scope.documentId === documentId);
    if (matching.length === 0) throw reviewScope();
    if (commands.length === 0 || commands.length > 100) throw invalidRequest();
    const covered = coveredScopes(reviews, documentId, commands);
    if (covered.length === 0) throw reviewScope();
    if (format === 'docx') {
      const inspected = await compute({ operation: 'inspect', content: document.content });
      const blocks = isPlainObject(inspected.metadata) ? inspected.metadata['blocks'] : undefined;
      if (!Array.isArray(blocks)) throw reviewScope();
      const ids = new Set(
        blocks
          .filter((block): block is Record<string, unknown> => isPlainObject(block))
          .map((block) => block['blockId'])
          .filter((id): id is string => typeof id === 'string')
      );
      for (const scope of covered) {
        if (scope.format !== format) throw reviewScope();
        if (!scopeMatchesRevision(scope, document))
          throw reviewScope('office: selected revision is stale');
        if (scope.blockId && !ids.has(scope.blockId)) throw reviewScope();
        if (hasDocxTextRange(scope)) {
          const block = blocks.find(
            (value) => isPlainObject(value) && value['blockId'] === scope.blockId
          );
          if (
            !isPlainObject(block) ||
            typeof block['text'] !== 'string' ||
            block['truncated'] === true ||
            scope.endCharacter! > [...block['text']].length
          )
            throw reviewScope();
        }
      }
      return covered;
    }
    if (format === 'code' || format === 'markdown' || format === 'text') {
      const inspected = await compute({ operation: 'inspect', content: document.content });
      const characters = isPlainObject(inspected.metadata)
        ? inspected.metadata['characterCount']
        : undefined;
      if (typeof characters !== 'number' || !Number.isInteger(characters)) throw reviewScope();
      for (const scope of covered) {
        if (
          scope.format !== format ||
          !scopeMatchesRevision(scope, document) ||
          !Number.isInteger(scope.startCharacter) ||
          !Number.isInteger(scope.endCharacter) ||
          scope.endCharacter! > characters
        )
          throw reviewScope();
      }
      return covered;
    }
    if (format === 'xlsx') {
      const inspected = await compute({ operation: 'inspect', content: document.content });
      const sheets = isPlainObject(inspected.metadata) ? inspected.metadata['sheets'] : undefined;
      if (!Array.isArray(sheets)) throw reviewScope();
      const ids = new Set(
        sheets
          .filter((sheet): sheet is Record<string, unknown> => isPlainObject(sheet))
          .map((sheet) => sheet['sheetId'])
          .filter((id): id is string => typeof id === 'string')
      );
      for (const scope of covered) {
        if (
          scope.format !== format ||
          !scopeMatchesRevision(scope, document) ||
          (scope.sheetId && !ids.has(scope.sheetId))
        )
          throw reviewScope();
      }
      return covered;
    }
    if (format === 'pdf') {
      const inspected = await compute({ operation: 'inspect', content: document.content });
      const pages = isPlainObject(inspected.metadata) ? inspected.metadata['pages'] : undefined;
      if (!Array.isArray(pages)) throw reviewScope();
      for (const scope of covered) {
        if (
          scope.format !== 'pdf' ||
          !scopeMatchesRevision(scope, document) ||
          scope.region ||
          (scope.endCharacter ?? 0) > 0
        )
          throw reviewScope();
        if (scope.page) {
          const page = pages.find((page) => isPlainObject(page) && page['page'] === scope.page);
          if (!isPlainObject(page)) throw reviewScope();
          if (
            scope.annotationId &&
            (!Array.isArray(page['annotations']) ||
              !page['annotations'].some(
                (note) => isPlainObject(note) && note['annotationId'] === scope.annotationId
              ))
          )
            throw reviewScope();
        }
      }
      return covered;
    }
    // Slide membership: the scoped slide must exist, and elementIds must
    // belong to the scoped slide in the actual revision.
    const inspected = await compute({ operation: 'inspect', content: document.content });
    const inspect = isPlainObject(inspected.metadata)
      ? isPlainObject(inspected.metadata['inspect'])
        ? inspected.metadata['inspect']
        : inspected.metadata
      : undefined;
    if (!inspect || !Array.isArray(inspect['slides'])) throw reviewScope();
    if (covered.some(hasPptxTextRange)) {
      if (matching.some((scope) => !scopeMatchesRevision(scope, document))) throw reviewScope();
      const exact = pptxTextBatchCoverage(inspected.metadata, matching, commands);
      if (!exact?.length) throw reviewScope();
      return exact;
    }
    const slideElements = new Map<string, Set<string>>();
    for (const slide of inspect['slides']) {
      if (
        !isPlainObject(slide) ||
        typeof slide['slideId'] !== 'string' ||
        !Array.isArray(slide['elements'])
      )
        throw reviewScope();
      const members = new Set<string>();
      for (const element of slide['elements']) {
        if (!isPlainObject(element) || typeof element['elementId'] !== 'string')
          throw reviewScope();
        members.add(element['elementId']);
      }
      slideElements.set(slide['slideId'], members);
    }
    for (const scope of covered) {
      if (scope.format !== format || !scopeMatchesRevision(scope, document)) throw reviewScope();
      const scopedSlideId = scope.slideId ?? '';
      if (scopedSlideId !== '') {
        const members = slideElements.get(scopedSlideId);
        if (!members) throw reviewScope();
        for (const command of commands) {
          if (command.elementId && command.elementId !== '' && !members.has(command.elementId))
            throw reviewScope();
        }
      }
    }
    return covered;
  }

  private async runGeneration(
    tx: { commit(document: MutableRevision): Promise<void> },
    context: OfficeInvocationContext,
    operation: 'startgeneration' | 'updateoutline' | 'generatepage',
    args: OfficeArguments,
    format: OfficeFormat,
    document: MutableRevision,
    assets: Map<string, Uint8Array>,
    compute: (job: Parameters<OfficeServiceOptions['compute']>[0]) => Promise<{
      document: Uint8Array;
      metadata: unknown;
    }>
  ): Promise<unknown> {
    void context;
    if (format !== 'pptx') throw invalidRequest();
    const host: KernelHost = {
      sha256(data) {
        return documentDigest(Buffer.from(data));
      },
      inflate() {
        throw new Error(
          'office: generation bookkeeping inflate must run through the compute worker'
        );
      }
    };
    if (operation === 'startgeneration' || operation === 'updateoutline') {
      const outlineValue = normalizeOutline(args['outline']);
      const outline = outlineValue as GenerationOutline;
      if (!isPlainObjectWithPages(outline)) throw invalidRequest();
      validateOutline(outline, slideIdsOf(document));
      if (operation === 'startgeneration') {
        if (stateOrNull(document)) throw conflict('generation already started');
        const state = newGenerationState(outline, slideIdsOf(document));
        const updated = writeGenerationPart(document.content, state);
        document.version += 1;
        document.content = Buffer.from(updated);
        document.digest = documentDigest(document.content);
        await tx.commit(document);
        return response(document, format, { generation: state }, {});
      }
      // updateoutline
      const state = stateOrNull(document);
      if (!state) throw notFound('no generation outline');
      for (const [index, page] of (outline.pages ?? []).entries()) {
        if (index < state.completedPages) {
          const saved = state.pages[index]!;
          if (page.title !== saved.title || page.purpose !== saved.purpose)
            throw new GenerationError('commandInvalid', '已完成页面的大纲不可改写。');
        }
      }
      state.pages = (outline.pages ?? []).map((page) => ({
        title: page.title,
        purpose: page.purpose,
        ...(page.layout !== undefined ? { layout: page.layout } : {}),
        ...(page.templateSlideId !== undefined ? { templateSlideId: page.templateSlideId } : {}),
        status: 'pending'
      }));
      state.completedPages = Math.min(state.completedPages, state.pages.length);
      const updated = writeGenerationPart(document.content, state);
      document.version += 1;
      document.content = Buffer.from(updated);
      document.digest = documentDigest(document.content);
      await tx.commit(document);
      return response(document, format, { generation: state }, {});
    }
    // generatepage
    const state = stateOrNull(document);
    if (!state) throw notFound('no generation outline');
    const generationId = String(args['generationId'] ?? '');
    if (generationId !== '' && generationId !== state.id)
      throw new GenerationError('commandInvalid', 'generationId 与当前文档大纲不一致。');
    let pageIndex = state.completedPages + 1;
    if (args['pageIndex'] !== undefined) pageIndex = Number(args['pageIndex']);
    if (pageIndex < 1 || pageIndex > state.pages.length || pageIndex > state.completedPages + 1)
      throw new GenerationError(
        'commandInvalid',
        '请按大纲顺序生成下一页；已经生成的页面可以单独重新生成。'
      );
    const index = pageIndex - 1;
    const replacing = index < state.completedPages;
    const page = state.pages[index]!;
    const plan = decodeRawObject(args['plan']);
    const slides = Array.isArray(plan['slides'])
      ? (plan['slides'] as Array<Record<string, unknown>>)
      : [];
    if (slides.length !== 1)
      throw new GenerationError('commandInvalid', 'generatepage 每次只接受一张幻灯片。');
    const slide = slides[0]!;
    slide['title'] = page.title;
    slide['clientRef'] = `page-${index + 1}`;
    plan['title'] = page.title;
    plan['designMode'] = state.designMode ?? 'preserveTemplate';
    if (state.designMode === 'newTheme' && state.theme) plan['theme'] = state.theme;
    plan['replaceExisting'] = initialReplacement(state, index);
    const composeResult = await compute({
      operation: 'compose',
      content: document.content,
      plan: JSON.stringify(plan),
      assets: toAssetRecord(assets)
    });
    const before = inspectDocument(openDocument(document.content, nodeHost()));
    const after = inspectDocument(openDocument(composeResult.document, nodeHost()));
    let newSlideId = '';
    for (const item of after.slides) {
      if (!before.slides.some((existing) => existing.slideId === item.slideId)) {
        newSlideId = item.slideId;
        break;
      }
    }
    if (newSlideId === '') throw invalidRequest();
    const commands: Array<Record<string, unknown>> = [];
    if (replacing && page.slideId) commands.push({ type: 'deleteSlide', slideId: page.slideId });
    if (index > 0) {
      const predecessor = after.slides[index - 1]?.slideId;
      if (predecessor)
        commands.push({ type: 'moveSlide', slideId: newSlideId, afterSlideId: predecessor });
    } else if (after.slides.length > 1) {
      // An absent afterSlideId moves the slide to the front.
      commands.push({ type: 'moveSlide', slideId: newSlideId });
    }
    let current = composeResult.document;
    if (commands.length > 0) {
      const opened = openDocument(current, host);
      current = applyCommands(opened, commands as never, host).output;
    }
    page.slideId = newSlideId;
    page.status = 'completed';
    page.version = document.version + 1;
    state.started = true;
    if (!replacing) state.completedPages += 1;
    state.status = state.completedPages === state.pages.length ? 'completed' : 'generating';
    const updated = writeGenerationPart(current, state);
    document.version += 1;
    document.content = Buffer.from(updated);
    document.digest = documentDigest(document.content);
    await tx.commit(document);
    return response(document, format, { generation: state, generatedPage: index + 1 }, {});
  }

  /**
   * Go published render SVG/PDF as a preview attachment; the frontend then
   * downloads `/api/self/v1/agent-attachments/download` and SHA-256 checks
   * the bytes. The content-derived publication key deduplicates retries;
   * the attachment owner returns the persistent identity. Inline
   * `metadata.svg` stays for non-HTTP callers.
   */
  private async publishRenderPreview(
    actor: DocumentActor,
    document: DocumentRevision,
    metadata: Record<string, unknown>
  ): Promise<{
    attachmentId: string;
    mediaType: 'image/svg+xml' | 'application/pdf' | 'image/png' | 'image/jpeg';
    sizeBytes: number;
    digest: string;
  }> {
    const svg = metadata['svg'];
    let name = 'preview.svg';
    let mediaType: 'image/svg+xml' | 'application/pdf' | 'image/png' | 'image/jpeg' =
      'image/svg+xml';
    let content: Buffer;
    if (typeof svg === 'string' && svg.length > 0) {
      content = Buffer.from(svg, 'utf8');
    } else if (metadata['pdfBytes'] instanceof Uint8Array && metadata['pdfBytes'].byteLength > 0) {
      content = Buffer.from(metadata['pdfBytes']);
      name = 'preview.pdf';
      mediaType = 'application/pdf';
    } else if (
      metadata['imageBytes'] instanceof Uint8Array &&
      ['image/png', 'image/jpeg'].includes(String(metadata['imageMediaType']))
    ) {
      content = Buffer.from(metadata['imageBytes']);
      mediaType = metadata['imageMediaType'] as 'image/png' | 'image/jpeg';
      name = mediaType === 'image/png' ? 'word-image.png' : 'word-image.jpg';
    } else {
      throw invalidRequest('office: render produced no preview bytes');
    }
    if (content.length > MAX_DOCUMENT_BYTES) throw invalidRequest();
    const digest = documentDigest(content);
    const publicationId = `document-preview-${documentDigest(
      Buffer.concat([Buffer.from(`${document.id}\u0000${document.digest}\u0000`, 'utf8'), content])
    ).slice(0, 40)}`;
    const published = await this.options.attachments.publish(actor, publicationId, name, content);
    return {
      attachmentId: published.id,
      mediaType,
      sizeBytes: content.length,
      digest
    };
  }

  /** Insert-image commands resolve bytes only from invocation-authorized
   *  attachments, with full decode validation inside the compute worker. */
  private async commandAssets(
    context: OfficeInvocationContext,
    args: OfficeArguments,
    compute: (job: Parameters<OfficeServiceOptions['compute']>[0]) => Promise<{
      document: Uint8Array;
      metadata: unknown;
    }>
  ): Promise<Map<string, Uint8Array>> {
    const assets = new Map<string, Uint8Array>();
    let totalBytes = 0;
    for (const id of collectAssetIds(args)) {
      const attachment = await this.options.attachments.read(context.actor, id);
      if (attachment.content.length > MAX_DOCUMENT_BYTES) throw invalidRequest();
      // Full decode validation runs inside the compute worker (bounded).
      await compute({ operation: 'validate-image', content: attachment.content });
      totalBytes += attachment.content.length;
      if (totalBytes > MAX_ASSET_BYTES_TOTAL) throw invalidRequest();
      assets.set(id, attachment.content);
    }
    return assets;
  }
}

/** Decompressed part payloads of a package (bounded). Throws on budget or
 *  corruption so the merge can fall back to command replay. */
function partMap(content: Uint8Array): Record<string, Uint8Array> {
  const parts: Record<string, Uint8Array> = {};
  let total = 0;
  for (const entry of parseZip(content).entries) {
    const raw =
      entry.compressionMethod === 0
        ? entry.compressedData
        : new Uint8Array(inflateRawSync(entry.compressedData, { maxOutputLength: MAX_PART_BYTES }));
    total += raw.length;
    if (total > MAX_MERGE_PART_BYTES) throw new Error('office: merge budget exceeded');
    parts[entry.name] = Buffer.from(raw);
  }
  return parts;
}

function capabilitiesView(): Record<string, unknown> {
  return {
    handler: HANDLER_ID,
    format: 'pptx',
    themes: DECK_THEMES,
    layouts: SLIDE_LAYOUTS,
    commands: COMMAND_REGISTRY,
    formats: Object.fromEntries(
      Object.entries(FORMATS).map(([name, descriptor]) => [
        name,
        {
          available: descriptor.available,
          editable: descriptor.editable,
          composable: descriptor.composable,
          creatable: descriptor.creatable
        }
      ])
    ),
    formatCapabilities: Object.values(FORMATS).map((descriptor) => ({
      format: descriptor.name,
      mediaType: descriptor.mediaType,
      editable: descriptor.editable,
      composable: descriptor.composable,
      creatable: descriptor.creatable,
      ...(descriptor.name === 'pptx' ? { commands: Object.keys(COMMAND_REGISTRY) } : {}),
      ...(descriptor.name === 'docx'
        ? {
            commands: docxEngine.capabilities()['commands'],
            commandSchemas: docxEngine.capabilities()['commandSchemas'],
            tableWorkflow: docxEngine.capabilities()['tableWorkflow'],
            pictureTextWorkflow: docxEngine.capabilities()['pictureTextWorkflow']
          }
        : {}),
      ...(descriptor.name === 'xlsx' ? { commands: xlsxEngine.capabilities()['commands'] } : {}),
      ...(descriptor.name === 'pdf'
        ? {
            commands: pdfEngine.capabilities()['commands'],
            commandSchemas: pdfEngine.capabilities()['commandSchemas'],
            note: pdfEngine.capabilities()['note']
          }
        : {}),
      ...(isSourceFormat(descriptor.name) && descriptor.available
        ? { commands: ['patchSourceRange', 'replaceSourceText'] }
        : {})
    })),
    note: 'Choose create.format explicitly (docx for Word, xlsx for spreadsheets, pptx for presentations). create.title sets the filename stem. For Word, supply create.plan {kind:"docx",title,blocks:[{type:"paragraph",text}]} to save the full document atomically in revision 1. For other formats or existing documents, write the body with compose or transact using the returned documentId, version and digest. Inspect to verify. PDF supports reading, native Text notes and page rotation; body editing, page deletion and creation are not supported. XLSX styling and sorting are not mounted.'
  };
}

interface SourcePatchCommand {
  type: 'patchSourceRange';
  startCharacter: number;
  endCharacter: number;
  expectedText: string;
  replacement: string;
}

function sourcePatchCommands(commands: unknown[]): commands is SourcePatchCommand[] {
  return (
    commands.length > 0 &&
    commands.length <= 100 &&
    commands.every(
      (command) =>
        isPlainObject(command) &&
        command['type'] === 'patchSourceRange' &&
        Number.isInteger(command['startCharacter']) &&
        Number.isInteger(command['endCharacter']) &&
        typeof command['expectedText'] === 'string' &&
        typeof command['replacement'] === 'string'
    )
  );
}

/** The command batch a scoped call wants to run (for pre-transact checks). */
function scopedCommandsOf(operation: string, args: OfficeArguments): ScopedCommand[] {
  if (operation !== 'transact' && operation !== 'propose') return [];
  return commandsArray(args).filter((command): command is ScopedCommand => isPlainObject(command));
}
