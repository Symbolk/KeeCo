import { z } from 'zod';
import { COMPANION_DELEGABLE_CAPABILITIES } from './h2h.js';

const entityId = z.uuidv7().regex(/^[0-9a-f-]+$/);
const timeOfDay = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const timeZone = z
  .string()
  .min(1)
  .max(100)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value }).format();
      return true;
    } catch {
      return false;
    }
  });

/** References narrow existing owner grants; they never create access rights. */
export const companionInformationSchema = z.strictObject({
  kind: z.enum(['calendar', 'todo', 'session', 'memory', 'document']),
  resourceId: entityId,
  grantId: entityId.nullable()
});
export type CompanionInformation = z.infer<typeof companionInformationSchema>;

export const companionSettingsSchema = z.strictObject({
  version: z.literal(1),
  enabled: z.boolean(),
  continuous: z.boolean().default(false),
  /** Allows authenticated devices of this same account to migrate explicit goals here. */
  acceptMigratedGoals: z.boolean().default(false),
  delegatedTools: z
    .array(z.enum(COMPANION_DELEGABLE_CAPABILITIES))
    .max(50)
    .refine((values) => new Set(values).size === values.length)
    .default([]),
  model: z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('account-default') }),
    z.strictObject({ mode: z.literal('fixed'), modelId: z.string().trim().min(1).max(256) })
  ]),
  observation: z.strictObject({
    mode: z.enum(['manual', 'changes']),
    /** Backfill cadence only; never a requirement to invoke a model on every tick. */
    pollIntervalSeconds: z.number().int().min(60).max(86400)
  }),
  notifications: z.strictObject({
    /** Account-wide pause; execution and retained results are unaffected. */
    paused: z.boolean().optional(),
    channels: z
      .array(z.enum(['in-app', 'system']))
      .max(2)
      .refine((values) => new Set(values).size === values.length),
    quietHours: z
      .strictObject({
        start: timeOfDay,
        end: timeOfDay,
        timeZone
      })
      .refine((value) => value.start !== value.end)
      .nullable()
  }),
  information: z
    .array(companionInformationSchema)
    .max(100)
    .refine(
      (values) =>
        new Set(values.map((value) => `${value.kind}:${value.resourceId}`)).size === values.length
    ),
  home: z
    .strictObject({
      enabled: z.boolean(),
      skill: z
        .discriminatedUnion('strategy', [
          z.strictObject({ strategy: z.literal('follow-installed'), installationId: entityId }),
          z.strictObject({
            strategy: z.literal('fixed'),
            installationId: entityId,
            version: z
              .string()
              .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/)
              .max(100)
          })
        ])
        .nullable()
    })
    .refine((value) => !value.enabled || value.skill !== null)
});
export type CompanionSettings = z.infer<typeof companionSettingsSchema>;

export const companionSettingsUpdateSchema = z.strictObject({
  expectedRevision: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER - 1),
  settings: companionSettingsSchema
});
export type CompanionSettingsUpdate = z.infer<typeof companionSettingsUpdateSchema>;

export type CompanionSettingsRecord = (
  { accountId: string; ownerId?: never } | { ownerId: string; accountId?: never }
) & {
  revision: number;
  /** Execution policy epoch; notification-only edits do not invalidate running work. */
  executionRevision?: number;
  updatedAt: string | null;
  settings: CompanionSettings;
};

/** Each caller receives a fresh value; first read does not create an entity. */
export function defaultCompanionSettings(): CompanionSettings {
  return {
    version: 1,
    enabled: false,
    continuous: false,
    acceptMigratedGoals: false,
    delegatedTools: [],
    model: { mode: 'account-default' },
    observation: { mode: 'manual', pollIntervalSeconds: 900 },
    notifications: { channels: [], quietHours: null, paused: false },
    information: [],
    home: { enabled: false, skill: null }
  };
}

export interface CompanionSettingsView {
  record: CompanionSettingsRecord;
  cloudGoalHosting?: boolean;
  /** Configured values are not a claim that a worker has started. */
  notificationChannels?: CompanionSettings['notifications']['channels'];
  systemNotificationFailed?: boolean;
  runtime: { state: 'disabled' | 'unavailable' | 'configured'; reason: string | null };
}
