import { z } from 'zod';

const compositionConfigSchema = z
  .record(z.string(), z.json())
  .refine(
    (value) =>
      JSON.stringify(value).length <= 32768 && !JSON.stringify(value).includes('"__jsExpr"'),
    { message: '插件配置必须是有界的普通 JSON 数据。' }
  );

/** Select a registered Cordis plugin or an installed Cordis package. */
export const sessionPluginSelectionSchema = z.union([
  z.strictObject({
    installationId: z.string().min(1),
    // Observed version for new submissions; the server resolves the effective
    // installed version. Existing runs retain their sealed binding.
    controlVersion: z.number().int().positive(),
    versionPolicy: z.enum(['installed-latest', 'pinned']).optional(),
    operations: z.array(z.string().min(1)).max(128).default([])
  }),
  z.strictObject({
    cordis: z.strictObject({ sourceNamespace: z.string().min(1), packageKey: z.string().min(1) }),
    operations: z.array(z.string().min(1)).max(128).default([]),
    /** Session-local configuration, never an installation/global update. */
    config: compositionConfigSchema.optional()
  })
]);
export type SessionPluginSelection = z.infer<typeof sessionPluginSelectionSchema>;

export function sessionPluginSelectionKey(selection: SessionPluginSelection): string {
  return 'cordis' in selection
    ? `cordis:${selection.cordis.sourceNamespace}:${selection.cordis.packageKey}`
    : selection.installationId;
}

/** Public catalog identity only; never an installation handle or execution grant. */
export const sessionPluginProductSchema = z.strictObject({
  sourceNamespace: z.string().min(1),
  packageKey: z.string().min(1),
  name: z.string().optional(),
  summary: z.string().optional(),
  publisher: z.string().optional(),
  icon: z
    .string()
    .max(48 * 1024)
    .optional()
});
export type SessionPluginProduct = z.infer<typeof sessionPluginProductSchema>;

/** Presentation of an explicitly selected plugin. Runtime configuration and
 * executable references never enter the conversation timeline. */
export const sessionPluginHistorySchema = z
  .array(
    z.strictObject({
      name: z.string().min(1),
      version: z.string().min(1),
      product: sessionPluginProductSchema.optional(),
      operations: z.array(z.string().min(1)).max(128)
    })
  )
  .max(32);
export type SessionPluginHistory = z.infer<typeof sessionPluginHistorySchema>;
