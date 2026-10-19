/**
 * B-batch edge-cloud connection transport DTOs (EC-03b/EC-04 over HTTP,
 * interfaces.md §9.3). Field-for-field mirrors of @keeco/identity's
 * DeviceTrustPort and AccountMergePort surfaces — the route layer maps, it
 * never re-shapes. All objects `.strict()`; unknown members are rejected.
 *
 * Proof-carrying rules frozen here:
 * - `code`, `deviceKey` and merge `token` proofs ride the request body ONLY
 *   on the routes whose port contract takes them as the presented proof
 *   (consume, credential status, account merge). Session tokens for
 *   device-trust management routes come from the host's token reader
 *   (Authorization header or session cookie) — never from a body field.
 * - The transport never persists any of these values; the identity domain
 *   stores only hashes (I07/H07).
 */
import { z } from 'zod';

/**
 * H09-style explicit version envelope for this face (D batch mixed-version,
 * §9.3 amendment): requests MAY carry `protocolVersion` — absent means the
 * only current version (1). An unlisted value answers 400
 * `connection_version_unsupported` with the supported list before any
 * admission; future versions are added nullable-only.
 */
export const CONNECTION_TRANSPORT_PROTOCOL_VERSION = 1;
export const SUPPORTED_CONNECTION_TRANSPORT_PROTOCOL_VERSIONS: readonly [1, ...number[]] = [1];

// ---- Pairing invitations (DeviceTrustPort.createPairingInvitation) --------

/** Mirrors identity's PAIRING_PURPOSES; collaboration invites ride another
 * surface (I12) and must never be added here. */
export const pairingPurposeSchema = z.enum(['device-connect']);
export type PairingPurposeDto = z.infer<typeof pairingPurposeSchema>;

export const pairingInvitationIssueRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    purpose: pairingPurposeSchema,
    /** Defaults live in the port (10 min); the DTO only bounds abuse. */
    ttlMs: z
      .number()
      .int()
      .positive()
      .max(24 * 60 * 60_000)
      .optional(),
    maxAttempts: z.number().int().min(1).max(20).optional()
  })
  .strict();
export type PairingInvitationIssueRequest = z.infer<typeof pairingInvitationIssueRequestSchema>;

/** The raw code is returned exactly once; only its hash is stored. */
export const pairingInvitationIssuedSchema = z
  .object({
    invitationId: z.string().min(1),
    code: z.string().min(1),
    purpose: pairingPurposeSchema,
    expiresAt: z.string(),
    maxAttempts: z.number().int().min(1)
  })
  .strict();
export type PairingInvitationIssuedDto = z.infer<typeof pairingInvitationIssuedSchema>;

export const pairingInvitationRevokeRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    invitationId: z.string().min(1)
  })
  .strict();
export type PairingInvitationRevokeRequest = z.infer<typeof pairingInvitationRevokeRequestSchema>;

// ---- Device credential (consume / rotate / status) -------------------------

/** Mirrors identity's LoginDeviceMetadata. */
export const loginDeviceMetadataSchema = z
  .object({
    deviceKey: z.string().min(1).optional(),
    ip: z.string().nullable(),
    userAgent: z.string().nullable()
  })
  .strict();
export type LoginDeviceMetadataDto = z.infer<typeof loginDeviceMetadataSchema>;

/** The NEW device's proof: the invitation code plus a locally generated key.
 * The transport hands both straight to the port and keeps no copy. */
export const pairingConsumeRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    code: z.string().min(1),
    deviceKey: z.string().min(1),
    metadata: loginDeviceMetadataSchema,
    /**
     * Self-reported base URL of the CONSUMING device (A02 batch 8 ruling (b),
     * 03b wiring): identity validates it BEFORE the attempt burn (H07) and
     * learns it as source='pairing' exactly once with the identity it
     * creates. Optional and shape-thin here — the port's ENDPOINT_INVALID
     * five-gate validation is the authority; an old client simply teaches no
     * endpoint.
     */
    endpointHint: z.string().min(1).optional()
  })
  .strict();
