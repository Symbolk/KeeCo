import { z } from 'zod';

/**
 * Delegation read-view DTOs (edge-cloud, A05 request, interfaces.md §9.2).
 *
 * A01's wire mirror of A04's `DelegationReadView` join and the usage store's
 * `DelegationUsageAdjustment` — two READ-ONLY faces for the desktop client:
 * the delegations list and the per-reference budget summary. Every field maps
 * 1:1 onto the frozen service types; this file derives nothing, folds
 * nothing, and adds no vocabulary:
 *
 *  - `state` is the sessions domain's own seven-value delegation vocabulary,
 *    copied verbatim. There is no 'unknown' member and none is invented
 *    here: 'dispatched' genuinely spans live-in-flight and crash-window
 *    cases, and reconcile — not a reader — converges the difference.
 *  - Initiator-side fields (orderKey/targetScope/hardDeadline/
 *    budgetReference/cancelRequestedAt) are `null` when no outbox row
 *    matches. Absent is a fact, never a placeholder.
 *  - A reservation AMOUNT is not on this wire: reservations live in the
 *    quota authority, and a computed or guessed figure here would be a
 *    second ledger. Consumers render it as explicitly absent.
 *  - Side-effect counts belong to their own ledgers and are likewise not
 *    here — the client presents "unknown quantity", never 0.
 *
 * No `protocolVersion` negotiation on these faces: they are host-local
 * reads served by the same build that owns the stores (not a cross-host
 * protocol), so version drift is not a runtime state this wire can hold.
 */

/**
 * The delegation record's own state vocabulary, verbatim — seven values, no
 * 'unknown' (see the module doc; inferring one from age is ruled out).
 */
export const delegationReadStateSchema = z.enum([
  'pending',
  'dispatched',
  'waiting_question',
  'awaiting_resolution',
  'settled',
  'failed',
  'canceled'
]);
export type DelegationReadStateDto = z.infer<typeof delegationReadStateSchema>;

/** One rendered row: durable facts only, joined across the two stores. */
export const delegationReadViewSchema = z.object({
  sessionId: z.string().min(1),
  delegationId: z.string().min(1),
  state: delegationReadStateSchema,
  /** The record's own durable column — truncation is the client's job. */
  taskPrompt: z.string(),
  /** Epoch-ms. ISO formatting is presentation, not transport. */
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  orderKey: z.string().nullable(),
  /** A target LABEL carried by the order — never an address or route. */
  targetScope: z.string().nullable(),
  hardDeadline: z.number().int().nonnegative().nullable(),
  budgetReference: z.string().nullable(),
  cancelRequestedAt: z.number().int().nonnegative().nullable()
});
export type DelegationReadViewDto = z.infer<typeof delegationReadViewSchema>;

/**
 * Hard read cap mirrors the store seam's own `DELEGATION_READ_LIMIT_CAP`.
 * The route 400s on an out-of-range limit instead of clamping it silently —
 * a caller asking for more than the contract's bound should learn that,
 * not receive a shorter list it cannot distinguish from a complete one.
 */
export const DELEGATION_READ_VIEW_LIMIT_CAP = 200;

export const delegationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(DELEGATION_READ_VIEW_LIMIT_CAP).default(50),
  /** 'open' = non-terminal (work in flight); 'recent' = receipts included. */
  list: z.enum(['open', 'recent']).default('open')
});
export type DelegationsQueryDto = z.infer<typeof delegationsQuerySchema>;

export const delegationsResponseSchema = z.object({
  delegations: z.array(delegationReadViewSchema)
});
export type DelegationsResponseDto = z.infer<typeof delegationsResponseSchema>;

// ---- budget summary (single reference) -------------------------------------

/**
 * One durable usage fact under a budget association — the usage store's own
 * record, verbatim (kind vocabulary included). Bounded by the caller's read;
 * the summary numbers never depend on the records being present.
 */
export const delegationUsageRecordSchema = z.object({
  usageKey: z.string().min(1),
  orderKey: z.string().nullable(),
  budgetReference: z.string().min(1),
  kind: z.enum(['conservative', 'actual']),
  amountCents: z.number().int(),
  basis: z.string().nullable(),
  /** Epoch-ms. */
  recordedAt: z.number().int().nonnegative()
});
export type DelegationUsageRecordDto = z.infer<typeof delegationUsageRecordSchema>;

/**
 * The usage store's derived adjustment view, verbatim — history is never
 * mutated to produce it; `deltaCents` is `actual − settled` and MAY be
 * negative (the bill came in under what was conservatively settled).
 */
export const delegationUsageAdjustmentSchema = z.object({
  budgetReference: z.string().min(1),
  settledCents: z.number().int(),
  actualCents: z.number().int(),
  deltaCents: z.number().int(),
  conservativeCount: z.number().int().nonnegative(),
  actualCount: z.number().int().nonnegative()
});
export type DelegationUsageAdjustmentDto = z.infer<typeof delegationUsageAdjustmentSchema>;

export const delegationBudgetQuerySchema = z.object({
  reference: z.string().min(1)
});
export type DelegationBudgetQueryDto = z.infer<typeof delegationBudgetQuerySchema>;

export const delegationBudgetResponseSchema = delegationUsageAdjustmentSchema.extend({
  /** Optional detail rows; omitted when the caller did not ask for them. */
  records: z.array(delegationUsageRecordSchema).optional()
});
export type DelegationBudgetResponseDto = z.infer<typeof delegationBudgetResponseSchema>;
