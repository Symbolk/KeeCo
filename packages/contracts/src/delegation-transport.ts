import { z } from 'zod';

/**
 * EC-06a remote-delegation transport DTOs (edge-cloud, interfaces.md §9.6).
 *
 * A01's wire mirror of A04's frozen seams (`delegation-inbox.ts` /
 * `delegation-remote.ts` / `delegation-initiator.ts`): the target-side facade
 * exposes receiveOrder / receiveCancel / readReceipt / readResult, and the
 * initiator consumes the same four through `DelegationTransportPort`. These
 * schemas are that seam on the wire — validated at both ends, nothing
 * invented between them: every field maps 1:1 onto the frozen types, and the
 * receipt vocabulary (8 states, 6 reject reasons) is copied verbatim. A new
 * inbox state is a protocol change, not a silent extra enum value here;
 * `paused` (R13, A04 round 16) is deliberately OUTSIDE that vocabulary — a
 * transient pause never writes a row, so it can never surface as a state.
 *
 * H09 version negotiation: every request carries an explicit
 * `protocolVersion`. The current version is 1; a target MUST keep accepting
 * every listed lower version (forward-added fields are nullable-only), and
 * rejects a higher/unlisted version with HTTP 400
 * `delegation_version_unsupported` plus `supportedProtocolVersions` so the
 * initiator fails visibly instead of guessing. Version errors are transport
 * FAILURES at the initiator adapter, never `unreachable` (which is reserved
 * for connectivity and retries).
 */

/** The one and current transport protocol version (H09). */
export const DELEGATION_TRANSPORT_PROTOCOL_VERSION = 1;

/** Versions this build answers (H09: listed, never negotiated silently). */
export const SUPPORTED_DELEGATION_TRANSPORT_PROTOCOL_VERSIONS: readonly [1, ...number[]] = [1];

/** Body of the 400 when a request names an unsupported protocol version. */
export const delegationVersionUnsupportedSchema = z
  .object({
    error: z.object({
      code: z.literal('delegation_version_unsupported'),
      message: z.string(),
      supportedProtocolVersions: z.array(z.number().int().positive())
    })
  })
  .strict();
export type DelegationVersionUnsupportedDto = z.infer<typeof delegationVersionUnsupportedSchema>;

// ---- order identity + payload (frozen 1:1 with delegation-inbox.ts) ---------

export const delegationOrderIdentitySchema = z
  .object({
    /** Dedup identity on the target (R01). */
    orderKey: z.string().min(1),
    /** Initiator node/principal scope, e.g. 'cloud:tenant-9' / 'edge:device-3'. */
    initiatorScope: z.string().min(1),
    /** Initiator's per-scope monotonic sequence (closed watermark, R18). */
    initiatorSeq: z.number().int().nonnegative(),
    /** Digest of the FULL order payload; same key + different digest is a
     * divergent replay (conflict), never a silent second execution. */
    orderDigest: z.string().min(1)
  })
  .strict();
export type DelegationOrderIdentityDto = z.infer<typeof delegationOrderIdentitySchema>;

export const delegationOrderPayloadSchema = z
  .object({
    taskPrompt: z.string().min(1),
    /** Free JSON carried opaquely by the transport (schema/context/ceiling
     * are the initiator's vocabulary; the target's admission interprets). */
    resultSchema: z.unknown(),
    context: z.unknown(),
    authorityCeiling: z.unknown(),
    /** Hard deadline (epoch-ms). Past it, admission rejects (R06). */
    hardDeadline: z.number().int().positive(),
    /** Budget reservation reference (recorded for correlation, R16/R24). */
    budgetReference: z.string().min(1).nullable(),
    /**
     * Materials the initiator staged (05a single-shot transfer; the
     * initiator-side envelope is opaque HERE on purpose — the consumer-side
     * parser validates). The initiator type always sends the key; absent ≡
     * null so senders that predate the field still parse. Integrity rides
     * the order digest (the WHOLE payload); materialsDigest is correlation
     * only. [Freeze-exception #2, 2026-10-18: the strict schema without
     * this key rejected every real initiator payload — the gap surfaced by
     * the two-real-host credential lane, never by stub transport tests.]
     */
    materials: z.unknown().nullish().default(null),
    /** Digest of the materials the initiator staged (05a). */
    materialsDigest: z.string().min(1).nullable(),
    sessionRef: z.string().min(1),
    delegationRef: z.string().min(1)
  })
  .strict();
export type DelegationOrderPayloadDto = z.infer<typeof delegationOrderPayloadSchema>;

// ---- receipts ----------------------------------------------------------------

export const delegationInboxOrderStateSchema = z.enum([
  'received',
  'accepted',
  'rejected',
  'cancel_barred',
  'canceling',
  'completed',
  'failed',
  'result_expired'
]);
export type DelegationInboxOrderStateDto = z.infer<typeof delegationInboxOrderStateSchema>;

export const delegationInboxRejectReasonSchema = z.enum([
  'hard_deadline_passed',
  'window_closed',
  'order_conflict',
  'execution_unavailable',
  /**
   * A04 round 12 (R24 three-state): the order carried a budgetReference but
   * no unsettled reservation stands under it — either never created or
   * already settled; either way it cannot fund new execution. Additive
   * vocabulary: consumers must stay defensive toward unknown members.
   */
  'budget_unprepared',
  /**
   * A04 round 13 (R09 generation fence): EC-05c sealed this session's
   * authority away from this node — a PERMANENT refusal, unlike the transient
   * fence states which leave the order in 'received'. Additive vocabulary:
   * consumers must stay defensive toward unknown members.
   */
  'authority_transferred'
]);
export type DelegationInboxRejectReasonDto = z.infer<typeof delegationInboxRejectReasonSchema>;

