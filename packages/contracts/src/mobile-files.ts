import { z } from 'zod';

const fileId = z.string().trim().min(1).max(128);

export const mobileFilesPayloads = {
  'files.list': z.strictObject({
    view: z.literal('library').optional(),
    parentId: fileId.optional(),
    query: z.string().max(200).default(''),
    type: z.enum(['all', 'document', 'attachment']).default('all'),
    offset: z.number().int().min(0).max(100_000).default(0)
  }),
  'files.get': z.strictObject({ kind: z.enum(['attachment', 'document']), id: fileId })
} as const;

export type MobileFilesOperation = keyof typeof mobileFilesPayloads;
