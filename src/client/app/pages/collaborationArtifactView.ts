import type { MatterDocumentView, MatterState, MatterView } from '@keeco/shared/api';
import { isImageComposerAttachment } from '@keeco/components/advanced';
import { artifactFileIconKind, isManagedArtifact } from './collaborationArtifactModel';
import type { CollaborationReferenceItem } from './collaborationSideItems';
import type { VisibleCollaborator } from './collaborationSideRail';

export type ArtifactType =
  'document' | 'design' | 'spreadsheet' | 'code' | 'dataset' | 'presentation' | 'report' | 'other';

export type ArtifactStatus = 'draft' | 'in_progress' | 'reviewing' | 'completed' | 'archived';

export type ArtifactMatterRelation = 'produced_by' | 'used_by' | 'supports' | 'derived_from';

export interface ArtifactMember {
  id: string;
  name: string;
  type: 'human' | 'agent' | 'service';
}

export interface ArtifactMatterRef {
  matterId: string;
  title: string;
  state: MatterState;
  relation: ArtifactMatterRelation;
}

export interface ArtifactVersionView {
  version: number;
  label: string;
  current: boolean;
  createdAt?: string;
  createdBy?: string;
  changeSummary?: string;
}

export interface ArtifactActivityView {
  id: string;
  actor: string;
  text: string;
  at?: string;
}

export interface CollaborationArtifact {
  id: string;
  title: string;
  fileName: string;
  summary: string;
  type: ArtifactType;
  status: ArtifactStatus;
  version: number;
  versionLabel: string;
  updatedAt?: string;
  createdAt?: string;
  location?: string;
  source: CollaborationReferenceItem;
  matter?: ArtifactMatterRef;
  members: ArtifactMember[];
  owner?: ArtifactMember;
  createdBy?: ArtifactMember;
  updatedBy?: ArtifactMember;
  versions: ArtifactVersionView[];
  activities: ArtifactActivityView[];
  relatedArtifactIds: string[];
  favorite: boolean;
}

export const artifactTypeFilters: Array<{ value: ArtifactType | 'all'; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'document', label: '文档' },
  { value: 'design', label: '设计稿' },
  { value: 'spreadsheet', label: '表格' },
  { value: 'code', label: '代码' },
  { value: 'dataset', label: '数据' },
  { value: 'presentation', label: '演示' },
  { value: 'other', label: '其他' }
];

export const artifactTypeLabels: Record<ArtifactType, string> = {
  document: '文档',
  design: '设计稿',
  spreadsheet: '表格',
  code: '代码',
  dataset: '数据',
  presentation: '演示',
  report: '报告',
  other: '其他'
};

export const artifactStatusLabels: Record<ArtifactStatus, string> = {
  draft: '草稿',
  in_progress: '进行中',
  reviewing: '评审中',
  completed: '已完成',
  archived: '已归档'
};

export function isCollaborationWorkArtifact(item: CollaborationReferenceItem): boolean {
  return item.kind !== 'citation' && item.kind !== 'upload' && !isManagedArtifact(item.kind);
}

export function artifactStableId(item: CollaborationReferenceItem): string {
  if (item.officeDocumentId) return `document:${item.officeDocumentId}`;
  if (item.attachment?.id) return `attachment:${item.attachment.id}`;
  return item.id;
}

export function artifactDisplayTitle(title: string): string {
  const stripped = title
    .replace(/\.(docx?|pptx?|xlsx?|pdf|md|txt|csv|json)$/i, '')
    .replace(/[_\s-]+v\d+(?:\.\d+)?$/i, '')
    .replace(/[_\s-]+(final|final2|new|最终版|最新)$/i, '')
    .trim();
  return stripped || title;
}

export function classifyArtifactType(item: CollaborationReferenceItem): ArtifactType {
  const name = item.title.toLowerCase();
  const media = (item.mediaType ?? '').toLowerCase();
  if (
    isImageComposerAttachment(item.title, item.mediaType) ||
    /设计|方案|figma|sketch/.test(name)
  ) {
    return /报告/.test(name) ? 'report' : 'design';
  }
  const icon = artifactFileIconKind(item);
  if (icon === 'xlsx' || media.includes('spreadsheet') || /\.(csv)$/i.test(name)) {
    return /数据|dataset|调研/.test(name) ? 'dataset' : 'spreadsheet';
  }
  if (icon === 'pptx' || media.includes('presentation')) return 'presentation';
  if (
    /\.(tsx?|jsx?|py|go|rs|java|kt|swift|rb|php|c|cpp|h|sql|sh|json|yml|yaml)$/i.test(name) ||
    media.includes('javascript') ||
    media.includes('typescript') ||
    media.includes('python')
  ) {
    return /数据|dataset/.test(name) ? 'dataset' : 'code';
  }
  if (/报告|report/.test(name)) return 'report';
  if (icon === 'docx' || icon === 'markdown' || icon === 'text' || icon === 'pdf')
    return 'document';
  return 'other';
}

