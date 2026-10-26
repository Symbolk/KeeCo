import { z } from 'zod';

/**
 * EC-05 transport DTOs (edge-cloud C batch, interfaces.md §9.2).
 *
 * Browser-safe wire shapes for selective sync (05b), authority handoff
 * (05c) and account claim, mirroring the frozen sync engine/coordinator
 * source in `@keeco/session`'s sync module field-for-field. The route
 * factories in `apps/api/src/sync-transport.ts` validate every request
 * against these schemas and derive the caller's tenant/principal from the
 * authenticated session — a body scope that names another principal is
 * `sync_scope_mismatch`, never silently served.
 *
 * Page semantics (protocol §5.1): snapshots are stateless cursor chains the
 * client walks; the final page carries the baseline cursor committed with
 * `commit-baseline`. Incremental delivery is page + ack — the server serves
 * ONE page without committing, the replica applies it, then commits with the
 * CAS expectation it read. Duplicated delivery is legal and deduplicated by
 * event correlation, never by wall clock.
 */

// ---- shared scope identity ---------------------------------------------------

/**
 * H09-style explicit version envelope for this face (D batch mixed-version,
 * §9.2 amendment): every request body MAY carry `protocolVersion` — absent
 * means the only current version (1). A server that does not list the
 * declared value answers 400 `sync_version_unsupported` with its supported
 * list BEFORE any admission; future versions are added nullable-only so a
 * newer server keeps accepting fieldless v1 clients. The `/sync/exit-plan`
 * route shares this envelope (same face family).
 */
export const SYNC_TRANSPORT_PROTOCOL_VERSION = 1;
export const SUPPORTED_SYNC_TRANSPORT_PROTOCOL_VERSIONS: readonly [1, ...number[]] = [1];

export const syncPrincipalTypeSchema = z.enum(['user', 'device', 'agent']);
export type SyncPrincipalType = z.infer<typeof syncPrincipalTypeSchema>;

export const syncPrincipalSchema = z
  .object({ type: syncPrincipalTypeSchema, id: z.string().min(1) })
  .strict();
export type SyncPrincipalDto = z.infer<typeof syncPrincipalSchema>;

export const syncResourceKindSchema = z.enum([
  'session',
  'artifact',
  'document',
  'model-config',
  'memory'
]);
export type SyncResourceKindDto = z.infer<typeof syncResourceKindSchema>;

export const syncScopeSchema = z
  .object({
    tenantId: z.string().min(1),
    principal: syncPrincipalSchema,
    resourceKind: syncResourceKindSchema,
    /** Empty string = the collection as a whole. */
    resourceId: z.string()
  })
  .strict();
export type SyncScopeDto = z.infer<typeof syncScopeSchema>;

export const syncWatermarkSchema = z
  .object({
    value: z.string(),
    committedAt: z.string(),
    ordinal: z.number().int().optional()
  })
  .strict();
export type SyncWatermarkDto = z.infer<typeof syncWatermarkSchema>;

// ---- pages -------------------------------------------------------------------

export const syncChangeSchema = z
  .object({
    kind: z.enum(['upsert', 'delete']),
    resourceId: z.string(),
    version: z.string(),
    digest: z.string().nullable(),
    item: z.unknown().optional(),
    deletedAt: z.string().optional()
  })
  .strict();
export type SyncChangeDto = z.infer<typeof syncChangeSchema>;

export const syncSnapshotPageRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    scope: syncScopeSchema,
    cursor: z.string().nullable()
  })
  .strict();
export type SyncSnapshotPageRequestDto = z.infer<typeof syncSnapshotPageRequestSchema>;

export const syncSnapshotPageResponseSchema = z
  .object({
    snapshotId: z.string(),
    /** Domain rows; opaque JSON to the transport. */
    items: z.array(z.unknown()),
    /** Keyset position of the last scanned row ('' for an empty snapshot). */
    position: z.string(),
    highWater: syncWatermarkSchema,
    /** Chaining cursor; on the final page this is the incremental baseline. */
    nextCursor: z.string().nullable(),
    complete: z.boolean()
  })
  .strict();
export type SyncSnapshotPageResponseDto = z.infer<typeof syncSnapshotPageResponseSchema>;