export const delegationInboxReceiptSchema = z
  .object({
    orderKey: z.string().min(1),
    state: delegationInboxOrderStateSchema,
    /** Target-side Run once accepted (R01: same key ⇒ same run). */
    runId: z.string().min(1).nullable(),
    rejectReason: delegationInboxRejectReasonSchema.nullable(),
    /** Result digest once completed/failed; payload only inside retention. */
    resultDigest: z.string().min(1).nullable(),
    resultRetainedUntil: z.number().int().positive().nullable(),
    /**
     * The EFFECTIVE hard deadline (R15) — the sealed one, or the extended one
     * once a renewal applied. Mirrors the internal receipt's optional field
     * exactly: store twins always set it from the durable row, facade-
     * synthesized receipts may omit or null it. Nullable-optional per the H09
     * forward-add rule (tracking A04 round 9's receipt widening).
     */
    hardDeadline: z.number().int().positive().nullable().optional()
  })
  .strict();
export type DelegationInboxReceiptDto = z.infer<typeof delegationInboxReceiptSchema>;

// ---- receive-order / receive-cancel -------------------------------------------

export const delegationReceiveOrderRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive(),
    tenantId: z.string().min(1),
    identity: delegationOrderIdentitySchema,
    payload: delegationOrderPayloadSchema
  })
  .strict();
export type DelegationReceiveOrderRequestDto = z.infer<typeof delegationReceiveOrderRequestSchema>;

export const delegationReceiveOrderResponseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('receipt'), receipt: delegationInboxReceiptSchema }).strict(),
  z.object({ kind: z.literal('created'), receipt: delegationInboxReceiptSchema }).strict(),
  z.object({ kind: z.literal('rejected'), receipt: delegationInboxReceiptSchema }).strict(),
  /**
   * R13 bounded rejection (A04 round 16): the target is alive and its pending
   * queue is full — a TRANSIENT pause with zero durable trace (no row, no
   * watermark), so it carries a reason instead of a receipt. The same key
   * retries through the normal pipeline once the queue drains.
   */
  z.object({ kind: z.literal('paused'), reason: z.literal('queue_full') }).strict()
]);
export type DelegationReceiveOrderResponseDto = z.infer<
  typeof delegationReceiveOrderResponseSchema
>;

export const delegationReceiveCancelRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive(),
    tenantId: z.string().min(1),
    orderKey: z.string().min(1)
  })
  .strict();
export type DelegationReceiveCancelRequestDto = z.infer<
  typeof delegationReceiveCancelRequestSchema
>;

export const delegationCancelOutcomeSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('barred'), receipt: delegationInboxReceiptSchema }).strict(),
  z.object({ outcome: z.literal('canceling'), receipt: delegationInboxReceiptSchema }).strict(),
  z.object({ outcome: z.literal('terminal'), receipt: delegationInboxReceiptSchema }).strict(),
  z.object({ outcome: z.literal('cancel_pending') }).strict(),
  z.object({ outcome: z.literal('unknown_order') }).strict()
]);
export type DelegationCancelOutcomeDto = z.infer<typeof delegationCancelOutcomeSchema>;

/**
 * R15 renewal (A04 round 9, 06b): the initiator extends an order's effective
 * deadline. `renewalSeq` is the server-side counter the initiator allocated
 * (outbox nextRenewalSeq) — never caller-invented.
 */
export const delegationRenewRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive(),
    tenantId: z.string().min(1),
    orderKey: z.string().min(1),
    renewalSeq: z.number().int().positive(),
    extendedDeadline: z.number().int().positive(),
    requestedAt: z.number().int().positive()
  })
  .strict();
export type DelegationRenewRequestDto = z.infer<typeof delegationRenewRequestSchema>;

export const delegationRenewOutcomeSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('applied'), receipt: delegationInboxReceiptSchema }).strict(),
  z.object({ outcome: z.literal('replay'), receipt: delegationInboxReceiptSchema }).strict(),
  /** Same (orderKey, renewalSeq) with a divergent deadline — R07 at the
   *  renewal boundary. */
  z.object({ outcome: z.literal('conflict'), receipt: delegationInboxReceiptSchema }).strict(),
  z
    .object({
      outcome: z.literal('rejected'),
      reason: z.enum(['expired', 'terminal', 'not_earlier', 'unknown_order']),
      receipt: delegationInboxReceiptSchema.nullable()
    })
    .strict()
]);
export type DelegationRenewOutcomeDto = z.infer<typeof delegationRenewOutcomeSchema>;

// ---- receipt / result reads ----------------------------------------------------

/** 200 body of GET receipt; 404 when the target holds no row for the key. */
export const delegationReadReceiptResponseSchema = z
  .object({ receipt: delegationInboxReceiptSchema })
  .strict();
export type DelegationReadReceiptResponseDto = z.infer<typeof delegationReadReceiptResponseSchema>;

/** 200 body of GET result — 'unavailable' is a fact (R19/R20), not an error. */
export const delegationReadResultResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('loaded'), value: z.unknown() }).strict(),
  z.object({ status: z.literal('unavailable') }).strict()
]);
export type DelegationReadResultResponseDto = z.infer<typeof delegationReadResultResponseSchema>;
