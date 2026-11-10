import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { ApplicationSurface } from '../plugins/runtime';
import { scopedMemorySections } from '@keeco/plugins/builtin/memory/client';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Users } from 'lucide-react';
import type { KnowledgeBase } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { useKnowledgeBases } from '@keeco/shared/hooks';
import { ResourceExplorer, ExplorerLayoutSwitch, type ExplorerSection } from './ResourceExplorer';
import { ApplicationIcon } from './applications';
import { QueryMessage } from './WorkspacePanelPrimitives';

export const knowledgeSections: ExplorerSection<'self' | 'tenant'>[] = [
  {
    value: 'self',
    get label() {
      return interfaceCopy('我的知识库');
    },
    icon: BookOpen
  },
  {
    value: 'tenant',
    get label() {
      return interfaceCopy('团队知识库');
    },
    icon: Users
  }
];
export type MemorySection = 'global' | 'team' | 'personal' | 'agent' | 'project';
export const memorySections = scopedMemorySections;
export {
  automationSections,
  automationSectionHref,
  type AutomationSection
} from '@keeco/automation/client';
export const memorySectionHref = (section: MemorySection) => `/memory/personal?section=${section}`;

export function KnowledgeEntries({
  items,
  layout,
  onOpen,
  renderAction
}: {
  items: KnowledgeBase[];
  layout: 'grid' | 'list';
  onOpen: (base: KnowledgeBase) => void;
  renderAction?: (base: KnowledgeBase) => React.ReactNode;
}) {
  useInterfaceLanguage();
  return (
    <div className="knowledge-entries" data-layout={layout}>
      {items.map((item) => (
        <article className="knowledge-entry" key={item.id}>
          <ControlButton
            className="knowledge-entry-open"
            htmlType="button"
            onClick={() => onOpen(item)}
          >
            <ApplicationIcon index={1} />
            <span className="knowledge-entry-copy">
              <strong>{item.name}</strong>
              <small>
                {item.itemCount} {interfaceCopy(' 篇文档')}
                {!item.enabled ? interfaceCopy(' · 已停用') : ''}
              </small>
            </span>
          </ControlButton>
          {renderAction && <div className="knowledge-entry-delete">{renderAction(item)}</div>}
        </article>
      ))}
    </div>
  );
}

export function CompactKnowledgePanel({
  onLocationChange
}: {
  onLocationChange: (href: string) => void;
}) {
  useInterfaceLanguage();
  const signedIn = useAuth().status === 'authenticated';
  const [scope, setScope] = useState<'self' | 'tenant'>('self');
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const [selected, setSelected] = useState<KnowledgeBase>();
  const query = useKnowledgeBases(scope, { enabled: signedIn, retry: false });
  const href = `/knowledge?scope=${scope}&layout=${layout}${selected ? `&id=${encodeURIComponent(selected.id)}` : ''}`;
  useEffect(() => onLocationChange(href), [href, onLocationChange]);
  return (
    <ResourceExplorer
      compact
      title={interfaceCopy('知识库')}
      section={scope}
      sections={knowledgeSections}
      onChange={(next) => {
        setScope(next);
        setSelected(undefined);
      }}
      path={selected?.name}
      actions={<ExplorerLayoutSwitch value={layout} onChange={setLayout} />}
      footer={
        <>
          <span>
            {query.data?.length ?? 0} {interfaceCopy(' 个知识库')}
          </span>
          <Link to={href}>
            {selected ? interfaceCopy('查看文档') : interfaceCopy('管理知识库')}
          </Link>
        </>
      }
    >
      <QueryMessage
        signedIn={signedIn}
        loading={query.isLoading}
        error={query.error}
        retry={query.refetch}
        count={query.data?.length ?? 0}
        empty={interfaceCopy('把常用资料整理成知识库')}
      >
        {selected ? (
          <div className="compact-resource-detail">
            <ControlButton onClick={() => setSelected(undefined)}>
              {interfaceCopy('返回知识库')}
            </ControlButton>
            <h3>{selected.name}</h3>
            <p>{selected.description || interfaceCopy('这个知识库还没有描述。')}</p>
            <small>
              {selected.itemCount} {interfaceCopy(' 篇文档')}
            </small>
          </div>
        ) : (
          <KnowledgeEntries items={query.data ?? []} layout={layout} onOpen={setSelected} />
        )}
      </QueryMessage>
    </ResourceExplorer>
  );
}

export function CompactMemoryPanel({
  onLocationChange
}: {
  onLocationChange: (href: string) => void;
}) {
  return (
    <ApplicationSurface
      slot="resource.preview"
      id="memory.preview"
      onLocationChange={onLocationChange}
    />
  );
}

export function CompactAutomationPanel({
  onLocationChange
}: {
  onLocationChange: (href: string) => void;
}) {
  return (
    <ApplicationSurface
      slot="resource.preview"
      id="automation.preview"
      onLocationChange={onLocationChange}
    />
  );
}