export const syncCommitBaselineRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    scope: syncScopeSchema,
    checkpointId: z.string().min(1),
    cursor: z.string().min(1)
  })
  .strict();
export type SyncCommitBaselineRequestDto = z.infer<typeof syncCommitBaselineRequestSchema>;

export const syncIncrementalPageRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    scope: syncScopeSchema,
    checkpointId: z.string().min(1)
  })
  .strict();
export type SyncIncrementalPageRequestDto = z.infer<typeof syncIncrementalPageRequestSchema>;

export const syncIncrementalPageResponseSchema = z
  .object({
    /** The exact stored cursor this page continues (opaque, for the CAS ack). */
    fromCursor: z.string(),
    changes: z.array(syncChangeSchema),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    highWater: syncWatermarkSchema
  })
  .strict();
export type SyncIncrementalPageResponseDto = z.infer<typeof syncIncrementalPageResponseSchema>;

export const syncIncrementalCommitRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    scope: syncScopeSchema,
    checkpointId: z.string().min(1),
    /** CAS expectation: the `fromCursor` the replica applied this page from. */
    expected: z.string().min(1),
    next: z.string().min(1)
  })
  .strict();
export type SyncIncrementalCommitRequestDto = z.infer<typeof syncIncrementalCommitRequestSchema>;

export const syncCommitResultSchema = z.enum(['committed', 'stale']);
export type SyncCommitResultDto = z.infer<typeof syncCommitResultSchema>;

// ---- checkpoint status (per-checkpoint command surface) ----------------------

export const syncCheckpointStatusRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    scope: syncScopeSchema,
    checkpointId: z.string().min(1)
  })
  .strict();
export type SyncCheckpointStatusRequestDto = z.infer<typeof syncCheckpointStatusRequestSchema>;

export const syncCheckpointStatusResponseSchema = z
  .object({
    scope: syncScopeSchema,
    checkpointId: z.string(),
    /** false means "snapshot first". */
    hasCursor: z.boolean(),
    cursor: z.string().nullable(),
    authorizationGeneration: z.string(),
    pendingIntents: z.number().int(),
    tombstones: z.number().int()
  })
  .strict();
export type SyncCheckpointStatusResponseDto = z.infer<typeof syncCheckpointStatusResponseSchema>;

// ---- replica write intents ---------------------------------------------------

export const syncPendingOutcomeSchema = z
  .object({
    status: z.enum(['applied', 'rejected', 'superseded']),
    result: z.unknown().optional(),
    settledAt: z.string()
  })
  .strict();
export type SyncPendingOutcomeDto = z.infer<typeof syncPendingOutcomeSchema>;

export const syncPendingIntentSchema = z
  .object({
    requestKey: z.string(),
    digest: z.string(),
    resourceKind: syncResourceKindSchema,
    resourceId: z.string(),
    operation: z.enum(['upsert', 'delete']),
    payload: z.unknown(),
    createdAt: z.string(),
    authorizationGeneration: z.string().optional(),
    settled: syncPendingOutcomeSchema.optional()
  })
  .strict();
export type SyncPendingIntentDto = z.infer<typeof syncPendingIntentSchema>;

export const syncEnqueueIntentRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    scope: syncScopeSchema,
    requestKey: z.string().min(1),
    resourceId: z.string(),
    operation: z.enum(['upsert', 'delete']),
    payload: z.unknown()
  })
  .strict();
export type SyncEnqueueIntentRequestDto = z.infer<typeof syncEnqueueIntentRequestSchema>;

export const syncEnqueueIntentResponseSchema = z
  .object({
    outcome: z.enum(['queued', 'replayed', 'conflict']),
    intent: syncPendingIntentSchema
  })
  .strict();
export type SyncEnqueueIntentResponseDto = z.infer<typeof syncEnqueueIntentResponseSchema>;

export const syncReconnectRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    scope: syncScopeSchema,
    requestKey: z.string().min(1)
  })
  .strict();
export type SyncReconnectRequestDto = z.infer<typeof syncReconnectRequestSchema>;

