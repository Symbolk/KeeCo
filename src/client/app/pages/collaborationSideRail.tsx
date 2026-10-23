import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { Button, Empty, List } from '@keeco/components/basic';
import type { ReactNode } from 'react';
import type { CollaboratorView } from '@keeco/shared/api';
import type { CollaborationMemoryItem, CollaborationReferenceItem } from './collaborationSideItems';
import { COLLABORATION_HOST_NAME } from './collaborationHost';

export type CollaborationSideTab = 'status' | 'memory' | 'references';

export interface VisibleCollaborator {
  id: string;
  type: 'human' | 'agent' | 'service';
  name: string;
  role: string;
  principal?: CollaboratorView['principal'];
  pending?: boolean;
  removable: boolean;
}

export function listVisibleCollaborators({
  collaborators,
  participantNames,
  agentNamesById,
  humanCollaboratorName,
  currentUserId
}: {
  collaborators?: CollaboratorView[];
  participantNames: string[];
  agentNamesById: ReadonlyMap<string, string>;
  humanCollaboratorName: string;
  currentUserId?: string;
}): VisibleCollaborator[] {
  const currentMember = collaborators?.find(
    (item) =>
      item.principal.type === 'human' &&
      item.principal.id === currentUserId &&
      item.status === 'active' &&
      item.scope === 'collaboration'
  );
  const canManage = Boolean(currentMember);
  const visibleCollaborators: VisibleCollaborator[] = (collaborators ?? [])
    .filter((item) => item.status === 'active' || item.status === 'invited')
    .map((item) => ({
      id: `${item.principal.type}:${item.principal.id}`,
      type: item.principal.type,
      name:
        item.principal.type === 'human' &&
        item.principal.id === currentUserId &&
        (!item.displayName || item.displayName === item.principal.id)
          ? humanCollaboratorName
          : item.principal.type === 'agent' &&
              (!item.displayName || item.displayName === item.principal.id)
            ? agentNamesById.get(item.principal.id) || item.principal.id
            : item.displayName || item.principal.id,
      role: item.role,
      principal: item.principal,
      pending: item.status === 'invited',
      removable:
        canManage &&
        (item.principal.type === 'agent' ||
          (item.principal.type === 'human' && item.principal.id !== currentUserId))
    }))
    .filter((item) => item.name !== COLLABORATION_HOST_NAME);
  // Names from historical runs are not membership identities. Once membership
  // loads, it is authoritative, including removed members and an empty list.
  if (collaborators === undefined) {
    visibleCollaborators.unshift({
      id: 'human:current',
      type: 'human',
      name: humanCollaboratorName,
      role: 'owner',
      removable: false
    });
    for (const name of new Set(participantNames)) {
      if (name === COLLABORATION_HOST_NAME) continue;
      visibleCollaborators.push({
        id: `agent:${name}`,
        type: 'agent',
        name,
        role: 'contributor',
        removable: false
      });
    }
  }
  return visibleCollaborators;
}

export function CollaborationSideRail({
  collapsed,
  active,
  memories,
  references,
  statusContent,
  onPreviewReference
}: {
  collapsed: boolean;
  active: CollaborationSideTab;
  memories: CollaborationMemoryItem[];
  references: CollaborationReferenceItem[];
  statusContent: ReactNode;
  onPreviewReference: (item: CollaborationReferenceItem) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (collapsed) return null;

  return (
    <div className="agent-home-status-body">
      {active === 'status' ? statusContent : null}
      {active === 'memory' ? <CollaborationMemorySection items={memories} /> : null}
      {active === 'references' ? (
        <CollaborationReferenceSection items={references} onPreview={onPreviewReference} />
      ) : null}
    </div>
  );
}

export function CollaborationMemorySection({ items }: { items: CollaborationMemoryItem[] }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const latest = items.reduce<string | undefined>((current, item) => {
    if (!item.occurredAt) return current;
    return !current || item.occurredAt > current ? item.occurredAt : current;
  }, undefined);

  return (
    <section
      className="agent-home-memory-announcement"
      data-control="session-memory"
      aria-label={interfaceCopy('会话记忆')}
    >
      <header className="agent-home-memory-announcement-head">
        <h2>{interfaceCopy('会话记忆')}</h2>
        <small>
          {items.length
            ? interfaceCopy('{{v0}} 条{{v1}}', {
                v0: items.length,
                v1: latest ? ` · ${formatMemoryUpdatedAt(latest)}` : ''
              })
            : interfaceCopy('尚未写入')}
        </small>
      </header>
      {items.length ? (
        <List
          size="small"
          dataSource={items}
          rowKey={(item) => item.id}
          renderItem={(item) => (
            <List.Item>
              <List.Item.Meta
                title={item.summary}
                description={`${memorySourceLabel(item.source)}${item.layer ? ` · ${item.layer}` : ''}`}
              />
            </List.Item>
          )}
        />
      ) : (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={interfaceCopy('查看当前会话检索和保存的记忆，了解任务使用了哪些上下文。')}
        />
      )}
    </section>
  );
}

export function CollaborationReferenceSection({
  items,
  onPreview
}: {
  items: CollaborationReferenceItem[];
  onPreview: (item: CollaborationReferenceItem) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (!items.length) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={interfaceCopy('上传的文件、引用的消息，以及执行过程产生的文件会汇总在这里。')}
      />
    );
  }
  return (
    <List
      size="small"
      aria-label={interfaceCopy('引用与附件')}
      dataSource={items}
      rowKey={(item) => item.id}
      renderItem={(item) => (
        <List.Item
          extra={
            <Button
              type="link"
              size="small"
              aria-label={interfaceCopy('查看{{v0}} {{v1}}', {
                v0: referenceKindLabel(item.kind),
                v1: item.title
              })}
              onClick={() => onPreview(item)}
            >
              {interfaceCopy('查看')}
            </Button>
          }
        >
          <List.Item.Meta
            title={item.title}
            description={[item.detail ?? referenceKindLabel(item.kind), item.mediaType]
              .filter(Boolean)
              .join(' · ')}
          />
        </List.Item>
      )}
    />
  );
}

function memorySourceLabel(source: CollaborationMemoryItem['source']): string {
  switch (source) {
    case 'recall':
      return '已召回';
    case 'append':
    case 'write':
      return '已写入';
    default:
      return '记忆';
  }
}

function referenceKindLabel(kind: CollaborationReferenceItem['kind']): string {
  switch (kind) {
    case 'upload':
      return '上传附件';
    case 'citation':
      return '引用消息';
    case 'agent':
      return '智能体';
    case 'skill':
      return 'Skill';
    case 'workflow':
      return '工作流';
    default:
      return '生成文件';
  }
}

function formatMemoryUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `最近更新 ${date.toLocaleString(interfaceLocale(), {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })}`;
}
