import { CollaborationDetailPanel as Drawer } from './CollaborationDetailPanel';
import { Dropdown, Empty, Select, Skeleton, Tabs } from 'antd';
import {
  Check,
  Code2,
  Eye,
  FileText,
  FolderOpen,
  Image,
  Link2,
  MoreHorizontal,
  Plus,
  Puzzle,
  Table2
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type {
  CollaborationRunView,
  ExecutionPluginCatalogItemView,
  MatterView,
  PluginCombinationView
} from '@tlaic/shared/api';
import { useCollaborationPluginCatalog } from '@tlaic/shared/hooks';
import {
  CatalogBrowseControls,
  CatalogItem,
  CatalogViewControls,
  useResponsiveDrawerWidth
} from '@tlaic/shared/ui';
import type { CollaborationReferenceItem } from './collaborationSideItems';
import {
  normalizeCombination,
  PluginCombinationModal,
  type PluginCombinationAgent
} from './PluginCombinationModal';
import { PluginDetailDrawer } from './PluginDetailDrawer';
import {
  PluginGlyph,
  executionPluginCatalogItemData,
  pluginCategoryLabel
} from './pluginPresentation';
import { pluginSupportsConfiguration } from './pluginConfigurationPresentation';
import './collaborationMemberWorkspace.css';
import './collaborationArtifactWorkspace.css';
import './collaborationKnowledgeWorkspaces.css';
import './collaborationCatalogList.css';

type MaterialKind = 'all' | 'document' | 'image' | 'sheet' | 'pdf' | 'code' | 'link' | 'other';
type MaterialSort = 'recent' | 'name';

const MATERIAL_KINDS: Array<{ value: MaterialKind; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'document', label: '文档' },
  { value: 'image', label: '图片' },
  { value: 'sheet', label: '表格' },
  { value: 'pdf', label: 'PDF' },
  { value: 'code', label: '代码' },
  { value: 'link', label: '链接' },
  { value: 'other', label: '其他' }
];

const MATERIAL_SOURCE_LABELS: Record<CollaborationReferenceItem['kind'], string> = {
  upload: '上传',
  citation: '引用',
  generated: '生成',
  agent: '智能体',
  skill: '技能',
  workflow: '工作流'
};

const MATERIAL_KIND_ICONS = {
  document: FileText,
  image: Image,
  sheet: Table2,
  pdf: FileText,
  code: Code2,
  link: Link2,
  other: FolderOpen
} as const;

const MATERIAL_DRAWER_TITLE_ID = 'collaboration-material-drawer-title';
const ABILITY_DRAWER_TITLE_ID = 'collaboration-ability-drawer-title';

export function materialKindOf(item: CollaborationReferenceItem): Exclude<MaterialKind, 'all'> {
  const media = (item.mediaType ?? '').toLowerCase();
  const title = (item.fileName ?? item.attachment?.name ?? item.title).toLowerCase();
  if (item.kind === 'citation') return 'link';
  if (media.includes('pdf') || title.endsWith('.pdf')) return 'pdf';
  if (media.startsWith('image/')) return 'image';
  if (media.includes('sheet') || media.includes('excel') || /\.xlsx?$/.test(title)) return 'sheet';
  if (
    media.includes('word') ||
    media.includes('document') ||
    media.includes('presentation') ||
    media.startsWith('text/') ||
    /\.(docx?|pptx?|md|txt)$/.test(title)
  ) {
    return 'document';
  }
  if (/\.(ts|tsx|js|jsx|py|java|go|rs|c|cpp|json|ya?ml|sh)$/.test(title)) return 'code';
  if (item.officeDocumentId) return 'document';
  return 'other';
}