export const syncReconnectResponseSchema = z
  .object({
    intent: syncPendingIntentSchema.nullable(),
    decision: z.enum(['open', 'settled', 'stale', 'missing'])
  })
  .strict();
export type SyncReconnectResponseDto = z.infer<typeof syncReconnectResponseSchema>;

export const syncSettleIntentRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    scope: syncScopeSchema,
    requestKey: z.string().min(1),
    outcome: syncPendingOutcomeSchema.omit({ settledAt: true })
  })
  .strict();
export type SyncSettleIntentRequestDto = z.infer<typeof syncSettleIntentRequestSchema>;

export const syncSettleIntentResponseSchema = z
  .object({ intent: syncPendingIntentSchema.nullable() })
  .strict();
export type SyncSettleIntentResponseDto = z.infer<typeof syncSettleIntentResponseSchema>;

// ---- tombstones and conflicts --------------------------------------------------

export const syncTombstoneSchema = z
  .object({
    tenantId: z.string(),
    resourceKind: syncResourceKindSchema,
    resourceId: z.string(),
    version: z.string(),
    deletedAt: z.string(),
    expiresAt: z.string()
  })
  .strict();
export type SyncTombstoneDto = z.infer<typeof syncTombstoneSchema>;

export const syncRecordDeletionRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    scope: syncScopeSchema,
    resourceId: z.string().min(1),
    version: z.string().min(1)
  })
  .strict();
export type SyncRecordDeletionRequestDto = z.infer<typeof syncRecordDeletionRequestSchema>;

export const syncSweepTombstonesResponseSchema = z.object({ swept: z.number().int() }).strict();
export type SyncSweepTombstonesResponseDto = z.infer<typeof syncSweepTombstonesResponseSchema>;

export const syncResolveConflictRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    resourceKind: syncResourceKindSchema,
    resourceId: z.string().min(1),
    baseVersion: z.string().nullable(),
    localVersion: z.string().nullable(),
    remoteVersion: z.string().nullable()
  })
  .strict();
export type SyncResolveConflictRequestDto = z.infer<typeof syncResolveConflictRequestSchema>;

export const syncConflictStrategySchema = z.enum(['pending', 'branch', 'conflict']);
export type SyncConflictStrategyDto = z.infer<typeof syncConflictStrategySchema>;

export const syncConflictSchema = z
  .object({
    resourceKind: syncResourceKindSchema,
    resourceId: z.string(),
    strategy: syncConflictStrategySchema,
    baseVersion: z.string().nullable(),
    localVersion: z.string().nullable(),
    remoteVersion: z.string().nullable(),
    reason: z.enum(['divergent_edit', 'delete_vs_edit', 'version_regression'])
  })
  .strict();
export type SyncConflictDto = z.infer<typeof syncConflictSchema>;

// ---- read-only cross-host status view (A05) ------------------------------------

export const syncStatusViewRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    scope: syncScopeSchema,
    checkpoints: z
      .array(
        z
          .object({
            id: z.string().min(1),
            resourceId: z.string().optional(),
            /** ISO instant; drives the 30-day offline window display. */
            lastSeen: z.string().optional()
          })
          .strict()
      )
      .max(200),
    handoffs: z
      .array(
        z
          .object({
            // Full SyncResourceKind set (A03 §3 ruling 2026-10-17): domains
            // include model-config and memory, and the handoff store keys
            // generically by kind — no inline drift from the shared enum.
            resourceKind: syncResourceKindSchema,
            resourceId: z.string().min(1)
          })
          .strict()
      )
      .optional(),
    limit: z.number().int().min(1).max(1000).optional()
  })
  .strict();
export type SyncStatusViewRequestDto = z.infer<typeof syncStatusViewRequestSchema>;

export const syncCheckpointViewSchema = z
  .object({
    checkpointId: z.string(),
    resourceId: z.string().nullable(),
    hasCursor: z.boolean(),
    cursorAuthorizationGeneration: z.string().nullable(),
    watermark: z.string().nullable(),
    stale: z.boolean(),
    undecodable: z.boolean(),
    /**
     * Last durable commit of this checkpoint, when the store can report it
     * (A03 §3 request). Display only: never an authority over what the
     * client may apply.
     */
    lastCommittedAt: z.string().nullable(),
    /**
     * Older than tombstone retention, so swept deletions can no longer be
     * delivered incrementally; the next pull must rebuild (S06).
     */
    expired: z.boolean(),
    offlineWindow: z.object({ open: z.boolean(), expiresAt: z.string().nullable() }).strict()
  })
  .strict();
