import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { CatalogLayout } from '@keeco/components/advanced/CatalogItem';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { ReferenceFilesBrowser } from '../workspace/ReferenceFilesBrowser';
import { CollaborationDetailPanel as Drawer } from './CollaborationDetailPanel';
import {
  CatalogBrowseControls,
  CatalogViewControls,
  ConfirmActionButton,
  Empty,
  Select,
  Skeleton,
  Tabs
} from '@keeco/components/basic';
import { Check, FolderOpen, Puzzle } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type {
  CollaborationRunView,
  ExecutionPluginCatalogItemView,
  MatterView,
  PluginCombinationView
} from '@keeco/shared/api';
import { useCollaborationPluginCatalog } from '@keeco/shared/hooks';
import { CatalogItem } from '@keeco/components/advanced';
import type { CollaborationReferenceItem } from './collaborationSideItems';
import {
  normalizeCombination,
  PluginCombinationModal,
  type PluginCombinationAgent
} from './PluginCombinationModal';
import { PluginDetailDrawer } from './PluginDetailDrawer';
import {
  executionPluginCatalogItemData,
  pluginCategoryLabel,
  PluginGlyph
} from './pluginPresentation';
import { pluginSupportsConfiguration } from './pluginConfigurationPresentation';
import './collaborationMemberWorkspace.css';
import './collaborationArtifactWorkspace.css';
import './collaborationKnowledgeWorkspaces.css';
import './collaborationCatalogList.css';

type MaterialKind = 'all' | 'document' | 'image' | 'sheet' | 'pdf' | 'code' | 'link' | 'other';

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