function formatBytes(size?: number) {
  if (!size || size <= 0) return '—';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function formatMaterialTime(item: CollaborationReferenceItem) {
  const source = item.updatedAt || item.attachment?.createdAt;
  if (!source) return '';
  const date = new Date(source);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function materialKindLabel(kind: Exclude<MaterialKind, 'all'>) {
  return MATERIAL_KINDS.find((entry) => entry.value === kind)?.label ?? '其他';
}

function toggleCollaborationPlugin(
  combination: PluginCombinationView,
  pluginId: string
): PluginCombinationView {
  const selected = combination.collaborationPluginIds.includes(pluginId);
  const collaborationPluginIds = selected
    ? combination.collaborationPluginIds.filter((id) => id !== pluginId)
    : [...combination.collaborationPluginIds, pluginId];
  const agentOverrides = combination.agentOverrides
    .map((item) => ({
      ...item,
      addPluginIds: item.addPluginIds.filter((id) => id !== pluginId),
      excludePluginIds: selected
        ? item.excludePluginIds.filter((id) => id !== pluginId)
        : item.excludePluginIds
    }))
    .filter((item) => item.addPluginIds.length || item.excludePluginIds.length);
  return normalizeCombination({ collaborationPluginIds, agentOverrides });
}

/** 协作资料：引用与上传材料的统一资料库视图。 */
export function CollaborationMaterialWorkspace({
  items,
  onManage,
  onOpen,
  onCompose,
  onSearch,
  allowExternal = true
}: {
  items: CollaborationReferenceItem[];
  matters?: MatterView[];
  onManage?: (item: CollaborationReferenceItem) => void;
  onOpen?: (item: CollaborationReferenceItem) => void;
  onCompose?: () => void;
  onSearch?: (query: string) => void;
  allowExternal?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<MaterialKind>('all');
  const [sort, setSort] = useState<MaterialSort>('recent');
  const [layout, setLayout] = useState<'list' | 'grid'>('list');
  const [folder, setFolder] = useState<string>();
  const folders = useMemo(
    () => [
      ...new Set(
        items.map((item) => item.folderPath).filter((value): value is string => Boolean(value))
      )
    ],
    [items]
  );
  const [detailId, setDetailId] = useState<string>();
  const drawerWidth = useResponsiveDrawerWidth('44vw');

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const next = items.filter((item) => {
      if (folder && item.folderPath !== folder) return false;
      if (kind !== 'all' && materialKindOf(item) !== kind) return false;
      if (!keyword) return true;
      return (
        item.title.toLowerCase().includes(keyword) ||
        (item.detail ?? '').toLowerCase().includes(keyword) ||
        (item.summary ?? '').toLowerCase().includes(keyword) ||
        (item.tags ?? []).some((tag) => tag.toLowerCase().includes(keyword))
      );
    });
    return [...next].sort((left, right) => {
      if (sort === 'name') return left.title.localeCompare(right.title, 'zh-CN');
      return (right.updatedAt || right.attachment?.createdAt || '').localeCompare(
        left.updatedAt || left.attachment?.createdAt || ''
      );
    });
  }, [items, kind, query, sort, folder]);

  const detail = items.find((item) => item.id === detailId);
  const related = useMemo(
    () =>
      detail?.runId
        ? items.filter((item) => item.id !== detail.id && item.runId === detail.runId).slice(0, 8)
        : [],
    [detail, items]
  );

  function openDetail(item: CollaborationReferenceItem) {
    setDetailId(item.id);
  }

  return (
    <section
      className="collaboration-member-workspace collaboration-material-workspace"
      aria-label="协作资料"
    >
      <div className="collaboration-workspace-content">
        <CatalogBrowseControls
          searchLabel="搜索资料"
          searchPlaceholder="搜索资料（文件名、内容、标签...）"
          searchValue={query}
          onSearchChange={(value) => {
            setQuery(value);
            onSearch?.(value);
          }}
          filterLabel="资料类型筛选"
          options={MATERIAL_KINDS}
          value={kind}
          onFilterChange={setKind}
          searchActions={
            <>
              <CatalogViewControls
                label="资料"
                sort={sort}
                sortOptions={[
                  { value: 'recent', label: '最近更新' },
                  { value: 'name', label: '按名称' }
                ]}
                onSortChange={setSort}
                layout={layout}
                onLayoutChange={setLayout}
              />
              {onCompose && allowExternal ? (
                <button className="collaboration-member-btn" type="button" onClick={onCompose}>
                  <Link2 size={14} /> 添加外部资料
                </button>
              ) : null}
              {onCompose ? (
                <button
                  type="button"
                  className="collaboration-member-btn is-primary"
                  onClick={onCompose}
                >
                  <Plus size={14} aria-hidden /> 添加资料
                </button>
              ) : null}
            </>
          }
        />

        {folders.length ? (
          <div className="material-folder-grid" aria-label="资料文件夹">
            {folders.map((name) => (
              <button
                key={name}
                type="button"
                className="material-folder-card"
                aria-pressed={folder === name}
                onClick={() => setFolder(folder === name ? undefined : name)}
              >
                <span className="cwk-mark">
                  <FolderOpen size={24} />
                </span>
                <strong>{name}</strong>
                <small>{items.filter((item) => item.folderPath === name).length} 个文件</small>
              </button>
            ))}
          </div>
        ) : null}
        {folder ? (
          <div className="material-view-controls">
            {folder ? (
              <button
                className="collaboration-member-btn"
                type="button"
                onClick={() => setFolder(undefined)}
              >
                全部资料 / {folder} ×
              </button>
            ) : (
              <span />
            )}
          </div>
        ) : null}
        {filtered.length === 0 ? (
          <section className="collaboration-member-section" aria-label="资料列表">
            <header>
              <div>
                <strong>资料列表</strong>
                <small>上传文件或在对话中引用内容后，会沉淀到这里</small>
              </div>
            </header>
            <div className="collaboration-member-table-empty">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  <span>
                    <strong>
                      {items.length === 0 ? '还没有协作资料' : '没有符合筛选条件的资料'}
                    </strong>
                    <small>
                      {items.length === 0
                        ? '回到聊天上传文件，或引用一条消息，资料会出现在这里'
                        : '调整类型或搜索关键词后再试'}
                    </small>
                  </span>
                }
              />
              {items.length === 0 && onCompose ? (
                <button
                  className="collaboration-member-btn is-soft"
                  type="button"
                  onClick={onCompose}
                >
                  <Plus size={14} aria-hidden /> 回到聊天添加
                </button>
              ) : null}
            </div>
          </section>
        ) : (
          <>
            <section className="collaboration-member-section" aria-label="全部资料">
              <header>
                <div>
                  <strong>全部资料</strong>
                  <small>协作中使用的文件与引用</small>
                </div>
              </header>

              <div
                className="collaboration-catalog-list"
                data-layout={layout}
                aria-label="协作资料列表"
              >
                {filtered.map((item) => {
                  const kindValue = materialKindOf(item);
                  return (
                    <CatalogItem
                      key={item.id}
                      ariaLabel={`查看资料 ${item.title}`}
                      item={{
                        title: item.title,
                        description: item.summary || item.detail || item.fileName || '暂无资料摘要',
                        icon: <MaterialMark item={item} />,
                        source: MATERIAL_SOURCE_LABELS[item.kind],
                        status: materialKindLabel(kindValue),
                        tags: [...(item.folderPath ? [item.folderPath] : []), ...(item.tags ?? [])],
                        meta: `${item.updatedByName || '—'} · ${formatMaterialTime(item) || '—'} · ${formatBytes(item.sizeBytes)}`
                      }}
                      onOpen={() => openDetail(item)}
                      actions={
                        <Dropdown
                          trigger={['click']}
                          menu={{
                            items: [
                              ...(onManage ? [{ key: 'manage', label: '编辑资源信息' }] : []),
                              {
                                key: 'detail',
                                icon: <Eye size={14} aria-hidden />,
                                label: '查看详情'
                              },
                              ...(onOpen
                                ? [
                                    {
                                      key: 'open',
                                      icon: <FolderOpen size={14} aria-hidden />,
                                      label: '打开'
                                    }
                                  ]
                                : [])
                            ],
                            onClick: ({ key, domEvent }) => {
                              domEvent.stopPropagation();
                              if (key === 'manage') onManage?.(item);
                              if (key === 'detail') openDetail(item);
                              if (key === 'open') onOpen?.(item);
                            }
                          }}
                        >
                          <button
                            type="button"
                            className="collaboration-member-more"
                            aria-label={`${item.title} 的更多操作`}
                            onClick={(event) => event.stopPropagation()}
                          >
                            <MoreHorizontal size={16} aria-hidden />
                          </button>
                        </Dropdown>
                      }
                    />
                  );
                })}
              </div>
            </section>
          </>
        )}
      </div>
      <Drawer
        className="collaboration-member-drawer"
        size={drawerWidth}
        open={Boolean(detail)}
        onClose={() => setDetailId(undefined)}
        destroyOnHidden
        title={<span id={MATERIAL_DRAWER_TITLE_ID}>资料详情</span>}
        aria-label="资料详情"
        aria-labelledby={MATERIAL_DRAWER_TITLE_ID}
        extra={
          detail && onOpen ? (
            <button
              type="button"
              className="collaboration-member-btn is-primary"
              aria-label="打开资料"
              onClick={() => onOpen(detail)}
            >
              打开
            </button>
          ) : null
        }
      >
        {detail ? (
          <div className="collaboration-member-drawer-body">
            <header className="collaboration-member-drawer-head">
              <div className="material-detail-cover">
                <MaterialPreview item={detail} />
              </div>
              <div className="collaboration-member-drawer-identity">
                <h3>{detail.title}</h3>
                <p className="collaboration-member-drawer-presence">
                  {materialKindLabel(materialKindOf(detail))} ·{' '}
                  {MATERIAL_SOURCE_LABELS[detail.kind]}
                </p>
              </div>
            </header>
            <Tabs
              className="collaboration-member-drawer-tabs app-page-tabs"
              defaultActiveKey="overview"
              items={[
                {
                  key: 'overview',
                  label: '详情',
                  children: (
                    <div className="collaboration-member-drawer-sections">
                      <section className="collaboration-member-drawer-card" aria-label="文件信息">
                        <h4>文件信息</h4>
                        <dl>
                          <div>
                            <dt>类型</dt>
                            <dd>{materialKindLabel(materialKindOf(detail))}</dd>
                          </div>
                          <div>
                            <dt>大小</dt>
                            <dd>{formatBytes(detail.sizeBytes)}</dd>
                          </div>
                          <div>
                            <dt>来源</dt>
                            <dd>{MATERIAL_SOURCE_LABELS[detail.kind]}</dd>
                          </div>
                          <div>
                            <dt>更新时间</dt>
                            <dd>{formatMaterialTime(detail) || '—'}</dd>
                          </div>
                          {detail.folderPath ? (
                            <div>
                              <dt>位置</dt>
                              <dd>
                                /{detail.folderPath}/{detail.title}
                              </dd>
                            </div>
                          ) : null}
                          {detail.updatedByName ? (
                            <div>
                              <dt>更新人</dt>
                              <dd>{detail.updatedByName}</dd>
                            </div>
                          ) : null}
                        </dl>
                      </section>
                      {detail.tags?.length ? (
                        <section className="collaboration-member-drawer-card">
                          <h4>标签</h4>
                          <div className="material-detail-tags">
                            {detail.tags.map((tag) => (
                              <span className="collaboration-member-role is-member" key={tag}>
                                {tag}
                              </span>
                            ))}
                          </div>
                        </section>
                      ) : null}
                      <section className="collaboration-member-drawer-card" aria-label="资料简介">
                        <h4>资料简介</h4>
                        <p className="collaboration-member-drawer-memory-text">
                          {detail.summary ||
                            detail.detail ||
                            detail.content ||
                            '此资料还没有简介。'}
                        </p>
                      </section>
                    </div>
                  )
                },
                {
                  key: 'relations',
                  label: related.length ? `关联 ${related.length}` : '关联',
                  children: related.length ? (
                    <div className="collaboration-catalog-list" data-layout="list">
                      {related.map((item) => (
                        <CatalogItem
                          key={item.id}
                          item={{
                            title: item.title,
                            description: item.summary || '暂无资料摘要',
                            icon: <FileText size={20} aria-hidden />,
                            source: MATERIAL_SOURCE_LABELS[item.kind],
                            tags: ['关联资料']
                          }}
                          ariaLabel={`查看资料 ${item.title}`}
                          onOpen={() => openDetail(item)}
                          actions={
                            <button
                              type="button"
                              className="collaboration-member-item-open"
                              onClick={() => openDetail(item)}
                            >
                              查看
                            </button>
                          }
                        />
                      ))}
                    </div>
                  ) : (
                    <Empty description="还没有与这份资料同时出现的关联内容" />
                  )
                }
              ]}
            />
          </div>
        ) : null}
      </Drawer>
    </section>
  );
}