export type SyncCheckpointViewDto = z.infer<typeof syncCheckpointViewSchema>;

export const syncIntentViewSchema = z
  .object({
    requestKey: z.string(),
    resourceKind: syncResourceKindSchema,
    resourceId: z.string(),
    operation: z.enum(['upsert', 'delete']),
    createdAt: z.string(),
    authorizationGeneration: z.string().nullable(),
    superseded: z.boolean()
  })
  .strict();
export type SyncIntentViewDto = z.infer<typeof syncIntentViewSchema>;

export const syncTombstoneViewSchema = z
  .object({
    resourceKind: syncResourceKindSchema,
    resourceId: z.string(),
    deletedAt: z.string(),
    expiresAt: z.string(),
    expired: z.boolean()
  })
  .strict();
export type SyncTombstoneViewDto = z.infer<typeof syncTombstoneViewSchema>;

export const syncStatusViewResponseSchema = z
  .object({
    tenantId: z.string(),
    principal: z.object({ type: z.string(), id: z.string() }).strict(),
    authorizationGeneration: z.string(),
    conflictStrategies: z.record(syncResourceKindSchema, syncConflictStrategySchema),
    checkpoints: z.array(syncCheckpointViewSchema),
    queues: z
      .object({
        pendingIntents: z.number().int(),
        tombstones: z.number().int(),
        limit: z.number().int()
      })
      .strict(),
    pendingIntents: z.array(syncIntentViewSchema),
    tombstones: z.array(syncTombstoneViewSchema),
    handoffs: z.array(
      z
        .object({
          transferId: z.string(),
          // Same ruling as the request schema above: the viewer reads the
          // handoff store, which keys by the full SyncResourceKind — an
          // inline narrow copy here would reject model-config/memory rows.
          resourceKind: syncResourceKindSchema,
          resourceId: z.string(),
          phase: z.string(),
          epoch: z.number().int(),
          revision: z.number().int(),
          updatedAt: z.string(),
          supersededBy: z.string().nullable(),
          finalCursor: z.string().nullable(),
          failClosed: z.boolean()
        })
        .strict()
    ),
    offlineWindowMs: z.number().int(),
    tombstoneTtlMs: z.number().int(),
    generatedAt: z.string()
  })
  .strict();
export type SyncStatusViewResponseDto = z.infer<typeof syncStatusViewResponseSchema>;

// ---- authority handoff (EC-05c) ------------------------------------------------

export const handoffResourceKindSchema = z.enum(['session', 'document', 'artifact', 'memory']);
export type HandoffResourceKindDto = z.infer<typeof handoffResourceKindSchema>;

export const authorityRefSchema = z
  .object({ nodeId: z.string().min(1), epoch: z.number().int().min(0) })
  .strict();
export type AuthorityRefDto = z.infer<typeof authorityRefSchema>;

export const handoffManifestEntrySchema = z
  .object({
    resourceId: z.string(),
    version: z.string(),
    digest: z.string().nullable(),
    disposition: z.enum(['migrate', 'fixed-copy', 'external-authority']),
    note: z.string().optional()
  })
  .strict();
export type HandoffManifestEntryDto = z.infer<typeof handoffManifestEntrySchema>;

export const handoffManifestSchema = z
  .object({
    entries: z.array(handoffManifestEntrySchema),
    pendingIntents: z.array(syncPendingIntentSchema),
    deletions: z.array(syncTombstoneSchema),
    dedup: z.array(z.string()),
    governance: z.object({ policyRevision: z.number().int(), source: z.string() }).strict(),
    digest: z.string()
  })
  .strict();
export type HandoffManifestDto = z.infer<typeof handoffManifestSchema>;

