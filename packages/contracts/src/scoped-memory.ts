import { z } from 'zod';

export const memoryScopeSchema = z.enum(['global', 'team', 'personal', 'agent', 'project']);
export type MemoryScope = z.infer<typeof memoryScopeSchema>;
export const memoryScopeRefSchema = z.object({ kind: memoryScopeSchema, id: z.string().min(1) });
export type MemoryScopeRef = z.infer<typeof memoryScopeRefSchema>;
export const scopedMemoryRecordSchema = z.object({
  id: z.string(),
  scope: memoryScopeRefSchema,
  title: z.string(),
  body: z.string().nullable(),
  revision: z.number().int().positive(),
  enabled: z.boolean(),
  private: z.boolean(),
  deleted: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type ScopedMemoryRecord = z.infer<typeof scopedMemoryRecordSchema>;
export const memoryScopeViewSchema = memoryScopeRefSchema.extend({
  label: z.string(),
  writable: z.boolean()
});
export type MemoryScopeView = z.infer<typeof memoryScopeViewSchema>;
export const saveScopedMemorySchema = z.strictObject({
  commandId: z.string().min(1).max(256),
  id: z.string().min(1).max(256).optional(),
  expectedRevision: z.number().int().nonnegative(),
  scope: memoryScopeRefSchema,
  title: z.string().trim().min(1).max(200),
  body: z.string().max(1_000_000),
  enabled: z.boolean().default(true),
  private: z.boolean().default(false)
});
export type SaveScopedMemory = z.infer<typeof saveScopedMemorySchema>;
export const deleteScopedMemorySchema = z.strictObject({
  commandId: z.string().min(1).max(256),
  id: z.string().min(1).max(256),
  expectedRevision: z.number().int().positive(),
  scope: memoryScopeRefSchema
});
export type DeleteScopedMemory = z.infer<typeof deleteScopedMemorySchema>;

/** Memory content is one Markdown document; lifecycle/version are separate metadata. */
export const memoryTextSchema = z.strictObject({ text: z.string().max(1_000_000) });
export const projectMemoryViewSchema = z.object({
  memory: memoryTextSchema,
  revision: z.number().int().nonnegative(),
  enabled: z.boolean(),
  updatedAt: z.string().nullable()
});
export type ProjectMemoryView = z.infer<typeof projectMemoryViewSchema>;
export const saveProjectMemorySchema = z.strictObject({
  commandId: z.string().min(1).max(256),
  expectedRevision: z.number().int().nonnegative(),
  memory: memoryTextSchema,
  enabled: z.boolean().default(true)
});
export type SaveProjectMemory = z.infer<typeof saveProjectMemorySchema>;