/** 会话资料：引用与上传材料的统一资料库视图。 */
export function CollaborationMaterialWorkspace({
  items,
  onOpen
}: {
  items: CollaborationReferenceItem[];
  matters?: MatterView[];
  onManage?: (item: CollaborationReferenceItem) => void;
  onOpen?: (item: CollaborationReferenceItem) => void;
  onCompose?: () => void;
  onSearch?: (query: string) => void;
  allowExternal?: boolean;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <section
      className="collaboration-material-workspace"
      data-control="session-materials"
      aria-label={interfaceCopy('会话资料')}
    >
      <ReferenceFilesBrowser
        label={interfaceCopy('资料')}
        items={items}
        onOpen={(item) => onOpen?.(item)}
      />
    </section>
  );
}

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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
      ? [...next].sort((left, right) => left.name.localeCompare(right.name, interfaceLocale()))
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

  function abilityAction(
    plugin: ExecutionPluginCatalogItemView,
    useLabel = '启用',
    context?: string
  ) {
    return enabledIds.has(plugin.id) ? (
      <ConfirmActionButton
        aria-label={
          context ? interfaceCopy('停用{{v0}} {{v1}}', { v0: context, v1: plugin.name }) : undefined
        }
        confirmTitle={`停用 ${plugin.name}？`}
        confirmContent="后续任务将不再使用此会话能力，已开始的任务保留原组合。"
        onConfirm={() => toggle(plugin)}
      >
        {interfaceCopy('停用')}
      </ConfirmActionButton>
    ) : (
      <ControlButton
        type="primary"
        aria-label={
          context ? interfaceCopy('启用{{v0}} {{v1}}', { v0: context, v1: plugin.name }) : undefined
        }
        disabled={!plugin.selectable}
        onClick={() => toggle(plugin)}
      >
        {useLabel}
      </ControlButton>
    );
  }

  return (
    <section
      className="collaboration-member-workspace collaboration-ability-workspace"
      data-control="session-capabilities"
      aria-label={interfaceCopy('会话能力')}
    >
      <div className="collaboration-workspace-content">
        <header className="collaboration-workspace-intro">
          <Puzzle size={40} aria-hidden />
          <div>
            <h2>{interfaceCopy('为任务选择工具与能力')}</h2>
            <p>{interfaceCopy('按需使用智能体、技能、工具和工作流，一起完成更复杂的任务。')}</p>
          </div>
          <div className="ability-banner-controls">
            <ControlButton
              htmlType="button"
              className="collaboration-member-btn is-primary"
              onClick={() => setCombinationOpen(true)}
            >
              <Puzzle size={14} aria-hidden />
              {interfaceCopy(' 管理搭配')}
            </ControlButton>
          </div>
        </header>
        <div className="collaboration-member-stats">
          <StatCard
            icon={<Puzzle size={17} />}
            tone="primary"
            title={interfaceCopy('可用能力')}
            value={items.length}
          >
            {interfaceCopy('企业与公共能力')}
          </StatCard>
          <StatCard
            icon={<Check size={17} />}
            tone="success"
            title={interfaceCopy('已启用')}
            value={items.filter((item) => enabledIds.has(item.id)).length}
          >
            {interfaceCopy('当前会话可用')}
          </StatCard>
          <StatCard
            icon={<FolderOpen size={17} />}
            tone="warning"
            title={interfaceCopy('就绪')}
            value={readyCount}
          >
            {interfaceCopy('配置完成，可以使用')}
          </StatCard>
          <StatCard
            icon={<Puzzle size={17} />}
            tone="runtime"
            title={interfaceCopy('能力分类')}
            value={categories.length}
          >
            {interfaceCopy('按用途归类')}
          </StatCard>
        </div>

        <CatalogBrowseControls
          searchLabel="搜索能力"
          searchPlaceholder={interfaceCopy('搜索能力名称、介绍或分类')}
          searchValue={query}
          onSearchChange={setQuery}
          filterLabel="能力分类筛选"
          options={[
            { value: 'all', label: interfaceCopy('全部（{{v0}}）', { v0: items.length }) },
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
                label={interfaceCopy('能力')}
                sort={sort}
                sortOptions={[
                  { value: 'default', label: interfaceCopy('默认排序') },
                  { value: 'name', label: interfaceCopy('名称排序') }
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
                  { value: 'all', label: interfaceCopy('全部状态') },
                  { value: 'enabled', label: interfaceCopy('已启用') },
                  { value: 'available', label: interfaceCopy('未启用') }
                ]}
                aria-label={interfaceCopy('按启用状态筛选')}
              />
            </>
          }
        />

        <div className="ability-collection-body">
          <aside className="ability-filter-sidebar" aria-label={interfaceCopy('能力筛选')}>
            <strong>{interfaceCopy('场景')}</strong>
            {['全部', ...new Set(items.map(abilityScene))].map((label) => (
              <ControlButton
                htmlType="button"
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
              </ControlButton>
            ))}
            <strong>{interfaceCopy('来源')}</strong>
            {['all', ...new Set(items.map((item) => item.providerName))].map((label) => (
              <ControlButton
                htmlType="button"
                key={label}
                aria-pressed={provider === label}
                onClick={() => setProvider(label)}
              >
                <span>{label === 'all' ? interfaceCopy('全部来源') : label}</span>
                <small>
                  {label === 'all'
                    ? items.length
                    : items.filter((item) => item.providerName === label).length}
                </small>
              </ControlButton>
            ))}
            <strong>{interfaceCopy('状态')}</strong>
            {(
              [
                { value: 'all', label: interfaceCopy('全部状态') },
                { value: 'enabled', label: interfaceCopy('已启用') },
                { value: 'available', label: interfaceCopy('未启用') }
              ] as const
            ).map((item) => (
              <ControlButton
                htmlType="button"
                key={item.value}
                aria-pressed={status === item.value}
                onClick={() => setStatus(item.value)}
              >
                {item.label}
              </ControlButton>
            ))}
          </aside>
          <div className="ability-collection-results">
            {loading ? (
              <div
                className="collaboration-member-loading"
                aria-label={interfaceCopy('能力加载中')}
              >
                {[0, 1, 2].map((row) => (
                  <div className="collaboration-member-loading-row" key={row}>
                    <Skeleton.Avatar active size={36} />
                    <Skeleton active title={false} paragraph={{ rows: 1, width: ['72%'] }} />
                  </div>
                ))}
              </div>
            ) : filtered.length === 0 && recommended.length === 0 ? (
              <section
                className="collaboration-member-section"
                aria-label={interfaceCopy('能力列表')}
              >
                <header>
                  <div>
                    <strong>{interfaceCopy('能力列表')}</strong>
                    <small>{interfaceCopy('按需启用智能体、技能、工具和工作流')}</small>
                  </div>
                </header>
                <div className="collaboration-member-table-empty">
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={
                      <span>
                        <strong>
                          {items.length === 0
                            ? interfaceCopy('还没有可用能力')
                            : interfaceCopy('没有符合筛选条件的能力')}
                        </strong>
                        <small>
                          {items.length === 0
                            ? interfaceCopy('能力目录加载完成后，可在这里启用任务所需的工具')
                            : interfaceCopy('调整分类或搜索关键词后再试')}
                        </small>
                      </span>
                    }
                  />
                </div>
              </section>
            ) : (
              <>
                {recommended.length && status !== 'enabled' ? (
                  <section
                    className="collaboration-member-section"
                    aria-label={interfaceCopy('推荐能力')}
                  >
                    <header>
                      <div>
                        <strong>{interfaceCopy('推荐能力')}</strong>
                        <small>{interfaceCopy('可在当前会话中启用')}</small>
                      </div>
                    </header>
                    <CatalogLayout layout={layout} surface="outlined" iconTone="transparent">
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
                            actions={abilityAction(item, '启用', '推荐能力')}
                          />
                        ))}
                      </div>
                    </CatalogLayout>
                  </section>
                ) : null}

                <section
                  className="collaboration-member-section"
                  aria-label={interfaceCopy('全部能力')}
                >
                  <header>
                    <div>
                      <strong>
                        {interfaceCopy('全部能力（')}
                        {filtered.length}）
                      </strong>
                      <small>{interfaceCopy('目录、启用状态与提供方')}</small>
                    </div>
                  </header>
                  <CatalogLayout layout={layout} surface="outlined" iconTone="transparent">
                    <div
                      className="collaboration-catalog-list"
                      data-layout={layout}
                      aria-label={interfaceCopy('可用能力列表')}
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
                            actions={abilityAction(item)}
                          />
                        );
                      })}
                    </div>
                  </CatalogLayout>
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
        overlaySize="standard"
        open={Boolean(detail)}
        onClose={() => setDetailId(undefined)}
        destroyOnHidden
        title={<span id={ABILITY_DRAWER_TITLE_ID}>{interfaceCopy('能力详情')}</span>}
        aria-label={interfaceCopy('能力详情')}
        aria-labelledby={ABILITY_DRAWER_TITLE_ID}
        extra={detail ? abilityAction(detail, '在当前会话中使用') : null}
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
                  {enabledIds.has(detail.id) ? interfaceCopy('已启用') : interfaceCopy('未启用')}
                </p>
              </div>
            </header>
            <Tabs
              className="collaboration-member-drawer-tabs app-page-tabs"
              items={[
                {
                  key: 'overview',
                  label: interfaceCopy('概览'),
                  children: (
                    <div className="collaboration-member-drawer-sections">
                      <section
                        className="collaboration-member-drawer-card"
                        aria-label={interfaceCopy('能力介绍')}
                      >
                        <h4>{interfaceCopy('能力介绍')}</h4>
                        <p className="collaboration-member-drawer-memory-text">
                          {detail.summary || interfaceCopy('为任务提供专业工具与能力。')}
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
                      <section
                        className="collaboration-member-drawer-card"
                        aria-label={interfaceCopy('基本信息')}
                      >
                        <h4>{interfaceCopy('基本信息')}</h4>
                        <dl>
                          <div>
                            <dt>{interfaceCopy('分类')}</dt>
                            <dd>{pluginCategoryLabel(detail)}</dd>
                          </div>
                          <div>
                            <dt>{interfaceCopy('提供方')}</dt>
                            <dd>{detail.providerName || '—'}</dd>
                          </div>
                          <div>
                            <dt>{interfaceCopy('可用性')}</dt>
                            <dd>
                              {detail.availability === 'ready'
                                ? interfaceCopy('就绪')
                                : interfaceCopy('暂不可用')}
                            </dd>
                          </div>
                        </dl>
                      </section>
                      {detail.surfaces.length ? (
                        <section
                          className="collaboration-member-drawer-card"
                          aria-label={interfaceCopy('输出形式')}
                        >
                          <h4>{interfaceCopy('输出形式')}</h4>
                          <CatalogLayout layout="list" surface="outlined" iconTone="transparent">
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
                                      )[surface] || interfaceCopy('内容输出'),
                                    description: '插件支持的内容输出形式',
                                    icon: <Puzzle size={20} aria-hidden />,
                                    source: detail.providerName || '会话能力',
                                    tags: ['输出形式']
                                  }}
                                />
                              ))}
                            </div>
                          </CatalogLayout>
                        </section>
                      ) : null}
                    </div>
                  )
                },
                {
                  key: 'config',
                  label: interfaceCopy('配置'),
                  children: pluginSupportsConfiguration(detail) ? (
                    <div className="collaboration-member-drawer-sections">
                      <p className="collaboration-member-drawer-note">
                        {interfaceCopy('个人配置仅供你使用，不影响其他成员的配置。')}
                      </p>
                      <ControlButton
                        htmlType="button"
                        className="collaboration-member-btn is-soft"
                        onClick={() => setConfigPlugin(detail)}
                      >
                        {interfaceCopy('打开配置')}
                      </ControlButton>
                    </div>
                  ) : (
                    <Empty
                      description={interfaceCopy(
                        '此能力无需额外配置，启用后即可在当前会话中使用。'
                      )}
                    />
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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

function abilityScene(item: ExecutionPluginCatalogItemView) {
  const title = item.name;
  if (/代码|研发|接口|调试|数据库/.test(title)) return '研发与工程';
  if (/设计|Figma|需求|用户访谈/.test(title)) return '产品设计';
  if (/数据|表格/.test(title)) return '数据分析';
  if (/图像|写作|翻译/.test(title)) return '内容创作';
  if (/研究|搜索|检索|浏览器/.test(title)) return '搜索与信息';
  return '办公效率';
}
