import { z } from 'zod';
import {
  memoryScopeRefSchema,
  saveMemoryDocumentSchema,
  memoryRecallPreviewSchema,
  deleteScopedMemorySchema
} from './scoped-memory.js';

/** Transport shape only; current account and resource access remain with the shared memory owner. */
export const mobileMemoryPayloads = {
  'memory.recall.preview': memoryRecallPreviewSchema,
  'memory.scopes': z.strictObject({}),
  'memory.document.get': memoryScopeRefSchema.strict(),
  'memory.document.save': saveMemoryDocumentSchema,
  'memory.document.history': z.union([
    memoryScopeRefSchema.extend({ view: z.undefined().optional() }).strict(),
    memoryScopeRefSchema
      .extend({
        view: z.literal('index'),
        beforeRevision: z.number().int().positive().safe().optional(),
        limit: z.number().int().min(1).max(50).optional()
      })
      .strict(),
    memoryScopeRefSchema
      .extend({
        view: z.literal('version'),
        revision: z.number().int().positive().safe()
      })
      .strict()
  ]),
  'memory.document.forget': deleteScopedMemorySchema,
  'memory.call': z.strictObject({
    sessionId: z.string().uuid(),
    itemId: z.string().min(1).max(256)
  })
};
export type MobileMemoryOperation = keyof typeof mobileMemoryPayloads;
