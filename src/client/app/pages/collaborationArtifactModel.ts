import { documentFormatOf, isPreviewableFormat } from '@keeco/plugins/builtin/sessions/client';
import { composerAttachmentKind, isImageComposerAttachment } from '@keeco/components/advanced';
import type {
  CollaborationArtifactApprovalStatus,
  CollaborationReferenceItem,
  CollaborationReferenceKind
} from './collaborationSideItems';

export type { CollaborationArtifactApprovalStatus };

export type ArtifactCatalogSectionKey = 'file' | 'agent' | 'skill' | 'workflow';

export type ArtifactFileRenderKind = 'image' | 'markdown' | 'text' | 'binary';

export interface ArtifactCatalogGroup {
  key: string;
  label: string;
  items: CollaborationReferenceItem[];
}

export interface ArtifactCatalogSection {
  key: ArtifactCatalogSectionKey;
  label: string;
  count: number;
  items: CollaborationReferenceItem[];
  groups?: ArtifactCatalogGroup[];
}

const APPROVAL_STORAGE_PREFIX = 'collaboration-artifact-approval:';

export function isFileArtifact(kind: CollaborationReferenceKind): boolean {
  return kind === 'upload' || kind === 'generated';
}

export function isManagedArtifact(kind: CollaborationReferenceKind): boolean {
  return kind === 'agent' || kind === 'skill' || kind === 'workflow';
}

/** Office documents always open in the docked side editor; other files use the preview modal. */
export function isOfficeDocumentArtifact(item: CollaborationReferenceItem): boolean {
  return Boolean(
    (item.officeDocumentId || item.attachment?.id) &&
    isPreviewableFormat(documentFormatOf(item.title, item.mediaType))
  );
}

type ArtifactFileIconKind =
  'pptx' | 'docx' | 'xlsx' | 'pdf' | 'image' | 'markdown' | 'text' | 'archive' | 'file';

const EXTENSION_ICON_KINDS: Record<string, ArtifactFileIconKind> = {
  ppt: 'pptx',
  pptm: 'pptx',
  doc: 'docx',
  docm: 'docx',
  rtf: 'docx',
  xls: 'xlsx',
  xlsm: 'xlsx',
  csv: 'xlsx',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  svg: 'image',
  bmp: 'image',
  ico: 'image',
  heic: 'image',
  zip: 'archive',
  rar: 'archive',
  '7z': 'archive',
  tar: 'archive',
  gz: 'archive',
  txt: 'text',
  log: 'text',
  json: 'text',
  xml: 'text',
  yml: 'text',
  yaml: 'text',
  html: 'text',
  css: 'text',
  js: 'text',
  jsx: 'text',
  ts: 'text',
  tsx: 'text',
  py: 'text',
  sql: 'text',
  sh: 'text'
};

/** Tree icon kind for a file artifact, resolved from the extension first and
 * media type as a fallback (mirrors documentFormatOf). */
export function artifactFileIconKind(item: CollaborationReferenceItem): ArtifactFileIconKind {
  if (isImageComposerAttachment(item.title, item.mediaType)) return 'image';
  if (isMarkdownArtifact(item.title, item.mediaType)) return 'markdown';
  const format = documentFormatOf(item.title, item.mediaType);
  if (format === 'code') return 'text';
  if (format !== 'other') return format;
  const separator = item.title.lastIndexOf('.');
  const extension =
    separator > 0
      ? item.title
          .slice(separator + 1)
          .trim()
          .toLowerCase()
      : '';
  return EXTENSION_ICON_KINDS[extension] ?? 'file';
}

export function artifactKindLabel(kind: CollaborationReferenceKind): string {
  switch (kind) {
    case 'upload':
      return '上传文件';
    case 'generated':
      return '生成文件';
    case 'agent':
      return '智能体';
    case 'skill':
      return 'Skill';
    case 'workflow':
      return '工作流';
    case 'citation':
      return '引用消息';
    default:
      return '产物';
  }
}

export function artifactSectionLabel(key: ArtifactCatalogSectionKey): string {
  switch (key) {
    case 'file':
      return '文件';
    case 'agent':
      return '智能体';
    case 'skill':
      return 'Skill';
    case 'workflow':
      return '工作流';
  }
}

