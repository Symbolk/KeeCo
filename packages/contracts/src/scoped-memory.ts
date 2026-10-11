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
  /** Compatibility with older callers; current-content writes need no revision. */
  expectedRevision: z.number().int().nonnegative().optional(),
  scope: memoryScopeRefSchema,
  title: z.string().trim().min(1).max(200),
  body: z.string().max(1_000_000),
  enabled: z.boolean().default(true),
  private: z.boolean().default(false)
});
export type SaveScopedMemory = z.infer<typeof saveScopedMemorySchema>;
export const deleteScopedMemorySchema = z.strictObject({
  commandId: z.string().min(1).max(256),
  id: z.string().min(1).max(256).optional(),
  expectedRevision: z.number().int().positive().optional(),
  scope: memoryScopeRefSchema
});
export type DeleteScopedMemory = z.infer<typeof deleteScopedMemorySchema>;

/** Memory content is one current Markdown document. */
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
  /** Compatibility with older callers; current-content writes need no revision. */
  expectedRevision: z.number().int().nonnegative().optional(),
  memory: memoryTextSchema,
  enabled: z.boolean().default(true)
});
export type SaveProjectMemory = z.infer<typeof saveProjectMemorySchema>;

/** The same Markdown document contract for all five memory scopes. */
export const memoryDocumentViewSchema = projectMemoryViewSchema.extend({
  private: z.boolean().default(false)
});
export type MemoryDocumentView = z.infer<typeof memoryDocumentViewSchema>;
export const saveMemoryDocumentSchema = saveProjectMemorySchema
  .omit({ expectedRevision: true })
  .extend({
    scope: memoryScopeRefSchema,
    private: z.boolean().optional()
  });
export type SaveMemoryDocument = z.infer<typeof saveMemoryDocumentSchema>;
export const memoryDocumentHistorySchema = z.object({
  revision: z.number().int().positive(),
  memory: memoryTextSchema,
  enabled: z.boolean(),
  updatedAt: z.string(),
  commandId: z.string().nullable(),
  erased: z.boolean()
});
