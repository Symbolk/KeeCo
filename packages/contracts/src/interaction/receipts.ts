import { z } from 'zod';
import { interactionErrorCodeSchema } from './errors.js';
import { entityIdSchema, sha256HexSchema } from './identity.js';

/**
 * Receipts and operation identity — plugin-system design §7.2/§8/§9.3 (WP02).
 *
 * Execution, external effect and verification are three separate facts: a
 * `failed` dispatch may still have produced an effect, and a `completed`
 * action is not a verified outcome. Dedupe is by operation identity
 * `(authorityDomain, nodeId, invocationId)` bound to one args digest — the
 * same key with a different digest is rejected, never silently replaced.
 */

export const executionOutcomeSchema = z.enum([
  'rejected',
  'completed',
  'failed',
  'interrupted',
  /** Sent but result unconfirmed (crash/timeout/ACK loss). */
  'unknown'
]);
export type ExecutionOutcome = z.infer<typeof executionOutcomeSchema>;

export const effectSchema = z.enum(['none', 'possible', 'confirmed']);
export type Effect = z.infer<typeof effectSchema>;

export const verificationSchema = z.enum(['not_checked', 'passed', 'failed', 'inconclusive']);
export type Verification = z.infer<typeof verificationSchema>;

/** Node-journal dedupe key (§7.2): unique per authority/node/invocation. */
export const operationKeySchema = z.strictObject({
  authorityDomain: z.string().min(1).max(200),
  nodeId: entityIdSchema,
  invocationId: entityIdSchema
});
export type OperationKey = z.infer<typeof operationKeySchema>;

/** Persistent operation record binding the dedupe key to one args digest. */
export const operationBindingSchema = z.strictObject({
  operationId: entityIdSchema,
  key: operationKeySchema,
  argsDigest: sha256HexSchema
});
export type OperationBinding = z.infer<typeof operationBindingSchema>;

export const actionReceiptSchema = z.strictObject({
  operationId: entityIdSchema,
  execution: executionOutcomeSchema,
  /** External side effect is reported independently of dispatch outcome. */
  effect: effectSchema,
  /** Postcondition check against a fresh observation, when performed. */
  verification: verificationSchema,
  /** Fresh observation backing the effect/verification claims. */
  observationId: entityIdSchema.optional(),
  /** Owned attachments produced or referenced by this operation. */
  attachmentIds: z.array(entityIdSchema).max(64),
  errorCode: interactionErrorCodeSchema.optional(),
  errorDetail: z.string().max(500).optional()
});
export type ActionReceipt = z.infer<typeof actionReceiptSchema>;

export const closeReasonSchema = z.enum([
  'user_stop',
  'idle_timeout',
  'error',
  'drain',
  'revoked',
  'host_shutdown'
]);
export type CloseReason = z.infer<typeof closeReasonSchema>;

export const closeReceiptSchema = z.strictObject({
  resourceId: entityIdSchema,
  activationId: entityIdSchema,
  reason: closeReasonSchema,
  /** False with leftovers means the resource stays quarantined, not freed. */
  cleanedUp: z.boolean(),
  leftovers: z
    .array(
      z.strictObject({
        kind: z.enum(['process', 'profile', 'download', 'container', 'credential', 'other']),
        ref: z.string().min(1).max(256),
        note: z.string().max(300).optional()
      })
    )
    .max(32)
});
export type CloseReceipt = z.infer<typeof closeReceiptSchema>;