export function buildArtifactCatalog(
  items: CollaborationReferenceItem[]
): ArtifactCatalogSection[] {
  const files = items.filter((item) => isFileArtifact(item.kind));
  const uploads = files.filter((item) => item.kind === 'upload');
  const generated = files.filter((item) => item.kind === 'generated');
  const agents = items.filter((item) => item.kind === 'agent');
  const skills = items.filter((item) => item.kind === 'skill');
  const workflows = items.filter((item) => item.kind === 'workflow');

  return [
    section('file', files, [
      { key: 'upload', label: '上传', items: uploads },
      { key: 'generated', label: '生成', items: generated }
    ]),
    section('agent', agents),
    section('skill', skills),
    section('workflow', workflows)
  ].filter((item) => item.count > 0);
}

export function artifactFileRenderKind(name: string, mediaType = ''): ArtifactFileRenderKind {
  if (isImageComposerAttachment(name, mediaType)) return 'image';
  if (isMarkdownArtifact(name, mediaType)) return 'markdown';
  const kind = composerAttachmentKind(name, mediaType);
  if (kind === 'pdf' || kind === 'spreadsheet' || kind === 'presentation' || kind === 'file') {
    return 'binary';
  }
  return 'text';
}

export function artifactCatalogMark(item: CollaborationReferenceItem): string {
  const separator = item.title.lastIndexOf('.');
  const extension = separator > 0 ? item.title.slice(separator + 1).trim() : '';
  if (extension && extension.length <= 4 && /^[a-z0-9]+$/i.test(extension)) {
    return extension.toUpperCase();
  }
  if (item.kind === 'agent') return '体';
  if (item.kind === 'skill') return '技';
  if (item.kind === 'workflow') return '流';
  return '件';
}

export function isMarkdownArtifact(name: string, mediaType = ''): boolean {
  const type = mediaType.trim().toLowerCase();
  const lower = name.trim().toLowerCase();
  return type === 'text/markdown' || type === 'text/x-markdown' || /\.(md|markdown)$/.test(lower);
}

export function resolveArtifactImageSrc(
  item: CollaborationReferenceItem,
  previewUrls: Record<string, string> = {}
): string | undefined {
  const attachmentId = item.attachment?.id;
  const href = (attachmentId && previewUrls[attachmentId]) || previewUrls[item.id];
  if (href) return href;
  const content = item.content?.trim();
  if (content?.startsWith('data:image/') || content?.startsWith('blob:')) return content;
  return undefined;
}

export function resolveArtifactApproval(
  item: CollaborationReferenceItem
): CollaborationArtifactApprovalStatus {
  if (!isManagedArtifact(item.kind)) return 'approved';
  return readStoredArtifactApproval(item.id) ?? item.approvalStatus ?? 'pending';
}

export function readStoredArtifactApproval(
  itemId: string
): CollaborationArtifactApprovalStatus | undefined {
  try {
    const raw = sessionStorage.getItem(`${APPROVAL_STORAGE_PREFIX}${itemId}`);
    return parseApprovalStatus(raw);
  } catch {
    return undefined;
  }
}

export function writeStoredArtifactApproval(
  itemId: string,
  status: CollaborationArtifactApprovalStatus
) {
  try {
    sessionStorage.setItem(`${APPROVAL_STORAGE_PREFIX}${itemId}`, status);
  } catch {
    // Session storage may be unavailable in private mode or tests.
  }
}

export function downloadArtifactContent({
  name,
  mediaType,
  content,
  href
}: {
  name: string;
  mediaType?: string;
  content?: string;
  href?: string;
}): boolean {
  if (href) {
    triggerDownload(href, name);
    return true;
  }
  if (content == null || content === '') return false;
  const blob = new Blob([content], { type: mediaType || 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, name);
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  return true;
}

function section(
  key: ArtifactCatalogSectionKey,
  items: CollaborationReferenceItem[],
  groups?: ArtifactCatalogGroup[]
): ArtifactCatalogSection {
  return {
    key,
    label: artifactSectionLabel(key),
    count: items.length,
    items,
    groups: groups?.filter((group) => group.items.length)
  };
}

function parseApprovalStatus(
  value: string | null
): CollaborationArtifactApprovalStatus | undefined {
  if (value === 'pending' || value === 'approved' || value === 'rejected') return value;
  return undefined;
}

function triggerDownload(href: string, name: string) {
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
}
