import {
  documentDigest,
  DocumentError,
  type DocumentActor,
  type DocumentDraftSnapshot,
  DOCUMENT_DRAFT_SNAPSHOT_TTL_MS,
  type DocumentProposal,
  type DocumentRevision,
  type DocumentStore,
  validDocumentSourceName
} from '@keeco/document';
import { newEntityId } from '@keeco/ids';
import { sourceOperationInverse } from './operation-inverse.js';
import { inversePreservesAnchors } from './ooxml-inverse.js';
import { inflateRawSync } from 'node:zlib';
import {
  FORMATS,
  docxEngine,
  xlsxEngine,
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
  mapDomainError,
  mapKernelCode,
  sanitizeDiagnosticMessage,
  type OfficeErrorCode
} from './errors.js';
import { canonicalPdfOptions } from './pdf-options.js';
import type { ReviewScope } from './review-scope.js';
import { scopedOfficeMetadata } from './scoped-view.js';
import { readOfficeReference } from './reference-read.js';
import type { ComputeJob } from './worker-host.js';
import {
  coveredScopes,
  parsePdfInspectTarget,
  reviewScopeValid,
  resolvePdfReviewTarget,
  scopeCanListProposal,
  scopeMatchesRevision,
  scopesAuthorize,
  type ScopedCommand
} from './review-scope.js';
import {
  parseInvocation,
  requestDigest,
  type ExportBatchItem,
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
  return ![
    'capabilities',
    'inspect',
    'render',
    'listproposals',
    'readreference',
    'listoperations',
    'getoperation'
  ].includes(operation);
}

type MutableRevision = { -readonly [K in keyof DocumentRevision]: DocumentRevision[K] };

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
    ...(metadata !== null && metadata !== undefined ? { metadata } : {}),
    ...extra
  };
}

