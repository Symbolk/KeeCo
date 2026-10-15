/** P14-5b Office error surface. Codes are the legacy tool wire contract
 *  (mcpserver/server.go errorCode): infrastructure/domain errors from the
 *  Document store and the compute kernel are mapped explicitly here — they
 *  never leak raw infrastructure codes to tool callers. */

export type OfficeErrorCode =
  | 'invalid_request' // ErrInvalid; kernel operationInvalid/commandInvalid/textPreconditionFailed
  | 'not_found' // ErrNotFound
  | 'version_conflict' // ErrConflict
  | 'idempotency_conflict' // ErrIdempotency
  | 'review_scope_denied' // ErrReviewScope
  | 'unsupported_feature' // kernel unsupportedFeature/operationUnsupported
  | 'document_invalid' // kernel packageInvalid/packageRejected/documentInvalid
  | 'target_missing' // kernel targetMissing
  | 'permission_denied' // installation/operation authorization refusal
  | 'compute_unavailable' // worker/budget pipeline unavailable
  | 'unavailable'; // unmapped infrastructure failure

export class OfficeServiceError extends Error {
  constructor(
    readonly code: OfficeErrorCode,
    message: string,
    readonly details?: unknown
  ) {
    super(message);
    this.name = 'OfficeServiceError';
  }
}

/** Locally generated argument guidance, safe to return to tool callers.
 * Keep infrastructure and compute-worker messages on their existing boundary. */
export class OfficeArgumentError extends OfficeServiceError {
  constructor(message: string) {
    super('invalid_request', message);
    this.name = 'OfficeArgumentError';
  }
}

/** A kernel failure reported by the compute worker with its original code. */
export class KernelComputeError extends Error {
  constructor(
    readonly kernelCode: string,
    message: string
  ) {
    super(message);
    this.name = 'KernelComputeError';
  }
}

export const invalidRequest = (message = 'office: invalid request'): OfficeServiceError =>
  new OfficeServiceError('invalid_request', message);
export const notFound = (message = 'office: document or proposal not found'): OfficeServiceError =>
  new OfficeServiceError('not_found', message);
export const conflict = (message = 'office: conflicting document changes'): OfficeServiceError =>
  new OfficeServiceError('version_conflict', message);
export const idempotencyConflict = (): OfficeServiceError =>
  new OfficeServiceError(
    'idempotency_conflict',
    'office: idempotency key reused with different input'
  );
export const reviewScope = (
  message = 'office: operation is outside the human review scope'
): OfficeServiceError => new OfficeServiceError('review_scope_denied', message);
export const operationUnsupported = (operation: string, format: string): OfficeServiceError =>
  new OfficeServiceError(
    'unsupported_feature',
    `operation "${operation}" is not supported for format "${format}" yet (pending P14-5c)`,
    { operation, format }
  );

/** Legacy mcpserver errorCode table for kernel error codes. */
export function mapKernelCode(code: string, message: string): OfficeServiceError {
  switch (code) {
    case 'operationInvalid':
    case 'commandInvalid':
    case 'textPreconditionFailed':
      return new OfficeServiceError('invalid_request', sanitizeDiagnosticMessage(message));
    case 'unsupportedFeature':
    case 'operationUnsupported':
      return new OfficeServiceError('unsupported_feature', sanitizeDiagnosticMessage(message));
    case 'packageInvalid':
    case 'packageRejected':
    case 'documentInvalid':
      return new OfficeServiceError('document_invalid', sanitizeDiagnosticMessage(message));
    case 'targetMissing':
      return new OfficeServiceError('target_missing', sanitizeDiagnosticMessage(message));
    case 'versionConflict':
    case 'proposalStale':
      return new OfficeServiceError('version_conflict', sanitizeDiagnosticMessage(message));
    default:
      // Unmapped kernel codes pass through unchanged (legacy default branch).
      return new OfficeServiceError('compute_unavailable', sanitizeDiagnosticMessage(message), {
        kernelCode: code
      });
  }
}

/** Filesystem-path-like run: two or more slash-separated segments (forward or
 *  Windows backslash), optionally drive-prefixed or home-relative.
 *  Infrastructure failures (ENOSPC from the PDF writer, socket paths) embed
 *  absolute paths here; diagnostics must describe the failure class, never
 *  the machine's directory layout. */
const PATH_LIKE = /(?:[A-Za-z]:)?(?:~|\.{0,2})?(?:[/\\][\w.+@~-]+){2,}/g;

/** Collapses path-like runs in an infrastructure message before it can reach
 *  a tool caller or the HTTP envelope (E-05: no credential or temp paths). */
export function sanitizeDiagnosticMessage(message: string): string {
  return message.replace(PATH_LIKE, '[path]');
}

/** Maps Document authority errors onto the tool contract; unknown errors
 *  propagate untouched (they are infrastructure failures, never receipts).
 *  Duck-typed by name+code: src- and dist-loaded module instances must both
 *  map in mixed test runs. */
export function mapDomainError(error: unknown): never {
  if (error instanceof OfficeServiceError) throw error;
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: string }).name === 'DocumentError' &&
    typeof (error as { code?: unknown }).code === 'string'
  ) {
    const code = (error as { code: string }).code;
    const message = (error as Error).message;
    switch (code) {
      case 'document_not_found':
        throw notFound();
      case 'document_idempotency_conflict':
        throw idempotencyConflict();
      case 'document_version_conflict':
        throw conflict();
      case 'document_invalid':
        throw new OfficeServiceError('unavailable', message);
    }
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: string }).name === 'KernelComputeError' &&
    typeof (error as { kernelCode?: unknown }).kernelCode === 'string'
  )
    throw mapKernelCode((error as { kernelCode: string }).kernelCode, (error as Error).message);
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: string }).name === 'GenerationError' &&
    typeof (error as { code?: unknown }).code === 'string'
  )
    throw mapKernelCode((error as { code: string }).code, (error as Error).message);
  throw error;
}
