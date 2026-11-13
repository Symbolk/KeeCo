import { z } from 'zod';
import { appOwnerSchema, appHostTargetSchema } from './app-identity.js';
import {
  appEntityIdSchema,
  appItemSchema,
  appVersionSchema,
  appJsonObjectSchema,
  appJsonSchemaSchema,
  appKeySchema
} from './app-definition.js';

/** Authoritative host records. These are read schemas, not browser create commands. */
export const appInstallationFailureSchema = z.strictObject({
  code: z.enum([
    'component-unavailable',
    'connection-required',
    'authorization-required',
    'package-unavailable',
    'preparation-failed',
    'runtime-lost'
  ]),
  message: z.string().trim().min(1).max(2000)
});
export type AppInstallationFailure = z.infer<typeof appInstallationFailureSchema>;
export const appInstallationSchema = z
  .strictObject({
    id: appEntityIdSchema,
    appId: appEntityIdSchema,
    owner: appOwnerSchema,
    target: appHostTargetSchema,
    requestedVersionId: appEntityIdSchema,
    // A newly requested installation has no effective version until preparation succeeds.
    effective: z
      .strictObject({ versionId: appEntityIdSchema, revisionId: appEntityIdSchema })
      .nullable(),
    configuration: appJsonObjectSchema,
    connectionIds: z.array(appEntityIdSchema).max(64),
    grantIds: z.array(appEntityIdSchema).max(500),
    desiredState: z.enum(['enabled', 'disabled', 'uninstalling', 'uninstalled']),
    observedState: z.enum([
      'pending',
      'ready',
      'failed',
      'disabled',
      'uninstalling',
      'uninstalled'
    ]),
    controlRevision: z.number().int().positive(),
    failure: appInstallationFailureSchema.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime()
  })
  .superRefine((value, context) => {
    for (const field of ['connectionIds', 'grantIds'] as const)
      if (new Set(value[field]).size !== value[field].length)
        context.addIssue({
          code: 'custom',
          path: [field],
          message: 'Expected distinct references'
        });
    if (value.observedState === 'ready' && !value.effective)
      context.addIssue({
        code: 'custom',
        path: ['effective'],
        message: 'Ready requires an effective revision'
      });
    if (
      value.observedState === 'ready' &&
      (value.desiredState !== 'enabled' ||
        value.failure !== null ||
        value.effective?.versionId !== value.requestedVersionId)
    )
      context.addIssue({
        code: 'custom',
        message: 'Ready requires the enabled requested version without failure'
      });
    if (value.observedState === 'failed' && !value.failure)
      context.addIssue({
        code: 'custom',
        path: ['failure'],
        message: 'Failed installations require an actionable failure'
      });
  });
export type AppInstallation = z.infer<typeof appInstallationSchema>;

/** Installed product details resolve the requested release, independent of publication. */
export const appInstallationDetailSchema = z
  .strictObject({
    app: appItemSchema,
    version: appVersionSchema,
    installation: appInstallationSchema
  })
  .superRefine(({ app, version, installation }, context) => {
    if (
      installation.appId !== app.id ||
      version.appId !== app.id ||
      installation.requestedVersionId !== version.id ||
      version.definition.key !== app.key ||
      version.definition.kind !== app.kind
    )
      context.addIssue({
        code: 'custom',
        message: 'Installation detail must reference its requested version'
      });
  });
export type AppInstallationDetail = z.infer<typeof appInstallationDetailSchema>;

/** User input; host identity and ownership are always supplied separately. */
export const appInstallRequestSchema = z.strictObject({
  requestKey: appKeySchema,
  appId: appEntityIdSchema,
  versionId: appEntityIdSchema,
  configuration: appJsonObjectSchema
});
export type AppInstallRequest = z.infer<typeof appInstallRequestSchema>;
export const appInstallationControlSchema = z.strictObject({
  expectedRevision: z.number().int().positive(),
  action: z.enum(['enable', 'disable', 'uninstall'])
});
export type AppInstallationControl = z.infer<typeof appInstallationControlSchema>;

/** An application-scoped binding to an existing connection authority, not a credential store. */
export const appConnectionSchema = z.strictObject({
  id: appEntityIdSchema,
  installationId: appEntityIdSchema,
  key: appKeySchema,
  adapter: appKeySchema,
  authority: z.strictObject({
    service: appKeySchema,
    // Existing provider identities stay opaque; new App IDs are still UUID v7.
    reference: z.string().min(1).max(512),
    revision: z.string().min(1).max(512)
  }),
  configuration: appJsonObjectSchema,
  state: z.enum(['disconnected', 'connecting', 'connected', 'expired', 'failed', 'revoked']),
  revision: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime()
});
export type AppConnection = z.infer<typeof appConnectionSchema>;

/** Requests bind an existing authority-owned connection. No status, owner or credentials. */
export const appConnectionBindingSchema = z.strictObject({
  expectedRevision: z.number().int().positive(),
  key: appKeySchema,
  authority: z.strictObject({
    service: appKeySchema,
    reference: z.string().min(1).max(512)
  }),
  configuration: appJsonObjectSchema
});
export type AppConnectionBinding = z.infer<typeof appConnectionBindingSchema>;

/** Projection/reference to existing authorization. Never sufficient proof to execute. */
export const appGrantSchema = z.strictObject({
  id: appEntityIdSchema,
  installationId: appEntityIdSchema,
  permissionKey: appKeySchema,
  authorizationReference: z.string().min(1).max(512),
  resourceScope: z.strictObject({
    type: appKeySchema,
    resourceIds: z.array(z.string().min(1).max(512)).max(500)
  }),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable()
});
export type AppGrant = z.infer<typeof appGrantSchema>;

