import { z } from 'zod';
import { semanticActionKindSchema } from './actions.js';
import { externalTokenSchema, providerAliasSchema, providerVersionSchema } from './identity.js';
import { protocolVersionSchema } from './version.js';

/**
 * Capability discovery and routing — plugin-system design §3.3 (WP02).
 *
 * Effective capability = provider static support ∩ runtime probe ∩ current
 * OS permission ∩ current resource grant ∩ model input capability. Client
 * presentation is negotiated separately and can never widen the grant set:
 * a phone without a mouse is a presentation fact, not a reason to believe a
 * remote target cannot click.
 */

export const surfaceKindSchema = z.enum(['web', 'document', 'native-window', 'mobile-screen']);
export type SurfaceKind = z.infer<typeof surfaceKindSchema>;

export const observationModeSchema = z.enum(['dom', 'ax', 'image']);
export type ObservationMode = z.infer<typeof observationModeSchema>;

export const executionModeSchema = z.enum(['foreground', 'background']);
export type ExecutionMode = z.infer<typeof executionModeSchema>;

export const viewTransportSchema = z.enum([
  'cdp-screencast',
  'native-frame',
  'remote-desktop',
  'none'
]);
export type ViewTransport = z.infer<typeof viewTransportSchema>;

export const inputModalitySchema = z.enum(['mouse', 'keyboard', 'touch', 'voice']);
export type InputModality = z.infer<typeof inputModalitySchema>;

export const hostPermissionSchema = z.enum([
  'accessibility',
  'screen_capture',
  'input_monitoring',
  'notifications',
  'filesystem_scoped',
  'other'
]);
export type HostPermission = z.infer<typeof hostPermissionSchema>;

export const permissionStateSchema = z.enum([
  'granted',
  'denied',
  'prompt',
  'not_applicable',
  'unknown'
]);
export type PermissionState = z.infer<typeof permissionStateSchema>;

/** Static manifest + runtime probe result for one provider on one node. */
export const providerCapabilitiesSchema = z.strictObject({
  protocolVersion: protocolVersionSchema,
  providerId: providerAliasSchema,
  providerVersion: providerVersionSchema,
  surfaceKinds: z.array(surfaceKindSchema).min(1).max(4),
  observationModes: z.array(observationModeSchema).max(3),
  /** Actions this provider can execute — capability lists never imply grants. */
  actions: z.array(semanticActionKindSchema).max(7),
  executionModes: z.array(executionModeSchema).max(2),
  /**
   * Per-application background action declarations. Never a single
   * platform-wide boolean: background input depends on the concrete app.
   */
  backgroundActions: z
    .array(
      z.strictObject({
        appRef: externalTokenSchema,
        actions: z.array(semanticActionKindSchema).min(1).max(7)
      })
    )
    .max(64),
  viewTransports: z.array(viewTransportSchema).max(4),
  fileTransfer: z.strictObject({ download: z.boolean(), upload: z.boolean() }),
  inputModalities: z.array(inputModalitySchema).max(4),
  platform: z.strictObject({
    os: z.enum(['macos', 'windows', 'linux', 'android', 'ios', 'other']),
    arch: z.enum(['x64', 'arm64', 'other'])
  }),
  permissionStates: z
    .array(z.strictObject({ permission: hostPermissionSchema, state: permissionStateSchema }))
    .max(16),
  available: z.boolean(),
  /** Machine-readable absence reason when `available` is false. */
  availabilityReason: z.string().max(500).optional()
});
export type ProviderCapabilities = z.infer<typeof providerCapabilitiesSchema>;

/**
 * The grant-derived selection the authority feeds into routing. Built from
 * user delegation, AgentGrant/Run scope, install state, resource grants,
 * node capabilities, enterprise policy and budget — never from `clientKind`
 * or anything a model self-reports.
 */
export const capabilitySelectionSchema = z.strictObject({
  allowedActions: z.array(semanticActionKindSchema).max(7).optional(),
  allowedObservationModes: z.array(observationModeSchema).max(3).optional(),
  allowedSurfaceKinds: z.array(surfaceKindSchema).max(4).optional()
});
export type CapabilitySelection = z.infer<typeof capabilitySelectionSchema>;

export const effectiveCapabilitiesSchema = z.strictObject({
  providerId: providerAliasSchema,
  actions: z.array(semanticActionKindSchema).max(7),
  observationModes: z.array(observationModeSchema).max(3),
  surfaceKinds: z.array(surfaceKindSchema).max(4),
  /** The concrete blockers for anything excluded above. */
  exclusions: z
    .array(
      z.strictObject({
        capability: z.string().max(64),
        reason: z.enum([
          'provider_unsupported',
          'permission_missing',
          'grant_missing',
          'model_capability_missing',
          'node_offline'
        ])
      })
    )
    .max(32)
});
export type EffectiveCapabilities = z.infer<typeof effectiveCapabilitiesSchema>;

/**
 * Pure intersection used by routing (§3.3). Deliberately takes no client
 * information: client form cannot widen or narrow authority. Presentation
 * negotiation lives in `protocol.ts` and consumes this result read-only.
 */
export function effectiveCapabilities(
  provider: ProviderCapabilities,
  selection: CapabilitySelection
): EffectiveCapabilities {
  const actions = provider.actions.filter(
    (action) => !selection.allowedActions || selection.allowedActions.includes(action)
  );
  const observationModes = provider.observationModes.filter(
    (mode) => !selection.allowedObservationModes || selection.allowedObservationModes.includes(mode)
  );
  const surfaceKinds = provider.surfaceKinds.filter(
    (kind) => !selection.allowedSurfaceKinds || selection.allowedSurfaceKinds.includes(kind)
  );
  const exclusions: EffectiveCapabilities['exclusions'] = [];
  if (!provider.available)
    exclusions.push({
      capability: '*',
      reason: provider.permissionStates.some(
        ({ state }) => state === 'denied' || state === 'prompt'
      )
        ? 'permission_missing'
        : 'provider_unsupported'
    });
  for (const action of provider.actions)
    if (!actions.includes(action)) exclusions.push({ capability: action, reason: 'grant_missing' });
  for (const mode of provider.observationModes)
    if (!observationModes.includes(mode))
      exclusions.push({ capability: mode, reason: 'grant_missing' });
  return {
    providerId: provider.providerId,
    actions: provider.available ? actions : [],
    observationModes: provider.available ? observationModes : [],
    surfaceKinds: provider.available ? surfaceKinds : [],
    exclusions
  };
}
