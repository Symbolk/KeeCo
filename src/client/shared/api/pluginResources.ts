import type {
  AppStoreConfigurationGraphInput,
  AppStoreInstallation,
  AppStorePlan,
  AppStorePlanInput,
  AppStoreControlInput,
  AppStoreCategory,
  AppStoreItem,
  AppStoreVersion,
  SystemCalendarRequest,
  AppStoreApplication,
  appStoreInstallationDetailSchema
} from '@keeco/contracts';
import type { z } from 'zod';
import {
  appStoreConfigurationGraphSchema,
  appStoreSessionSelectionSchema,
  appStoreSessionSelectionInputSchema,
  appStoreCredentialOptionsSchema,
  appStoreCredentialReferenceSchema,
  appStoreUsageSchema,
  appStoreUninstallImpactSchema,
  appStoreFeishuCalendarsSchema,
  appStoreFeishuAuthorizationSchema,
  appStoreFeishuPlatformSchema,
  systemCalendarReply
} from '@keeco/contracts';
import { apiCommand, apiGet } from './client';

export interface PluginResourceDetail {
  productManaged?: boolean;
  application?: AppStoreApplication;
  compositionTypes?: ('agent' | 'skill' | 'workflow' | 'model' | 'plugin')[];
  catalogListed?: false;
  brandKey?: 'feishu';
  installAvailable?: boolean;
  installationHosts?: AppStorePlanInput['host'][];
  item: AppStoreItem;
  version: AppStoreVersion;
}
export type PluginResourceInstallationDetail = z.infer<typeof appStoreInstallationDetailSchema>;
export type PluginResourceSessionCapacity = z.infer<typeof appStoreSessionSelectionInputSchema>;

