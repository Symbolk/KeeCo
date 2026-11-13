import {
  appConnectionSchema,
  appDefinitionSchema,
  appNativeImportRequestSchema,
  appNativeImportResultSchema,
  appConnectionBindingSchema,
  applicationMcpApprovalViewSchema,
  applicationMcpConfigurationSchema,
  applicationMcpInspectionSchema,
  applicationMcpOptionsSchema,
  type ApplicationMcpConfiguration,
  type AppConnectionBinding,
  appDetailSchema,
  appItemSchema,
  appVersionSchema,
  appJsonObjectSchema,
  appInstallationSchema,
  appInstallationDetailSchema,
  appContributionSchema,
  resolvedAppCapabilitySchema,
  appInstallRequestSchema,
  appInstallationControlSchema,
  appSessionSelectionSchema,
  type AppSessionSelection,
  appPackageUploadSchema,
  type AppInstallRequest,
  type AppInstallationControl,
  type AppPackageUpload
} from '@keeco/contracts';
import { z } from 'zod';
import { apiCommand, apiGet, type RequestOptions } from './client';

const root = '/api/v1/applications';
const id = encodeURIComponent;
const read = (path: string, signal?: AbortSignal, query?: RequestOptions['query']) =>
  apiGet<unknown>(root + path, { signal, query, inheritTenantScope: false });
const command = (path: string, body: unknown) =>
  apiCommand<unknown>(root + path, body, { inheritTenantScope: false });
const createdSchema = z
  .strictObject({ app: appItemSchema, version: appVersionSchema })
  .refine(
    ({ app, version }) =>
      version.appId === app.id &&
      version.definition.key === app.key &&
      version.definition.kind === app.kind
  );

