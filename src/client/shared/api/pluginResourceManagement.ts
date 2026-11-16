import type {
  AppStoreItem,
  AppStoreOwner,
  AppStoreExternalPublicationQuery,
  appStoreManagementDetailSchema,
  appStoreExternalPublicationInputSchema
} from '@keeco/contracts';
import { z } from 'zod';
import { apiCommand, apiGet } from './client';

export type ManagedItemDetail = z.infer<typeof appStoreManagementDetailSchema>;
export type ExternalPublicationInput = z.infer<typeof appStoreExternalPublicationInputSchema>;
/** Public projection returned by ExternalPublicationService; no scanner or host code is imported. */
export interface ExternalPublication {
  id: string;
  sourceId: string;
  owner: AppStoreOwner;
  visibility: 'owner' | 'public';
  status:
    | 'awaiting-upload'
    | 'awaiting-authorization'
    | 'queued'
    | 'scanning'
    | 'publishing'
    | 'published'
    | 'partial'
    | 'blocked'
    | 'cancelled';
  publicationStatus: 'none' | 'partial' | 'published';
  mode: 'publish' | 'rescan';
  revokedAt: string | null;
  failure: string | null;
  retainedFiles: number;
  totalFiles: number;
  components: {
    entryPath: string;
    itemId: string | null;
    versionId: string | null;
    status: 'pending' | 'published' | 'blocked';
    failure: string | null;
    receipt: { admissionId: string; headRevision: number } | null;
  }[];
  scan: null | {
    status: 'passed' | 'failed' | 'timeout' | 'unsupported' | 'unavailable' | 'cancelled';
    reason: string;
    completedAt: string;
    policy: string;
    engines: { name: string; version: string; digest: string }[];
    checks: Record<
      'inventory' | 'secrets' | 'instructions' | 'dependencies' | 'source',
      { status: 'complete' | 'not-run' | 'not-applicable' | 'external-required'; files: string[] }
    >;
    findings: {
      check: 'secrets' | 'instructions';
      path: string;
      rule: string;
      severity: 'blocking';
    }[];
  };
}
export type PublicationAction = 'retry' | 'cancel' | 'rescan' | 'revoke';
const base = '/api/v1/plugin-resources';
const itemPath = (id: string) => `${base}/management/items/${encodeURIComponent(id)}`;
const publicationPath = (id: string) => `${base}/external-publications/${encodeURIComponent(id)}`;
const options = (enterpriseId?: string) => ({
  inheritTenantScope: false,
  headers: { 'X-KeeCo-Credential-Audience': enterpriseId ? 'management' : 'use' },
  ...(enterpriseId ? { query: { enterpriseId } } : {})
});
const read = <T>(path: string, signal?: AbortSignal, enterpriseId?: string) =>
  apiGet<T>(path, { ...options(enterpriseId), signal });
const command = (path: string, body: unknown, enterpriseId?: string) =>
  apiCommand<unknown>(path, body, options(enterpriseId));
const scopeSchema = z.object({
  tenantId: z.string(),
  userId: z.string(),
  name: z.string(),
  roles: z.array(z.string())
});
export type AppStoreManagementScope = z.infer<typeof scopeSchema>;
const targetStatusSchema = z.object({
  scopes: z.array(scopeSchema),
  active: scopeSchema.nullable()
});
export const pluginResourceManagementApi = {
  targets: async (signal?: AbortSignal) =>
    targetStatusSchema.parse(
      await apiGet<unknown>('/api/v1/auth/management-session', { ...options(), signal })
    ),
  activateTarget: async (tenantId: string) =>
    z
      .object({ active: scopeSchema })
      .parse(await apiCommand<unknown>('/api/v1/auth/management-session', { tenantId }, options())),
  submitPublication: (input: ExternalPublicationInput, enterpriseId?: string) =>
    apiCommand<ExternalPublication>(`${base}/external-publications`, input, options(enterpriseId)),
  items: (signal?: AbortSignal, enterpriseId?: string) =>
    read<AppStoreItem[]>(`${base}/management/items`, signal, enterpriseId),
  detail: (id: string, signal?: AbortSignal, enterpriseId?: string) =>
    read<ManagedItemDetail>(itemPath(id), signal, enterpriseId),
  publish: (id: string, versionId: string, expectedRevision: number, enterpriseId?: string) =>
    command(`${itemPath(id)}/publish`, { versionId, expectedRevision }, enterpriseId),
  withdraw: (id: string, expectedRevision: number, enterpriseId?: string) =>
    command(`${itemPath(id)}/withdraw`, { expectedRevision }, enterpriseId),
  revoke: (id: string, versionId: string, expectedRevision: number, enterpriseId?: string) =>
    command(
      `${itemPath(id)}/versions/${encodeURIComponent(versionId)}/revoke`,
      { expectedRevision },
      enterpriseId
    ),
  publications: (
    signal?: AbortSignal,
    enterpriseId?: string,
    page: Partial<AppStoreExternalPublicationQuery> = {}
  ) =>
    apiGet<ExternalPublication[]>(`${base}/external-publications`, {
      ...options(enterpriseId),
      signal,
      query: { ...options(enterpriseId).query, limit: page.limit ?? 100, after: page.after }
    }),
  publication: (id: string, signal?: AbortSignal, enterpriseId?: string) =>
    read<ExternalPublication>(publicationPath(id), signal, enterpriseId),
  controlPublication: (id: string, action: PublicationAction, enterpriseId?: string) =>
    apiCommand<ExternalPublication>(`${publicationPath(id)}/${action}`, {}, options(enterpriseId))
};