export const handoffPhaseSchema = z.enum([
  'requested',
  'validated',
  'freezing',
  'snapshot-ready',
  'target-prepared',
  'source-sealed',
  'target-active',
  'completed',
  'aborted'
]);
export type HandoffPhaseDto = z.infer<typeof handoffPhaseSchema>;

export const handoffRecordSchema = z
  .object({
    transferId: z.string(),
    tenantId: z.string(),
    resourceKind: handoffResourceKindSchema,
    resourceId: z.string(),
    source: authorityRefSchema,
    target: authorityRefSchema,
    epoch: z.number().int(),
    phase: handoffPhaseSchema,
    revision: z.number().int(),
    createdAt: z.string(),
    updatedAt: z.string(),
    freezingSince: z.string().nullable(),
    finalCursor: z.string().nullable(),
    finalRevision: z.number().int().nullable(),
    manifest: handoffManifestSchema.nullable(),
    snapshotDigest: z.string().nullable(),
    prepared: z
      .object({
        at: z.string(),
        expiresAt: z.string(),
        epoch: z.number().int()
      })
      .strict()
      .nullable(),
    sealed: z
      .object({
        at: z.string(),
        proofDigest: z.string(),
        sourceEpoch: z.number().int()
      })
      .strict()
      .nullable(),
    activation: z
      .object({
        at: z.string(),
        epoch: z.number().int(),
        proofDigest: z.string()
      })
      .strict()
      .nullable(),
    aborted: z.object({ at: z.string(), reason: z.string() }).strict().nullable(),
    supersededBy: z.string().nullable()
  })
  .strict();
export type HandoffRecordDto = z.infer<typeof handoffRecordSchema>;

export const handoffProofSchema = z
  .object({
    transferId: z.string(),
    tenantId: z.string(),
    resourceKind: handoffResourceKindSchema,
    resourceId: z.string(),
    source: authorityRefSchema,
    target: authorityRefSchema,
    epoch: z.number().int(),
    finalCursor: z.string().nullable(),
    finalRevision: z.number().int().nullable(),
    manifestDigest: z.string(),
    snapshotDigest: z.string(),
    sealedAt: z.string(),
    digest: z.string()
  })
  .strict();
export type HandoffProofDto = z.infer<typeof handoffProofSchema>;

export const handoffCreateRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    transferId: z.string().min(1),
    tenantId: z.string().min(1),
    resourceKind: handoffResourceKindSchema,
    resourceId: z.string().min(1),
    source: authorityRefSchema,
    target: authorityRefSchema
  })
  .strict();
export type HandoffCreateRequestDto = z.infer<typeof handoffCreateRequestSchema>;

export const handoffSnapshotReadyRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    finalCursor: z.string().nullable(),
    finalRevision: z.number().int().min(0),
    manifest: handoffManifestSchema
  })
  .strict();
export type HandoffSnapshotReadyRequestDto = z.infer<typeof handoffSnapshotReadyRequestSchema>;

export const handoffAbortRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    reason: z.string().min(1)
  })
  .strict();
export type HandoffAbortRequestDto = z.infer<typeof handoffAbortRequestSchema>;

export const handoffActivateRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    proof: handoffProofSchema
  })
  .strict();
export type HandoffActivateRequestDto = z.infer<typeof handoffActivateRequestSchema>;

export const handoffFreezeTimeoutRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    afterMs: z.number().int().min(0)
  })
  .strict();
export type HandoffFreezeTimeoutRequestDto = z.infer<typeof handoffFreezeTimeoutRequestSchema>;

export const handoffFreezeTimeoutResponseSchema = z
  .object({ record: handoffRecordSchema, timedOut: z.boolean(), takeover: z.literal(false) })
  .strict();
export type HandoffFreezeTimeoutResponseDto = z.infer<typeof handoffFreezeTimeoutResponseSchema>;

export const handoffRestoreInspectionRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    resourceKind: handoffResourceKindSchema,
    resourceId: z.string().min(1)
  })
  .strict();
export type HandoffRestoreInspectionRequestDto = z.infer<
  typeof handoffRestoreInspectionRequestSchema
>;

export const handoffRestoreInspectionResponseSchema = z
  .object({
    mode: z.enum(['writable', 'read-only']),
    reason: z.string(),
    transferId: z.string().optional()
  })
  .strict();