/** 协作能力：目录、启用状态与搭配管理的统一视图。 */
export function CollaborationAbilityWorkspace({
  combination,
  agents,
  onCombinationChange
}: {
  run?: CollaborationRunView;
  combination: PluginCombinationView;
  agents: PluginCombinationAgent[];
  onCombinationChange: (combination: PluginCombinationView) => void;
  onPluginCountChange?: (count: number) => void;
}) {
  const catalog = useCollaborationPluginCatalog();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [scene, setScene] = useState('全部');
  const [provider, setProvider] = useState('all');
  const [status, setStatus] = useState<'all' | 'enabled' | 'available'>('all');
  const [sort, setSort] = useState<'default' | 'name'>('default');
  const [layout, setLayout] = useState<'list' | 'grid'>('list');
  const [detailId, setDetailId] = useState<string>();
  const [configPlugin, setConfigPlugin] = useState<ExecutionPluginCatalogItemView | null>(null);
  const [combinationOpen, setCombinationOpen] = useState(false);
  const drawerWidth = useResponsiveDrawerWidth('44vw');

  const items = catalog.data?.items ?? [];
  const enabledIdList = combination.collaborationPluginIds;
  const enabledIds = useMemo(() => new Set(enabledIdList), [enabledIdList]);

  const categories = useMemo(() => {
    const labels = new Map<string, string>();
    for (const item of items) {
      const key = item.category || item.contract || 'other';
      if (!labels.has(key)) labels.set(key, pluginCategoryLabel(item));
    }
    return [...labels.entries()];
  }, [items]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const next = items.filter((item) => {
      const enabled = enabledIds.has(item.id);
      if (scene !== '全部' && abilityScene(item) !== scene) return false;
      if (provider !== 'all' && item.providerName !== provider) return false;
      if (category !== 'all' && (item.category || item.contract) !== category) return false;
      if (status === 'enabled' && !enabled) return false;
      if (status === 'available' && enabled) return false;
      if (!keyword) return true;
      return (
        item.name.toLowerCase().includes(keyword) ||
        item.summary.toLowerCase().includes(keyword) ||
        pluginCategoryLabel(item).toLowerCase().includes(keyword)
      );
    });
    return sort === 'name'
      ? [...next].sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))
      : next;
  }, [items, category, query, status, enabledIds, scene, provider, sort]);

  const readyCount = items.filter((item) => item.availability === 'ready').length;
  const recommended = useMemo(
    () => filtered.filter((item) => item.availability === 'ready' && item.selectable).slice(0, 4),
    [filtered]
  );
  const detail = items.find((item) => item.id === detailId);
  const loading = catalog.isLoading && items.length === 0;

  function toggle(plugin: ExecutionPluginCatalogItemView) {
    if (!enabledIds.has(plugin.id) && !plugin.selectable) return;
    onCombinationChange(toggleCollaborationPlugin(combination, plugin.id));
  }

  return (
    <section
      className="collaboration-member-workspace collaboration-ability-workspace"
      aria-label="协作能力"
    >
      <div className="collaboration-workspace-content">
        <header className="collaboration-workspace-intro">
          <Puzzle size={40} aria-hidden />
          <div>
            <h2>让协作更有能力</h2>
            <p>按需使用智能体、技能、工具和工作流，一起完成更复杂的任务。</p>
          </div>
          <div className="ability-banner-controls">
            <button
              type="button"
              className="collaboration-member-btn is-primary"
              onClick={() => setCombinationOpen(true)}
            >
              <Puzzle size={14} aria-hidden /> 管理搭配
            </button>
          </div>
        </header>
        <div className="collaboration-member-stats">
          <StatCard
            icon={<Puzzle size={17} />}
            tone="primary"
            title="可用能力"
            value={items.length}
          >
            企业与公共能力
          </StatCard>
          <StatCard
            icon={<Check size={17} />}
            tone="success"
            title="已启用"
            value={items.filter((item) => enabledIds.has(item.id)).length}
          >
            当前协作可用
          </StatCard>
          <StatCard icon={<FolderOpen size={17} />} tone="warning" title="就绪" value={readyCount}>
            配置完成，可以使用
          </StatCard>
          <StatCard
            icon={<Puzzle size={17} />}
            tone="runtime"
            title="能力分类"
            value={categories.length}
          >
            按用途归类
          </StatCard>
        </div>

        <CatalogBrowseControls
          searchLabel="搜索能力"
          searchPlaceholder="搜索能力名称、介绍或分类"
          searchValue={query}
          onSearchChange={setQuery}
          filterLabel="能力分类筛选"
          options={[
            { value: 'all', label: `全部（${items.length}）` },
            ...categories.map(([value, label]) => ({
              value,
              label: `${label}（${items.filter((item) => (item.category || item.contract) === value).length}）`
            }))
          ]}
          value={category}
          onFilterChange={setCategory}
          searchActions={
            <>
              <CatalogViewControls
                label="能力"
                sort={sort}
                sortOptions={[
                  { value: 'default', label: '默认排序' },
                  { value: 'name', label: '名称排序' }
                ]}
                onSortChange={setSort}
                layout={layout}
                onLayoutChange={setLayout}
              />
              <Select
                className="collaboration-member-role-select"
                value={status}
                onChange={setStatus}
                options={[
                  { value: 'all', label: '全部状态' },
                  { value: 'enabled', label: '已启用' },
                  { value: 'available', label: '未启用' }
                ]}
                aria-label="按启用状态筛选"
              />
            </>
          }
        />

        <div className="ability-collection-body">
          <aside className="ability-filter-sidebar" aria-label="能力筛选">
            <strong>场景</strong>
            {['全部', ...new Set(items.map(abilityScene))].map((label) => (
              <button
                type="button"
                key={label}
                aria-pressed={scene === label}
                onClick={() => setScene(label)}
              >
                <span>{label}</span>
                <small>
                  {label === '全部'
                    ? items.length
                    : items.filter((item) => abilityScene(item) === label).length}
                </small>
              </button>
            ))}
            <strong>来源</strong>
            {['all', ...new Set(items.map((item) => item.providerName))].map((label) => (
              <button
                type="button"
                key={label}
                aria-pressed={provider === label}
                onClick={() => setProvider(label)}
              >
                <span>{label === 'all' ? '全部来源' : label}</span>
                <small>
                  {label === 'all'
                    ? items.length
                    : items.filter((item) => item.providerName === label).length}
                </small>
              </button>
            ))}
            <strong>状态</strong>
            {(
              [
                { value: 'all', label: '全部状态' },
                { value: 'enabled', label: '已启用' },
                { value: 'available', label: '未启用' }
              ] as const
            ).map((item) => (
              <button
                type="button"
                key={item.value}
                aria-pressed={status === item.value}
                onClick={() => setStatus(item.value)}
              >
                {item.label}
              </button>
            ))}
          </aside>
          <div className="ability-collection-results">
            {loading ? (
              <div className="collaboration-member-loading" aria-label="能力加载中">
                {[0, 1, 2].map((row) => (
                  <div className="collaboration-member-loading-row" key={row}>
                    <Skeleton.Avatar active size={36} />
                    <Skeleton active title={false} paragraph={{ rows: 1, width: ['72%'] }} />
                  </div>
                ))}
              </div>
            ) : filtered.length === 0 && recommended.length === 0 ? (
              <section className="collaboration-member-section" aria-label="能力列表">
                <header>
                  <div>
                    <strong>能力列表</strong>
                    <small>按需启用智能体、技能、工具和工作流</small>
                  </div>
                </header>
                <div className="collaboration-member-table-empty">
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={
                      <span>
                        <strong>
                          {items.length === 0 ? '还没有可用能力' : '没有符合筛选条件的能力'}
                        </strong>
                        <small>
                          {items.length === 0
                            ? '能力目录加载完成后，可在这里为协作启用工具'
                            : '调整分类或搜索关键词后再试'}
                        </small>
                      </span>
                    }
                  />
                </div>
              </section>
            ) : (
              <>
                {recommended.length && status !== 'enabled' ? (
                  <section className="collaboration-member-section" aria-label="推荐能力">
                    <header>
                      <div>
                        <strong>推荐能力</strong>
                        <small>根据当前协作可立即启用</small>
                      </div>
                    </header>
                    <div className="collaboration-catalog-list" data-layout={layout}>
                      {recommended.map((item) => (
                        <CatalogItem
                          key={item.id}
                          ariaLabel={`查看能力 ${item.name}`}
                          item={executionPluginCatalogItemData(
                            item,
                            enabledIds.has(item.id) ? '已启用' : '推荐'
                          )}
                          onOpen={() => setDetailId(item.id)}
                          actions={
                            <button
                              type="button"
                              className="collaboration-member-btn is-soft"
                              aria-label={`${enabledIds.has(item.id) ? '停用' : '启用'}推荐能力 ${item.name}`}
                              onClick={() => toggle(item)}
                            >
                              {enabledIds.has(item.id) ? '✓ 已启用' : '+ 启用'}
                            </button>
                          }
                        />
                      ))}
                    </div>
                  </section>
                ) : null}

                <section className="collaboration-member-section" aria-label="全部能力">
                  <header>
                    <div>
                      <strong>全部能力（{filtered.length}）</strong>
                      <small>目录、启用状态与提供方</small>
                    </div>
                  </header>
                  <div
                    className="collaboration-catalog-list"
                    data-layout={layout}
                    aria-label="协作能力列表"
                  >
                    {filtered.map((item) => {
                      const enabled = enabledIds.has(item.id);
                      return (
                        <CatalogItem
                          key={item.id}
                          ariaLabel={`查看能力 ${item.name}`}
                          item={executionPluginCatalogItemData(
                            item,
                            enabled ? '已启用' : item.selectable ? '未启用' : '不可用'
                          )}
                          onOpen={() => setDetailId(item.id)}
                          actions={
                            <button
                              type="button"
                              className={`collaboration-member-btn ${enabled ? 'is-soft' : 'is-primary'} is-compact`}
                              disabled={!enabled && !item.selectable}
                              onClick={() => toggle(item)}
                            >
                              {enabled ? '停用' : '启用'}
                            </button>
                          }
                        />
                      );
                    })}
                  </div>
                </section>
              </>
            )}
          </div>
        </div>
        <PluginCombinationModal
          open={combinationOpen}
          combination={combination}
          agents={agents}
          onChange={onCombinationChange}
          onClose={() => setCombinationOpen(false)}
        />
      </div>
      <Drawer
        className="collaboration-member-drawer"
        size={drawerWidth}
        open={Boolean(detail)}
        onClose={() => setDetailId(undefined)}
        destroyOnHidden
        title={<span id={ABILITY_DRAWER_TITLE_ID}>能力详情</span>}
        aria-label="能力详情"
        aria-labelledby={ABILITY_DRAWER_TITLE_ID}
        extra={
          detail ? (
            <button
              type="button"
              className={`collaboration-member-btn ${enabledIds.has(detail.id) ? 'is-soft' : 'is-primary'}`}
              disabled={!enabledIds.has(detail.id) && !detail.selectable}
              onClick={() => toggle(detail)}
            >
              {enabledIds.has(detail.id) ? '停用' : '在当前协作中使用'}
            </button>
          ) : null
        }
      >
        {detail ? (
          <div className="collaboration-member-drawer-body">
            <header className="collaboration-member-drawer-head">
              <span className="cwk-mark is-large" aria-hidden>
                <PluginGlyph plugin={detail} size={22} />
              </span>
              <div className="collaboration-member-drawer-identity">
                <h3>{detail.name}</h3>
                <p className="collaboration-member-drawer-presence">
                  <span
                    className={`collaboration-member-presence ${enabledIds.has(detail.id) ? 'is-online' : 'is-invited'}`}
                  />
                  {enabledIds.has(detail.id) ? '已启用' : '未启用'}
                </p>
              </div>
            </header>
            <Tabs
              className="collaboration-member-drawer-tabs app-page-tabs"
              items={[
                {
                  key: 'overview',
                  label: '概览',
                  children: (
                    <div className="collaboration-member-drawer-sections">
                      <section className="collaboration-member-drawer-card" aria-label="能力介绍">
                        <h4>能力介绍</h4>
                        <p className="collaboration-member-drawer-memory-text">
                          {detail.summary || '为协作提供可扩展的专业能力。'}
                        </p>
                        <div className="collaboration-member-drawer-tags">
                          <span className="collaboration-member-tag">
                            {pluginCategoryLabel(detail)}
                          </span>
                          {[...new Set(detail.abilities.map((ability) => ability.kind))].map(
                            (kind) => (
                              <span key={kind} className="collaboration-member-tag">
                                {
                                  {
                                    tool: '执行任务',
                                    context: '提供背景',
                                    event: '响应事件',
                                    surface: '内容呈现'
                                  }[kind]
                                }
                              </span>
                            )
                          )}
                        </div>
                      </section>
                      <section className="collaboration-member-drawer-card" aria-label="基本信息">
                        <h4>基本信息</h4>
                        <dl>
                          <div>
                            <dt>分类</dt>
                            <dd>{pluginCategoryLabel(detail)}</dd>
                          </div>
                          <div>
                            <dt>提供方</dt>
                            <dd>{detail.providerName || '—'}</dd>
                          </div>
                          <div>
                            <dt>可用性</dt>
                            <dd>{detail.availability === 'ready' ? '就绪' : '暂不可用'}</dd>
                          </div>
                        </dl>
                      </section>
                      {detail.surfaces.length ? (
                        <section className="collaboration-member-drawer-card" aria-label="输出形式">
                          <h4>输出形式</h4>
                          <div className="collaboration-catalog-list" data-layout="list">
                            {detail.surfaces.map((surface) => (
                              <CatalogItem
                                key={surface}
                                item={{
                                  title:
                                    (
                                      {
                                        card: '内容卡片',
                                        form: '表单',
                                        table: '表格',
                                        link: '参考链接',
                                        artifact: '成果文件'
                                      } as Record<string, string>
                                    )[surface] || '内容输出',
                                  description: '插件支持的内容输出形式',
                                  icon: <Puzzle size={20} aria-hidden />,
                                  source: detail.providerName || '协作能力',
                                  tags: ['输出形式']
                                }}
                              />
                            ))}
                          </div>
                        </section>
                      ) : null}
                    </div>
                  )
                },
                {
                  key: 'config',
                  label: '配置',
                  children: pluginSupportsConfiguration(detail) ? (
                    <div className="collaboration-member-drawer-sections">
                      <p className="collaboration-member-drawer-note">
                        个人配置仅供你使用，不影响其他协作者。
                      </p>
                      <button
                        type="button"
                        className="collaboration-member-btn is-soft"
                        onClick={() => setConfigPlugin(detail)}
                      >
                        打开配置
                      </button>
                    </div>
                  ) : (
                    <Empty description="此能力无需额外配置，启用后即可在协作中使用。" />
                  )
                }
              ]}
            />
          </div>
        ) : null}
      </Drawer>
      <PluginDetailDrawer plugin={configPlugin} onClose={() => setConfigPlugin(null)} />
    </section>
  );
}

