import type { CollaborationReferenceKind } from './collaborationSideItems';
import type { VisibleCollaborator } from './collaborationSideRail';

export type CollaborationWorkspaceSearchKind =
  'userMessage' | 'agentMessage' | 'collaborator' | 'artifact' | 'memory';

export interface CollaborationWorkspaceSearchItem {
  kind: CollaborationWorkspaceSearchKind;
  id: string;
  title: string;
  description?: string;
}

export const collaborationWorkspaceSearchSectionOrder: CollaborationWorkspaceSearchKind[] = [
  'userMessage',
  'agentMessage',
  'collaborator',
  'artifact',
  'memory'
];

export const collaborationWorkspaceSearchSectionLabels: Record<
  CollaborationWorkspaceSearchKind,
  string
> = {
  userMessage: '用户消息',
  agentMessage: '智能体消息',
  collaborator: '参与者',
  artifact: '产物',
  memory: '记忆'
};

export const collaborationWorkspaceSearchLimit = 6;

export function collaborationSearchPreview(content: string, limit = 32): string {
  const normalized = content
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const characters = Array.from(normalized);
  return characters.length > limit ? `${characters.slice(0, limit).join('')}…` : normalized;
}

export function matchesCollaborationWorkspaceSearch(
  item: CollaborationWorkspaceSearchItem,
  keyword: string
): boolean {
  const query = keyword.trim().toLocaleLowerCase();
  if (!query) return true;
  return [item.title, item.description].some((value) =>
    (value ?? '').toLocaleLowerCase().includes(query)
  );
}

export function collectCollaborationWorkspaceSearchItems({
  userMessages,
  agentMessages,
  collaborators,
  artifacts,
  memories
}: {
  userMessages: Array<{ id: string; content: string }>;
  agentMessages: Array<{ id: string; author: string; content: string }>;
  collaborators: Array<Pick<VisibleCollaborator, 'id' | 'name' | 'type' | 'role'>>;
  artifacts: Array<{
    id: string;
    title: string;
    kind: CollaborationReferenceKind;
    detail?: string;
  }>;
  memories: Array<{ id: string; summary: string; source?: string }>;
}): CollaborationWorkspaceSearchItem[] {
  return [
    ...userMessages.flatMap((item) => {
      const title = item.content.replace(/\s+/gu, ' ').trim();
      return title ? [{ kind: 'userMessage' as const, id: item.id, title }] : [];
    }),
    ...agentMessages.flatMap((item) => {
      const title = item.content.replace(/\s+/gu, ' ').trim();
      return title
        ? [
            {
              kind: 'agentMessage' as const,
              id: item.id,
              title,
              description: item.author
            }
          ]
        : [];
    }),
    ...collaborators.map((item) => ({
      kind: 'collaborator' as const,
      id: item.id,
      title: item.name,
      description: collaboratorSearchLabel(item)
    })),
    ...artifacts.map((item) => ({
      kind: 'artifact' as const,
      id: item.id,
      title: item.title,
      description: item.detail || artifactSearchLabel(item.kind)
    })),
    ...memories.flatMap((item) => {
      const title = collaborationSearchPreview(item.summary, 80);
      return title
        ? [
            {
              kind: 'memory' as const,
              id: item.id,
              title,
              description: memorySearchLabel(item.source)
            }
          ]
        : [];
    })
  ];
}

export function selectCollaborationWorkspaceSearchItems(
  items: CollaborationWorkspaceSearchItem[],
  keyword: string
): CollaborationWorkspaceSearchItem[] {
  return collaborationWorkspaceSearchSectionOrder.flatMap((kind) =>
    items
      .filter((item) => item.kind === kind && matchesCollaborationWorkspaceSearch(item, keyword))
      .slice(0, collaborationWorkspaceSearchLimit)
  );
}

export function groupCollaborationWorkspaceSearchItems(
  items: CollaborationWorkspaceSearchItem[]
): Array<{
  kind: CollaborationWorkspaceSearchKind;
  label: string;
  items: CollaborationWorkspaceSearchItem[];
}> {
  return collaborationWorkspaceSearchSectionOrder
    .map((kind) => ({
      kind,
      label: collaborationWorkspaceSearchSectionLabels[kind],
      items: items.filter((item) => item.kind === kind)
    }))
    .filter((section) => section.items.length > 0);
}

function collaboratorSearchLabel(item: Pick<VisibleCollaborator, 'type' | 'role'>): string {
  if (item.type === 'agent') return '智能体';
  if (item.type === 'service') return '服务';
  if (item.role === 'owner') return '所有者';
  if (item.role === 'coordinator') return '协调人';
  return '成员';
}

function artifactSearchLabel(kind: CollaborationReferenceKind): string {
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
    default:
      return '产物';
  }
}

function memorySearchLabel(source?: string): string {
  if (source === 'recall') return '已召回';
  if (source === 'append' || source === 'write') return '已写入';
  return '会话记忆';
}