export type PairingConsumeRequest = z.infer<typeof pairingConsumeRequestSchema>;

/** The inviting account — the device joins THIS account (I03). */
export const pairingConsumedSchema = z
  .object({
    accountId: z.string().min(1),
    tenantId: z.string().min(1),
    deviceId: z.string().min(1),
    expiresAt: z.string().nullable(),
    generation: z.number().int().min(1)
  })
  .strict();
export type PairingConsumedDto = z.infer<typeof pairingConsumedSchema>;

export const deviceCredentialRotateRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    nextDeviceKey: z.string().min(1)
  })
  .strict();
export type DeviceCredentialRotateRequest = z.infer<typeof deviceCredentialRotateRequestSchema>;

export const deviceCredentialRotatedSchema = z
  .object({
    deviceId: z.string().min(1),
    generation: z.number().int().min(1),
    retiredGeneration: z.number().int().min(0),
    expiresAt: z.string().nullable()
  })
  .strict();
export type DeviceCredentialRotatedDto = z.infer<typeof deviceCredentialRotatedSchema>;

/** Gate-check request: the device key IS the presented proof (pre-session). */
export const deviceCredentialStatusRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    deviceKey: z.string().min(1)
  })
  .strict();
export type DeviceCredentialStatusRequest = z.infer<typeof deviceCredentialStatusRequestSchema>;

/** Unknown keys answer null — no existence leak (I07); the route returns
 * `null` in the 200 body rather than a distinguishable 404. */
export const deviceCredentialStatusSchema = z.discriminatedUnion('state', [
  z
    .object({
      state: z.literal('eligible'),
      deviceId: z.string().min(1),
      accountId: z.string().min(1),
      generation: z.number().int().min(1),
      expiresAt: z.string().nullable()
    })
    .strict(),
  z
    .object({
      state: z.literal('blocked'),
      deviceId: z.string().min(1),
      accountId: z.string().min(1)
    })
    .strict(),
  z
    .object({
      state: z.literal('expired'),
      deviceId: z.string().min(1),
      accountId: z.string().min(1),
      generation: z.number().int().min(1),
      expiresAt: z.string()
    })
    .strict()
]);
export type DeviceCredentialStatusDto = z.infer<typeof deviceCredentialStatusSchema>;

// ---- Connection lease (thin transport plugin liveness) ---------------------

export const connectionLeaseRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    connectionId: z.string().min(1)
  })
  .strict();
export type ConnectionLeaseRequest = z.infer<typeof connectionLeaseRequestSchema>;

/** Mirrors the port's boolean — `false` means unauthenticated or not leased;
 * the port never fabricates liveness. */
export const connectionLeaseResponseSchema = z.object({ leased: z.boolean() }).strict();
export type ConnectionLeaseResponseDto = z.infer<typeof connectionLeaseResponseSchema>;

export const connectionReleaseRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    connectionId: z.string().min(1)
  })
  .strict();
export type ConnectionReleaseRequest = z.infer<typeof connectionReleaseRequestSchema>;

// ---- Account merge (AccountMergePort) --------------------------------------

/** Proof of control: a live session token presented by that side. Carried in
 * the body because BOTH sides must present on confirm — the transport does
 * not decide which side the caller is. */
export const accountMergeProofSchema = z.object({ token: z.string().min(1) }).strict();
export type AccountMergeProofDto = z.infer<typeof accountMergeProofSchema>;

export const accountMergeStatusSchema = z.enum([
  'proposed',
  'confirmed',
  'executing',
  'completed',
  'cancelled'
]);
export type AccountMergeStatusDto = z.infer<typeof accountMergeStatusSchema>;

export const accountMergeStepSchema = z.enum(['history', 'retire-source', 'audit']);
export type AccountMergeStepDto = z.infer<typeof accountMergeStepSchema>;

