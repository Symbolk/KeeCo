import { z } from 'zod';

/**
 * HTTP-facing schemas for the gateway key management surface (P09 batch 3).
 * Scopes stay an open record (endpoint/model/workspace keys are enforced by
 * the gateway call path, not at key creation).
 */
export const gatewayKeyCreateSchema = z.object({
  name: z.string().min(1).max(256),
  scopes: z.record(z.string(), z.unknown()).optional(),
  expiresAt: z.iso.datetime().nullable().optional()
});
