import { z } from 'zod';
/** Permission activity uses the current owner resolved by the native host. */
export const mobileCapabilityPayloads = {
  'permission.activity.list': z.strictObject({
    executorKey: z.string().min(1).max(500).optional(),
    scope: z.literal('all').optional()
  }),
  // Retain the retired ABI entries so older carriers receive an explicit status.
  'capability.authorizations.list': z.record(z.string(), z.unknown()),
  'capability.settings.batch': z.record(z.string(), z.unknown()),
  'capability.mode.set': z.record(z.string(), z.unknown())
} as const;
export type MobileCapabilityOperation = keyof typeof mobileCapabilityPayloads;
