import { z } from 'zod';
export const personalContactFields = z.strictObject({
  name: z.string().trim().min(1).max(200),
  email: z.union([z.literal(''), z.email().max(320)]).default(''),
  phone: z.string().trim().max(100).default(''),
  notes: z.string().max(10000).default('')
});
export const personalContactCreateSchema = personalContactFields.extend({
  commandKey: z.string().min(1).max(300)
});
export const personalContactUpdateSchema = personalContactFields.extend({
  expectedRevision: z.number().int().positive()
});
export const personalContactRemoveSchema = z.strictObject({
  expectedRevision: z.number().int().positive()
});
export const personalContactListSchema = z.strictObject({
  query: z.string().trim().max(1000).default(''),
  cursor: z
    .uuid({ version: 'v7' })
    .refine((v) => v === v.toLowerCase())
    .optional()
});
