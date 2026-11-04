import { useAuth } from '@keeco/shared/auth';
import { useKnowledgeBases, useMatters } from '@keeco/shared/hooks';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Clock3, Folder, Users } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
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
  const navigate = useNavigate();
  const signedIn = useAuth().status === 'authenticated';
  const knowledge = useKnowledgeBases(section === 'tenant' ? 'tenant' : 'self', {
    enabled: signedIn && section !== 'results',
    retry: false
  });
  const tasks = useMatters(
    { limit: expanded ? 30 : 8, relationship: 'all' },
    { enabled: signedIn && section === 'results', retry: false }
  );
  const rows =
    section === 'results'
      ? (tasks.data?.data ?? []).map((task) => ({
          id: task.matterId,
          title: task.title,
          to: `/matter?matterId=${encodeURIComponent(task.matterId)}`
        }))
      : (knowledge.data ?? []).map((base) => ({
          id: base.id,
          title: base.name,
          description: interfaceCopy('{{v0}} 篇文档', { v0: base.itemCount }),
          to: `/knowledge?scope=${section}&id=${encodeURIComponent(base.id)}`
        }));

  const query = section === 'results' ? tasks : knowledge;
  return (
    <FileSystemExplorer
      label={
        section === 'tenant'
          ? interfaceCopy('共享资料')
          : section === 'results'
            ? interfaceCopy('工作成果')
            : interfaceCopy('个人资料')
      }
      compact={!expanded}
      items={rows.map((row) => ({ ...row, name: row.title, folder: true }))}
      onOpen={(item) => navigate(item.to)}
      onRefresh={() => query.refetch()}
      loading={query.isLoading}
      error={query.error ? interfaceCopy('资料暂时无法加载，请刷新重试') : undefined}
    />
  );
}
