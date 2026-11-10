import { z } from 'zod';

/** Authorized projection of a sealed model request; never a grant to its sources. */
export const memoryCallRecordSchema = z.object({
  callId: z.string(),
  state: z.enum(['entered', 'prepared', 'unrecorded']),
  outcome: z.string().nullable(),
  recordedAt: z.string().nullable(),
  policy: z.object({ id: z.string(), version: z.string() }).nullable(),
  restricted: z.boolean(),
  materials: z.array(
    z.object({
      source: z.object({
        provider: z.string(),
        resourceType: z.string(),
        id: z.string(),
        part: z.string(),
        revision: z.string(),
        digest: z.string()
      }),
      label: z.string(),
      private: z.boolean(),
      text: z.string(),
      reason: z.enum(['selected', 'unrecorded'])
    })
  )
});
export type MemoryCallRecord = z.infer<typeof memoryCallRecordSchema>;