export type HandoffRestoreInspectionResponseDto = z.infer<
  typeof handoffRestoreInspectionResponseSchema
>;

// ---- account claim (EC-05, identity claim step) ---------------------------------

export const claimPrincipalSchema = z
  .object({ principal: syncPrincipalSchema, accountId: z.string().min(1) })
  .strict();
export type ClaimPrincipalDto = z.infer<typeof claimPrincipalSchema>;

/**
 * The remote attestation triple of a first-cloud-claim (§9.2/§10): who the
 * remote account is and who attests the same-human fact. NO token rides this
 * face (§9.3) — control proofs live only on the claim-control block of the
 * execute request, where A02's merge driver consumes them.
 */
export const claimRemoteAttestationSchema = z
  .object({
    accountId: z.string().min(1),
    attestedBy: z.string().min(1),
    attestation: z.string().min(1)
  })
  .strict();
export type ClaimRemoteAttestationDto = z.infer<typeof claimRemoteAttestationSchema>;

/**
 * A02's authorizeClaim input as carried by the execute face (the §10
 * three-call chain's third call): live control proofs of BOTH sides plus the
 * EXPLICIT survivor decision (a human choice or route policy — never derived
 * from model preferences; ClaimPreferencePort carries no identity facts).
 */
export const claimControlSchema = z
  .object({
    localToken: z.string().min(1),
    remoteToken: z.string().min(1),
    remote: claimRemoteAttestationSchema,
    survivor: z.enum(['local', 'remote'])
  })
  .strict();
export type ClaimControlDto = z.infer<typeof claimControlSchema>;

export const claimPreferenceSchema = z
  .object({
    defaultModelId: z.string().nullable(),
    defaultModelName: z.string().nullable()
  })
  .strict();
export type ClaimPreferenceDto = z.infer<typeof claimPreferenceSchema>;

export const accountClaimStepActionSchema = z.enum([
  'drop-checkpoint',
  'supersede-intent',
  'move-preference',
  'keep-target-preference'
]);
export type AccountClaimStepActionDto = z.infer<typeof accountClaimStepActionSchema>;

export const accountClaimStepSchema = z
  .object({
    stepId: z.string(),
    action: accountClaimStepActionSchema,
    ref: z.string(),
    resourceKind: syncResourceKindSchema,
    resourceId: z.string(),
    detail: z.string()
  })
  .strict();
export type AccountClaimStepDto = z.infer<typeof accountClaimStepSchema>;

export const accountClaimPlanSchema = z
  .object({
    planId: z.string(),
    tenantId: z.string(),
    from: claimPrincipalSchema,
    to: claimPrincipalSchema,
    createdAt: z.string(),
    steps: z.array(accountClaimStepSchema),
    digest: z.string()
  })
  .strict();
export type AccountClaimPlanDto = z.infer<typeof accountClaimPlanSchema>;

export const accountClaimPlanRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    tenantId: z.string().min(1),
    from: claimPrincipalSchema,
    to: claimPrincipalSchema,
    /**
     * The same-human fact. Where the host composed the proof face (§10
     * three-call chain) this flag is SERVER-VERIFIED from `remote` and the
     * authenticated principal, and the body value is OVERWRITTEN, never
     * trusted; where the face is absent the plan is refused
     * `account_claim_unproven` — a client self-attestation never plans.
     */
    provenSameHuman: z.boolean(),
    /** The remote attestation triple the proof face verifies against. */
    remote: claimRemoteAttestationSchema.optional(),
    /**
     * Both planner enumerations (open intents, checkpoints) are
     * SERVER-DERIVED through the sync domain's principal-filtered ports —
     * the request carries neither: a client that under-reports its source's
     * pending writes or cursors must never get a "complete" claim plan
     * (A03 audits, A05 §4.3(c) principal binding).
     */
    fromPreference: claimPreferenceSchema.nullable(),
    toPreference: claimPreferenceSchema.nullable(),
    createdAt: z.string()
  })
  .strict();
export type AccountClaimPlanRequestDto = z.infer<typeof accountClaimPlanRequestSchema>;

