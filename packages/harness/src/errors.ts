/**
 * Stable error classification shared by the unified harness host, the
 * lifecycle coordinator, and every management/invocation bridge.
 *
 * Errors crossing a module boundary are structured facts, never bare strings:
 * each carries a stable code, the lifecycle phase it failed in, the operation
 * and identity fields that were involved, whether it is retryable, and whether
 * cleanup was confirmed. API, Worker and management UI translate these facts
 * with one shared meaning; they never parse message text.
 */

/** Result kinds every management port distinguishes (handoff §5.3). */
export type ManagementResultKind =
  'applied' | 'pending' | 'restart-required' | 'rejected' | 'failed';

/** Stable error families (handoff §5.4). */
export const HarnessErrorCode = {
  packageNotFound: 'package-not-found',
  packageDigestMismatch: 'package-digest-mismatch',
  dependencyMissing: 'dependency-missing',
  dependencyConflict: 'dependency-conflict',
  hostIncompatible: 'host-incompatible',
  entryUnresolvable: 'entry-unresolvable',
  configInvalid: 'config-invalid',
  restartRequired: 'restart-required',
  controlVersionConflict: 'control-version-conflict',
  instanceNotActive: 'instance-not-active',
  instanceDraining: 'instance-draining',
  bindingMismatch: 'binding-mismatch',
  permissionRevoked: 'permission-revoked',
  toolNotFound: 'tool-not-found',
  operationRevoked: 'operation-revoked',
  cancelled: 'cancelled',
  deadlineExceeded: 'deadline-exceeded',
  releaseFailed: 'release-failed',
  ownerStale: 'owner-stale',
  recoveryManual: 'recovery-manual',
  policyRejected: 'policy-rejected',
  expressionNotAllowed: 'expression-not-allowed'
} as const;

export type HarnessErrorCode = (typeof HarnessErrorCode)[keyof typeof HarnessErrorCode];

/** Lifecycle phases an operation can fail inside; used for recovery routing. */
export const HarnessPhase = {
  resolve: 'resolve',
  acquire: 'acquire',
  prepare: 'prepare',
  validate: 'validate',
  commit: 'commit',
  dispatch: 'dispatch',
  drain: 'drain',
  release: 'release'
} as const;

export type HarnessPhase = (typeof HarnessPhase)[keyof typeof HarnessPhase];

/**
 * Serializable error fact. Fields not applicable to a failure are omitted —
 * consumers must treat absence as "unknown", never as "none".
 */
export interface HarnessErrorFact {
  readonly code: HarnessErrorCode;
  readonly phase: HarnessPhase;
  readonly reason: string;
  readonly operationId?: string;
  readonly installationId?: string;
  readonly entryId?: string;
  readonly publicationId?: string;
  readonly ownerId?: string;
  readonly generationId?: string;
  readonly retryable: boolean;
  /** Present only when cleanup was attempted; false means resources may remain held. */
  readonly cleanupConfirmed?: boolean;
  /** Structured cleanup failures when cleanup ran but did not fully release. */
  readonly cleanupErrors?: readonly string[];
}

/** Error thrown by harness management and invocation paths. */
export class HarnessOperationError extends Error {
  readonly fact: HarnessErrorFact;

  constructor(fact: HarnessErrorFact, cause?: unknown) {
    super(`[${fact.code}] ${fact.reason}`, cause ? { cause } : undefined);
    this.name = 'HarnessOperationError';
    this.fact = fact;
  }
}

/** Convert an unknown thrown value into a sanitized reason string. */
export function sanitizeReason(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/**
 * A settled management outcome. `applied` carries the effective version;
 * `pending` carries a queryable operation; `restart-required` keeps the
 * running version explicit; `rejected` never started; `failed` started but
 * did not reach the desired state and carries recovery facts.
 */
export type ManagementOutcome =
  | {
      readonly kind: 'applied';
      readonly operationId: string;
      readonly effectiveVersion: string;
      readonly effectivePublicationId: string;
    }
  | {
      readonly kind: 'pending';
      readonly operationId: string;
    }
  | {
      readonly kind: 'restart-required';
      readonly operationId: string;
      readonly runningVersion: string;
      readonly runningPublicationId: string;
      readonly pendingVersion: string;
      readonly reason: string;
    }
  | {
      readonly kind: 'rejected';
      readonly operationId: string;
      readonly fact: HarnessErrorFact;
    }
  | {
      readonly kind: 'failed';
      readonly operationId: string;
      readonly fact: HarnessErrorFact;
    };
