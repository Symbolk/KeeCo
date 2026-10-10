import { z } from 'zod';

/**
 * T6 connector authorization selection — one user-chosen authorized account of
 * an external service, plus the operations this run may perform through it.
 *
 * Pure references by contract: the server resolves the authorization live
 * (owner or organization visibility, active, granted operations) and seals
 * ONLY these facts into the binding. Credential material never appears here
 * and never enters the agent spec — the strict shape leaves no field a token
 * could ride in.
 */
export const sessionConnectorSelectionSchema = z.strictObject({
  connectorId: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9-]*$/, 'connectorId must be a lowercase identifier'),
  /** The user's own authorization row for that connector (account choice). */
  authorizationId: z
    .string()
    .min(1)
    .max(128)
    .regex(/^(?:ca-)?[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 'authorizationId must be a UUID v7'),
  operations: z.array(z.string().min(1).max(128)).min(1).max(64)
});
export type SessionConnectorSelection = z.infer<typeof sessionConnectorSelectionSchema>;
