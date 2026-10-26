/**
 * Skill Hub client — the /api/v1/skills/hub surface (§7.3 of the
 * 2026-10-01 handoff).
 *
 * The hub is a READ + ACQUIRE surface over remote skill sources
 * (community / linkee.ac.cn). The browser never receives an upstream URL or
 * download link: search, detail, filesystem and file preview all go through
 * backend-owned routes, and acquisition is the server-side preview → confirm
 * exchange keyed by an acquisition token. Install state comes from local
 * receipts (never remote counters), and 'read'/'applied' use facts are
 * backend-recorded from real execution evidence — the client may only attest
 * discovery.
 */
import { apiCommand, apiGet } from './client';
import type { ListResponse } from './types';

export interface SkillHubUpdate {
  skillId: string;
  sourceKey: string;
  remoteAssetId: string;
  installedVersion: string | null;
  latestVersion: string | null;
  updateAvailable: boolean;
  status: 'checked' | 'unavailable';
}
export interface SkillHubSourceView {
  key: string;
  origin: string;
  tokenSettingsUrl?: string | null;
}

export interface SkillHubInstalledRef {
  skillId: string;
  revisionId: string;
  version: string | null;
}

export interface SkillHubAssetTag {
  label: string;
  i18n?: import('@keeco/contracts').AssetI18n | undefined;
}

export interface SkillHubSearchItem {
  key?: string;
  i18n?: import('@keeco/contracts').AssetI18n;
  compatibility?: { operatingSystems?: string[]; clientTypes?: string[] };

  /** The backend-configured source this item was found through. */
  sourceKey: string;
  remoteAssetId: string;
  name: import('@keeco/contracts').AssetText;
  description: import('@keeco/contracts').AssetText;
  publishSource?: string;
  helpUrl?: string;
  contactName?: string;
  version?: string;
  /** ISO instant; upstream reports Beijing wall-clock. */
  lastModifiedAt: string | null;
  /** Upstream intent counter — never a local install count. */
  subscribeTimes: number;
  tags: SkillHubAssetTag[];
  installed: SkillHubInstalledRef | null;
}

export interface SkillHubSearchPage {
  sourceKey: string;
  page: number;
  rows: number;
  total: number;
  items: SkillHubSearchItem[];
  fetchedAt: string;
  /** Served from an expired cache after a fetch error — visible, not hidden. */
  stale: boolean;
}

export interface SkillHubVersionEntry {
  version: string;
  changelog?: string;
  i18n?: import('@keeco/contracts').AssetI18n | undefined;
  publishedAt: string | null;
  packageAvailable: boolean;
}

export interface SkillHubDetail {
  i18n?: import('@keeco/contracts').AssetI18n;
  compatibility?: { operatingSystems?: string[]; clientTypes?: string[] };

  sourceKey: string;
  remoteAssetId: string;
  key?: string;
  name: import('@keeco/contracts').AssetText;
  description: import('@keeco/contracts').AssetText;
  publishSource?: string;
  latestVersion?: string;
  author?: string;
  installs?: number;
  sourceUrl?: string;
  helpUrl?: string;
  contactName?: string;
  lastModifiedAt: string | null;
  versions: SkillHubVersionEntry[];
  fetchedAt: string;
  stale: boolean;
  installed: SkillHubInstalledRef | null;
}

export interface SkillHubFilesystem {
  sourceKey: string;
  remoteAssetId: string;
  version: string;
  entryPath: string;
  files: Array<{ path: string; bytes: number | null }>;
  /** Download capability summary only — the URL never reaches the browser. */
  download: { kind: 'url' | 'archive'; digest: string | null; bytes: number | null };
  fetchedAt: string;
  stale: boolean;
}

export interface SkillHubFilePreview {
  path: string;
  content: string | null;
  reason?: string;
}

export interface SkillHubAcquisitionFinding {
  code: string;
  message: string;
  severity: string;
  details?: Record<string, string | number>;
}