function sourceNameFromTitle(title: string, format: OfficeFormat): string {
  if (format === 'code') {
    if (
      Buffer.byteLength(title, 'utf8') > 255 ||
      !validDocumentSourceName(title) ||
      formatForFilename(title) !== 'code'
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
  /** The human editor allocates drafts; models follow sealed intent and cannot self-confirm. */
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
  /** Models cannot mint input snapshots or confirm their own candidates. */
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
  read(actor: DocumentActor, id: string): Promise<{ name: string; content: Uint8Array }>;
  publish(
    actor: DocumentActor,
    id: string,
    name: string,
    content: Uint8Array
  ): Promise<{ id: string; name: string }>;
}

const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const MAX_CONTROL_BYTES = 1_000_000;
/** E-06 batch archive budget: 20 files × 20 MB is the hard ceiling, but the
 *  zip is assembled in memory so the honest budget is lower and per-file
 *  overruns are reported as manifest failures, never silent drops. */
const MAX_BATCH_TOTAL_BYTES = 100 * 1024 * 1024;
const MAX_ASSET_BYTES_TOTAL = 20 * 1024 * 1024;
const MAX_PART_BYTES = 64 * 1024 * 1024;
const MAX_MERGE_PART_BYTES = 128 * 1024 * 1024;
const SERVICE_WINDOW_MS = 75_000;
const MAX_REVIEW_SCOPES = 16;

const RESPONSE_PREFIX = 'sha256:';

/** E-05: an export failure is diagnosable, sanitized, and never masquerades
 *  as success. `stage` names where it died; the diagnosis names the cause
 *  class (disk full, network, cancelled, unsupported, internal) without the
 *  machine's directory layout. Retrying is always safe — export is read-only
 *  — so `retryable` only marks cases where retrying CANNOT help. */
export type ExportFailureStage = 'layout' | 'publish';

/** Runs the transaction's abort check and reports whether cancellation fired. */
function assertActiveCancelled(assertActive: () => void): boolean {
  try {
    assertActive();
    return false;
  } catch {
    return true;
  }
}

function exportFailure(
  error: unknown,
  stage: ExportFailureStage,
  aborted: boolean
): OfficeServiceError {
  if (aborted) {
    return new OfficeServiceError(
      'compute_unavailable',
      'office: export cancelled before completion; nothing was published',
      { operation: 'export', stage, diagnosis: 'cancelled', retryable: true }
    );
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'OfficeServiceError' &&
    typeof (error as { code?: unknown }).code === 'string'
  ) {
    // Duck-typed (src/dist instances mix in tests): a service-classified
    // failure keeps its wire code and gains the export diagnosis.
    const code = (error as { code: OfficeServiceError['code'] }).code;
    const retryable = !['unsupported_feature', 'invalid_request', 'document_invalid'].includes(
      code
    );
    const prior = (error as { details?: unknown }).details;
    return new OfficeServiceError(code, sanitizeDiagnosticMessage((error as Error).message), {
      ...(prior && typeof prior === 'object' ? prior : {}),
      operation: 'export',
      stage,
      diagnosis: retryable ? 'internal' : 'unsupported',
      retryable
    });
  }
  const rawMessage = error instanceof Error ? error.message : String(error);
  const kernelCode =
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'KernelComputeError' &&
    typeof (error as { kernelCode?: unknown }).kernelCode === 'string'
      ? (error as { kernelCode: string }).kernelCode
      : typeof (error as { code?: unknown })?.['code'] === 'string'
        ? String((error as { code: string })['code'])
        : '';
  const lower = `${kernelCode} ${rawMessage}`.toLowerCase();
  const diskFull = /\b(enospc|edquot|no space left)\b/.test(lower);
  const network =
    /\b(econnrefused|econnreset|etimedout|eai_again|epipe|fetch failed|network)\b/.test(lower);
  const diagnosis = diskFull ? 'disk_full' : network ? 'network' : 'internal';
  const message = diskFull
    ? 'office: export failed: no space left on the target storage'
    : network
      ? 'office: export failed: the attachment store is unreachable'
      : `office: export failed during ${stage === 'layout' ? 'layout' : 'publish'}`;
  const details: Record<string, unknown> = {
    operation: 'export',
    stage,
    diagnosis,
    retryable: true
  };
  if (kernelCode !== '') details['kernelCode'] = kernelCode;
  // The sanitized raw message rides along for the agent path; it never
  // contains a path (scrubbed above and again here for defense in depth).
  if (rawMessage !== '') details['cause'] = sanitizeDiagnosticMessage(rawMessage).slice(0, 500);
  return new OfficeServiceError(
    stage === 'publish' && !diskFull ? 'unavailable' : 'compute_unavailable',
    message,
    details
  );
}

/** D-05: a kernel verdict naming a user mistake (page range beyond the
 *  document, unknown sheet id) is a request error, not an export outage —
 *  map it through the standard kernel table with the export diagnosis
 *  attached, instead of letting it masquerade as compute_unavailable. */
function exportLayoutFailure(error: unknown, aborted: boolean): OfficeServiceError {
  if (
    !aborted &&
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'KernelComputeError' &&
    typeof (error as { kernelCode?: unknown }).kernelCode === 'string'
  ) {
    const mapped = mapKernelCode(
      (error as { kernelCode: string }).kernelCode,
      (error as Error).message
    );
    if (
      ['invalid_request', 'unsupported_feature', 'document_invalid', 'target_missing'].includes(
        mapped.code
      )
    ) {
      const prior =
        mapped.details && typeof mapped.details === 'object'
          ? (mapped.details as Record<string, unknown>)
          : {};
      return new OfficeServiceError(mapped.code, mapped.message, {
        ...prior,
        operation: 'export',
        stage: 'layout',
        diagnosis: 'unsupported',
        retryable: false
      });
    }
  }
  return exportFailure(error, 'layout', aborted);
}

/** E-06: batch archives may contain files with colliding export names; the
 *  first keeps its name, later ones get an incrementing ` (2)`, ` (3)`… suffix
 *  before the extension so every zip entry is addressable in the manifest. */
function dedupeFileName(name: string, used: ReadonlySet<string>): string {
  if (!used.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  for (let index = 2; ; index++) {
    const candidate = `${stem} (${index})${extension}`;
    if (!used.has(candidate)) return candidate;
  }
}

/** Transaction boundary handed to runOperation (Document authority). */
interface OfficeTransaction {
  operation(id: string): Promise<import('@keeco/document').DocumentOperation>;
  operationByVersion(
    version: number
  ): Promise<import('@keeco/document').DocumentOperation | undefined>;
  operations(beforeVersion?: number): Promise<import('@keeco/document').DocumentOperation[]>;
  revertingOperation(id: string): Promise<import('@keeco/document').DocumentOperation | undefined>;
  draftSnapshot(id: string): Promise<DocumentDraftSnapshot>;
  saveDraftSnapshot(snapshot: DocumentDraftSnapshot): Promise<void>;
  current(): DocumentRevision;
  revision(version: number): Promise<DocumentRevision>;
  commit(
    document: DocumentRevision,
    extra?: import('@keeco/document').DocumentOperationDetails
  ): Promise<void>;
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
    if (
      ['readreference', 'restoreversion', 'listoperations', 'getoperation'].includes(operation) &&
      context.source !== 'human'
    )
      throw new OfficeServiceError(
        'permission_denied',
        'office: reference viewing is owned by the human host'
      );
    if (operation === 'snapshot' && (context.source !== 'human' || context.reviews?.length))
      throw new OfficeServiceError(
        'permission_denied',
        'office: only the human editor may allocate a draft snapshot'
      );
    const reviews = this.validatedReviews(context.reviews, invocation);
    if (reviews.length > 0) {
      // Legacy reviews.authorize(operation, args) — BEFORE any store access,
      // so cached receipts cannot bypass the sealed selection either.
      const scopeDocumentId = String(invocation.args['documentId'] ?? '');
      const sealedSnapshotRead =
        operation === 'inspect' &&
        typeof invocation.args.snapshotId === 'string' &&
        reviews.some(
          (scope) =>
            scope.documentId === scopeDocumentId && scope.snapshotId === invocation.args.snapshotId
        );
      if (
        !sealedSnapshotRead &&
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
      if (context.signal.aborted) onCallerAbort();
      context.signal.addEventListener('abort', onCallerAbort, { once: true });
    }
    const signal = controller.signal;
    const guardedCompute = (
      job: Parameters<OfficeServiceOptions['compute']>[0]
    ): ReturnType<OfficeServiceOptions['compute']> =>
      this.options.compute(job, signal) as ReturnType<OfficeServiceOptions['compute']>;

    try {
      if (signal.aborted)
        throw new OfficeServiceError('compute_unavailable', 'office: invocation aborted');
      // Capabilities is a pure format/engine query: no document, no store.
      if (operation === 'capabilities') {
        return capabilitiesView();
      }
      // Batch export (E-06) composes per-item exports inside this one window;
      // it owns no document, so it never enters the per-document machinery.
      if (operation === 'exportbatch') {
        return await this.runExportBatch(context, invocation, key, signal);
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
      if (operation === 'create' || operation === 'open') {
        if (documentId !== '') throw invalidRequest();
        let identity = key;
        if (operation === 'open') {
          const attachmentId = String(invocation.args['attachmentId'] ?? '');
          if (attachmentId === '') throw invalidRequest();
          identity = `attachment:${attachmentId}`;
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
        const legacyId = `office-${documentDigest(Buffer.from(`${context.actor.tenantId}\u0000${context.actor.userId}\u0000${identity}`, 'utf8')).slice(0, 40)}`;
        if (!this.options.store.resolveDocumentIdentity)
          throw new OfficeServiceError(
            'unavailable',
            'office: Document identity allocator unavailable'
          );
        documentId = await this.options.store.resolveDocumentIdentity(
          context.actor,
          operation === 'open' ? identity : `request:${identity}`,
          legacyId
        );
      }
      const assertActive = (): void => {
        if (signal.aborted)
          throw new OfficeServiceError('compute_unavailable', 'office: invocation aborted');
      };
      const authorizeCommit = async (): Promise<void> => {
        assertActive();
        if (
          !(await this.options.installationAuthorizer.authorize({
            installationId: context.installationId,
            operation,
            actor: context.actor,
            source: context.source
          }))
        )
          throw new OfficeServiceError('permission_denied', 'office: authorization revoked');
        assertActive();
      };
      const result = await this.options.store.transact(
        context.actor,
        documentId,
        mutation ? key : '',
        requestDigestValue,
        async (tx) => {
          // A queued invocation may have stopped or lost permission while
          // waiting for the Document lock. Compute is not the commit authority:
          // even an engine that ignores AbortSignal must not publish its output.
          assertActive();
          if (mutation) await authorizeCommit();
          const guarded: OfficeTransaction = {
            operation: (id) => {
              if (!tx.operation)
                throw new OfficeServiceError('unavailable', 'office: operation ledger unavailable');
              return tx.operation(id);
            },
            operationByVersion: (version) =>
              tx.operationByVersion?.(version) ?? Promise.resolve(undefined),
            operations: (beforeVersion) => {
              if (!tx.operations)
                throw new OfficeServiceError('unavailable', 'office: operation ledger unavailable');
              return tx.operations(beforeVersion);
            },
            revertingOperation: (id) => {
              if (!tx.revertingOperation)
                throw new OfficeServiceError('unavailable', 'office: operation ledger unavailable');
              return tx.revertingOperation(id);
            },
            draftSnapshot: (id) => {
              if (!tx.draftSnapshot)
                throw new OfficeServiceError('unavailable', 'office: draft snapshots unavailable');
              return tx.draftSnapshot(id);
            },
            saveDraftSnapshot: async (snapshot) => {
              await authorizeCommit();
              if (!tx.saveDraftSnapshot)
                throw new OfficeServiceError('unavailable', 'office: draft snapshots unavailable');
              await tx.saveDraftSnapshot(snapshot);
            },
            current: () => tx.current(),
            revision: (version) => tx.revision(version),
            proposal: (id) => tx.proposal(id),
            proposals: () => tx.proposals(),
            commit: async (revision, extra) => {
              await authorizeCommit();
              await tx.commit(revision, {
                kind:
                  operation === 'undo' && invocation.args.operationId
                    ? 'revert_operation'
                    : operation === 'restoreversion' || operation === 'undo'
                      ? 'restore_revision'
                      : operation,
                source: context.source,
                receiptKey: key,
                installationId: context.installationId,
                callId: context.callId,
                ...(context.turnId ? { turnId: context.turnId } : {}),
                ...(invocation.fields.has('commands')
                  ? { commands: commandsArray(invocation.args) }
                  : {}),
                ...extra
              });
            },
            saveProposal: async (proposal) => {
              await authorizeCommit();
              await tx.saveProposal(proposal);
            }
          };
          const reply = await this.runOperation(
            guarded,
            context,
            reviews,
            operation as Operation,
            invocation,
            key,
            documentId,
            guardedCompute,
            assertActive
          );
          // Throws inside the store transaction, rolling back staged revisions,
          // proposals and receipts if cancellation arrived during an async write.
          assertActive();
          if (
            !['getoperation', 'listoperations'].includes(operation) &&
            isPlainObject(reply) &&
            typeof reply['version'] === 'number'
          ) {
            const committedOperation = await guarded.operationByVersion(reply['version']);
            if (committedOperation && committedOperation.resultDigest === reply['digest']) {
              reply['operationId'] = committedOperation.id;
              reply['operation'] = {
                ...committedOperation,
                commands: undefined,
                createdAt: committedOperation.createdAt.toISOString()
              };
            }
          }
          if (mutation) await authorizeCommit();
          assertActive();
          return reply;
        }
      );
      if (
        ['confirm', 'transact', 'undo', 'restoreversion', 'compose'].includes(operation) &&
        context.source !== 'model' &&
        this.options.onHumanVersionCommitted &&
        result &&
        typeof result === 'object'
      ) {
        const committed = result as Record<string, unknown>;
        if (
          typeof committed['version'] === 'number' &&
          typeof committed['digest'] === 'string' &&
          committed['noChange'] !== true &&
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
      if (
        invocation.args.snapshotId &&
        isPlainObject(result) &&
        (operation === 'inspect' || operation === 'propose')
      ) {
        const matching = reviews.filter((scope) => scope.documentId === documentId);
        const narrowed =
          matching.length > 0 &&
          matching.every(
            (scope) =>
              scope.blockId ||
              scope.slideId ||
              scope.elementId ||
              scope.sheetId ||
              scope.endCharacter ||
              scope.page
          );
        return {
          ...result,
          snapshotId: invocation.args.snapshotId,
          snapshot: true,
          ...(narrowed && operation === 'inspect' && result['metadata'] !== undefined
            ? { metadata: scopedOfficeMetadata(result['metadata'], matching) }
            : {}),
          ...(narrowed && operation === 'propose' && result['candidate'] !== undefined
            ? { candidate: scopedOfficeMetadata(result['candidate'], matching) }
            : {})
        };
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

  /** E-06 batch export: 1–20 pinned per-file requests → one zip attachment
   *  with a manifest that lists every failure honestly. Per-item exports
   *  reuse the single-document export path under stable content-derived item
   *  keys, so a retry replays each item and the batch publication id (a
   *  digest of the deterministic, timestamp-free manifest) stays identical.
   *  Cancel honesty (OFFICE-FIX-02): an aborted batch never publishes its
   *  ARCHIVE, but items that already exported stay valid content-addressed
   *  publications with persisted receipts — the cancellation error carries
   *  the per-item states (published receipts / not-started / unknown) so the
   *  caller can offer the finished downloads, and a retry resolves each
   *  unknown by replaying its receipt under the same item key. */
  private async runExportBatch(
    context: OfficeInvocationContext,
    invocation: ParsedInvocation,
    key: string,
    signal: AbortSignal
  ): Promise<unknown> {
    const items = invocation.args.items ?? [];
    type ItemOutcome =
      | {
          item: ExportBatchItem;
          state: 'published';
          receipt: { attachmentId: string; sizeBytes: number; version: number; digest: string };
        }
      | {
          item: ExportBatchItem;
          state: 'failed';
          failure: { code: OfficeErrorCode; message: string };
        }
      // The abort was observed before this item started: nothing ran, nothing
      // was published, and there is nothing to check on retry.
      | { item: ExportBatchItem; state: 'cancelled' }
      // The item was in flight when the abort hit and no receipt came back:
      // whether its publication landed is not observable from here — the
      // receipt (and only the receipt) settles it on retry.
      | { item: ExportBatchItem; state: 'unknown' };
    const outcomes: ItemOutcome[] = [];
    for (const item of items) {
      if (signal.aborted) {
        outcomes.push({ item, state: 'cancelled' });
        continue;
      }
      const itemKey = `${key}:${item.documentId}:${item.targetVersion ?? 0}:${item.targetFormat ?? 'native'}`;
      const args: Record<string, unknown> = { documentId: item.documentId };
      if (item.targetVersion !== undefined) args['targetVersion'] = item.targetVersion;
      if (item.targetFormat !== undefined) args['targetFormat'] = item.targetFormat;
      try {
        const receipt = (await this.invokeWithContext(
          { ...context, signal },
          'export',
          JSON.stringify(args),
          itemKey
        )) as {
          attachmentId: string;
          sizeBytes: number;
          version: number;
          digest: string;
        };
        outcomes.push({
          item,
          state: 'published',
          receipt: {
            attachmentId: receipt.attachmentId,
            sizeBytes: receipt.sizeBytes,
            version: receipt.version,
            digest: receipt.digest
          }
        });
      } catch (error) {
        if (signal.aborted) {
          outcomes.push({ item, state: 'unknown' });
          continue;
        }
        // Nested dispatch already classified the failure; duck-type (src/dist
        // safety) and keep only the sanitized message for the manifest.
        const code =
          typeof error === 'object' &&
          error !== null &&
          (error as { name?: unknown }).name === 'OfficeServiceError' &&
          typeof (error as { code?: unknown }).code === 'string'
            ? (error as { code: OfficeErrorCode }).code
            : 'unavailable';
        const raw = error instanceof Error ? error.message : String(error);
        outcomes.push({
          item,
          state: 'failed',
          failure: { code, message: sanitizeDiagnosticMessage(raw).slice(0, 500) }
        });
      }
    }
    // Cancel honesty (E-05 semantics for the batch shape): an aborted batch
    // never publishes its archive. What it must not do is claim more than
    // that — items that finished hold real downloadable receipts — so the
    // error separates the archive state from the per-item states instead of
    // erasing finished work as "nothing was published".
    if (signal.aborted) {
      const itemSummary = (outcome: ItemOutcome): Record<string, unknown> => {
        const base: Record<string, unknown> = { documentId: outcome.item.documentId };
        if (outcome.item.targetVersion !== undefined)
          base['targetVersion'] = outcome.item.targetVersion;
        if (outcome.item.targetFormat !== undefined)
          base['targetFormat'] = outcome.item.targetFormat;
        if (outcome.state === 'published') {
          base['status'] = 'published';
          base['attachmentId'] = outcome.receipt.attachmentId;
          base['version'] = outcome.receipt.version;
          base['digest'] = outcome.receipt.digest;
          base['sizeBytes'] = outcome.receipt.sizeBytes;
        } else if (outcome.state === 'failed') {
          base['status'] = 'failed';
          base['code'] = outcome.failure.code;
          base['message'] = outcome.failure.message;
        } else {
          base['status'] = outcome.state;
        }
        return base;
      };
      const publishedCount = outcomes.filter((o) => o.state === 'published').length;
      throw new OfficeServiceError(
        'compute_unavailable',
        publishedCount > 0
          ? `office: batch export cancelled before completion; the archive was not published; ${publishedCount} of ${items.length} file(s) were already exported and remain available`
          : 'office: batch export cancelled before completion; the archive was not published',
        {
          operation: 'exportbatch',
          diagnosis: 'cancelled',
          retryable: true,
          archive: 'not_published',
          requested: items.length,
          published: publishedCount,
          items: outcomes.map(itemSummary)
        }
      );
    }
    const usedNames = new Set<string>();
    const files = new Map<string, Uint8Array>();
    // Duplicate items (same document, same pin) replay the same nested export
    // and land on the same content-addressed attachment: the zip stores that
    // content once and every manifest entry points at the shared entry.
    const nameByAttachment = new Map<string, string>();
    const manifestItems: Array<Record<string, unknown>> = [];
    let totalBytes = 0;
    for (const outcome of outcomes) {
      const base: Record<string, unknown> = { documentId: outcome.item.documentId };
      if (outcome.item.targetVersion !== undefined)
        base['targetVersion'] = outcome.item.targetVersion;
      if (outcome.item.targetFormat !== undefined) base['targetFormat'] = outcome.item.targetFormat;
      if (outcome.state === 'failed') {
        manifestItems.push({
          ...base,
          status: 'failed',
          code: outcome.failure.code,
          message: outcome.failure.message
        });
        continue;
      }
      // Cancelled/unknown outcomes only exist on the aborted path, which threw
      // above — this guard keeps the narrowing honest rather than trusting it.
      if (outcome.state !== 'published') continue;
      const known = nameByAttachment.get(outcome.receipt.attachmentId);
      if (known !== undefined) {
        manifestItems.push({
          ...base,
          status: 'ok',
          version: outcome.receipt.version,
          digest: outcome.receipt.digest,
          file: known,
          attachmentId: outcome.receipt.attachmentId,
          sizeBytes: outcome.receipt.sizeBytes
        });
        continue;
      }
      if (totalBytes + outcome.receipt.sizeBytes > MAX_BATCH_TOTAL_BYTES) {
        manifestItems.push({
          ...base,
          status: 'failed',
          code: 'invalid_request',
          message: 'office: batch archive size budget exceeded for this file'
        });
        continue;
      }
      let file: { name: string; content: Uint8Array };
      try {
        file = await this.options.attachments.read(context.actor, outcome.receipt.attachmentId);
      } catch (error) {
        const raw = error instanceof Error ? error.message : String(error);
        manifestItems.push({
          ...base,
          status: 'failed',
          code: 'unavailable',
          message: sanitizeDiagnosticMessage(
            `office: exported file could not be read back: ${raw}`
          ).slice(0, 500)
        });
        continue;
      }
      const name = dedupeFileName(file.name, usedNames);
      usedNames.add(name);
      nameByAttachment.set(outcome.receipt.attachmentId, name);
      files.set(name, file.content);
      totalBytes += file.content.length;
      manifestItems.push({
        ...base,
        status: 'ok',
        version: outcome.receipt.version,
        digest: outcome.receipt.digest,
        file: name,
        attachmentId: outcome.receipt.attachmentId,
        sizeBytes: file.content.length
      });
    }
    const exportedCount = manifestItems.filter((entry) => entry['status'] === 'ok').length;
    const manifest = {
      kind: 'office-export-batch',
      requested: items.length,
      exported: exportedCount,
      failed: items.length - exportedCount,
      items: manifestItems
    };
    const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8');
    const parts: Record<string, Uint8Array> = {};
    for (const [name, content] of files) parts[name] = content;
    parts['manifest.json'] = new Uint8Array(manifestBytes);
    const archive = zipFromParts(parts);
    const publicationId = `office-export-batch-${documentDigest(manifestBytes).slice(0, 40)}`;
    const attachment = await this.options.attachments.publish(
      context.actor,
      publicationId,
      `批量导出-${exportedCount}-${items.length}.zip`,
      archive
    );
    return {
      attachmentId: attachment.id,
      name: attachment.name,
      mediaType: 'application/zip',
      sizeBytes: archive.length,
      contentDigest: RESPONSE_PREFIX + documentDigest(Buffer.from(archive)),
      batch: manifest
    };
  }

  private async runOperation(
    tx: OfficeTransaction,
    context: OfficeInvocationContext,
    reviews: ReviewScope[],
    operation: Operation,
    parsed: ParsedInvocation,
    key: string,
    documentId: string,
    compute: (job: Parameters<OfficeServiceOptions['compute']>[0]) => Promise<{
      document: Uint8Array;
      metadata: unknown;
    }>,
    assertActive: () => void
  ): Promise<unknown> {
    const args = parsed.args;
    const creating = operation === 'create' || operation === 'open';
    const current = tx.current();
    if (creating) {
      if (operation === 'open' && current.version !== 0) {
        // Idempotent reopen: authorization is re-checked (attachment read is
        // the check), content format re-verified from stored bytes.
        const attachment = await this.options.attachments.read(
          context.actor,
          String(args['attachmentId'] ?? '')
        );
        void attachment;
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
        const attachment = await this.options.attachments.read(
          context.actor,
          String(args['attachmentId'] ?? '')
        );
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
    if (operation === 'listoperations') {
      const rows = await tx.operations(
        Math.min(args.beforeVersion ?? current.version + 1, current.version + 1)
      );
      return {
        documentId: current.id,
        version: current.version,
        digest: current.digest,
        operations: await Promise.all(
          rows.map(async (row) => ({
            ...row,
            commands: undefined,
            createdAt: row.createdAt.toISOString(),
            revertedByOperationId: await tx
              .revertingOperation(row.id)
              .then((inverse) =>
                inverse && inverse.resultVersion <= current.version ? inverse.id : undefined
              )
          }))
        )
      };
    }
    if (operation === 'getoperation') {
      if (args.requestKey) {
        if (args.operationId) throw invalidRequest();
        return structuredClone(
          (await this.options.store.readReceipt(context.actor, current.id, args.requestKey))
            .response
        );
      }
      if (!args.operationId) throw invalidRequest();
      const row = await tx.operation(args.operationId);
      return {
        documentId: current.id,
        version: current.version,
        digest: current.digest,
        operation: {
          ...row,
          createdAt: row.createdAt.toISOString(),
          revertedByOperationId: (await tx.revertingOperation(row.id))?.id
        }
      };
    }
    if (operation === 'readreference') {
      if (!args.reference) throw invalidRequest();
      return readOfficeReference(tx, args.reference, args.offset ?? 0, compute);
    }
    const document: MutableRevision = { ...current };
    const format = resolveFormat(
      document.content,
      document.format === '' ? '' : (document.format as OfficeFormat)
    );
    if (!format) throw invalidRequest();
    let sourceSnapshot: DocumentDraftSnapshot | undefined;
    if (args['snapshotId'] !== undefined && (operation === 'inspect' || operation === 'propose')) {
      if (args['targetVersion'] !== undefined || (context.source === 'model' && !reviews.length))
        throw reviewScope();
      sourceSnapshot = await tx.draftSnapshot(String(args['snapshotId']));
      if (sourceSnapshot.documentId !== documentId || sourceSnapshot.format !== format)
        throw reviewScope();
      const base = await tx.revision(sourceSnapshot.baseVersion);
      if (base.digest !== sourceSnapshot.baseDigest)
        throw reviewScope('office: snapshot baseline mismatch');
      if (
        operation === 'propose' &&
        (document.version !== sourceSnapshot.baseVersion ||
          document.digest !== sourceSnapshot.baseDigest)
      )
        throw conflict('office: saved document changed since the draft snapshot');
      document.version = sourceSnapshot.baseVersion;
      document.content = Buffer.from(sourceSnapshot.content);
      document.digest = sourceSnapshot.digest;
    }
    if (
      reviews.length &&
      reviews
        .filter((scope) => scope.documentId === documentId)
        .some(
          (scope) =>
            scope.snapshotId !== sourceSnapshot?.id ||
            (sourceSnapshot &&
              (scope.savedDigest !== sourceSnapshot.baseDigest ||
                scope.draftSequence !== sourceSnapshot.draftSequence))
        )
    )
      throw reviewScope('office: snapshot is outside the sealed reference');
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
    // Every explicit write baseline is checked under the Document lock, including
    // local text/cell/object edits and undo. Narrow commands cannot bypass CAS.
    // Caller-supplied content writes (manual edits and AI direct modification)
    // admit only with an explicit baseline: both fields, verified against the
    // locked revision below. Auto-filling a missing baseline from the current
    // version would silently turn a stale editor into an overwriter. create,
    // open, export, snapshot and propose keep their own semantics — they never
    // overwrite the caller's saved revision, so no baseline is owed.
    const providedBase = parsed.fields.has('baseVersion') || parsed.fields.has('baseDigest');
    if (
      ['transact', 'compose', 'undo', 'restoreversion'].includes(operation) &&
      (!parsed.fields.has('baseVersion') || !parsed.fields.has('baseDigest'))
    )
      throw invalidRequest(
        'office: content writes require the exact current baseVersion/baseDigest'
      );
    if (
      providedBase &&
      isMutation(operation) &&
      (Number(args['baseVersion'] ?? 0) !== document.version ||
        String(args['baseDigest'] ?? '') !== document.digest)
    ) {
      if (reviews.length > 0) throw reviewScope('office: selected revision is stale');
      throw conflict(`base version/digest does not match document version ${document.version}`);
    }

    if (operation === 'snapshot') {
      const assets = await this.commandAssets(context, args, compute);
      const result = await computeForFormat({
        operation: 'apply',
        content: document.content,
        commands: JSON.stringify(commandsArray(args)),
        assets: toAssetRecord(assets)
      });
      if (result.document.length === 0 || result.document.length > MAX_DOCUMENT_BYTES)
        throw invalidRequest();
      const createdAt = this.now();
      const snapshot: DocumentDraftSnapshot = {
        id: newEntityId(),
        documentId,
        baseVersion: document.version,
        baseDigest: document.digest,
        draftSequence: Number(args['draftSequence']),
        content: Buffer.from(result.document),
        digest: documentDigest(Buffer.from(result.document)),
        format,
        sourceName: document.sourceName,
        createdAt,
        expiresAt: new Date(createdAt.getTime() + DOCUMENT_DRAFT_SNAPSHOT_TTL_MS)
      };
      await tx.saveDraftSnapshot(snapshot);
      return response(
        { ...document, content: snapshot.content, digest: snapshot.digest },
        format,
        result.metadata,
        {
          snapshotId: snapshot.id,
          savedDigest: snapshot.baseDigest,
          draftSequence: snapshot.draftSequence,
          snapshot: true,
          expiresAt: snapshot.expiresAt.toISOString()
        }
      );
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
            args['textSearch'] === undefined)
        )
          throw invalidRequest();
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
        return response(source, format, result.metadata, {});
      }
      if (parsed.fields.has('sourceOffset') || parsed.fields.has('sourceSearch'))
        throw invalidRequest();
      const result = await computeForFormat({ operation: 'inspect', content: source.content });
      return response(source, format, result.metadata, {});
    }
    if (operation === 'render') {
      const preview = parsed.previewRender;
      if (format === 'docx' && (preview || parsed.fields.has('slideId'))) throw invalidRequest();
      if (isSourceFormat(format) && (preview || parsed.fields.has('slideId')))
        throw invalidRequest();
      let slideId = String(args['slideId'] ?? '');
      if (reviews.length > 0 && slideId === '') {
        // Legacy scoped render: the primary scope selects the slide.
        const primary = reviews.find((scope) => scope.documentId === documentId);
        slideId = primary?.slideId ?? '';
      }
      let renderContent = document.content;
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
        target: slideId
      });
      const metadata = { ...(rendered.metadata as Record<string, unknown>) };
      if (themePreview) metadata['themePreview'] = themePreview;
      if (isSourceFormat(format) || format === 'docx')
        return response(document, format, metadata, {});
      const previewAttachment = await this.publishRenderPreview(context.actor, document, metadata);
      return response(document, format, metadata, { preview: previewAttachment });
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
        if (isPlainObject(candidate['draftSnapshot']))
          entry['draftSnapshot'] = candidate['draftSnapshot'];
        view.push(entry);
      }
      return response(document, format, null, { proposals: view });
    }
    if (operation === 'export') {
      const targetVersion = args['targetVersion'];
      if (targetVersion !== undefined && Number(targetVersion) !== document.version)
        throw conflict();
      const targetFormat = args['targetFormat'];
      if (
        targetFormat !== undefined &&
        (targetFormat !== 'pdf' || !['docx', 'xlsx', 'pptx'].includes(format))
      )
        throw new OfficeServiceError(
          'unsupported_feature',
          'office: PDF export requires a Word, Excel or PowerPoint document',
          { targetFormat }
        );
      if (targetFormat === 'pdf') {
        // D-05 选范围和页面设置: options are format-scoped before dispatch —
        // presentations export slide ranges only (slide geometry is the
        // deck's own), spreadsheets select sheets, word selects pages.
        const options = args.options;
        if (options) {
          if (format === 'pptx' && (options.sheetIds || options.orientation || options.margins))
            throw invalidRequest(
              'office: presentation PDF export supports pageRange only; slides carry their own geometry'
            );
          if (format === 'docx' && options.sheetIds)
            throw invalidRequest('office: word PDF export has no sheets; use pageRange');
          if (format === 'xlsx' && options.pageRange)
            throw invalidRequest(
              'office: spreadsheet PDF export selects sheets with sheetIds, not page ranges'
            );
        }
        // Honest layout export (FLOW-AT-10): the source docx is untouched and
        // degradation (substituted fonts, skipped media) rides the receipt.
        let exported: Awaited<ReturnType<typeof computeForFormat>>;
        try {
          exported = await computeForFormat({
            operation: 'export-pdf',
            content: document.content,
            ...(options ? { pdfOptions: JSON.stringify(options) } : {})
          });
        } catch (error) {
          throw exportLayoutFailure(error, assertActiveCancelled(assertActive));
        }
        if (exported.document.length === 0 || exported.document.length > MAX_DOCUMENT_BYTES)
          throw invalidRequest();
        const baseName =
          document.sourceName !== ''
            ? document.sourceName.replace(/\.[^.]+$/, '')
            : format === 'pptx' && stateOrNull(document)?.title !== ''
              ? stateOrNull(document)!.title
              : FORMATS[format].title;
        // Content-addressed per options variant: the same settings replay to
        // the same artifact, a different orientation or range is a different
        // one. Option-free exports keep the legacy digest segment.
        const optionSegment = options ? `\u0000${canonicalPdfOptions(options)}` : '';
        const publicationId = `office-export-${documentDigest(Buffer.from(`${document.id}\u0000${document.digest}\u0000pdf${optionSegment}`)).slice(0, 40)}`;
        // Cancel honesty (E-05): an invocation that aborted during layout must
        // never publish — a temp artifact is not a completed export.
        try {
          assertActive();
        } catch (error) {
          throw exportFailure(error, 'publish', true);
        }
        let attachment: { id: string; name: string };
        try {
          attachment = await this.options.attachments.publish(
            context.actor,
            publicationId,
            `${baseName}.pdf`,
            exported.document
          );
        } catch (error) {
          throw exportFailure(error, 'publish', assertActiveCancelled(assertActive));
        }
        const exportMeta = isPlainObject(exported.metadata) ? exported.metadata : {};
        const pdf = isPlainObject(exportMeta['pdf'])
          ? (exportMeta['pdf'] as Record<string, unknown>)
          : {};
        return response(document, format, null, {
          attachmentId: attachment.id,
          name: attachment.name,
          mediaType: 'application/pdf',
          sizeBytes: exported.document.length,
          contentDigest: RESPONSE_PREFIX + documentDigest(Buffer.from(exported.document)),
          pdf
        });
      }
      let exported: Awaited<ReturnType<typeof computeForFormat>>;
      try {
        exported = await computeForFormat({
          operation: 'export',
          content: document.content
        });
      } catch (error) {
        throw exportFailure(error, 'layout', assertActiveCancelled(assertActive));
      }
      if (exported.document.length > MAX_DOCUMENT_BYTES) throw invalidRequest();
      const publicationId = `office-export-${documentDigest(Buffer.from(`${document.id}\u0000${document.digest}`)).slice(0, 40)}`;
      const generation = format === 'pptx' ? stateOrNull(document) : null;
      const name =
        document.sourceName !== ''
          ? document.sourceName
          : generation && generation.title !== ''
            ? `${generation.title}${FORMATS[format].extension}`
            : `${FORMATS[format].title}${FORMATS[format].extension}`;
      // Cancel honesty (E-05): an aborted invocation never publishes; and
      // failure here propagates — the store transaction rolls the receipt
      // back, so a retry re-exports instead of trusting a fake success.
      try {
        assertActive();
      } catch (error) {
        throw exportFailure(error, 'publish', true);
      }
      let attachment: { id: string; name: string };
      try {
        attachment = await this.options.attachments.publish(
          context.actor,
          publicationId,
          name,
          exported.document
        );
      } catch (error) {
        throw exportFailure(error, 'publish', assertActiveCancelled(assertActive));
      }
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
        key,
        document,
        format,
        computeForFormat
      );
    }
    if (operation === 'undo' && args.operationId) {
      if (args.targetVersion !== undefined) throw invalidRequest();
      const original = await tx.operation(args.operationId);
      if (original.baseVersion < 1)
        throw new OfficeServiceError(
          'unsupported_feature',
          'office: file creation cannot be undone as content'
        );
      if (await tx.revertingOperation(original.id))
        throw conflict('office: operation already reverted');
      if (isSourceFormat(format)) {
        const inverse = await sourceOperationInverse(
          original,
          document,
          (version) => tx.revision(version),
          (version) => tx.operationByVersion(version),
          async (content, commands) =>
            (
              await computeForFormat({
                operation: 'apply',
                content,
                commands: JSON.stringify(commands),
                assets: {}
              })
            ).document
        );
        const reverted = await computeForFormat({
          operation: 'apply',
          content: document.content,
          commands: JSON.stringify(inverse),
          assets: {}
        });
        document.version++;
        document.content = Buffer.from(reverted.document);
        document.digest = documentDigest(document.content);
        await tx.commit(document, {
          kind: 'revert_operation',
          source: context.source,
          revertsOperationId: original.id,
          reversionDepth: (original.reversionDepth ?? 0) + 1,
          commands: inverse
        });
        return response(document, format, reverted.metadata, { revertsOperationId: original.id });
      }
      const previous = await tx.revision(original.baseVersion);
      if (previous.digest !== original.baseDigest) throw conflict();
      const post = await tx.revision(original.resultVersion);
      if (post.digest !== original.resultDigest) throw conflict();
      let preservesAnchors = original.preservesAnchors === true;
      if (!preservesAnchors && inversePreservesAnchors(format, original.commands)) {
        try {
          const proof = await computeForFormat({
            operation: 'apply',
            content: previous.content,
            commands: JSON.stringify(original.commands),
            assets: {}
          });
          preservesAnchors = Buffer.from(proof.document).equals(post.content);
        } catch {
          /* Immutable bytes can still be reversed; no unproved anchor claim is recorded. */
        }
      }
      let revertedContent = previous.content;
      let metadata: unknown;
      if (document.digest !== original.resultDigest) {
        if (document.version - original.resultVersion > 50)
          throw new OfficeServiceError(
            'unsupported_feature',
            'office: inverse history exceeds verification budget'
          );
        let prior = post;
        for (let version = post.version + 1; version <= document.version; version++) {
          const next = await tx.revision(version),
            record = await tx.operationByVersion(version);
          if (!record || record.baseDigest !== prior.digest || record.resultDigest !== next.digest)
            throw conflict('office: intervening operation evidence is unavailable');
          if (record.kind === 'revert_operation' && record.preservesAnchors === true) {
            prior = next;
            continue;
          }
          if (!inversePreservesAnchors(format, record.commands))
            throw conflict(
              'office: a later structural operation requires explicit conflict review'
            );
          const replay = await computeForFormat({
            operation: 'apply',
            content: prior.content,
            commands: JSON.stringify(record.commands),
            assets: {}
          });
          if (!Buffer.from(replay.document).equals(next.content))
            throw conflict('office: intervening operation does not prove its targets');
          prior = next;
        }
        const reversed = await computeForFormat({
          operation: 'inverse',
          content: document.content,
          inverseBefore: previous.content,
          inverseAfter: post.content
        });
        revertedContent = Buffer.from(reversed.document);
        metadata = reversed.metadata;
      } else
        metadata = (await compute({ operation: 'inspect', format, content: previous.content }))
          .metadata;
      if (bytesEqual(revertedContent, document.content))
        return response(document, format, metadata, { noChange: true, reversalApplied: false });
      document.version++;
      document.content = Buffer.from(revertedContent);
      document.digest = documentDigest(document.content);
      await tx.commit(document, {
        kind: 'revert_operation',
        source: context.source,
        revertsOperationId: original.id,
        reversionDepth: (original.reversionDepth ?? 0) + 1,
        preservesAnchors
      });
      return response(document, format, metadata, { revertsOperationId: original.id });
    }
    if (operation === 'restoreversion' || operation === 'undo') {
      if (context.source !== 'human' || args.targetVersion === undefined)
        throw invalidRequest(
          'office: undo requires operationId; whole-document restoration requires an explicit targetVersion'
        );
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
      if (bytesEqual(document.content, previous.content))
        return response(document, restored, inspected.metadata, {
          noChange: true,
          restoredVersion: previous.version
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
        key,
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
      if (bytesEqual(result.document, document.content))
        return response(document, format, result.metadata, { noChange: true });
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
      computeForFormat,
      operation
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
        origin: {
          source: context.source,
          installationId: context.installationId,
          callId: context.callId,
          ...(context.turnId ? { turnId: context.turnId } : {})
        },
        commands: Array.isArray(resolved) ? resolved : requestedCommands,
        ...(Array.isArray(resolved) ? { requestedCommands } : {})
      };
      if (covered.length > 0) candidateMetadata['reviewScopes'] = covered;
      if (sourceSnapshot)
        candidateMetadata['draftSnapshot'] = {
          snapshotId: sourceSnapshot.id,
          draftSequence: sourceSnapshot.draftSequence,
          digest: sourceSnapshot.digest,
          savedDigest: sourceSnapshot.baseDigest
        };
      if (sourceSnapshot)
        candidateMetadata['comparisonBase'] = (
          await computeForFormat({
            operation: 'inspect',
            content: sourceSnapshot.content
          })
        ).metadata;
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
        candidate: candidateMetadata,
        status: 'pending',
        reviewScopes: covered
      });
    }
    if (bytesEqual(result.document, document.content))
      return response(document, format, result.metadata, { noChange: true });
    document.version += 1;
    document.content = Buffer.from(result.document);
    document.digest = documentDigest(document.content);
    await tx.commit(document);
    return response(document, format, result.metadata, {});
  }

  /** Legacy confirm/reject: digest/status validation, human-only confirm,
   *  3-way package merge of the sealed candidate, partial selection. */
  private async runConfirmReject(
    tx: OfficeTransaction,
    context: OfficeInvocationContext,
    reviews: ReviewScope[],
    operation: 'confirm' | 'reject',
    parsed: ParsedInvocation,
    key: string,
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
    const metadata = (proposal.metadata ?? {}) as {
      commands?: unknown;
      reviewScopes?: unknown;
      draftSnapshot?: unknown;
      origin?: unknown;
    };
    let proposalSnapshot: DocumentDraftSnapshot | undefined;
    if (isPlainObject(metadata.draftSnapshot)) {
      const source = metadata.draftSnapshot;
      if (
        args['snapshotId'] !== source['snapshotId'] ||
        args['draftSequence'] !== source['draftSequence'] ||
        args['proposalDigest'] !== proposal.digest
      )
        throw conflict('office: draft snapshot confirmation proof changed');
      proposalSnapshot = await tx.draftSnapshot(String(source['snapshotId']));
      if (
        proposalSnapshot.documentId !== document.id ||
        proposalSnapshot.baseVersion !== proposal.baseVersion ||
        proposalSnapshot.baseVersion !== document.version ||
        proposalSnapshot.baseDigest !== document.digest ||
        proposalSnapshot.digest !== source['digest'] ||
        proposalSnapshot.baseDigest !== source['savedDigest'] ||
        proposalSnapshot.draftSequence !== source['draftSequence']
      )
        throw conflict('office: draft snapshot baseline changed');
    } else if (args['snapshotId'] !== undefined || args['draftSequence'] !== undefined)
      throw invalidRequest();
    // A stale proposal (document moved past its base) confirms only with an
    // explicit current baseline: the confirmer has re-inspected the moved
    // revision and accepts rebasing the candidate onto it. Without that
    // attestation the merge below would silently replay the proposal's
    // commands over intervening changes — last-writer-wins by another name.
    // Fresh proposals (base still current) need no extra proof; snapshot and
    // partial confirms already carry their own exact-baseline checks above.
    if (
      proposal.baseVersion !== document.version &&
      (!parsed.fields.has('baseVersion') ||
        !parsed.fields.has('baseDigest') ||
        Number(args['baseVersion'] ?? 0) !== document.version ||
        String(args['baseDigest'] ?? '') !== document.digest)
    )
      throw conflict(
        'office: proposal base moved; confirm requires the current baseVersion/baseDigest after re-inspecting'
      );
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
    let committedCommands = commands;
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
          content: proposalSnapshot?.content ?? document.content,
          commands: JSON.stringify(commands),
          assets: {}
        });
        if (!bytesEqual(full.document, proposal.content)) throw conflict();
      }
      const appliedCommands = indexes.map((index) => commands[index]);
      committedCommands = appliedCommands;
      const result = await compute({
        operation: 'apply',
        content: proposalSnapshot?.content ?? document.content,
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
    } else if (proposalSnapshot) {
      const result = await compute({
        operation: 'apply',
        content: proposalSnapshot.content,
        commands: JSON.stringify(commands),
        assets: {}
      });
      if (!bytesEqual(result.document, proposal.content))
        throw conflict('office: snapshot candidate verification failed');
      merged = result.document;
      resultMetadata = result.metadata;
    } else {
      const mergedResult = await this.mergeProposalCandidate(tx, proposal, document, compute);
      merged = mergedResult.content;
      resultMetadata = mergedResult.metadata;
    }
    const noChange = bytesEqual(merged, document.content);
    if (!noChange) {
      let provedCommands: unknown[] | undefined;
      if (committedCommands.length) {
        try {
          const proof = await compute({
            operation: 'apply',
            content: document.content,
            commands: JSON.stringify(committedCommands),
            assets: {}
          });
          if (bytesEqual(proof.document, merged)) provedCommands = committedCommands;
        } catch {
          /* Candidate bytes remain verified; unproved command evidence is not published. */
        }
      }
      document.version += 1;
      document.content = Buffer.from(merged);
      document.digest = documentDigest(document.content);
      document.format = format;
      const origin = isPlainObject(metadata.origin) ? metadata.origin['source'] : undefined;
      await tx.commit(document, {
        kind: 'confirm',
        source: context.source,
        proposalId: proposal.id,
        ...(origin === 'human' || origin === 'model' ? { proposalSource: origin } : {}),
        ...(provedCommands ? { commands: provedCommands } : {})
      });
    }
    if (partial) {
      await tx.saveProposal({
        ...proposal,
        status: remainingCommands.length > 0 ? 'partially_committed' : 'committed'
      });
      if (remainingCommands.length > 0) {
        const continuationMetadata = {
          ...metadata,
          ...(proposalSnapshot
            ? {
                draftSnapshot: undefined,
                draftSnapshotCommitted: metadata.draftSnapshot,
                comparisonBase: (await compute({ operation: 'inspect', content: merged })).metadata
              }
            : {}),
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
          ...(noChange ? { noChange: true } : {}),
          ...(sourcePartial
            ? { acceptedPatchIndexes: args['acceptedPatchIndexes'] }
            : { acceptedCommandIndexes: args['acceptedCommandIndexes'] })
        });
      }
      return response(document, format, resultMetadata, {
        proposalId: proposal.id,
        ...(noChange ? { noChange: true } : {}),
        status: 'committed'
      });
    }
    await tx.saveProposal({ ...proposal, status: 'committed' });
    // Confirm must actually change the document: notes/elements move to the
    // candidate content (asserted by behavioral tests on real bytes).
    return response(document, format, resultMetadata, {
      proposalId: proposal.id,
      ...(noChange ? { noChange: true } : {}),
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
    }>,
    operation: string
  ): Promise<ReviewScope[]> {
    if (reviews.length === 0) return [];
    const matching = reviews.filter((scope) => scope.documentId === documentId);
    if (matching.length === 0) throw reviewScope();
    if (commands.length === 0 || commands.length > 100) throw invalidRequest();
    const covered = coveredScopes(reviews, documentId, commands, operation);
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
    // Slide membership: the scoped slide must exist, and elementIds must
    // belong to the scoped slide in the actual revision.
    const inspect = inspectDocument(openDocument(document.content, nodeHost()));
    const slideElements = new Map<string, Set<string>>();
    for (const slide of inspect.slides) {
      const members = new Set<string>();
      for (const element of slide.elements ?? []) {
        if (element.elementId) members.add(element.elementId);
      }
      slideElements.set(slide.slideId, members);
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
    key: string,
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
        const state = newGenerationState(document.id, key, outline, slideIdsOf(document));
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
   * the bytes. Identity matches the Host preview callback
   * (`document-preview-<sha256(doc\\0digest\\0content)[:40]>`). Inline
   * `metadata.svg` stays for non-HTTP callers.
   */
  private async publishRenderPreview(
    actor: DocumentActor,
    document: DocumentRevision,
    metadata: Record<string, unknown>
  ): Promise<{
    attachmentId: string;
    mediaType: 'image/svg+xml' | 'application/pdf';
    sizeBytes: number;
    digest: string;
  }> {
    const svg = metadata['svg'];
    let name = 'preview.svg';
    let mediaType: 'image/svg+xml' | 'application/pdf' = 'image/svg+xml';
    let content: Buffer;
    if (typeof svg === 'string' && svg.length > 0) {
      content = Buffer.from(svg, 'utf8');
    } else if (metadata['pdfBytes'] instanceof Uint8Array && metadata['pdfBytes'].byteLength > 0) {
      content = Buffer.from(metadata['pdfBytes']);
      name = 'preview.pdf';
      mediaType = 'application/pdf';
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
            tableWorkflow: docxEngine.capabilities()['tableWorkflow']
          }
        : {}),
      ...(descriptor.name === 'xlsx' ? { commands: xlsxEngine.capabilities()['commands'] } : {}),
      ...(isSourceFormat(descriptor.name) && descriptor.available
        ? { commands: ['patchSourceRange', 'replaceSourceText'] }
        : {})
    })),
    note: 'Choose create.format explicitly (docx for Word, xlsx for spreadsheets, pptx for presentations). create.title sets the filename stem. For Word, supply create.plan {kind:"docx",title,blocks:[{type:"paragraph",text}]} to save the full document atomically in revision 1. For other formats or existing documents, write the body with compose or transact using the returned documentId, version and digest. Inspect to verify. PDF supports reading and preview but not creation or editing. XLSX cell/range styling (font, fill, alignment, wrap, thin border, number format) is mounted via setCellStyle/setRangeStyle. Sorting is mounted via sortRange (sortColumn is 1-based within range, header keeps the first row fixed, descending reverses); it always moves the whole contiguous region so row relationships stay intact. Value filtering is mounted via filterRange (column is 1-based within range, the first row is the header and stays visible, values lists the entries to keep, values null clears the filter and restores all rows); hidden rows never rewrite cells, and inspect reports hiddenRows plus the active filter. Native charts are mounted via insertChart (chartType bar/line/pie, anchor is the top-left cell, categories and each series range resolve on the chart sheet itself, pie takes exactly one series); caches refresh from the source values on every later write — blank, text, and error cells stay gaps, never zeros — and inspect reports charts with anchor, ranges, and cached values.'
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
