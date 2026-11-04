import { z } from 'zod';

/**
 * Protocol version primitives — dependency-free so both `protocol.ts` and
 * `capabilities.ts` can consume them without an import cycle.
 */

export const PROTOCOL_MAJOR = 1;
export const PROTOCOL_MINOR = 0;

export const protocolVersionSchema = z.strictObject({
  major: z.number().int().min(1).max(999),
  minor: z.number().int().min(0).max(999)
});
export type ProtocolVersion = z.infer<typeof protocolVersionSchema>;
