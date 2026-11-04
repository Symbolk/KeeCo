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

export interface AppStoreDetail {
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
export type AppStoreInstallationDetail = z.infer<typeof appStoreInstallationDetailSchema>;
export type AppStoreSessionCapacity = z.infer<typeof appStoreSessionSelectionInputSchema>;

export const appStoreApi = {
  feishuPlatform: async (id: string, signal?: AbortSignal) =>
    appStoreFeishuPlatformSchema.parse(
      await apiGet<unknown>(
        `/api/v1/app-store/installations/${encodeURIComponent(id)}/feishu-platform`,
        { signal, inheritTenantScope: false }
      )
    ),
  feishuAuthorization: async (
    id: string,
    signal?: AbortSignal,
    operation?: 'read' | 'update' | 'delete'
  ) =>
    appStoreFeishuAuthorizationSchema.parse(
      await apiGet<unknown>(
        `/api/v1/app-store/installations/${encodeURIComponent(id)}/feishu-authorization`,
        { signal, inheritTenantScope: false, ...(operation ? { query: { operation } } : {}) }
      )
    ),
  feishuCalendars: async (id: string, signal?: AbortSignal) =>
    appStoreFeishuCalendarsSchema.parse(
      await apiCommand<unknown>(
        `/api/v1/app-store/installations/${encodeURIComponent(id)}/feishu-calendars`,
        { operation: 'list-calendars' },
        { signal, inheritTenantScope: false }
      )
    ),
  systemCalendar: async (id: string, request: SystemCalendarRequest, signal?: AbortSignal) =>
    systemCalendarReply.parse(
      await apiCommand<unknown>(
        `/api/v1/app-store/installations/${encodeURIComponent(id)}/system-calendar`,
        request,
        { signal, inheritTenantScope: false }
      )
    ),
  updates: (signal?: AbortSignal) =>
    apiGet<{ itemIds: string[] }>('/api/v1/app-store/updates', {
      signal,
      inheritTenantScope: false
    }),
  configurationGraph: async (input: AppStoreConfigurationGraphInput, signal?: AbortSignal) =>
    appStoreConfigurationGraphSchema.parse(
      await apiCommand<unknown>('/api/v1/app-store/configuration-graph', input, {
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
      await apiGet<unknown>(
        `/api/v1/app-store/items/${encodeURIComponent(itemId)}/credential-options`,
        { query: { configurationKey, secretRef }, signal, inheritTenantScope: false }
      )
    ),
  issueCredentialReference: async (
    itemId: string,
    configurationKey: string,
    externalAuthorizationId: string
  ) =>
    appStoreCredentialReferenceSchema.parse(
      await apiCommand<unknown>(
        `/api/v1/app-store/items/${encodeURIComponent(itemId)}/credential-references`,
        { configurationKey, externalAuthorizationId },
        { inheritTenantScope: false }
      )
    ),
  revokeCredentialReference: (secretRef: string) =>
    apiCommand<{ revoked: true }>(
      `/api/v1/app-store/credential-references/${encodeURIComponent(secretRef)}/revoke`,
      {},
      { inheritTenantScope: false }
    ),
  plan: (
    itemId: string,
    versionId: string,
    options: Pick<AppStorePlanInput, 'host'> &
      Partial<Pick<AppStorePlanInput, 'versionPolicy' | 'configuration'>>
  ) =>
    apiCommand<AppStorePlan>(
      '/api/v1/app-store/plans',
      { itemId, versionId, versionPolicy: 'fixed', configuration: [], ...options },
      { inheritTenantScope: false }
    ),
  commit: (planId: string, idempotencyKey: string) =>
    apiCommand<{ installation: AppStoreInstallation }>(
      `/api/v1/app-store/plans/${encodeURIComponent(planId)}/commit`,
      { idempotencyKey },
      { inheritTenantScope: false }
    ),
  control: (id: string, input: AppStoreControlInput) =>
    apiCommand<unknown>(
      `/api/v1/app-store/installations/${encodeURIComponent(id)}/control`,
      input,
      { inheritTenantScope: false }
    ),
  retry: (operationId: string) =>
    apiCommand<unknown>(
      `/api/v1/app-store/operations/${encodeURIComponent(operationId)}/retry`,
      {},
      { inheritTenantScope: false }
    ),
  open: (id: string) =>
    apiCommand<{ path: string }>(
      `/api/v1/app-store/installations/${encodeURIComponent(id)}/open`,
      {},
      { inheritTenantScope: false }
    ),
  sessionSelection: async (id: string, capacity: AppStoreSessionCapacity = {}) =>
    appStoreSessionSelectionSchema.parse(
      await apiCommand<unknown>(
        `/api/v1/app-store/installations/${encodeURIComponent(id)}/session-selection`,
        appStoreSessionSelectionInputSchema.parse(capacity),
        { inheritTenantScope: false }
      )
    ),
  usage: async (id: string, signal?: AbortSignal, after?: string) =>
    appStoreUsageSchema.parse(
      await apiGet<unknown>(`/api/v1/app-store/installations/${encodeURIComponent(id)}/usage`, {
        signal,
        query: { after },
        inheritTenantScope: false
      })
    ),
  usageCalls: async (id: string, runId: string, callAfter?: string, signal?: AbortSignal) =>
    appStoreUsageSchema.parse(
      await apiGet<unknown>(`/api/v1/app-store/installations/${encodeURIComponent(id)}/usage`, {
        signal,
        query: { runId, callAfter, callLimit: 100 },
        inheritTenantScope: false
      })
    ),
  uninstallImpact: async (id: string, signal?: AbortSignal) =>
    appStoreUninstallImpactSchema.parse(
      await apiGet<unknown>(
        `/api/v1/app-store/installations/${encodeURIComponent(id)}/uninstall-impact`,
        { signal, inheritTenantScope: false }
      )
    ),
  browse: (
    search: string,
    category?: AppStoreCategory,
    signal?: AbortSignal,
    page?: { after?: string; publisher?: string }
  ) =>
    apiGet<AppStoreDetail[]>('/api/v1/app-store/items', {
      query: { search: search || undefined, category, limit: 100, ...page },
      inheritTenantScope: false,
      signal
    }),
  detail: (id: string, signal?: AbortSignal) =>
    apiGet<AppStoreDetail>(`/api/v1/app-store/items/${encodeURIComponent(id)}`, {
      signal,
      inheritTenantScope: false
    }),
  installations: (signal?: AbortSignal) =>
    apiGet<AppStoreInstallation[]>('/api/v1/app-store/installations', {
      signal,
      inheritTenantScope: false
    }),
  installation: (id: string, signal?: AbortSignal, capacity: AppStoreSessionCapacity = {}) =>
    apiGet<AppStoreInstallationDetail>(
      `/api/v1/app-store/installations/${encodeURIComponent(id)}`,
      {
        signal,
        query: appStoreSessionSelectionInputSchema.parse(capacity),
        inheritTenantScope: false
      }
    ),
  initialize: () =>
    apiCommand<unknown>('/api/v1/app-store/initialize', {}, { inheritTenantScope: false })
};