function StatCard({
  icon,
  tone,
  title,
  value,
  children
}: {
  icon: ReactNode;
  tone: 'primary' | 'success' | 'warning' | 'runtime';
  title: string;
  value: number;
  children: ReactNode;
}) {
  return (
    <div className="collaboration-member-stat">
      <span className={`collaboration-member-stat-icon is-${tone}`} aria-hidden>
        {icon}
      </span>
      <span className="collaboration-member-stat-copy">
        <strong>
          {title} <small>{value}</small>
        </strong>
        <small>{children}</small>
      </span>
    </div>
  );
}

function MaterialMark({
  item,
  compact,
  large
}: {
  item: CollaborationReferenceItem;
  compact?: boolean;
  large?: boolean;
}) {
  const kind = materialKindOf(item);
  const Icon = MATERIAL_KIND_ICONS[kind];
  return (
    <span
      className={`cwk-mark is-${kind}${compact ? ' is-compact' : ''}${large ? ' is-large' : ''}`}
      aria-hidden
    >
      <Icon size={large ? 22 : compact ? 13 : 15} />
    </span>
  );
}

function MaterialPreview({ item }: { item: CollaborationReferenceItem }) {
  if (item.thumbnailUrl)
    return (
      <img className="material-thumbnail" src={item.thumbnailUrl} alt={`${item.title} 预览`} />
    );
  if (item.content && materialKindOf(item) !== 'link')
    return (
      <div className={`material-content-preview is-${materialKindOf(item)}`}>
        {item.content.slice(0, 500)}
      </div>
    );
  return (
    <div className="material-content-preview is-unavailable">
      <MaterialMark item={item} large />
      <small>{materialKindLabel(materialKindOf(item))}</small>
    </div>
  );
}

function abilityScene(item: ExecutionPluginCatalogItemView) {
  const title = item.name;
  if (/代码|研发|接口|调试|数据库/.test(title)) return '研发与工程';
  if (/设计|Figma|需求|用户访谈/.test(title)) return '产品设计';
  if (/数据|表格/.test(title)) return '数据分析';
  if (/图像|写作|翻译/.test(title)) return '内容创作';
  if (/研究|搜索|检索|浏览器/.test(title)) return '搜索与信息';
  return '办公效率';
}
