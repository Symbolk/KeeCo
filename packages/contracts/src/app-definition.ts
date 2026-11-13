import { z } from 'zod';
import { appEntityIdSchema, appKindSchema, appOwnerSchema } from './app-identity.js';
export {
  appEntityIdSchema,
  appKindSchema,
  appOwnerSchema,
  appHostTargetSchema
} from './app-identity.js';
export type { AppKind, AppOwner, AppHostTarget } from './app-identity.js';
import { isPlainTransportJsonValue } from './plain-transport-json.js';

export const APP_INSTRUCTION_MAX_BYTES = 64 * 1024;

/** Product declarations are inert data. Parsing never installs code or grants access. */
export const appKeySchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
export const appPackagePathSchema = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (value) =>
      !/[\\:%]/.test(value) &&
      [...value].every(
        (character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127
      ) &&
      value.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
    'Expected a relative package path without traversal or encoded separators'
  );
const description = z.string().trim().min(1).max(8000);
const httpsUrl = z
  .url()
  .max(2048)
  .refine((value) => {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  }, 'Expected HTTPS without embedded credentials');
/** Bounded plain JSON shared by schema documents and non-secret installation configuration. */
export const appJsonObjectSchema = z
  .unknown()
  .refine(
    (value) =>
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      isPlainTransportJsonValue(value, 0, { nodes: 16384, maxDepth: 32, bytes: 256 * 1024 }),
    'Expected a bounded plain JSON schema document'
  )
  .pipe(z.record(z.string(), z.json()));
/** Consumers must not fetch remote schema references implicitly. */
export const appJsonSchemaSchema = appJsonObjectSchema;
export const appMetaSchema = z.strictObject({
  name: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(2000),
  description: description.optional(),
  icon: z
    .discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('package'), path: appPackagePathSchema }),
      z.strictObject({ kind: z.literal('https'), url: httpsUrl })
    ])
    .optional(),
  tags: z.array(z.string().trim().min(1).max(80)).max(32),
  categories: z.array(appKeySchema).max(32),
  // Publisher-supplied presentation, not verified ownership or identity.
  publisher: z.strictObject({
    name: z.string().trim().min(1).max(160),
    homepage: httpsUrl.optional()
  }),
  documentation: httpsUrl.optional(),
  license: z.string().trim().min(1).max(160).optional()
});
export type AppMeta = z.infer<typeof appMetaSchema>;

export const appComponentSchema = z.discriminatedUnion('driver', [
  z.strictObject({ key: appKeySchema, driver: z.literal('mcp'), connection: appKeySchema }),
  z.strictObject({ key: appKeySchema, driver: z.literal('skill'), entry: appPackagePathSchema }),
  z.strictObject({ key: appKeySchema, driver: z.literal('plugin'), entry: appPackagePathSchema }),
  z.strictObject({
    key: appKeySchema,
    driver: z.literal('agent-adapter'),
    adapter: appKeySchema,
    connection: appKeySchema
  }),
  z.strictObject({ key: appKeySchema, driver: z.literal('host'), service: appKeySchema })
]);
export type AppComponent = z.infer<typeof appComponentSchema>;

export const appPermissionDeclarationSchema = z.strictObject({
  key: appKeySchema,
  operation: appKeySchema,
  resourceType: appKeySchema,
  required: z.boolean(),
  reason: description
});
export type AppPermissionDeclaration = z.infer<typeof appPermissionDeclarationSchema>;
const implementation = z.strictObject({
  component: appKeySchema,
  export: z.string().min(1).max(512)
});
const capability = {
  key: appKeySchema,
  title: z.string().trim().min(1).max(160),
  description,
  implementation,
  permissionKeys: z.array(appKeySchema).max(100)
};
export const appCapabilitySchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...capability, kind: z.literal('action') }),
  z.strictObject({ ...capability, kind: z.literal('resource') }),
  z.strictObject({ ...capability, kind: z.literal('instruction') }),
  z.strictObject({
    key: appKeySchema,
    kind: z.literal('discovery'),
    component: appKeySchema,
    exports: z.discriminatedUnion('mode', [
      z.strictObject({
        mode: z.literal('allowlist'),
        names: z.array(z.string().min(1).max(512)).min(1).max(200)
      }),
      z.strictObject({ mode: z.literal('discover') })
    ])
  })
]);
export type AppCapability = z.infer<typeof appCapabilitySchema>;
const entrypoint = { key: appKeySchema, title: z.string().trim().min(1).max(160) };
export const appEntrypointSchema = z.discriminatedUnion('action', [
  z.strictObject({ ...entrypoint, action: z.literal('open'), view: implementation }),
  z.strictObject({
    ...entrypoint,
    action: z.literal('use-in-session'),
    capabilityKeys: z.array(appKeySchema).min(1).max(200)
  }),
  z.strictObject({ ...entrypoint, action: z.literal('run'), capabilityKey: appKeySchema }),
  z.strictObject({
    ...entrypoint,
    action: z.literal('configure'),
    target: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('application') }),
      z.strictObject({ kind: z.literal('connection'), key: appKeySchema })
    ])
  })
]);
export type AppEntrypoint = z.infer<typeof appEntrypointSchema>;
export const appRequirementsSchema = z.strictObject({
  hosts: z
    .array(z.enum(['desktop', 'web', 'mobile']))
    .min(1)
    .max(3),
  connections: z
    .array(
      z.strictObject({
        key: appKeySchema,
        adapter: appKeySchema,
        required: z.boolean(),
        configurationSchema: appJsonSchemaSchema
      })
    )
    .max(64),
  configurationSchema: appJsonSchemaSchema
});
export type AppRequirements = z.infer<typeof appRequirementsSchema>;
export const appDependencySchema = z.strictObject({
  appId: appEntityIdSchema,
  versionId: appEntityIdSchema
});
export type AppDependency = z.infer<typeof appDependencySchema>;