export interface SkillHubAcquisitionView {
  id: string;
  status: 'previewing' | 'previewed' | 'confirming' | 'installed' | 'linked' | 'failed';
  token?: string;
  sourceKey: string;
  remoteAssetId: string;
  publishSource?: string | null;
  requestedVersion: string | null;
  actualVersion: string | null;
  archiveDigest: string | null;
  manifestDigest: string | null;
  entryContentDigest: string | null;
  integrity: 'snapshot' | 'declared' | null;
  findings: SkillHubAcquisitionFinding[];
  failure: { code: string; message: string } | null;
  installable: boolean;
  localSkillId: string | null;
  localRevisionId: string | null;
  publicationDigest: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SkillHubAcquisitionPreview extends SkillHubAcquisitionView {
  entryHead: string | null;
  files: Array<{ path: string; kind: string; sizeBytes: number; digest: string }>;
  alreadyInstalled: SkillHubInstalledRef | null;
}

export interface SkillHubInstalledView {
  acquisitionId: string;
  sourceKey: string;
  remoteAssetId: string;
  version: string | null;
  archiveDigest: string | null;
  skill: {
    id: string;
    key: string;
    name: string;
    description?: string;
    status: string;
    latestRevisionId?: string | null;
    i18n?: import('@keeco/contracts').AssetI18n;
  } | null;
  revisionId: string | null;
  revision: { id: string; status: 'ready' | 'needs_resolution'; revoked: boolean } | null;
  publicationDigest: string | null;
  installedAt: string;
}

export interface SkillHubUseFactView {
  id: string;
  principalUserId: string;
  sessionId: string | null;
  runId: string | null;
  skillId: string;
  revisionId: string | null;
  entryContentDigest: string | null;
  referenceDigests?: string[];
  useKind: 'discovered' | 'read' | 'applied';
  createdAt: string;
}

export interface SkillHubSearchInput {
  uninstalledOnly?: boolean;
  sourceKey: string;
  page?: number;
  rows?: number;
  queryInfo?: string;
  publishSource?: 'skillhub' | 'clawhub' | 'community' | 'linkee-kaiwu' | 'linkee-zhiyu' | 'linkee';
  assetTagIds?: string[];
}

const encoded = (value: string): string => encodeURIComponent(value);

export const skillHubApi = {
  checkUpdates: () =>
    apiCommand<{ data: SkillHubUpdate[] }>('/api/v1/skills/hub/updates/check', {}),
  uninstall: (skillId: string) =>
    apiCommand('/api/v1/skills/hub/installed/' + encoded(skillId) + '/uninstall', {}),
  listSources: () => apiGet<{ data: SkillHubSourceView[] }>('/api/v1/skills/hub/sources'),
  search: (input: SkillHubSearchInput) =>
    apiCommand<{ data: SkillHubSearchPage }>('/api/v1/skills/hub/search', {
      sourceKey: input.sourceKey,
      ...(input.uninstalledOnly !== undefined ? { uninstalledOnly: input.uninstalledOnly } : {}),
      ...(input.page ? { page: input.page } : {}),
      ...(input.rows ? { rows: input.rows } : {}),
      ...(input.queryInfo ? { queryInfo: input.queryInfo } : {}),
      ...(input.publishSource ? { publishSource: input.publishSource } : {}),
      ...(input.assetTagIds?.length ? { assetTagIds: input.assetTagIds } : {})
    }),
  detail: (sourceKey: string, remoteAssetId: string) =>
    apiGet<{ data: SkillHubDetail }>(
      `/api/v1/skills/hub/${encoded(sourceKey)}/items/${encoded(remoteAssetId)}`
    ),
  filesystem: (sourceKey: string, remoteAssetId: string, version: string) =>
    apiGet<{ data: SkillHubFilesystem }>(
      `/api/v1/skills/hub/${encoded(sourceKey)}/items/${encoded(remoteAssetId)}/filesystem`,
      { query: { version } }
    ),
  filePreview: (sourceKey: string, remoteAssetId: string, version: string, path: string) =>
    apiGet<{ data: SkillHubFilePreview }>(
      `/api/v1/skills/hub/${encoded(sourceKey)}/items/${encoded(remoteAssetId)}/file`,
      { query: { version, path } }
    ),
  previewAcquisition: (body: { sourceKey: string; remoteAssetId: string; version: string }) =>
    apiCommand<{ data: SkillHubAcquisitionPreview }>(
      '/api/v1/skills/hub/acquisitions/preview',
      body
    ),
  confirmAcquisition: (body: { acquisitionId?: string; token?: string }) =>
    apiCommand<{ data: SkillHubAcquisitionView }>('/api/v1/skills/hub/acquisitions', body),
  acquisitionStatus: (id: string) =>
    apiGet<{ data: SkillHubAcquisitionView }>(`/api/v1/skills/hub/acquisitions/${encoded(id)}`),
  listInstalled: () => apiGet<ListResponse<SkillHubInstalledView>>('/api/v1/skills/hub/installed'),
  recordDiscovery: (body: { skillId: string; revisionId?: string; sessionId?: string }) =>
    apiCommand<{ data: { result: 'created' | 'replayed' } }>('/api/v1/skills/hub/use-facts', {
      ...body,
      useKind: 'discovered' as const
    }),
  listUseFacts: (query: { skillId?: string; useKind?: string; limit?: number } = {}) =>
    apiGet<ListResponse<SkillHubUseFactView>>('/api/v1/skills/hub/use-facts', {
      query: {
        ...(query.skillId ? { skillId: query.skillId } : {}),
        ...(query.useKind ? { useKind: query.useKind } : {}),
        ...(query.limit ? { limit: String(query.limit) } : {})
      }
    })
};