/** Non-secret, agent-facing metadata. Execution bindings remain host-side. */
export const resolvedAppCapabilitySchema = z.strictObject({
  id: appEntityIdSchema,
  appId: appEntityIdSchema,
  versionId: appEntityIdSchema,
  installationId: appEntityIdSchema,
  installationRevisionId: appEntityIdSchema,
  controlRevision: z.number().int().positive(),
  key: appKeySchema,
  kind: z.enum(['action', 'resource', 'instruction']),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(8000),
  inputSchema: appJsonSchemaSchema.optional(),
  outputSchema: appJsonSchemaSchema.optional(),
  availability: z.discriminatedUnion('state', [
    z.strictObject({ state: z.literal('available') }),
    z.strictObject({
      state: z.enum(['authorization-required', 'connection-required', 'unavailable']),
      reason: z.string().trim().min(1).max(2000)
    })
  ])
});
export type ResolvedAppCapability = z.infer<typeof resolvedAppCapabilitySchema>;

export const appCapabilityBindingSchema = z.strictObject({
  capabilityId: appEntityIdSchema,
  installationId: appEntityIdSchema,
  installationRevisionId: appEntityIdSchema,
  componentKey: appKeySchema,
  exportName: z.string().min(1).max(512)
});
export type AppCapabilityBinding = z.infer<typeof appCapabilityBindingSchema>;

/** Host-generated immutable realization; it describes exports, never grants authority. */
export const appPreparedRevisionSchema = z
  .strictObject({
    id: appEntityIdSchema,
    installationId: appEntityIdSchema,
    versionId: appEntityIdSchema,
    controlRevision: z.number().int().positive(),
    capabilities: z.array(resolvedAppCapabilitySchema).max(1000),
    bindings: z.array(appCapabilityBindingSchema).max(1000),
    createdAt: z.iso.datetime()
  })
  .superRefine((revision, context) => {
    const ids = new Set(revision.capabilities.map((entry) => entry.id));
    const keys = new Set(revision.capabilities.map((entry) => entry.key));
    if (
      ids.size !== revision.capabilities.length ||
      keys.size !== revision.capabilities.length ||
      new Set(revision.bindings.map((entry) => entry.capabilityId)).size !== ids.size ||
      revision.bindings.length !== ids.size
    )
      context.addIssue({
        code: 'custom',
        message: 'Expected unique capabilities with one binding each'
      });
    for (const capability of revision.capabilities)
      if (
        capability.installationId !== revision.installationId ||
        capability.installationRevisionId !== revision.id ||
        capability.versionId !== revision.versionId ||
        capability.controlRevision !== revision.controlRevision
      )
        context.addIssue({
          code: 'custom',
          message: 'Capability must belong to this installation revision'
        });
    for (const binding of revision.bindings)
      if (
        !ids.has(binding.capabilityId) ||
        binding.installationId !== revision.installationId ||
        binding.installationRevisionId !== revision.id
      )
        context.addIssue({
          code: 'custom',
          message: 'Binding must resolve a capability in this revision'
        });
  });
export type AppPreparedRevision = z.infer<typeof appPreparedRevisionSchema>;

/** Trusted host facts for protocol adapters; never accepted from tool arguments. */
export const appInvocationReferenceSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('preparation'),
    installationId: appEntityIdSchema,
    versionId: appEntityIdSchema,
    componentKey: appKeySchema,
    controlRevision: z.number().int().positive(),
    leaseId: appEntityIdSchema,
    runtimeId: appEntityIdSchema
  }),
  z.strictObject({
    kind: z.literal('invocation'),
    installationId: appEntityIdSchema,
    versionId: appEntityIdSchema,
    componentKey: appKeySchema,
    controlRevision: z.number().int().positive(),
    revisionId: appEntityIdSchema,
    capabilityId: appEntityIdSchema
  })
]);
export type AppInvocationReference = z.infer<typeof appInvocationReferenceSchema>;

/** Explicit session selection. The host resolves all execution facts from this
 * installed revision; neither an app key nor a future version grants tools. */
export const appSessionSelectionSchema = z.strictObject({
  installationId: appEntityIdSchema,
  revisionId: appEntityIdSchema,
  capabilityIds: z
    .array(appEntityIdSchema)
    .min(1)
    .max(128)
    .refine((ids) => new Set(ids).size === ids.length, 'Duplicate capability selection')
});
export type AppSessionSelection = z.infer<typeof appSessionSelectionSchema>;

/** Trusted, immutable presentation captured from the selected version. These
 * fields describe a past selection; they never authorize another invocation. */
export const appCapabilityDisplaySchema = z.strictObject({
  appId: appEntityIdSchema,
  name: z.string().min(1).max(160),
  version: z.string().min(1).max(120),
  capabilityTitle: z.string().min(1).max(160)
});
export type AppCapabilityDisplay = z.infer<typeof appCapabilityDisplaySchema>;

export const appSessionSnapshotSchema = z.strictObject({
  appId: appEntityIdSchema,
  installationId: appEntityIdSchema,
  versionId: appEntityIdSchema,
  revisionId: appEntityIdSchema,
  name: z.string().min(1).max(160),
  version: z.string().min(1).max(120),
  capabilities: z
    .array(
      z.strictObject({
        id: appEntityIdSchema,
        title: z.string().min(1).max(160)
      })
    )
    .min(1)
    .max(128)
});
export const appSessionSnapshotsSchema = z.array(appSessionSnapshotSchema).max(32);
export type AppSessionSnapshot = z.infer<typeof appSessionSnapshotSchema>;
export type AppInvocationCapabilityReference = Extract<
  AppInvocationReference,
  { kind: 'invocation' }
>;