export const appDefinitionSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    key: appKeySchema,
    version: z.string().trim().min(1).max(120),
    kind: appKindSchema,
    /** Original package provenance, never identity, ownership or execution authority. */
    origin: z
      .strictObject({
        format: z.literal('agent-plugins'),
        specVersion: z.literal('1.0.0'),
        manifest: appPackagePathSchema
      })
      .optional(),
    meta: appMetaSchema,
    components: z.array(appComponentSchema).min(1).max(64),
    capabilities: z.array(appCapabilitySchema).max(200),
    entrypoints: z.array(appEntrypointSchema).min(1).max(64),
    requirements: appRequirementsSchema,
    permissions: z.array(appPermissionDeclarationSchema).max(500),
    dependencies: z.array(appDependencySchema).max(64)
  })
  .superRefine((app, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    const distinct = (values: string[], path: (string | number)[]) => {
      const seen = new Set<string>();
      values.forEach((value, index) => {
        if (seen.has(value)) issue([...path, index], 'Expected distinct keys');
        seen.add(value);
      });
    };
    for (const field of ['components', 'capabilities', 'entrypoints', 'permissions'] as const)
      distinct(
        app[field].map((entry) => entry.key),
        [field]
      );
    distinct(
      app.requirements.connections.map((entry) => entry.key),
      ['requirements', 'connections']
    );
    distinct(app.requirements.hosts, ['requirements', 'hosts']);
    distinct(app.meta.tags, ['meta', 'tags']);
    distinct(app.meta.categories, ['meta', 'categories']);
    distinct(
      app.dependencies.map((entry) => entry.appId),
      ['dependencies']
    );
    const components = new Map(app.components.map((entry) => [entry.key, entry]));
    const capabilities = new Map(app.capabilities.map((entry) => [entry.key, entry]));
    const connections = new Map(app.requirements.connections.map((entry) => [entry.key, entry]));
    const permissions = new Set(app.permissions.map((entry) => entry.key));
    app.components.forEach((entry, index) => {
      if (entry.driver !== 'mcp' && entry.driver !== 'agent-adapter') return;
      const connection = connections.get(entry.connection);
      if (!connection || connection.adapter !== (entry.driver === 'mcp' ? 'mcp' : entry.adapter))
        issue(['components', index, 'connection'], 'Expected a connection for this driver adapter');
    });
    app.capabilities.forEach((entry, index) => {
      const component =
        entry.kind === 'discovery' ? entry.component : entry.implementation.component;
      if (!components.has(component)) issue(['capabilities', index], 'Unknown component');
      if (entry.kind === 'discovery') {
        if (entry.exports.mode === 'allowlist')
          distinct(entry.exports.names, ['capabilities', index, 'exports', 'names']);
        return;
      }
      distinct(entry.permissionKeys, ['capabilities', index, 'permissionKeys']);
      entry.permissionKeys.forEach((key) => {
        if (!permissions.has(key))
          issue(['capabilities', index, 'permissionKeys'], 'Unknown permission');
      });
    });
    app.entrypoints.forEach((entry, index) => {
      const path = ['entrypoints', index];
      if (entry.action === 'open') {
        const component = components.get(entry.view.component);
        if (!component || !['host', 'plugin'].includes(component.driver))
          issue(path, 'Views require a host or plugin component');
      } else if (entry.action === 'run') {
        if (capabilities.get(entry.capabilityKey)?.kind !== 'action')
          issue(path, 'Run requires a declared action, not a discovery selector');
      } else if (entry.action === 'use-in-session') {
        distinct(entry.capabilityKeys, [...path, 'capabilityKeys']);
        for (const key of entry.capabilityKeys)
          if (!capabilities.has(key)) issue(path, 'Unknown session capability');
      } else if (entry.target.kind === 'connection' && !connections.has(entry.target.key)) {
        issue(path, 'Unknown connection');
      }
    });
  });
