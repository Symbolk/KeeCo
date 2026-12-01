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

/** How a plugin stands in one run of a session, following the states of its Cordis fibers. */
export const sessionPluginLifecycleStateSchema = z.enum([
  /** A declared dependency is not available yet. */
  'pending',
  /** Dependencies are met and the plugin is starting. */
  'mounting',
  /** Registered and providing; it stays so until it is released. */
  'mounted',
  /** Its registrations are being released. */
  'releasing',
  /** Cleanup is confirmed: it no longer affects the session nor holds resources. */
  'released',
  /** It did not start, or its cleanup could not be confirmed. */
  'failed'
]);
export type SessionPluginLifecycleState = z.infer<typeof sessionPluginLifecycleStateSchema>;

/** Public facts about one plugin installation in one run. The names a plugin gives its
 * services and the first line of a failure are the only text; configuration, credentials
 * and executable references never enter it. */
export const sessionPluginLifecycleSchema = z.strictObject({
  /** Increases within one run and installation. A lower or equal revision is a replay. */
  revision: z.number().int().positive(),
  state: sessionPluginLifecycleStateSchema,
  at: z.iso.datetime(),
  /** Why it left the session; absent while only the runtime knows the cause. */
  reason: z.enum(['run_end', 'disabled', 'dependency_lost', 'host_restart', 'error']).optional(),
  /** For a failed state: whether the plugin did not start or its cleanup is unconfirmed. */
  phase: z.enum(['mount', 'release']).optional(),
  error: z.string().max(300).optional(),
  pluginId: z.string().min(1),
  installationId: z.string().min(1),
  controlVersion: z.number().int().positive(),
  packageVersion: z.string().optional(),
  catalogKind: z.literal('mcp').optional(),
  /** The plugin's public identity, as the run bound it: its icon and publisher. */
  product: sessionPluginProductSchema.optional(),
  /** Services the plugin declared, each whether it was available at this checkpoint. */
  dependencies: z
    .array(z.strictObject({ name: z.string().min(1), satisfied: z.boolean() }))
    .max(32),
  /** What the plugin registered while mounted. */
  effects: z.strictObject({
    provided: z.array(z.string().max(200)).max(32),
    capabilities: z.number().int().nonnegative()
  })
});
export type SessionPluginLifecycle = z.infer<typeof sessionPluginLifecycleSchema>;

export const sessionPluginCheckpointSchema = sessionPluginLifecycleSchema.pick({
  revision: true,
  state: true,
  at: true,
  phase: true,
  reason: true
});
export type SessionPluginCheckpoint = z.infer<typeof sessionPluginCheckpointSchema>;
export const sessionPluginCheckpointLimit = 16;
export const sessionPluginCheckpointsSchema = z
  .array(sessionPluginCheckpointSchema)
  .max(sessionPluginCheckpointLimit);

export function sessionPluginCheckpoint(
  lifecycle: SessionPluginLifecycle
): SessionPluginCheckpoint {
  const { revision, state, at, phase, reason } = lifecycle;
  return { revision, state, at, ...(phase ? { phase } : {}), ...(reason ? { reason } : {}) };
}

/** Only trusted producers append this event through the existing Session store. */
export const SESSION_PLUGIN_LIFECYCLE_EVENT = 'plugin.lifecycle';

/** One row per plugin installation in one run: its adoption fact and its lifecycle share it. */
export function sessionPluginItemId(
  runId: string,
  installationId: string,
  controlVersion: number
): string {
  return `plugin:${runId}:${installationId}:${controlVersion}:bound`;
}
