import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { assetDisplayView } from '@keeco/shared/assetLocalization';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useAuth } from '@keeco/shared/auth';
import {
  useAgentCatalog,
  useKnowledgeBases,
  useMatters,
  usePluginCatalogPreview,
  useSelfSkills,
  useSelfWorkflows,
  useStandardPackageSkills
} from '@keeco/shared/hooks';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  ChevronRight,
  Clock3,
  Folder,
  Server,
  Sparkles,
  Users,
  Workflow,
  X
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { applicationCatalog } from '../../shared/applications/catalog';
import { agentMentionNavigationState } from '../agentLaunchNavigation';
import '../desktop/DesktopHome.css';
import { marketPluginHref, marketWorkflowEditorHref } from '../pages/marketRoutes';
import { ApplicationIcon } from './applications';
import { CompactFilesBrowser } from './CompactFilesBrowser';
import { FileSystemExplorer } from './FileSystemExplorer';
import { ResourceExplorer } from './ResourceExplorer';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import './WorkspaceAppPanels.css';
import { QueryMessage, WidgetSections } from './WorkspacePanelPrimitives';

export type FilesSection = 'self' | 'tenant' | 'results';
export type MarketSection =
  'explore' | 'plugins' | 'skills' | 'agents' | 'models' | 'workflows' | 'genui';
export const filesPanelHref = (section: FilesSection) => `/files?section=${section}`;
export const marketPanelHref = (section: MarketSection) =>
  section === 'explore' ? '/market?view=explore' : `/market/${section}`;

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

const categories = (['agents', 'plugins', 'skills', 'workflows'] as const).map((value) => ({
  value,
  title: value === 'agents' ? interfaceCopy('智能体') : applicationCatalog[value].name,
  description: applicationCatalog[value].description,
  icon: applicationCatalog[value].icon
}));
const marketSectionNames: Record<MarketSection, string> = {
  get explore() {
    return interfaceCopy('探索能力');
  },
  get agents() {
    return interfaceCopy('智能体');
  },
  get plugins() {
    return interfaceCopy('插件');
  },
  get skills() {
    return interfaceCopy('技能');
  },
  genui: 'GenUI',
  get workflows() {
    return interfaceCopy('工作流');
  },
  get models() {
    return interfaceCopy('模型');
  }
};
interface MarketPreviewItem {
  id: string;
  title: string;
  description?: string;
  to: string;
  state?: ReturnType<typeof agentMentionNavigationState>;
}