export function classifyArtifactStatus(item: CollaborationReferenceItem): ArtifactStatus {
  if (item.approvalStatus === 'pending') return 'reviewing';
  if (item.approvalStatus === 'rejected') return 'archived';
  if (item.officeDocumentId) return 'in_progress';
  return 'completed';
}

export function formatArtifactTime(value?: string, now = Date.now()): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const delta = now - date.getTime();
  if (delta < 60_000) return '刚刚';
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)} 分钟前`;
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (date.toDateString() === today.toDateString()) {
    return `${Math.floor(delta / 3_600_000)} 小时前`;
  }
  if (date.toDateString() === yesterday.toDateString()) return `昨天 ${time}`;
  if (date.getFullYear() === new Date(now).getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

export function producerFromDetail(detail?: string): string | undefined {
  const match = detail?.match(/^(.+?)的产出$/);
  const name = match?.[1]?.trim();
  return name || undefined;
}

export interface ArtifactMatterDocumentLink {
  matterId: string;
  title: string;
  state: MatterState;
  documents: MatterDocumentView[];
}

export function buildCollaborationArtifacts({
  items,
  matterDocuments = [],
  collaborators = [],
  favorites = []
}: {
  items: CollaborationReferenceItem[];
  matters?: Array<Pick<MatterView, 'matterId' | 'title' | 'state'>>;
  matterDocuments?: ArtifactMatterDocumentLink[];
  collaborators?: Array<Pick<VisibleCollaborator, 'id' | 'name' | 'type'>>;
  currentUserId?: string;
  favorites?: string[];
  now?: number;
}): CollaborationArtifact[] {
  const grouped = new Map<string, CollaborationReferenceItem>();
  for (const item of items.filter(isCollaborationWorkArtifact)) {
    const id = artifactStableId(item);
    const prior = grouped.get(id);
    if (!prior || (item.officeDocumentVersion ?? 0) >= (prior.officeDocumentVersion ?? 0)) {
      grouped.set(id, item);
    }
  }

  const artifacts = [...grouped.entries()].map(([id, item]) =>
    toCollaborationArtifact({
      id,
      item,
      matterDocuments,
      collaborators,
      favorite: favorites.includes(id)
    })
  );

  const byRun = new Map<string, string[]>();
  const byMatter = new Map<string, string[]>();
  for (const artifact of artifacts) {
    if (artifact.source.runId) {
      const list = byRun.get(artifact.source.runId) ?? [];
      list.push(artifact.id);
      byRun.set(artifact.source.runId, list);
    }
    if (artifact.matter) {
      const list = byMatter.get(artifact.matter.matterId) ?? [];
      list.push(artifact.id);
      byMatter.set(artifact.matter.matterId, list);
    }
  }
  for (const artifact of artifacts) {
    const related = new Set<string>();
    for (const peer of byRun.get(artifact.source.runId ?? '') ?? []) {
      if (peer !== artifact.id) related.add(peer);
    }
    for (const peer of byMatter.get(artifact.matter?.matterId ?? '') ?? []) {
      if (peer !== artifact.id) related.add(peer);
    }
    artifact.relatedArtifactIds = [...related];
  }

  return artifacts.sort((left, right) => artifactTime(right) - artifactTime(left));
}

export function selectRecentWorkingSet(
  artifacts: CollaborationArtifact[],
  {
    currentMatterId,
    openedIds = [],
    limit = 4
  }: {
    currentMatterId?: string;
    openedIds?: string[];
    limit?: number;
  } = {}
): CollaborationArtifact[] {
  const opened = new Set(openedIds);
  return [...artifacts]
    .map((artifact) => ({
      artifact,
      score:
        (currentMatterId && artifact.matter?.matterId === currentMatterId ? 50 : 0) +
        (opened.has(artifact.id) ? 30 : 0) +
        (artifact.favorite ? 12 : 0) +
        (artifact.status === 'in_progress' || artifact.status === 'reviewing' ? 8 : 0) +
        recencyScore(artifactTime(artifact))
    }))
    .sort(
      (left, right) =>
        right.score - left.score || artifactTime(right.artifact) - artifactTime(left.artifact)
    )
    .slice(0, limit)
    .filter((item) => item.score > 0 || artifacts.length <= limit)
    .map((item) => item.artifact);
}

export function matchesArtifactType(artifact: CollaborationArtifact, filter: ArtifactType | 'all') {
  if (filter === 'all') return true;
  if (filter === 'document') return artifact.type === 'document' || artifact.type === 'report';
  return artifact.type === filter;
}

export function partitionArtifactBoard(artifacts: CollaborationArtifact[]) {
  return {
    inProgress: artifacts.filter(
      (item) =>
        item.status === 'draft' || item.status === 'in_progress' || item.status === 'reviewing'
    ),
    completed: artifacts.filter((item) => item.status === 'completed'),
    all: artifacts
  };
}

export function artifactQuickActions(type: ArtifactType): Array<{ key: string; label: string }> {
  switch (type) {
    case 'document':
    case 'report':
      return [
        { key: 'open', label: '打开' },
        { key: 'edit', label: '继续编辑' },
        { key: 'download', label: '下载' },
        { key: 'share', label: '分享' }
      ];
    case 'design':
      return [
        { key: 'open', label: '打开' },
        { key: 'download', label: '下载' },
        { key: 'share', label: '分享' }
      ];
    case 'code':
      return [
        { key: 'open', label: '打开代码' },
        { key: 'versions', label: '查看版本' },
        { key: 'share', label: '分享' }
      ];
    default:
      return [
        { key: 'open', label: '打开' },
        { key: 'download', label: '下载' },
        { key: 'share', label: '分享' }
      ];
  }
}

function toCollaborationArtifact({
  id,
  item,
  matterDocuments,
  collaborators,
  favorite
}: {
  id: string;
  item: CollaborationReferenceItem;
  matterDocuments: ArtifactMatterDocumentLink[];
  collaborators: Array<Pick<VisibleCollaborator, 'id' | 'name' | 'type'>>;
  favorite: boolean;
}): CollaborationArtifact {
  const version =
    item.officeDocumentVersion && item.officeDocumentVersion > 0 ? item.officeDocumentVersion : 1;
  const createdAt = item.attachment?.createdAt || undefined;
  const matter = resolveArtifactMatter(item, matterDocuments);
  const producer = producerFromDetail(item.detail);
  const members = resolveArtifactMembers(collaborators, producer);
  const createdBy = members.find((member) => member.name === producer) ?? members[0];
  const updatedBy = createdBy;
  return {
    id,
    title: artifactDisplayTitle(item.title),
    fileName: item.title,
    summary:
      item.summary ||
      (item.detail?.startsWith('已记录 v') ? undefined : item.detail) ||
      defaultArtifactSummary(item),
    type: classifyArtifactType(item),
    status: classifyArtifactStatus(item),
    version,
    versionLabel: `v${version}`,
    updatedAt: item.updatedAt || createdAt,
    createdAt,
    location: item.officeDocumentId ? '会话 / 成果 / 在线文档' : '会话 / 成果',
    source: item,
    matter,
    members,
    owner: members.find((member) => member.type === 'human') ?? createdBy,
    createdBy,
    updatedBy,
    versions: [
      {
        version,
        label: `v${version}`,
        current: true,
        createdAt,
        createdBy: createdBy?.name,
        changeSummary: version > 1 ? '当前有效版本' : '首个有效版本'
      }
    ],
    activities: buildArtifactActivities({
      producer: createdBy?.name,
      version,
      createdAt: item.updatedAt || createdAt
    }),
    relatedArtifactIds: [],
    favorite
  };
}

function resolveArtifactMatter(
  item: CollaborationReferenceItem,
  matterDocuments: ArtifactMatterDocumentLink[]
): ArtifactMatterRef | undefined {
  for (const link of matterDocuments) {
    const matched = (link.documents ?? []).some(
      (document) =>
        (item.officeDocumentId && document.documentId === item.officeDocumentId) ||
        (item.runId && document.sourceRunId === item.runId)
    );
    if (!matched) continue;
    return {
      matterId: link.matterId,
      title: link.title,
      state: link.state,
      relation: 'produced_by'
    };
  }
  return undefined;
}

function resolveArtifactMembers(
  collaborators: Array<Pick<VisibleCollaborator, 'id' | 'name' | 'type'>>,
  producer?: string
): ArtifactMember[] {
  // Membership alone is not evidence that someone contributed to this artifact.
  return collaborators
    .filter((item) => item.type !== 'service' && Boolean(producer) && item.name === producer)
    .map((item) => ({ id: item.id, name: item.name, type: item.type }));
}

function buildArtifactActivities({
  producer,
  version,
  createdAt
}: {
  producer?: string;
  version: number;
  createdAt?: string;
}): ArtifactActivityView[] {
  return [
    {
      id: 'recorded',
      actor: producer || '任务执行',
      text: `已记录成果 v${version}`,
      at: createdAt
    }
  ];
}

function defaultArtifactSummary(item: CollaborationReferenceItem): string {
  if (item.officeDocumentId) return '在会话中持续编辑的文档';
  if (item.kind === 'generated') return '任务执行过程中生成的成果';
  return item.title;
}

function artifactTime(artifact: CollaborationArtifact): number {
  const value = artifact.updatedAt || artifact.createdAt;
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

function recencyScore(time: number, now = Date.now()): number {
  if (!time) return 0;
  const days = (now - time) / 86_400_000;
  if (days < 1) return 20;
  if (days < 3) return 12;
  if (days < 7) return 6;
  return 0;
}
