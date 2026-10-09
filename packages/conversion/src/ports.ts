import type {
  ConversionEvent,
  ConversionJob,
  ExperienceSnapshot,
  ExternalExecutionReceipt,
  ProductRef,
  TargetKind
} from './types.js';
import type { RouteDecision } from './route.js';

/**
 * Consumer-owned ports for the Conversion service (P21e), ported from the
 * legacy Go `capabilityconversion/service/ports.go`. Every dependency is
 * nullable at construction; a missing dependency is a rejection (503-class),
 * never a silent success. Cross-module authorities (attachments, Matter
 * experience, construction-agent grants, collaboration runs, product
 * catalogs) belong to their owning domains; the composition root injects the
 * adapters.
 */

export interface ConversionActor {
  tenantId: string;
  userId: string;
}

export interface CreateJobCommand {
  targetKind: string;
  prompt: string;
  attachmentIds: string[];
  sandboxId: string;
  serviceName: string;
  idempotencyKey: string;
  experience: { matterId: string; expectedDigest: string } | null;
}

/** Owner-scoped material resolved by the platform before a conversion run
 * starts. Construction receives content, never a client-supplied path or an
 * unchecked attachment identifier. */
export interface SourceDocument {
  id: string;
  name: string;
  mediaType: string;
  contentDigest: string;
  content: string;
  contextTruncated: boolean;
}

/** Attachment/artifact resolution authority (legacy orchestration
 * AgentAttachmentService). Owner-checked; a throwing implementation is a
 * dependency failure, never an empty source list. */
export interface ConversionSourceResolver {
  resolve(tenantId: string, userId: string, attachmentIds: string[]): Promise<SourceDocument[]>;
}

/** Matter evidence authority (legacy orchestration MatterService
 * EvidenceSnapshot). Returns the sealed snapshot; the service re-verifies the
 * seal, tenant, owner and matter before trusting it. */
export interface ConversionExperienceResolver {
  resolve(tenantId: string, userId: string, matterId: string): Promise<ExperienceSnapshot>;
}

/** Product generation that is a first-class backend capability (legacy
 * skills ConversionDraftUseCases). It bypasses conversational construction
 * agents while preserving the job boundary and receipts. */
export interface NativeProductBuilder {
  supports(kind: TargetKind): boolean;
  build(tenantId: string, userId: string, job: ConversionJob): Promise<ProductRef>;
}

/** The authoring grant a conversion pins as the collaboration's backing
 * agent (legacy agent grant resolution). */
export interface ConstructionAgent {
  agentId: string;
  grantId: string;
  route: string;
  bindingRef: string;
}

export interface ConstructionAgentResolver {
  resolve(
    tenantId: string,
    userId: string,
    kind: TargetKind,
    decision: RouteDecision
  ): Promise<ConstructionAgent>;
}

export interface CollaborationStart {
  tenantId: string;
  userId: string;
  /** Idempotent: `conversion-start:<jobId>`. */
  commandId: string;
  /** Idempotent: `conversion-run:<jobId>`; recovery replays the same key. */
  requestKey: string;
  message: string;
  agentId: string;
  targetKind: TargetKind;
}

export interface CollaborationAdmission {
  collaborationId: string;
  runId: string;
}

/** Starts the construction collaboration run (legacy orchestration
 * CollaborationRuntime, purpose 'conversion'). */
export interface CollaborationStarter {
  start(start: CollaborationStart): Promise<CollaborationAdmission>;
}

/** Requests cancel of the job's collaboration run. Convergence is
 * asynchronous; the job stays cancelling until the cancel is observed. */
export interface CollaborationCanceller {
  cancel(tenantId: string, userId: string, runId: string): Promise<void>;
}

/**
 * Projects Task/Queue/Run/Trace identities from the bound construction
 * execution onto the job. Must not invent IDs or rewrite historical values.
 * Convergence signals are reported by throwing ConstructionSignal
 * (cancelled / failed / waiting-approval), like the legacy sentinel errors.
 */
export interface ExternalExecutionObserver {
  observe(tenantId: string, userId: string, job: ConversionJob): Promise<ExternalExecutionReceipt>;
}

/** Draft-product lookup/backfill against the target domain's catalog (legacy
 * productmcp writer). lookupBound answers null while no draft exists yet;
 * throwing is a product-authority failure. */
export interface ConversionProductWriter {
  lookupBound(tenantId: string, userId: string, job: ConversionJob): Promise<ProductRef | null>;
  backfill(
    tenantId: string,
    userId: string,
    job: ConversionJob,
    resultText: string
  ): Promise<ProductRef>;
}

/** Opaque transaction handle: the job mutation and its audit record commit
 * together or not at all. */
export interface ConversionTx {
  readonly conversionTx: 'conversion-tx';
}

export interface ConversionStore {
  /** Throws ConversionError kind 'conflict' on the idempotency unique index. */
  insertJob(job: ConversionJob, tx?: ConversionTx): Promise<void>;
  /** Throws ConversionError kind 'not_found' when the job does not exist. */
  getJob(tenantId: string, id: string, tx?: ConversionTx): Promise<ConversionJob>;
  getJobByIdempotencyKey(
    tenantId: string,
    ownerUserId: string,
    key: string,
    tx?: ConversionTx
  ): Promise<ConversionJob>;
  listJobs(
    tenantId: string,
    ownerUserId: string,
    limit: number,
    tx?: ConversionTx
  ): Promise<ConversionJob[]>;
  /** Full-row update of the mutable projection (legacy updateJobSQL). */
  updateJob(job: ConversionJob, tx?: ConversionTx): Promise<void>;
  replaceEvents(
    tenantId: string,
    jobId: string,
    events: ConversionEvent[],
    tx?: ConversionTx
  ): Promise<void>;
  /**
   * Recovery lease (new in this port; legacy recovery was pull-only). Claims
   * up to `limit` active jobs whose lease is absent or expired at `now`,
   * stamping leaseOwner/leaseUntil. Implementations must make the claim
   * atomic per row (PG: UPDATE … WHERE lease expired RETURNING; memory:
   * serialized).
   */
  claimActiveJobs(
    leaseOwner: string,
    now: Date,
    leaseUntil: Date,
    limit: number
  ): Promise<ConversionJob[]>;
  releaseLease(tenantId: string, id: string, leaseOwner: string, tx?: ConversionTx): Promise<void>;
}

export interface ConversionTransactor {
  within<T>(work: (tx: ConversionTx) => Promise<T>): Promise<T>;
}

export interface ConversionAuditEntry {
  tenantId: string;
  actorUserId: string;
  action:
    | 'conversion.job.create'
    | 'conversion.job.start'
    | 'conversion.job.cancel'
    | 'conversion.job.complete'
    | 'conversion.job.fail';
  resourceId: string;
  payload: Record<string, unknown>;
  at: Date;
}

/** Persistent audit port. Records join the domain transaction. */
export interface ConversionAuditWriter {
  record(entry: ConversionAuditEntry, tx?: ConversionTx): Promise<void>;
}
