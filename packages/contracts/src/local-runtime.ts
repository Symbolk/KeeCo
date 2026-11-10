import { z } from 'zod';

/**
 * Personal-local runtime capability projection (edge-cloud design §9, T01).
 *
 * Browser-safe DTOs only: the client consumes these to render honest
 * availability for every domain of the local host. A capability that is not
 * available carries an actionable reason; the catalog, the UI and the server
 * refuse unsupported capabilities with the SAME state instead of throwing
 * placeholder exceptions or faking success. No paths, secrets or UUIDs here —
 * entity IDs stay server-assigned (`@keeco/ids`).
 */

/** Delivery slices of the personal-local milestone: data first, execution later. */
export const localRuntimeStageSchema = z.enum(['data', 'execution']);
export type LocalRuntimeStage = z.infer<typeof localRuntimeStageSchema>;

/**
 * Domains a local host reports individually. `connectivity` and `maintenance`
 * are reported even while disconnected from every remote: local data use must
 * never be blocked on remote availability (H25).
 */
export const localCapabilityDomainSchema = z.enum([
  'identity',
  'sessions',
  'artifacts',
  'models',
  'secrets',
  'execution',
  'approvals',
  'composition',
  'connectivity',
  'maintenance'
]);
export type LocalCapabilityDomain = z.infer<typeof localCapabilityDomainSchema>;

/**
 * `available`: the domain's persisted path is usable now.
 * `unavailable`: missing dependency, not mounted, or not implemented in this
 *   slice — the reason names what would unlock it.
 * `locked`: present but withheld (e.g. host keychain locked); local data that
 *   does not need decryption stays usable elsewhere.
 * `unsupported`: this host/OS/build declares the domain out of scope; it is
 *   never reported as `unavailable` to over-promise a future fix.
 */
export const localCapabilityStateSchema = z.enum([
  'available',
  'unavailable',
  'locked',
  'unsupported'
]);
export type LocalCapabilityState = z.infer<typeof localCapabilityStateSchema>;

export const localRuntimeCapabilitySchema = z.strictObject({
  domain: localCapabilityDomainSchema,
  state: localCapabilityStateSchema,
  /** Stable reason code for non-available states; human text stays in errors. */
  reason: z.string().min(1).max(200).optional()
});
export type LocalRuntimeCapability = z.infer<typeof localRuntimeCapabilitySchema>;

/**
 * Backup-maintenance facts (S23). Every value is a measured or configured
 * fact, never an inference: `lastRecoveryPointAt` is the mtime of the newest
 * retained snapshot that was produced by a VERIFIED online backup and still
 * has its verification manifest beside it. `null` means no such file exists —
 * the honest "no recovery point", never "just backed up".
 *
 * `diskScope` is a literal because this host only ever writes snapshots next
 * to the live database; an offsite/cloud copy would be a different producer
 * and must not be implied here. The client renders "same disk" verbatim.
 */
export const localMaintenanceStatusSchema = z.strictObject({
  diskScope: z.literal('same-disk'),
  /** Epoch ms of the newest verified snapshot's file time; null = none. */
  lastRecoveryPointAt: z.number().int().nonnegative().nullable(),
  /** Verified snapshots currently retained on disk. */
  recoveryPoints: z.number().int().nonnegative(),
  /** Sweep cadence the running driver uses. */
  intervalMs: z.number().int().positive(),
  /** Epoch ms of the next scheduled pass; null when the driver is stopped. */
  nextSweepAt: z.number().int().nonnegative().nullable(),
  /** Age beyond which the newest snapshot is stale (S23: one day). */
  staleAfterMs: z.number().int().positive(),
  retention: z.strictObject({
    maxSnapshots: z.number().int().positive(),
    maxAgeMs: z.number().int().positive(),
    maxBytes: z.number().int().positive().optional()
  }),
  /** Typed failure of the last pass, cleared by the next good one; never a stack. */
  lastError: z.string().min(1).max(200).nullable()
});
export type LocalMaintenanceStatus = z.infer<typeof localMaintenanceStatusSchema>;

export const localRuntimeStatusSchema = z.strictObject({
  mode: z.literal('personal-local'),
  stage: localRuntimeStageSchema,
  capabilities: z.array(localRuntimeCapabilitySchema),
  /**
   * Present on hosts that own the maintenance sweep (the personal-local
   * entry). A host without the driver omits it and reports the domain
   * `unavailable` with a reason — absence is never read as "no backups yet".
   */
  maintenance: localMaintenanceStatusSchema.optional()
});
export type LocalRuntimeStatus = z.infer<typeof localRuntimeStatusSchema>;

/**
 * Persisted input state for the personal data slice. `saved`/`pending` are
 * durable facts the server owns; `accepted` exists only once execution
 * admission committed a Run (A2). Treating a save as accepted is exactly the
 * fake-success this enum forbids (L10).
 */
export const localInputPersistenceSchema = z.enum(['saved', 'pending', 'accepted']);
export type LocalInputPersistence = z.infer<typeof localInputPersistenceSchema>;

/** Structured refusal returned by data routes when the domain is not open. */
export const localCapabilityRefusalSchema = z.strictObject({
  error: z.strictObject({
    code: z.literal('capability_unavailable'),
    domain: localCapabilityDomainSchema,
    reason: z.string().min(1).max(200)
  })
});
export type LocalCapabilityRefusal = z.infer<typeof localCapabilityRefusalSchema>;
