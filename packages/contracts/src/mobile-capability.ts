import { z } from 'zod';
/** Closed projection of the shared account capability owner; identity is host-derived. */
export const mobileCapabilityPayloads = {
  'capability.authorizations.list': z.strictObject({
    executorKey: z.string().min(1).max(500).optional()
  }),
  'capability.settings.batch': z.strictObject({
    executorKey: z.string().min(1).max(500).optional(),
    enabled: z.boolean(),
    items: z
      .array(
        z.strictObject({
          capability: z.string().min(1).max(512),
          revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
          definitionDigest: z.string().regex(/^[a-f0-9]{64}$/u)
        })
      )
      .min(1)
      .max(500)
      .refine((items) => new Set(items.map((item) => item.capability)).size === items.length)
  }),
  'capability.mode.set': z.strictObject({
    executorKey: z.string().min(1).max(500).optional(),
    capability: z.string().min(1).max(512),
    revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    definitionDigest: z.string().regex(/^[a-f0-9]{64}$/u),
    mode: z.enum(['unset', 'allow', 'deny'])
  })
} as const;
export type MobileCapabilityOperation = keyof typeof mobileCapabilityPayloads;