export type AppDefinition = z.infer<typeof appDefinitionSchema>;

/** Transport envelope. The only manifest inside an application package is app.yaml. */
export const appPackageUploadSchema = z.strictObject({
  files: z
    .array(
      z.strictObject({
        path: appPackagePathSchema,
        base64: z.string().max(Math.ceil((64 * 1024 * 1024) / 3) * 4)
      })
    )
    .min(1)
    .max(4096)
});
export type AppPackageUpload = z.infer<typeof appPackageUploadSchema>;

/** Platform records, never publisher-controlled ownership or authorization claims. */
export const appItemInputSchema = z.strictObject({
  key: appKeySchema,
  kind: appKindSchema,
  meta: appMetaSchema,
  visibility: z.enum(['public', 'owner'])
});
export type AppItemInput = z.infer<typeof appItemInputSchema>;
export const appItemSchema = appItemInputSchema.extend({
  id: appEntityIdSchema,
  owner: appOwnerSchema,
  publication: z.strictObject({
    versionId: appEntityIdSchema.nullable(),
    revision: z.number().int().nonnegative()
  }),
  createdAt: z.iso.datetime()
});
export type AppItem = z.infer<typeof appItemSchema>;
export const appVersionInputSchema = z.strictObject({
  artifactDigest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  appYaml: z
    .string()
    .min(1)
    .max(1024 * 1024),
  definition: appDefinitionSchema
});
export type AppVersionInput = z.infer<typeof appVersionInputSchema>;
export const appVersionSchema = appVersionInputSchema.extend({
  id: appEntityIdSchema,
  appId: appEntityIdSchema,
  createdAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable()
});
export type AppVersion = z.infer<typeof appVersionSchema>;

export const appDetailSchema = z
  .strictObject({ app: appItemSchema, version: appVersionSchema })
  .superRefine(({ app, version }, context) => {
    if (
      version.appId !== app.id ||
      app.publication.versionId !== version.id ||
      app.key !== version.definition.key ||
      app.kind !== version.definition.kind
    )
      context.addIssue({
        code: 'custom',
        message: 'Application detail must reference its published version'
      });
  });
export type AppDetail = z.infer<typeof appDetailSchema>;

/** Author-owned releases include drafts; publication remains an explicit separate action. */
export const appContributionSchema = z
  .strictObject({
    app: appItemSchema,
    versions: z.array(appVersionSchema)
  })
  .superRefine(({ app, versions }, context) => {
    if (
      versions.some(
        (version) =>
          version.appId !== app.id ||
          version.definition.key !== app.key ||
          version.definition.kind !== app.kind
      )
    )
      context.addIssue({
        code: 'custom',
        message: 'Contribution versions must belong to the application'
      });
  });
export type AppContribution = z.infer<typeof appContributionSchema>;

/** Runtime modules are separately admitted infrastructure, never an App component driver. */
export const runtimeModuleDefinitionSchema = z.strictObject({
  schemaVersion: z.literal(1),
  key: appKeySchema,
  version: z.string().trim().min(1).max(120),
  extensionPoint: z.enum([
    'harness',
    'agent-loop',
    'context-policy',
    'tool-dispatch',
    'execution-policy'
  ]),
  entry: appPackagePathSchema,
  compatibility: z.strictObject({ hostApi: z.string().trim().min(1).max(120) })
});
export type RuntimeModuleDefinition = z.infer<typeof runtimeModuleDefinitionSchema>;

export const appNativeImportRequestSchema = z.strictObject({
  key: appKeySchema,
  version: appDefinitionSchema.shape.version,
  package: appPackageUploadSchema
});
export const appNativeImportResultSchema = z.strictObject({
  package: appPackageUploadSchema,
  originalVersion: z.string().nullable(),
  diagnostics: z.array(
    z.strictObject({
      layer: z.enum(['format', 'component', 'admission', 'resource']),
      code: z.string(),
      path: z.string(),
      message: z.string()
    })
  )
});