export const accountClaimPlanResponseSchema = z.union([
  z
    .object({
      status: z.literal('refused'),
      reason: z.string(),
      blockers: z.array(z.string())
    })
    .strict(),
  z.object({ status: z.literal('planned'), plan: accountClaimPlanSchema }).strict()
]);
export type AccountClaimPlanResponseDto = z.infer<typeof accountClaimPlanResponseSchema>;

export const accountClaimExecuteRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    /**
     * The caller's ECHO of the server-planned plan. The route reads the
     * durable plan back by `planId`, refuses a shape whose `digest` does
     * not match (409), and executes the STORED plan — a client-fabricated
     * body never executes even with a copied planId.
     */
    plan: accountClaimPlanSchema,
    /**
     * The §10 chain's third call, present when the host composed A02's
     * authorizer: live control proofs + the explicit survivor decision,
     * driving the identity merge BEFORE the sync-domain steps. Absent on
     * hosts without the authorizer (the merge is then driven elsewhere).
     */
    claimControl: claimControlSchema.optional()
  })
  .strict();
export type AccountClaimExecuteRequestDto = z.infer<typeof accountClaimExecuteRequestSchema>;

export const accountClaimReceiptSchema = z
  .object({
    planId: z.string(),
    stepId: z.string(),
    action: accountClaimStepActionSchema,
    ref: z.string(),
    status: z.enum(['applied', 'skipped', 'failed']),
    detail: z.string().optional(),
    recordedAt: z.string()
  })
  .strict();
export type AccountClaimReceiptDto = z.infer<typeof accountClaimReceiptSchema>;

export const accountClaimRunResponseSchema = z
  .object({
    planId: z.string(),
    status: z.enum(['completed', 'partial']),
    receipts: z.array(accountClaimReceiptSchema)
  })
  .strict();
export type AccountClaimRunResponseDto = z.infer<typeof accountClaimRunResponseSchema>;

export const accountClaimReadResponseSchema = z
  .object({
    plan: accountClaimPlanSchema,
    receipts: z.array(accountClaimReceiptSchema)
  })
  .strict();
export type AccountClaimReadResponseDto = z.infer<typeof accountClaimReadResponseSchema>;

// ---- N5 cloud selection authority (ruling 2026-10-18, §二/§四) -------------------
//
// The selection belongs to the AUTHENTICATED principal on a cloud host, so
// these DTOs never carry tenant/principal: the route derives both from the
// session. `selection: null` on the wire means default_all (the whole
// authorized collection); an explicitly empty `resourceIds: []` means
// "nothing selected" and is a legal stored selection.
//
// The write schema stays permissive about an all-empty payload — the
// authority (`normalizeSelectionForKind`) is the ONE place that refuses it
// with `sync_selection_invalid`, so the wire shape and the semantic refusal
// never disagree.

export const syncSelectionSchema = z
  .object({
    resourceIds: z.array(z.string().min(1)).optional(),
    workspaceIds: z.array(z.string().min(1)).optional(),
    since: z.string().min(1).optional()
  })
  .strict();
export type SyncSelectionDto = z.infer<typeof syncSelectionSchema>;

export const syncSelectionReadQuerySchema = z.object({ kind: syncResourceKindSchema }).strict();
export type SyncSelectionReadQueryDto = z.infer<typeof syncSelectionReadQuerySchema>;

export const syncSelectionWriteRequestSchema = z
  .object({
    kind: syncResourceKindSchema,
    selection: syncSelectionSchema,
    /** CAS on the live revision; a missing row is a conflict, never revision 0. */
    ifRevision: z.number().int().positive().optional()
  })
  .strict();
export type SyncSelectionWriteRequestDto = z.infer<typeof syncSelectionWriteRequestSchema>;

export const syncSelectionRevokeRequestSchema = z
  .object({
    kind: syncResourceKindSchema,
    ifRevision: z.number().int().positive().optional()
  })
  .strict();
export type SyncSelectionRevokeRequestDto = z.infer<typeof syncSelectionRevokeRequestSchema>;