function resourceClient(root: string) {
  return {
    feishuPlatform: async (id: string, signal?: AbortSignal) =>
      appStoreFeishuPlatformSchema.parse(
        await apiGet<unknown>(`${root}/installations/${encodeURIComponent(id)}/feishu-platform`, {
          signal,
          inheritTenantScope: false
        })
      ),
    feishuAuthorization: async (
      id: string,
      signal?: AbortSignal,
      operation?: 'read' | 'update' | 'delete'
    ) =>
      appStoreFeishuAuthorizationSchema.parse(
        await apiGet<unknown>(
          `${root}/installations/${encodeURIComponent(id)}/feishu-authorization`,
          { signal, inheritTenantScope: false, ...(operation ? { query: { operation } } : {}) }
        )
      ),
    feishuCalendars: async (id: string, signal?: AbortSignal) =>
      appStoreFeishuCalendarsSchema.parse(
        await apiCommand<unknown>(
          `${root}/installations/${encodeURIComponent(id)}/feishu-calendars`,
          { operation: 'list-calendars' },
          { signal, inheritTenantScope: false }
        )
      ),
    systemCalendar: async (id: string, request: SystemCalendarRequest, signal?: AbortSignal) =>
      systemCalendarReply.parse(
        await apiCommand<unknown>(
          `/api/v1/plugins/installations/${encodeURIComponent(id)}/system-calendar`,
          request,
          { signal, inheritTenantScope: false }
        )
      ),
    updates: (signal?: AbortSignal) =>
      apiGet<{ itemIds: string[] }>(`${root}/updates`, {
        signal,
        inheritTenantScope: false
      }),
    configurationGraph: async (input: AppStoreConfigurationGraphInput, signal?: AbortSignal) =>
      appStoreConfigurationGraphSchema.parse(
        await apiCommand<unknown>(`${root}/configuration-graph`, input, {
          signal,
          inheritTenantScope: false
        })
      ),
    credentialOptions: async (
      itemId: string,
      configurationKey: string,
      secretRef?: string,
      signal?: AbortSignal
    ) =>
      appStoreCredentialOptionsSchema.parse(
        await apiGet<unknown>(`${root}/items/${encodeURIComponent(itemId)}/credential-options`, {
          query: { configurationKey, secretRef },
          signal,
          inheritTenantScope: false
        })
      ),
    issueCredentialReference: async (
      itemId: string,
      configurationKey: string,
      externalAuthorizationId: string
    ) =>
      appStoreCredentialReferenceSchema.parse(
        await apiCommand<unknown>(
          `${root}/items/${encodeURIComponent(itemId)}/credential-references`,
          { configurationKey, externalAuthorizationId },
          { inheritTenantScope: false }
        )
      ),
    revokeCredentialReference: (secretRef: string) =>
      apiCommand<{ revoked: true }>(
        `${root}/credential-references/${encodeURIComponent(secretRef)}/revoke`,
        {},
        { inheritTenantScope: false }
      ),
    plan: (
      itemId: string,
      versionId: string,
      options: Pick<AppStorePlanInput, 'host'> &
        Partial<Pick<AppStorePlanInput, 'installationId' | 'versionPolicy' | 'configuration'>>
    ) =>
      apiCommand<AppStorePlan>(
        `${root}/plans`,
        { itemId, versionId, versionPolicy: 'fixed', configuration: [], ...options },
        { inheritTenantScope: false }
      ),
    commit: (planId: string, idempotencyKey: string) =>
      apiCommand<{ installation: AppStoreInstallation }>(
        `${root}/plans/${encodeURIComponent(planId)}/commit`,
        { idempotencyKey },
        { inheritTenantScope: false }
      ),
    control: (id: string, input: AppStoreControlInput) =>
      apiCommand<unknown>(`${root}/installations/${encodeURIComponent(id)}/control`, input, {
        inheritTenantScope: false
      }),
    retry: (operationId: string) =>
      apiCommand<unknown>(
        `${root}/operations/${encodeURIComponent(operationId)}/retry`,
        {},
        { inheritTenantScope: false }
      ),
    open: (id: string) =>
      apiCommand<{ path: string }>(
        `${root}/installations/${encodeURIComponent(id)}/open`,
        {},
        { inheritTenantScope: false }
      ),
    sessionSelection: async (id: string, capacity: PluginResourceSessionCapacity = {}) =>
      appStoreSessionSelectionSchema.parse(
        await apiCommand<unknown>(
          `${root}/installations/${encodeURIComponent(id)}/session-selection`,
          appStoreSessionSelectionInputSchema.parse(capacity),
          { inheritTenantScope: false }
        )
      ),
    usage: async (id: string, signal?: AbortSignal, after?: string) =>
      appStoreUsageSchema.parse(
        await apiGet<unknown>(`${root}/installations/${encodeURIComponent(id)}/usage`, {
          signal,
          query: { after },
          inheritTenantScope: false
        })
      ),
    usageCalls: async (id: string, runId: string, callAfter?: string, signal?: AbortSignal) =>
      appStoreUsageSchema.parse(
        await apiGet<unknown>(`${root}/installations/${encodeURIComponent(id)}/usage`, {
          signal,
          query: { runId, callAfter, callLimit: 100 },
          inheritTenantScope: false
        })
      ),
    uninstallImpact: async (id: string, signal?: AbortSignal) =>
      appStoreUninstallImpactSchema.parse(
        await apiGet<unknown>(`${root}/installations/${encodeURIComponent(id)}/uninstall-impact`, {
          signal,
          inheritTenantScope: false
        })
      ),
    browse: (
      search: string,
      category?: AppStoreCategory,
      signal?: AbortSignal,
      page?: { after?: string; publisher?: string; kind?: 'skill' | 'agent' }
    ) =>
      apiGet<PluginResourceDetail[]>(`${root}/items`, {
        query: { search: search || undefined, category, limit: 100, ...page },
        inheritTenantScope: false,
        signal
      }),
    detail: (id: string, signal?: AbortSignal) =>
      apiGet<PluginResourceDetail>(`${root}/items/${encodeURIComponent(id)}`, {
        signal,
        inheritTenantScope: false
      }),
    installations: (signal?: AbortSignal, kind?: 'skill' | 'agent') =>
      apiGet<AppStoreInstallation[]>(`${root}/installations`, {
        signal,
        ...(kind ? { query: { kind } } : {}),
        inheritTenantScope: false
      }),
    installation: (
      id: string,
      signal?: AbortSignal,
      capacity: PluginResourceSessionCapacity = {}
    ) =>
      apiGet<PluginResourceInstallationDetail>(`${root}/installations/${encodeURIComponent(id)}`, {
        signal,
        query: appStoreSessionSelectionInputSchema.parse(capacity),
        inheritTenantScope: false
      }),
    initialize: () => apiCommand<unknown>(`${root}/initialize`, {}, { inheritTenantScope: false })
  };
}
export const pluginResourcesApi = resourceClient('/api/v1/plugin-resources');
export const feishuCalendarClient = (pluginInstallationId: string) =>
  resourceClient(
    `/api/v1/plugins/installations/${encodeURIComponent(pluginInstallationId)}/feishu-calendar`
  );
