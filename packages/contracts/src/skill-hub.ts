import type { AssetLocalization, AssetText } from './asset-localization.js';
/**
 * Browser-safe wire types for the Skill Hub (community / linkee.ac.cn)
 * integration. These mirror the normalized DTOs the API builds from
 * `@keeco/skills` hub types; remote payloads never reach the browser
 * as-is. Identity is always the remote UUID plus the locally configured
 * source key — `assetNameEn` and other remote display fields are never
 * identity, and upstream `subscribeTimes` is a download-intent counter,
 * never a KeeCo install count.
 */

export const SKILL_HUB_PUBLISH_SOURCES = [
  'skillhub',
  'clawhub',
  'community',
  'linkee-kaiwu',
  'linkee-zhiyu',
  'linkee'
] as const;
export type SkillHubPublishSource = (typeof SKILL_HUB_PUBLISH_SOURCES)[number];

export type SkillHubAcquisitionStatus =
  'previewing' | 'previewed' | 'confirming' | 'installed' | 'failed';

export type SkillHubUseKind = 'discovered' | 'read' | 'applied';

export interface SkillHubSourceInfo {
  key: string;
  origin: string;
}

export interface SkillHubAssetTag {
  label: string;
  i18n?: import('./asset-localization.js').AssetI18n | undefined;
}

export interface SkillHubAssetItem extends Omit<AssetLocalization, 'name' | 'description'> {
  remoteAssetId: string;
  publishSource?: SkillHubPublishSource;
  name: AssetText;
  description: AssetText;
  helpUrl?: string;
  contactName?: string;
  version?: string;
  lastModifiedAt: string | null;
  subscribeTimes: number;
  tags: SkillHubAssetTag[];
  /** Local install state for this exact remote asset, when known. */
  installed?: {
    skillId: string;
    revisionId: string;
    version: string | null;
  } | null;
}

export interface SkillHubSearchPage {
  sourceKey: string;
  page: number;
  rows: number;
  total: number;
  items: SkillHubAssetItem[];
  fetchedAt: string;
  stale: boolean;
}

export interface SkillHubVersionEntry {
  version: string;
  changelog?: string;
  i18n?: import('./asset-localization.js').AssetI18n | undefined;
  publishedAt: string | null;
  packageAvailable: boolean;
}

export interface SkillHubAssetDetail extends Omit<AssetLocalization, 'name' | 'description'> {
  sourceKey: string;
  remoteAssetId: string;
  key?: string;
  name: AssetText;
  description: AssetText;
  publishSource?: SkillHubPublishSource;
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
}

export interface SkillHubFilesystemFile {
  path: string;
  bytes: number | null;
}

export interface SkillHubFilesystemView {
  sourceKey: string;
  remoteAssetId: string;
  version: string;
  entryPath: string;
  files: SkillHubFilesystemFile[];
  download: {
    kind: 'url' | 'archive';
    digest: string | null;
    bytes: number | null;
  };
  fetchedAt: string;
  stale: boolean;
}

export interface SkillHubFilePreview {
  path: string;
  content: string | null;
  reason?: string;
}

export interface SkillHubFinding {
  code: string;
  message: string;
  severity: 'info' | 'warning' | 'blocking';
}

export interface SkillHubAcquisition {
  id: string;
  status: SkillHubAcquisitionStatus;
  sourceKey: string;
  remoteAssetId: string;
  publishSource?: SkillHubPublishSource;
  requestedVersion: string | null;
  actualVersion: string | null;
  archiveDigest: string | null;
  manifestDigest: string | null;
  entryContentDigest: string | null;
  integrity: 'declared' | 'snapshot' | null;
  findings: SkillHubFinding[];
  failure: { code: string; message: string } | null;
  installable: boolean;
  localSkillId: string | null;
  localRevisionId: string | null;
  publicationDigest: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SkillHubAcquisitionPreview extends SkillHubAcquisition {
  token: string;
  entryHead: string | null;
  files: Array<{
    path: string;
    kind: 'instruction' | 'reference' | 'code';
    sizeBytes: number;
    digest: string;
  }>;
  alreadyInstalled: {
    skillId: string;
    revisionId: string;
    version: string | null;
  } | null;
}

export interface SkillHubInstalledSkill {
  acquisitionId: string;
  sourceKey: string;
  remoteAssetId: string;
  version: string | null;
  archiveDigest: string | null;
  skill: {
    id: string;
    key: string;
    name: AssetText;
    description?: AssetText;
    i18n?: import('./asset-localization.js').AssetI18n;
    status: string;
  } | null;
  revisionId: string | null;
  publicationDigest: string | null;
  installedAt: string;
}

export interface SkillHubUseFactSummary {
  id: string;
  sessionId: string | null;
  runId: string | null;
  callId: string | null;
  skillId: string;
  revisionId: string | null;
  useKind: SkillHubUseKind;
  entryContentDigest: string | null;
  createdAt: string;
}

export interface SkillHubErrorPayload {
  error: {
    code: string;
    message?: string;
    retriable?: boolean;
  };
}