export function MarketPanel({
  section,
  onChange,
  expanded = false,
  children,
  actions
}: {
  section: MarketSection;
  onChange: (section: MarketSection) => void;
  expanded?: boolean;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  useInterfaceLanguage();
  const navigationProvided = useDesktopWindow()?.navigationProvided === true;
  const { status, user } = useAuth();
  const signedIn = status === 'authenticated';
  const [filter, setFilter] = useState({ section, value: '' });
  const filterValue = filter.section === section ? filter.value : '';
  const options = { enabled: signedIn && !expanded, retry: false };
  const plugins = usePluginCatalogPreview(
    user?.tenantId ?? '',
    options.enabled && section === 'plugins'
  );
  const agents = useAgentCatalog(undefined, {
    ...options,
    enabled: options.enabled && section === 'agents'
  });
  const workflows = useSelfWorkflows({
    ...options,
    enabled: options.enabled && section === 'workflows'
  });
  const skills = useSelfSkills({ ...options, enabled: options.enabled && section === 'skills' });
  const packages = useStandardPackageSkills({
    ...options,
    enabled: options.enabled && section === 'skills'
  });
  const ids = new Set((packages.data ?? []).map((item) => item.skillId));
  const skillRows = [
    ...(packages.data ?? []).map((item) => ({
      id: `${item.packageId}:${item.componentId}`,
      title: item.name,
      description: item.description,
      to: item.skillId
        ? `/market/skills?skill=${encodeURIComponent(item.skillId)}`
        : `/market/skills?keyword=${encodeURIComponent(item.name)}`
    })),
    ...(skills.data ?? [])
      .filter((item) => !ids.has(item.id))
      .map((item) => ({
        id: item.id,
        title: item.name,
        description: item.description,
        to: `/market/skills?skill=${encodeURIComponent(item.id)}`
      }))
  ];
  const rows: MarketPreviewItem[] =
    section === 'plugins'
      ? (plugins.data?.items ?? []).map(({ product }) => ({
          id: `${product.sourceNamespace}:${product.packageKey}`,
          title: assetDisplayView(product).name,
          description: assetDisplayView(product).summary,
          to: marketPluginHref(product.packageKey, product.sourceNamespace)
        }))
      : section === 'agents'
        ? (agents.data ?? []).map((agent) => ({
            id: agent.id,
            title: agent.name,
            description: agent.subtitle || agent.description,
            to: '/agent',
            state: agentMentionNavigationState(agent)
          }))
        : section === 'workflows'
          ? (workflows.data ?? []).map((workflow) => ({
              id: workflow.id,
              title: workflow.name,
              description: workflow.description,
              to: marketWorkflowEditorHref(workflow.id)
            }))
          : skillRows;
  const currentQuery =
    section === 'plugins'
      ? plugins
      : section === 'agents'
        ? agents
        : section === 'workflows'
          ? workflows
          : {
              isLoading: skills.isLoading || packages.isLoading,
              error: skills.error || packages.error,
              refetch: () => Promise.all([skills.refetch(), packages.refetch()])
            };
  const keyword = filterValue.trim().toLocaleLowerCase();
  const visibleRows = rows.filter((item) =>
    `${item.title} ${item.description ?? ''}`.toLocaleLowerCase().includes(keyword)
  );
  const category = categories.find((item) => item.value === section);
  if (expanded) {
    const sections = [
      {
        value: 'plugins' as const,
        label: interfaceCopy('插件'),
        icon: applicationCatalog.plugins.icon
      },
      { value: 'skills' as const, label: interfaceCopy('技能'), icon: Sparkles },
      { value: 'genui' as const, label: 'GenUI', icon: Sparkles },
      { value: 'agents' as const, label: interfaceCopy('智能体'), icon: Bot },
      {
        value: 'models' as const,
        label: interfaceCopy('模型'),
        icon: applicationCatalog.models.icon
      },
      { value: 'workflows' as const, label: interfaceCopy('工作流'), icon: Workflow }
    ];
    return (
      <ResourceExplorer
        title={interfaceCopy('应用商店')}
        className="market-explorer"
        showNavigation={!navigationProvided}
        section={section}
        sections={sections}
        onChange={onChange}
        actions={actions}
      >
        {section === 'explore' ? (
          <>
            <div className="market-explore-heading">
              <h1>{interfaceCopy('应用目录')}</h1>
            </div>
            <div className="market-category-grid">
              {[
                ...categories,
                {
                  value: 'genui' as const,
                  title: 'GenUI',
                  description: interfaceCopy('模型生成的交互界面、表单与授权卡片'),
                  icon: Sparkles
                },
                {
                  value: 'models' as const,
                  title: interfaceCopy('模型'),
                  description: applicationCatalog.models.description,
                  icon: applicationCatalog.models.icon
                }
              ].map((item) => (
                <ControlButton key={item.value} onClick={() => onChange(item.value)}>
                  <ApplicationIcon index={0} icon={item.icon} />
                  <strong>{item.title}</strong>
                  <small>{item.description}</small>
                  <ChevronRight size={16} />
                </ControlButton>
              ))}
            </div>
          </>
        ) : (
          children
        )}
      </ResourceExplorer>
    );
  }
  return (
    <>
      {(section !== 'explore' || actions) && (
        <div className="market-widget-toolbar">
          {section !== 'explore' && (
            <ControlButton
              className="market-widget-back"
              htmlType="button"
              onClick={() => onChange('explore')}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              {interfaceCopy('返回能力入口')}
            </ControlButton>
          )}
          {actions}
        </div>
      )}
      {section !== 'explore' && section !== 'models' && signedIn && (
        <label className="market-widget-search">
          <UnifiedSearchInput
            allowClear={false}
            type="search"
            aria-label={interfaceCopy('筛选{{v0}}列表', { v0: marketSectionNames[section] })}
            placeholder={interfaceCopy('筛选当前列表')}
            value={filterValue}
            onChange={(value) => setFilter({ section, value: value })}
          />
          {filterValue && (
            <ControlButton
              htmlType="button"
              aria-label={interfaceCopy('清除筛选')}
              onClick={() => setFilter({ section, value: '' })}
            >
              <X size={13} />
            </ControlButton>
          )}
        </label>
      )}
      <div
        className="os-widget-section"
        role="region"
        aria-label={
          section === 'explore'
            ? interfaceCopy('探索能力')
            : interfaceCopy('{{v0}}列表', { v0: marketSectionNames[section] })
        }
      >
        {section === 'explore' ? (
          <div className="os-market-list compact-market-categories">
            {categories.map((item) => {
              const content = (
                <>
                  <ApplicationIcon index={0} icon={item.icon} className="os-app-icon" />
                  <span>
                    <strong>{item.title}</strong>
                    <small>{item.description}</small>
                  </span>
                  <ChevronRight size={15} />
                </>
              );
              return (
                <ControlButton
                  htmlType="button"
                  key={item.value}
                  data-market-category={item.value}
                  aria-label={interfaceCopy('浏览') + item.title}
                  onClick={() => onChange(item.value)}
                >
                  {content}
                </ControlButton>
              );
            })}
          </div>
        ) : section === 'models' ? (
          <Link className="market-widget-models" to={marketPanelHref('models')}>
            <Server size={22} /> {interfaceCopy(' 浏览模型目录 ')}
            <ArrowRight size={16} />
          </Link>
        ) : (
          <QueryMessage
            signedIn={signedIn}
            loading={currentQuery.isLoading}
            error={currentQuery.error}
            retry={currentQuery.refetch}
            count={visibleRows.length}
            empty={
              keyword
                ? interfaceCopy('没有匹配的结果')
                : interfaceCopy('暂无可用{{v0}}', { v0: marketSectionNames[section] })
            }
            emptyDescription={
              keyword
                ? interfaceCopy('试试其他关键词，或清除筛选。')
                : interfaceCopy('可以切换分类，或打开完整目录浏览。')
            }
          >
            <ul className="market-widget-results">
              {visibleRows.map((item) => (
                <li key={item.id}>
                  <Link to={item.to} state={item.state}>
                    <ApplicationIcon
                      index={0}
                      icon={category?.icon ?? applicationCatalog.market.icon}
                    />
                    <span>
                      <strong>{item.title}</strong>
                      {item.description && <small>{item.description}</small>}
                    </span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </QueryMessage>
        )}
      </div>
      {!expanded && (
        <Link
          to={section === 'explore' ? '/market?view=explore' : marketPanelHref(section)}
          className="os-card-footer"
        >
          <span>
            {section === 'explore'
              ? interfaceCopy('发现适合你的工具')
              : interfaceCopy('查看全部{{v0}}', { v0: marketSectionNames[section] })}
          </span>
          <ArrowRight size={14} />
        </Link>
      )}
    </>
  );
}