export const syncSelectionResponseSchema = z
  .object({
    kind: syncResourceKindSchema,
    // GET/PUT carry the selection (null = default_all); DELETE answers the
    // revoke fact as `{kind, source:'default_all', revision}` — ruling §4.4.
    selection: syncSelectionSchema.nullable().optional(),
    source: z.enum(['explicit', 'default_all']),
    revision: z.number().int().nullable()
  })
  .strict();
export type SyncSelectionResponseDto = z.infer<typeof syncSelectionResponseSchema>;

// ---- G4 cloud claim material (ruling a01-ruling-a02-g4-g5 §一) -------------------
//
// Issue is the ONLY place the plaintext token ever appears; consume answers
// the durable facts without it. Both routes derive the account from the
// authenticated principal (issue) or the presented device credential
// (consume), never from the body.

export const accountClaimMaterialIssueRequestSchema = z
  .object({ attestation: z.string().min(1) })
  .strict();
export type AccountClaimMaterialIssueRequestDto = z.infer<
  typeof accountClaimMaterialIssueRequestSchema
>;

export const accountClaimMaterialSchema = z
  .object({
    materialId: z.string(),
    accountId: z.string(),
    tenantId: z.string(),
    /** Plaintext claim token — issuance response only, never a consume response. */
    token: z.string(),
    attestation: z.string(),
    issuedAt: z.string(),
    expiresAt: z.string()
  })
  .strict();
export type AccountClaimMaterialDto = z.infer<typeof accountClaimMaterialSchema>;

export const accountClaimMaterialConsumeRequestSchema = z
  .object({ token: z.string().min(1) })
  .strict();
export type AccountClaimMaterialConsumeRequestDto = z.infer<
  typeof accountClaimMaterialConsumeRequestSchema
>;

export const accountClaimMaterialConsumedSchema = accountClaimMaterialSchema
  .omit({ token: true })
  .strict();
export type AccountClaimMaterialConsumedDto = z.infer<typeof accountClaimMaterialConsumedSchema>;

export const accountClaimMaterialConsumeResponseSchema = z
  .object({
    /** `replayed` = same account + same device before expiry (idempotent retry). */
    kind: z.enum(['consumed', 'replayed']),
    material: accountClaimMaterialConsumedSchema
  })
  .strict();
export type AccountClaimMaterialConsumeResponseDto = z.infer<
  typeof accountClaimMaterialConsumeResponseSchema
>;

// ---- transport error envelope ---------------------------------------------------

/** Error codes carried by the sync transport (SyncError/AccountClaimError). */
export const syncTransportErrorCodeSchema = z.enum([
  'sync_scope_mismatch',
  'sync_cursor_invalid',
  'sync_cursor_unknown',
  'sync_cursor_expired',
  'sync_authorization_stale',
  'sync_projection_stale',
  'sync_cursor_regression',
  'sync_gap',
  'sync_conflict',
  'sync_not_found',
  'sync_phase_invalid',
  'sync_handoff_epoch_stale',
  'sync_handoff_seal_unproven',
  'sync_handoff_prepared_expired',
  'sync_governance_stale',
  'account_claim_conflict',
  'account_claim_unproven',
  'account_claim_invalid',
  // §10 chain route codes (A05 drift report 2026-10-18): the claim routes
  // emit these alongside the envelope; the enum keeps client error parsing
  // total rather than falling through on the hardened gates.
  'claim_source_unbound',
  'claim_source_not_caller',
  'claim_plan_shape_mismatch',
  'claim_authorization_refused',
  // G4 execute guard (ruling 2026-10-18): `claimControl` presented while the
  // host has no claim authorizer composed — refused BEFORE any read.
  'claim_control_unsupported',
  // G4-2 (E2 mapping ruling): the authorizer answered `unresolvable`; the
  // remote proof could not be resolved before authorization completed.
  'claim_remote_proof_unresolvable',
  // G4 claim material (consumed by the desktop over the 03b device seam).
  'claim_material_unknown',
  'claim_material_invalid',
  'claim_material_expired',
  'claim_material_unavailable',
  // N5 cloud selection authority.
  'sync_selection_invalid',
  'sync_selection_conflict',
  'sync_selection_corrupt'
]);
export type SyncTransportErrorCodeDto = z.infer<typeof syncTransportErrorCodeSchema>;