export const accountMergeReceiptSchema = z
  .object({
    step: accountMergeStepSchema,
    at: z.string(),
    detail: z.record(z.string(), z.unknown())
  })
  .strict();
export type AccountMergeReceiptDto = z.infer<typeof accountMergeReceiptSchema>;

export const accountMergePlanViewSchema = z
  .object({
    planId: z.string().min(1),
    sourceAccountId: z.string().min(1),
    targetAccountId: z.string().min(1),
    status: accountMergeStatusSchema,
    note: z.string().nullable(),
    proposedAt: z.string(),
    confirmedAt: z.string().nullable(),
    cancelledAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    receipts: z.array(accountMergeReceiptSchema)
  })
  .strict();
export type AccountMergePlanViewDto = z.infer<typeof accountMergePlanViewSchema>;

export const accountMergeExecutionSchema = accountMergePlanViewSchema
  .extend({ executed: z.array(accountMergeStepSchema) })
  .strict();
export type AccountMergeExecutionDto = z.infer<typeof accountMergeExecutionSchema>;

export const accountMergeProposeRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    sourceProof: accountMergeProofSchema,
    targetProof: accountMergeProofSchema,
    note: z.string().max(2000).nullable().optional()
  })
  .strict();
export type AccountMergeProposeRequest = z.infer<typeof accountMergeProposeRequestSchema>;

export const accountMergeConfirmRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    sourceProof: accountMergeProofSchema,
    targetProof: accountMergeProofSchema
  })
  .strict();
export type AccountMergeConfirmRequest = z.infer<typeof accountMergeConfirmRequestSchema>;

export const accountMergeCancelRequestSchema = z
  .object({
    protocolVersion: z.number().int().positive().optional(),
    proof: accountMergeProofSchema
  })
  .strict();
export type AccountMergeCancelRequest = z.infer<typeof accountMergeCancelRequestSchema>;

export const accountMergeResolutionSchema = z
  .object({
    accountId: z.string().min(1),
    mergedAt: z.string()
  })
  .strict();
export type AccountMergeResolutionDto = z.infer<typeof accountMergeResolutionSchema>;

/** Envelope for resolve lookups: `null` = no merge on record for that id —
 * indistinguishable from an unknown id by design. */
export const accountMergeResolutionResponseSchema = z
  .object({ resolution: accountMergeResolutionSchema.nullable() })
  .strict();
export type AccountMergeResolutionResponseDto = z.infer<
  typeof accountMergeResolutionResponseSchema
>;

// ---- Error code taxonomies (mirror of identity's error classes) ------------

export const deviceTrustErrorCodeSchema = z.enum([
  'PAIRING_NOT_FOUND',
  'PAIRING_EXPIRED',
  'PAIRING_ALREADY_USED',
  'PAIRING_REVOKED',
  'PAIRING_TOO_MANY_ATTEMPTS',
  'PAIRING_PURPOSE_UNSUPPORTED',
  'DEVICE_AUTH_REQUIRED',
  'DEVICE_NOT_FOUND',
  'DEVICE_BLOCKED',
  'DEVICE_CREDENTIAL_MISSING',
  'DEVICE_CREDENTIAL_EXPIRED',
  'DEVICE_KEY_ALREADY_BOUND'
]);
export type DeviceTrustErrorCodeDto = z.infer<typeof deviceTrustErrorCodeSchema>;

export const accountMergeErrorCodeSchema = z.enum([
  'MERGE_PLAN_NOT_FOUND',
  'MERGE_PROOF_REQUIRED',
  'MERGE_PROOF_MISMATCH',
  'MERGE_SAME_ACCOUNT',
  'MERGE_INVALID_STATE',
  'MERGE_HISTORY_CONFLICT',
  'MERGE_BACKEND_UNAVAILABLE'
]);
export type AccountMergeErrorCodeDto = z.infer<typeof accountMergeErrorCodeSchema>;
