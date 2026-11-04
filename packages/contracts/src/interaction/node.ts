import { z } from 'zod';
import {
  actionReceiptSchema,
  executionOutcomeSchema,
  effectSchema,
  operationKeySchema,
  type ActionReceipt
} from './receipts.js';
import {
  entityIdSchema,
  interactionKindSchema,
  providerAliasSchema,
  revisionSchema,
  sha256HexSchema
} from './identity.js';

/**
 * Remote node protocol vocabulary — design §14 (WP10).
 *
 * The node initiates an authenticated outbound connection; everything on that
 * connection is one of the messages below. Commands carry the full §14
 * envelope: protocol version, source authority domain, run/invocation
 * identity, binding version, fence, deadline, args digest and a delegation
 * proof. Beyond transport TLS the node still validates target resource and
 * scope. Confirmed receipts may be retransmitted with the same ids; actions
 * must never mint new invocation ids because the link dropped.
 */

export const NODE_PROTOCOL_VERSION = 1;

/** Pairing-confirmed capability scope a node credential is good for (§14). */
export const nodeCredentialClaimsSchema = z.strictObject({
  nodeId: entityIdSchema,
  accountId: entityIdSchema,
  /** Reused device identity (identity_login_devices lineage), never a second account. */
  deviceId: entityIdSchema,
  kinds: z.array(interactionKindSchema).min(1).max(2),
  providers: z.array(providerAliasSchema).min(1).max(8),
  authorityDomain: z.string().min(1).max(200)
});
export type NodeCredentialClaims = z.infer<typeof nodeCredentialClaimsSchema>;

/** HMAC-SHA256 hex over the canonical envelope body (computed off-browser). */
export const delegationProofSchema = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * One §14 command envelope. All fields are control-plane issued; the node
 * verifies each against its credential scope, journal high-water marks and
 * the wall clock before anything executes.
 */
export const nodeCommandEnvelopeSchema = z.strictObject({
  protocolVersion: z.literal(NODE_PROTOCOL_VERSION),
  kind: z.enum(['command', 'cancel']),
  authorityDomain: z.string().min(1).max(200),
  runId: entityIdSchema,
  invocationId: entityIdSchema,
  sessionId: entityIdSchema.optional(),
  binding: z.strictObject({
    resourceId: entityIdSchema,
    activationId: entityIdSchema,
    generation: revisionSchema
  }),
  fence: revisionSchema,
  /** Epoch millis after which the envelope is dead — fail closed, no clock skew forgiveness. */
  deadlineMs: z.number().int().positive(),
  argsDigest: sha256HexSchema,
  proof: delegationProofSchema
});
export type NodeCommandEnvelope = z.infer<typeof nodeCommandEnvelopeSchema>;

/** A settled operation effect, journaled node-side and retransmitted as-is. */
export const nodeEffectRecordSchema = z.strictObject({
  /** Minted once at first accept; every retransmission reuses it (§14). */
  operationId: entityIdSchema,
  key: operationKeySchema,
  argsDigest: sha256HexSchema,
  execution: executionOutcomeSchema,
  effect: effectSchema,
  /** Authoritative business receipt, retained across node/control-plane restarts. */
  business: z
    .strictObject({ receipt: actionReceiptSchema, actionDigest: sha256HexSchema })
    .optional()
});
export type NodeEffectRecord = z.infer<typeof nodeEffectRecordSchema>;

export const nodeMessageSchema = z.discriminatedUnion('type', [
  /**
   * Node → control plane, first message on the connection: possession proof
   * over a fresh nonce. The proof material is the canonical hello material
   * (see @keeco/interaction-node handshake helpers) — both sides compute the
   * same string before HMACing, beyond whatever the transport already gives.
   */
  z.strictObject({
    type: z.literal('hello'),
    protocolVersion: z.literal(NODE_PROTOCOL_VERSION),
    nodeId: entityIdSchema,
    nonce: z.string().min(16).max(128),
    proof: delegationProofSchema
  }),
  /**
   * Control plane → node: the mutual half of the handshake — the control
   * plane answers the node's nonce with a proof under the same credential
   * secret and states its authority domain, which the node checks against
   * its credential claims before attaching.
   */
  z.strictObject({
    type: z.literal('hello-ok'),
    protocolVersion: z.literal(NODE_PROTOCOL_VERSION),
    nodeId: entityIdSchema,
    nonce: z.string().min(16).max(128),
    authorityDomain: z.string().min(1).max(200),
    proof: delegationProofSchema
  }),
  /** Control plane → node: execute (or cancel) one operation. */
  z.strictObject({
    type: z.literal('envelope'),
    envelope: nodeCommandEnvelopeSchema
  }),
  /** Node → control plane: settled effect receipt — same ids on every retransmission. */
  z.strictObject({
    type: z.literal('receipt'),
    receipt: actionReceiptSchema,
    key: operationKeySchema
  }),
  /** Node → control plane: short-lived qualification renewal (lease freshness push). */
  z.strictObject({
    type: z.literal('qualification'),
    nodeId: entityIdSchema,
    expiresMs: z.number().int().positive()
  }),
  /** Control plane → node / node → control plane: §14 reconcile — settle unknowns first. */
  z.strictObject({
    type: z.literal('journal-query'),
    keys: z.array(operationKeySchema).max(256)
  }),
  z.strictObject({
    type: z.literal('journal-report'),
    settled: z.array(nodeEffectRecordSchema).max(256),
    unsettled: z.array(operationKeySchema).max(256)
  })
]);
export type NodeMessage = z.infer<typeof nodeMessageSchema>;

/** Canonical possession material for the node→control-plane hello proof. */
export function nodeHelloMaterial(input: {
  protocolVersion: number;
  nodeId: string;
  nonce: string;
}): string {
  return JSON.stringify({ purpose: 'node-hello', ...input });
}

/** Canonical material for the control-plane hello-ok proof (mutual half). */
export function nodeHelloOkMaterial(input: {
  protocolVersion: number;
  nodeId: string;
  nonce: string;
}): string {
  return JSON.stringify({ purpose: 'node-hello-ok', ...input });
}

/** Receipt alias for callers working purely in message terms. */
export type NodeReceiptMessage = Extract<NodeMessage, { type: 'receipt' }> & {
  receipt: ActionReceipt;
};
