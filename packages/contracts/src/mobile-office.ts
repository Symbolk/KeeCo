import { z } from 'zod';
export const mobileOfficePayloads = {
  'office.read': z.strictObject({
    operation: z.enum(['capabilities', 'open', 'inspect', 'render', 'export']),
    input: z.record(z.string(), z.unknown()),
    requestKey: z.string().min(1).max(200).optional()
  })
} as const;
export type MobileOfficeOperation = keyof typeof mobileOfficePayloads;
