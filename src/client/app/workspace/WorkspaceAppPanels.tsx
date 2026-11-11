import { useHostFeature } from '../../shared/host/useHostFeature';
import { useAuth } from '@keeco/shared/auth';
import { useKnowledgeBases } from '@keeco/plugins/builtin/knowledge/client/hooks';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Clock3, Folder, Users } from 'lucide-react';
import { useState } from 'react';
import { Button, UnifiedSearchInput } from '@keeco/components/basic';
import { MaterialPreviewLayout } from '../../components/advanced/resourceDocument/MaterialPreviewLayout';
import { KnowledgeBaseDetail } from '@keeco/plugins/builtin/knowledge/client/KnowledgeBaseDetail';
import { WorkResultsBrowser } from './WorkResultsBrowser';
import '../desktop/DesktopHome.css';
import { CompactFilesBrowser } from './CompactFilesBrowser';
import { FileSystemExplorer } from './FileSystemExplorer';
import './WorkspaceAppPanels.css';
import { WidgetSections } from './WorkspacePanelPrimitives';

export type FilesSection = 'self' | 'tenant' | 'results';
export const filesPanelHref = (section: FilesSection) => `/files?section=${section}`;

export function FilesPanel({
  section,
  onChange,
  onLocationChange
}: {
  section: FilesSection;
  onChange: (section: FilesSection) => void;
  onLocationChange?: (href: string) => void;
}) {
  useInterfaceLanguage();
  const signedIn = useAuth().status === 'authenticated';
  const navigation = (
    <WidgetSections
      label={interfaceCopy('资料范围')}
      className="os-files-sections"
      value={section}
      onChange={onChange}
      options={[
        { value: 'self', label: interfaceCopy('我的文件'), icon: Folder },
        { value: 'tenant', label: interfaceCopy('共享资料'), icon: Users },
        { value: 'results', label: interfaceCopy('工作成果'), icon: Clock3 }
      ]}
    />
  );
  return (
    <CompactFilesBrowser
      signedIn={signedIn}
      section={section}
      navigation={navigation}
      onLocationChange={onLocationChange}
      scopeContent={section !== 'self' ? <FilesScopeResources section={section} /> : undefined}
    />
  );
}

export function FilesScopeResources({
  section,
  expanded = false
}: {
  section: FilesSection;
  expanded?: boolean;
}) {
  useInterfaceLanguage();
  if (section === 'results') return <WorkResultsBrowser expanded={expanded} />;
  return <SharedKnowledgeBrowser key={section} scope={section} expanded={expanded} />;
}

function SharedKnowledgeBrowser({
  scope,
  expanded
}: {
  scope: 'tenant' | 'self';
  expanded: boolean;
}) {
  const { status } = useAuth();
  const knowledgeAvailable = useHostFeature('knowledge');
  const [search, setSearch] = useState('');
  const [id, setId] = useState<string>();
  const knowledge = useKnowledgeBases(scope, {
    enabled: knowledgeAvailable && status === 'authenticated',
    retry: false
  });
  const items = knowledge.error ? [] : (knowledge.data ?? []);
  const active = items.find((base) => base.id === id);
  return (
    <MaterialPreviewLayout
      onReturn={() => setId(undefined)}
      preview={
        active && (
          <>
            <Button onClick={() => setId(undefined)}>{interfaceCopy('返回资料列表')}</Button>
            <KnowledgeBaseDetail
              scope={scope}
              base={active}
              canManage={false}
              onBack={() => setId(undefined)}
              browseOnly
            />
          </>
        )
      }
    >
      <FileSystemExplorer
        label={interfaceCopy(scope === 'tenant' ? '共享资料' : '个人资料')}
        browse
        compact={!expanded}
        items={items
          .filter((base) =>
            base.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
          )
          .map((base) => ({
            id: base.id,
            name: base.name,
            folder: true,
            type: interfaceCopy('知识库'),
            source: interfaceCopy(scope === 'tenant' ? '团队知识库' : '个人知识库'),
            modified: base.updatedAt ? new Date(base.updatedAt).toLocaleDateString() : undefined,
            size: interfaceCopy('{{v0}} 篇文档', { v0: base.itemCount })
          }))}
        onOpen={(item) => setId(item.id)}
        loading={knowledge.isLoading}
        onRefresh={() => knowledge.refetch()}
        toolbar={
          <UnifiedSearchInput
            aria-label={interfaceCopy('搜索可访问的资料')}
            placeholder={interfaceCopy('搜索可访问的资料')}
            value={search}
            onChange={setSearch}
            allowClear
          />
        }
        error={
          knowledge.error
            ? interfaceCopy(
                [401, 403].includes(knowledge.error.status)
                  ? '没有读取共享资料的权限'
                  : '资料暂时无法加载，请刷新重试'
              )
            : undefined
        }
        emptyText={interfaceCopy(
          !knowledgeAvailable
            ? '当前设备尚未接入团队知识库'
            : search
              ? '没有匹配的资料'
              : '暂无可访问的资料'
        )}
      />
    </MaterialPreviewLayout>
  );
}