/** Sole application UI client: no retired manifest, catalog projection or fallback endpoint. */
export const applicationsApi = {
  importSkill: async (input: { package: AppPackageUpload; version: string }) =>
    appPackageUploadSchema.parse(await command('/imports/skill', input)),
  createMcp: async (name: string) =>
    appPackageUploadSchema.parse(await command('/imports/mcp', { name })),
  importAgentPlugin: async (input: z.infer<typeof appNativeImportRequestSchema>) =>
    appNativeImportResultSchema.parse(
      await command('/imports/agent-plugins', appNativeImportRequestSchema.parse(input))
    ),
  browse: async (signal?: AbortSignal) =>
    appDetailSchema
      .array()
      .parse(await apiGet<unknown>(root, { signal, inheritTenantScope: false })),
  detail: async (appId: string, signal?: AbortSignal) =>
    appDetailSchema.parse(await read(`/${id(appId)}`, signal)),
  installations: async (signal?: AbortSignal) =>
    appInstallationSchema.array().parse(await read('/installations', signal)),
  installationDetail: async (installationId: string, signal?: AbortSignal) =>
    appInstallationDetailSchema.parse(
      await read(`/installations/${id(installationId)}/detail`, signal)
    ),
  capabilities: async (
    installationId: string,
    signal?: AbortSignal,
    usage: 'all' | 'session' = 'all'
  ) =>
    resolvedAppCapabilitySchema
      .array()
      .parse(
        await read(
          `/installations/${id(installationId)}/capabilities`,
          signal,
          usage === 'session' ? { usage } : undefined
        )
      ),
  refreshSessionSelection: async (selection: AppSessionSelection, signal?: AbortSignal) =>
    appSessionSelectionSchema.parse(
      await apiCommand<unknown>(
        root + '/session-selections/refresh',
        appSessionSelectionSchema.parse(selection),
        {
          signal,
          inheritTenantScope: false
        }
      )
    ),
  install: async (input: AppInstallRequest) =>
    appInstallationSchema.parse(
      await command('/installations', appInstallRequestSchema.parse(input))
    ),
  inspectPackage: async (input: AppPackageUpload) =>
    appDefinitionSchema.parse(
      await command('/packages/inspect', appPackageUploadSchema.parse(input))
    ),
  installPackage: async (input: {
    package: AppPackageUpload;
    requestKey: string;
    configuration: AppInstallRequest['configuration'];
  }) => appInstallationDetailSchema.parse(await command('/installations/package', input)),
  control: async (installationId: string, input: AppInstallationControl) =>
    appInstallationSchema.parse(
      await command(
        `/installations/${id(installationId)}/control`,
        appInstallationControlSchema.parse(input)
      )
    ),
  permissionCapabilities: async (installationId: string, signal?: AbortSignal) =>
    resolvedAppCapabilitySchema
      .array()
      .parse(await read(`/installations/${id(installationId)}/permission-capabilities`, signal)),
  configure: async (
    installationId: string,
    expectedRevision: number,
    configuration: AppInstallRequest['configuration']
  ) =>
    appInstallationSchema.parse(
      await command(`/installations/${id(installationId)}/configuration`, {
        expectedRevision,
        configuration
      })
    ),
  versions: async (installationId: string, signal?: AbortSignal) =>
    appVersionSchema
      .extend({ installationConfiguration: appJsonObjectSchema.optional() })
      .array()
      .parse(await read(`/installations/${id(installationId)}/versions`, signal)),
  changeVersion: async (
    installationId: string,
    expectedRevision: number,
    versionId: string,
    configuration: AppInstallRequest['configuration']
  ) =>
    appInstallationSchema.parse(
      await command(`/installations/${id(installationId)}/version`, {
        expectedRevision,
        versionId,
        configuration
      })
    ),
  retry: async (installationId: string, expectedRevision: number) =>
    appInstallationSchema.parse(
      await command(`/installations/${id(installationId)}/retry`, { expectedRevision })
    ),
  connections: async (installationId: string, signal?: AbortSignal) =>
    appConnectionSchema
      .array()
      .parse(await read(`/installations/${id(installationId)}/connections`, signal)),
  bindConnection: async (installationId: string, input: AppConnectionBinding) =>
    appInstallationSchema.parse(
      await command(
        `/installations/${id(installationId)}/connections`,
        appConnectionBindingSchema.parse(input)
      )
    ),
  unbindConnection: async (installationId: string, key: string, expectedRevision: number) =>
    appInstallationSchema.parse(
      await command(`/installations/${id(installationId)}/connections/remove`, {
        key,
        expectedRevision
      })
    ),
  mcpConfiguration: async (installationId: string, componentKey: string, signal?: AbortSignal) =>
    applicationMcpApprovalViewSchema
      .nullable()
      .parse(await read(`/installations/${id(installationId)}/mcp/${id(componentKey)}`, signal)),
  mcpOptions: async (installationId: string, componentKey: string, signal?: AbortSignal) =>
    applicationMcpOptionsSchema.parse(
      await read(`/installations/${id(installationId)}/mcp/${id(componentKey)}/options`, signal)
    ),
  inspectMcp: async (
    installationId: string,
    componentKey: string,
    url: string,
    expectedInstallationRevision: number
  ) =>
    applicationMcpInspectionSchema.parse(
      await command(`/installations/${id(installationId)}/mcp/${id(componentKey)}/inspect`, {
        url,
        expectedInstallationRevision
      })
    ),
  configureMcp: async (
    installationId: string,
    componentKey: string,
    input: ApplicationMcpConfiguration
  ) =>
    applicationMcpApprovalViewSchema.parse(
      await command(
        `/installations/${id(installationId)}/mcp/${id(componentKey)}`,
        applicationMcpConfigurationSchema.parse(input)
      )
    ),
  mcpTools: async (installationId: string, componentKey: string, signal?: AbortSignal) =>
    z
      .array(z.object({ name: z.string(), description: z.string() }))
      .parse(
        await read(`/installations/${id(installationId)}/mcp/${id(componentKey)}/tools`, signal)
      ),
  selectMcpTools: async (
    installationId: string,
    componentKey: string,
    expectedInstallationRevision: number,
    expectedRevision: number,
    tools: string[]
  ) =>
    applicationMcpApprovalViewSchema.parse(
      await command(`/installations/${id(installationId)}/mcp/${id(componentKey)}/tools`, {
        expectedInstallationRevision,
        expectedRevision,
        tools
      })
    ),
  revokeMcp: async (installationId: string, componentKey: string, expectedRevision: number) =>
    applicationMcpApprovalViewSchema.parse(
      await command(`/installations/${id(installationId)}/mcp/${id(componentKey)}/revoke`, {
        expectedRevision
      })
    ),
  contributions: async (signal?: AbortSignal) =>
    appContributionSchema.array().parse(await read('/contributions', signal)),
  create: async (input: AppPackageUpload) =>
    createdSchema.parse(
      await command('', { package: appPackageUploadSchema.parse(input), visibility: 'owner' })
    ),
  appendVersion: async (appId: string, input: AppPackageUpload) =>
    appVersionSchema.parse(
      await command(`/${id(appId)}/versions`, appPackageUploadSchema.parse(input))
    ),
  publish: async (appId: string, versionId: string, expectedRevision: number) =>
    appItemSchema.parse(await command(`/${id(appId)}/publish`, { versionId, expectedRevision }))
};
