import { i18n as assetI18n } from '@keeco/shared/i18n';
import { localizedText, localizedAsset } from '@keeco/contracts';
import { assetSearchText } from '@keeco/contracts';
import { PrimaryActionButton } from '@keeco/components/basic';
import { CatalogLayout } from '@keeco/components/advanced/CatalogItem';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useQueryClient } from '@tanstack/react-query';
import type {
  SkillHubAcquisitionFinding,
  SkillHubDetail,
  SkillHubSearchItem,
  StandardPackageSkillView,
  TenantSkillView
} from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import {
  useRecordSkillDiscovery,
  useSelfSkillAsset,
  useSelfSkillRevision,
  useSelfSkills,
  useSkillHubAcquisition,
  useSkillHubDetail,
  useSkillHubFilePreview,
  useSkillHubFilesystem,
  useSkillHubInstalled,
  useSkillHubSearch,
  useSkillHubSources,
  useStandardPackageSkills
} from '@keeco/shared/hooks';
import { queryKeys } from '@keeco/shared/hooks/queryKeys';
import {
  Button,
  CatalogBrowseControls,
  CatalogViewControls,
  Descriptions,
  Drawer,
  Pagination,
  QueryState,
  Segmented,
  Select,
  Tag,
  Typography,
  type CatalogBrowseOption
} from '@keeco/components/basic';
import { CatalogItem } from '@keeco/components/advanced';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { BookOpen, CloudDownload, FileText, LayoutGrid, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ResourceDocument } from '@keeco/components/advanced/resourceDocument/ResourceDocument';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import { skillLaunchNavigationState } from '../skillLaunchNavigation';
import { moduleConfigs } from './CoreModulePage';
import { marketDetailOrigin } from './MarketDetailBack';
import { MarketProductCard, marketProductStatus } from './MarketProductCard';
import { marketPluginHref, marketSkillHref } from './marketRoutes';
import ModuleFeedbackRail from './ModuleFeedbackRail';

const ASSET_KIND_LABELS: Record<string, string> = {
  instruction: '指令',
  reference: '参考',
  code: '脚本'
};

/**
 * Skill catalog, remote discovery and locally installed versions. Instruction
 * reads use the existing authorized asset API; lifecycle facts and exact pins
 * come from the skills owner rather than UI reconstruction.
 */
export default function SkillsHubPage({ embedded = false }: { embedded?: boolean }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const setSearchParams = (params: URLSearchParams, options: { replace: boolean }) =>
    navigate(
      { pathname: location.pathname, search: params.toString() },
      { ...options, state: location.state }
    );
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const config = moduleConfigs.skills;
  const [search, setSearch] = useState(() => searchParams.get('keyword') ?? '');
  const tabParam = searchParams.get('tab');
  const tab: SkillsHubTab =
    tabParam === 'discover' || tabParam === 'installed' ? tabParam : 'catalog';
  const changeTab = (next: string | number) => {
    const params = new URLSearchParams(searchParams);
    if (next === 'catalog') params.delete('tab');
    else params.set('tab', String(next));
    params.delete('skill');
    setSearchParams(params, { replace: true });
  };
  const [activeTag, setActiveTag] = useState('all');
  const [catalogSort, setCatalogSort] = useState<'default' | 'recent' | 'name'>('default');
  const [catalogLayout, setCatalogLayout] = useState<'list' | 'grid'>('list');
  const [selected, setSelected] = useState<TenantSkillView | null>(null);
  const skillsQuery = useSelfSkills({ enabled: signedIn });
  const packageSkillsQuery = useStandardPackageSkills({ enabled: signedIn });

  const selectedSkillId = searchParams.get('skill')?.trim();

  useEffect(() => {
    setSearch(searchParams.get('keyword') ?? '');
  }, [searchParams]);

  useEffect(() => {
    if (!selectedSkillId) return;
    if (embedded) {
      navigate(marketSkillHref(selectedSkillId), { replace: true });
      return;
    }
    const match = (skillsQuery.data ?? []).find((item) => item.id === selectedSkillId);
    if (match) setSelected(match);
  }, [embedded, navigate, selectedSkillId, skillsQuery.data]);

  const tagOptions = useMemo(
    () => skillTagOptions(skillsQuery.data ?? [], packageSkillsQuery.data ?? []),
    [skillsQuery.data, packageSkillsQuery.data]
  );

  useEffect(() => {
    if (tagOptions.some((option) => option.value === activeTag)) return;
    setActiveTag('all');
  }, [activeTag, tagOptions]);

  const skills = useMemo(() => {
    const keyword = search.trim().toLocaleLowerCase();
    const packageSkillIds = new Set(
      (packageSkillsQuery.data ?? []).filter((item) => item.skillId).map((item) => item.skillId)
    );
    const native = (skillsQuery.data ?? [])
      .filter((item) => {
        if (packageSkillIds.has(item.id)) return false;
        const matchesKeyword =
          !keyword ||
          [assetSearchText(item), item.key ?? '', ...(item.operations ?? [])]
            .join('\n')
            .toLocaleLowerCase()
            .includes(keyword);
        const matchesTag = activeTag === 'all' || item.operations?.includes(activeTag);
        return matchesKeyword && matchesTag;
      })
      .map((item) => ({
        kind: 'native' as const,
        item,
        name: item.name,
        updatedAt: item.updatedAt
      }));
    const standard = (packageSkillsQuery.data ?? [])
      .filter(
        (item) =>
          (activeTag === 'all' || activeTag === 'agent-plugins') &&
          (!keyword ||
            [assetSearchText(item), item.packageKey]
              .join('\n')
              .toLocaleLowerCase()
              .includes(keyword))
      )
      .map((item) => ({
        kind: 'standard' as const,
        item,
        name: item.name,
        updatedAt: item.importedAt
      }));
    return [...native, ...standard].sort((left, right) =>
      catalogSort === 'recent'
        ? right.updatedAt.localeCompare(left.updatedAt) ||
          left.name.localeCompare(right.name, 'zh-CN')
        : catalogSort === 'name'
          ? left.name.localeCompare(right.name, 'zh-CN')
          : 0
    );
  }, [activeTag, catalogSort, search, skillsQuery.data, packageSkillsQuery.data]);

  const catalog = (
    <QueryState
      layout="fill"
      isLoading={
        signedIn && skills.length === 0 && (skillsQuery.isLoading || packageSkillsQuery.isLoading)
      }
      error={
        signedIn && skills.length === 0 ? (skillsQuery.error ?? packageSkillsQuery.error) : null
      }
      data={signedIn ? skills : []}
      isEmpty={(data) => data.length === 0}
      empty={signedIn ? undefined : <GuestAccessEmpty description={t('auth.skillsAfterLogin')} />}
      onRetry={() => {
        void skillsQuery.refetch();
        void packageSkillsQuery.refetch();
      }}
      emptyDescription={search.trim() || activeTag !== 'all' ? '没有匹配的技能' : '暂无可用技能'}
    >
      {(data) => (
        <CatalogLayout layout={embedded ? catalogLayout : 'list'} surface="outlined">
          <div
            className={embedded ? 'market-plugin-grid' : 'skills-hub-grid'}
            data-layout={embedded ? catalogLayout : 'list'}
          >
            {data.map((entry) =>
              entry.kind === 'native' ? (
                <MarketProductCard
                  key={entry.item.id}
                  kind="skill"
                  className={embedded ? 'market-plugin-card' : 'skills-hub-card'}
                  product={entry.item}
                  onOpen={() =>
                    embedded
                      ? navigate(marketSkillHref(entry.item.id), {
                          state: marketDetailOrigin(location)
                        })
                      : setSelected(entry.item)
                  }
                />
              ) : (
                <StandardPackageSkillCard
                  key={`${entry.item.packageId}:${entry.item.componentId}`}
                  skill={entry.item}
                  className={embedded ? 'market-plugin-card' : 'skills-hub-card'}
                  onOpen={() => {
                    const id = entry.item.skillId;
                    if (entry.item.availability !== 'published' || !id) {
                      navigate(
                        marketPluginHref(
                          entry.item.packageKey,
                          'agent-plugins',
                          entry.item.packageId
                        ),
                        { state: marketDetailOrigin(location) }
                      );
                      return;
                    }
                    if (embedded) {
                      navigate(marketSkillHref(id), { state: marketDetailOrigin(location) });
                      return;
                    }
                    const actual = (skillsQuery.data ?? []).find((skill) => skill.id === id);
                    if (actual) setSelected(actual);
                    else navigate(marketSkillHref(id), { state: marketDetailOrigin(location) });
                  }}
                  onOpenPackage={() =>
                    navigate(
                      marketPluginHref(
                        entry.item.packageKey,
                        'agent-plugins',
                        entry.item.packageId
                      ),
                      { state: marketDetailOrigin(location) }
                    )
                  }
                />
              )
            )}
          </div>
        </CatalogLayout>
      )}
    </QueryState>
  );

  const detailDrawer = (
    <SkillDetailDrawer
      plugin={selected}
      overlaySize="standard"
      onClose={() => {
        setSelected(null);
        if (!selectedSkillId) return;
        const next = new URLSearchParams(searchParams);
        next.delete('skill');
        setSearchParams(next, { replace: true });
      }}
    />
  );

  if (embedded) {
    return (
      <>
        <section className="market-section" aria-label="技能目录">
          <Segmented
            aria-label="技能范围"
            value={tab}
            onChange={changeTab}
            options={[
              { label: '技能目录', value: 'catalog' },
              { label: '发现', value: 'discover' },
              { label: '已安装', value: 'installed' }
            ]}
          />
          {tab === 'catalog' ? (
            <CatalogBrowseControls
              searchLabel="搜索技能"
              searchPlaceholder="搜索技能名称或用途"
              searchValue={search}
              onSearchChange={setSearch}
              filterLabel="技能标签"
              options={tagOptions}
              value={activeTag}
              onFilterChange={setActiveTag}
              searchActions={
                <CatalogViewControls
                  label="技能目录"
                  sort={catalogSort}
                  sortOptions={[
                    { value: 'default', label: '默认排序' },
                    { value: 'recent', label: '最近更新' },
                    { value: 'name', label: '名称排序' }
                  ]}
                  onSortChange={setCatalogSort}
                  layout={catalogLayout}
                  onLayoutChange={setCatalogLayout}
                />
              }
            />
          ) : null}
          {tab === 'catalog' ? catalog : null}
          {tab === 'discover' ? <HubDiscoverSection signedIn={signedIn} /> : null}
          {tab === 'installed' ? <HubInstalledSection signedIn={signedIn} /> : null}
        </section>
        {detailDrawer}
      </>
    );
  }

  return (
    <div className="core-module-page core-module-page-skills">
      <aside className="core-module-left-rail">
        <ModuleFeedbackRail card={config.feedbackCard} />
      </aside>

      <main className="core-module-main core-module-main-skills">
        <section className="core-module-hero panel">
          <div className="core-module-hero-copy">
            <span className="core-module-kicker">
              <Sparkles size={16} />
              {config.kicker}
            </span>
            <h1>{config.title}</h1>
            <p>{config.description}</p>
            <div className="core-module-actions">
              <Button type="primary" onClick={() => navigate(config.primaryAction.to)}>
                {config.primaryAction.label}
              </Button>
              <Button onClick={() => navigate(config.secondaryAction.to)}>
                {config.secondaryAction.label}
              </Button>
            </div>
          </div>
          <div className="core-module-hero-board">
            <div className="core-module-hero-visual" aria-hidden="true">
              <img src={config.visual} alt="" />
            </div>
            <div className="core-module-hero-features" aria-label={`${config.title}功能说明`}>
              {config.heroFeatures.map((item) => {
                const Icon = item.icon;
                return (
                  <article key={item.title} className="core-module-hero-feature">
                    <span>
                      <Icon size={18} />
                    </span>
                    <div>
                      <strong>{item.title}</strong>
                      <small>{item.description}</small>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section className="core-module-catalog skills-hub-catalog panel" aria-label="技能目录">
          <header>
            <div>
              <strong>技能</strong>
              <span>当前租户可被智能体加载的技能；目录与指令正文仅元数据展示。</span>
            </div>
            <Segmented
              value={tab}
              onChange={changeTab}
              options={[
                { label: '技能目录', value: 'catalog' },
                { label: '发现', value: 'discover' },
                { label: '已安装', value: 'installed' }
              ]}
            />
            {tab === 'catalog' ? (
              <UnifiedSearchInput
                className="skills-hub-search"
                allowClear

                placeholder="搜索技能名称或用途"
                value={search}
                onChange={(value) => setSearch(value)}
              />
            ) : null}
          </header>
          {tab === 'catalog' ? catalog : null}
          {tab === 'discover' ? <HubDiscoverSection signedIn={signedIn} /> : null}
          {tab === 'installed' ? <HubInstalledSection signedIn={signedIn} /> : null}
        </section>
      </main>

      {detailDrawer}
    </div>
  );
}

function skillTagOptions(
  skills: readonly TenantSkillView[],
  packages: readonly StandardPackageSkillView[]
): CatalogBrowseOption[] {
  const values = new Set<string>();
  for (const skill of skills) {
    for (const operation of skill.operations ?? []) {
      const value = operation.trim();
      if (value) values.add(value);
    }
  }
  return [
    { label: '全部', value: 'all', icon: LayoutGrid },
    ...(packages.length > 0 ? [{ label: 'Agent Plugins', value: 'agent-plugins' }] : []),
    ...Array.from(values, (value) => ({ label: value, value }))
  ];
}

function StandardPackageSkillCard({
  skill,
  className,
  onOpen,
  onOpenPackage
}: {
  skill: StandardPackageSkillView;
  className: string;
  onOpen: () => void;
  onOpenPackage: () => void;
}) {
  return (
    <CatalogItem
      className={`market-product-card ${className}`}
      item={{
        title: skill.name,
        description: skill.description,
        icon: <BookOpen size={22} strokeWidth={1.75} />,
        source: 'Agent Plugins',
        tags: [],
        status: skill.availability === 'published' ? '已发布 · 可绑定' : '已导入 · 尚不可加载',
        meta: `${skill.version ? `v${skill.version}` : '内容版本'} · ${formatFullDateTime(skill.importedAt)}`
      }}
      onOpen={onOpen}
      actions={
        <>
          {skill.availability === 'published' && (
            <Button size="small" type="link" onClick={onOpenPackage}>
              来源包
            </Button>
          )}
        </>
      }
    />
  );
}

function SkillDetailDrawer({
  plugin,
  overlaySize,
  onClose
}: {
  plugin: TenantSkillView | null;
  overlaySize: 'standard';
  onClose: () => void;
}) {
  const revisionQuery = useSelfSkillRevision(plugin?.latestRevisionId);
  const revision = revisionQuery.data;
  const manifest = revision?.manifest;
  const assets = manifest?.assets ?? [];
  const hasInlineInstruction = typeof manifest?.instructionTemplate === 'string';
  const instructionAsset = assets.find((asset) => asset.path === manifest?.entry);
  const instructionQuery = useSelfSkillAsset(instructionAsset?.contentDigest, {
    enabled: Boolean(plugin) && !hasInlineInstruction
  });
  const instruction = hasInlineInstruction ? manifest!.instructionTemplate : instructionQuery.data;

  return (
    <Drawer
      open={Boolean(plugin)}
      onClose={onClose}
      overlaySize={overlaySize}
      destroyOnHidden
      title={plugin ? `${plugin.name} · 技能详情` : '技能详情'}
    >
      {plugin && (
        <div className="skills-hub-detail">
          <Descriptions
            size="small"
            column={1}
            bordered
            items={[
              { key: 'name', label: '名称', children: plugin.name },
              {
                key: 'description',
                label: '描述',
                children: plugin.description || '—'
              },
              {
                key: 'revision',
                label: '最新版本',
                children:
                  plugin.latestRevisionNumber > 0
                    ? `v${plugin.latestRevisionNumber}（${marketProductStatus(plugin).label}）`
                    : '尚未发布'
              },
              {
                key: 'updatedAt',
                label: '更新时间',
                children: formatFullDateTime(plugin.updatedAt)
              }
            ]}
          />

          <QueryState
            isLoading={revisionQuery.isLoading}
            error={revisionQuery.error}
            data={revision}
            isEmpty={(data) => !data}
            onRetry={() => revisionQuery.refetch()}
            emptyDescription="该项目还没有版本"
          >
            {(data) => (
              <>
                <Descriptions
                  size="small"
                  column={1}
                  bordered
                  title={`版本 v${data.revisionNumber}`}
                  items={[
                    {
                      key: 'status',
                      label: '状态',
                      children: data.revoked
                        ? '版本已撤销'
                        : data.status === 'ready'
                          ? '已发布'
                          : '尚不可使用'
                    }
                  ]}
                />
                <Typography.Title level={5}>使用说明</Typography.Title>
                <QueryState
                  isLoading={!hasInlineInstruction && instructionQuery.isLoading}
                  error={hasInlineInstruction ? null : instructionQuery.error}
                  data={instruction}
                  isEmpty={(body) => !body}
                  onRetry={() => void instructionQuery.refetch()}
                  emptyDescription="该版本未提供使用说明"
                >
                  {(body) => <ResourceDocument markdown={body} />}
                </QueryState>
                {assets.length > 0 ? (
                  <div className="skills-hub-assets">
                    <strong>
                      <FileText size={14} /> 资产清单（{assets.length}）
                    </strong>
                    <ul>
                      {assets.map((asset) => (
                        <li key={asset.contentDigest}>
                          <code>{asset.path}</code>
                          <span>
                            {ASSET_KIND_LABELS[asset.kind] ?? asset.kind} · {asset.sizeBytes} B
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <Typography.Paragraph type="secondary">该版本没有附加文件。</Typography.Paragraph>
                )}
              </>
            )}
          </QueryState>
        </div>
      )}
    </Drawer>
  );
}

type SkillsHubTab = 'catalog' | 'discover' | 'installed';

/**
 * 「使用」= carry the installed skill reference into a Session. The client
 * only attests 'discovered' here; 'read'/'applied' facts come from backend
 * execution evidence. Navigation carries the pair — the server re-verifies
 * the revision at admission, so this grants nothing by itself.
 */
function useSkillLaunch() {
  const navigate = useNavigate();
  const recordDiscovery = useRecordSkillDiscovery();
  return (skill: { skillId: string; revisionId: string; name: string }) => {
    recordDiscovery.mutate({ skillId: skill.skillId, revisionId: skill.revisionId });
    navigate('/session', { state: skillLaunchNavigationState(skill) });
  };
}

function HubDiscoverSection({ signedIn }: { signedIn: boolean }) {
  const { t, i18n } = useTranslation();
  const launch = useSkillLaunch();
  const [sourceKey, setSourceKey] = useState<string>();
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [openItem, setOpenItem] = useState<SkillHubSearchItem | null>(null);
  const sourcesQuery = useSkillHubSources({ enabled: signedIn });
  const sources = sourcesQuery.data ?? [];
  const sourceNotConfigured =
    sourcesQuery.error?.status === 404 &&
    (sourcesQuery.error.body as { error?: { code?: string } } | null)?.error?.code ===
      'hub_source_not_configured';
  const effectiveSource =
    sourceKey && sources.some((source) => source.key === sourceKey) ? sourceKey : sources[0]?.key;
  const rows = 12;
  const searchQuery = useSkillHubSearch(
    {
      sourceKey: effectiveSource ?? '',
      page,
      rows,
      ...(keyword.trim() ? { queryInfo: keyword.trim() } : {})
    },
    {
      enabled: signedIn && Boolean(effectiveSource),
      placeholderData: (previous) => previous
    }
  );
  const searchPage = searchQuery.data;

  if (!signedIn) {
    return <GuestAccessEmpty description={t('auth.skillsAfterLogin')} />;
  }

  return (
    <>
      <QueryState
        isLoading={sourcesQuery.isLoading}
        error={sourceNotConfigured ? null : sourcesQuery.error}
        data={sources}
        isEmpty={(data) => data.length === 0}
        onRetry={() => void sourcesQuery.refetch()}
        emptyDescription="尚未配置任何技能来源"
      >
        {() => (
          <div className="skills-hub-discover">
            <div className="skills-hub-discover-controls">
              <Select
                aria-label="技能来源"
                style={{ minWidth: 220 }}
                value={effectiveSource}
                onChange={(value) => {
                  setSourceKey(value);
                  setPage(1);
                }}
                options={sources.map((source) => ({
                  value: source.key,
                  label: `${source.key} · ${source.origin}`
                }))}
              />
              <UnifiedSearchInput
                className="skills-hub-search"
                allowClear

                placeholder="搜索远程技能"
                defaultValue={keyword}
                onSearch={(value) => {
                  setKeyword(value);
                  setPage(1);
                }}
              />
            </div>
            <QueryState
              isLoading={searchQuery.isLoading && !searchPage}
              error={searchQuery.error}
              data={searchPage}
              isEmpty={(data) => (data?.items ?? []).length === 0}
              onRetry={() => void searchQuery.refetch()}
              emptyDescription={keyword.trim() ? '没有匹配的远程技能' : '该来源暂无技能'}
            >
              {(data) => (
                <>
                  {data.stale ? (
                    <Typography.Paragraph type="warning">
                      上游暂时不可用，正在显示 {formatFullDateTime(data.fetchedAt)} 的缓存结果。
                    </Typography.Paragraph>
                  ) : null}
                  <CatalogLayout layout="list" surface="outlined">
                    <div className="skills-hub-grid" data-layout="list">
                      {data.items.map((item) => (
                        <CatalogItem
                          key={item.remoteAssetId}
                          className="skills-hub-card"
                          item={{
                            title: localizedAsset({ ...item, name: item.name }, i18n.language).name,
                            description: localizedAsset(item, i18n.language).description,
                            icon: <CloudDownload size={22} strokeWidth={1.75} />,
                            source: item.publishSource ?? effectiveSource ?? '远程技能',
                            tags: item.tags
                              .slice(0, 4)
                              .map((tag) => localizedText(tag.label, assetI18n.language)),
                            status: item.installed
                              ? `已安装${item.installed.version ? ` · v${item.installed.version}` : ''}`
                              : item.version
                                ? `v${item.version}`
                                : undefined,
                            meta: `${item.lastModifiedAt ? formatFullDateTime(item.lastModifiedAt) : '—'} · 订阅 ${item.subscribeTimes} 次`
                          }}
                          onOpen={() => setOpenItem(item)}
                          actions={
                            <>
                              {item.installed ? (
                                <Button
                                  size="small"
                                  type="link"
                                  onClick={() =>
                                    launch({
                                      skillId: item.installed!.skillId,
                                      revisionId: item.installed!.revisionId,
                                      name: localizedAsset(
                                        { ...item, name: item.name },
                                        i18n.language
                                      ).name
                                    })
                                  }
                                >
                                  使用
                                </Button>
                              ) : null}
                            </>
                          }
                        />
                      ))}
                    </div>
                  </CatalogLayout>
                  <Pagination
                    current={page}
                    pageSize={rows}
                    total={data.total}
                    onChange={setPage}
                    showSizeChanger={false}
                    hideOnSinglePage
                    style={{ marginTop: 16 }}
                  />
                </>
              )}
            </QueryState>
          </div>
        )}
      </QueryState>
      <HubItemDrawer item={openItem} onClose={() => setOpenItem(null)} />
    </>
  );
}

function HubItemDrawer({
  item,
  onClose
}: {
  item: SkillHubSearchItem | null;
  onClose: () => void;
}) {
  const { i18n } = useTranslation();
  const detailQuery = useSkillHubDetail(item?.sourceKey, item?.remoteAssetId, {
    enabled: Boolean(item)
  });
  const detail = detailQuery.data;
  const [version, setVersion] = useState<string>();
  const [previewPath, setPreviewPath] = useState<string>();
  const itemKey = item ? `${item.sourceKey}:${item.remoteAssetId}` : '';
  useEffect(() => {
    setVersion(undefined);
    setPreviewPath(undefined);
  }, [itemKey]);
  const effectiveVersion = pickHubVersion(detail, version);
  useEffect(() => {
    setPreviewPath(undefined);
  }, [itemKey, effectiveVersion]);
  const filesystemQuery = useSkillHubFilesystem(
    item?.sourceKey,
    item?.remoteAssetId,
    effectiveVersion,
    {
      enabled: Boolean(item && effectiveVersion)
    }
  );
  const fileQuery = useSkillHubFilePreview(
    item?.sourceKey,
    item?.remoteAssetId,
    effectiveVersion,
    previewPath,
    { enabled: Boolean(item && effectiveVersion && previewPath) }
  );
  const { preview, confirm } = useSkillHubAcquisition();
  const queryClient = useQueryClient();
  const launch = useSkillLaunch();
  // A preview belongs to one exact version; switching versions discards it.
  const previewForVersion =
    preview.data && preview.data.requestedVersion === effectiveVersion ? preview.data : null;

  return (
    <Drawer
      open={Boolean(item)}
      onClose={onClose}
      overlaySize="standard"
      destroyOnHidden
      title={
        item
          ? `${localizedAsset({ ...item, name: item.name }, i18n.language).name} · 远程技能`
          : '远程技能'
      }
    >
      {item ? (
        <div className="skills-hub-detail">
          <QueryState
            isLoading={detailQuery.isLoading}
            error={detailQuery.error}
            data={detail}
            isEmpty={(data) => !data}
            onRetry={() => void detailQuery.refetch()}
            emptyDescription="读取远程详情失败"
          >
            {(data) => (
              <>
                <Descriptions
                  size="small"
                  column={1}
                  bordered
                  items={[
                    {
                      key: 'name',
                      label: '名称',
                      children: localizedAsset({ ...item, ...data, name: data.name }, i18n.language)
                        .name
                    },
                    {
                      key: 'key',
                      label: '标识',
                      children: <code>{data.key ?? data.remoteAssetId}</code>
                    },
                    {
                      key: 'description',
                      label: '描述',
                      children:
                        localizedAsset({ ...item, ...data }, i18n.language).description || '—'
                    },
                    ...(data.publishSource
                      ? [{ key: 'source', label: '发布来源', children: data.publishSource }]
                      : []),
                    ...(data.helpUrl
                      ? [{ key: 'help', label: '帮助', children: data.helpUrl }]
                      : []),
                    {
                      key: 'installed',
                      label: '本地安装',
                      children: data.installed
                        ? `已安装${data.installed.version ? ` · v${data.installed.version}` : ''}`
                        : '未安装'
                    },
                    {
                      key: 'updatedAt',
                      label: '更新时间',
                      children: data.lastModifiedAt ? formatFullDateTime(data.lastModifiedAt) : '—'
                    }
                  ]}
                />
                {data.stale ? (
                  <Typography.Paragraph type="warning">
                    上游暂时不可用，正在显示 {formatFullDateTime(data.fetchedAt)} 的缓存结果。
                  </Typography.Paragraph>
                ) : null}

                <div className="skills-hub-discover-controls">
                  <Select
                    aria-label="选择版本"
                    style={{ minWidth: 220 }}
                    value={effectiveVersion}
                    onChange={setVersion}
                    options={data.versions.map((entry) => ({
                      value: entry.version,
                      label: entry.packageAvailable
                        ? `v${entry.version}${entry.changelog ? ` · ${localizedText(entry.changelog, i18n.language)}` : ''}`
                        : `v${entry.version}（无安装包）`,
                      disabled: !entry.packageAvailable
                    }))}
                  />
                  <Button
                    type="primary"
                    disabled={!effectiveVersion}
                    loading={preview.isPending}
                    onClick={() =>
                      effectiveVersion &&
                      preview.mutate({
                        sourceKey: item.sourceKey,
                        remoteAssetId: item.remoteAssetId,
                        version: effectiveVersion
                      })
                    }
                  >
                    获取 v{effectiveVersion ?? '—'}
                  </Button>
                  {data.installed ? (
                    <Button
                      onClick={() =>
                        launch({
                          skillId: data.installed!.skillId,
                          revisionId: data.installed!.revisionId,
                          name: localizedAsset({ ...item, ...data, name: data.name }, i18n.language)
                            .name
                        })
                      }
                    >
                      使用已安装版本
                    </Button>
                  ) : null}
                </div>

                {preview.error ? (
                  <Typography.Paragraph type="danger" role="alert">
                    {preview.error.message}
                  </Typography.Paragraph>
                ) : null}
                {previewForVersion ? (
                  <div className="skills-hub-acquisition">
                    <strong>安装预检</strong>
                    <AcquisitionFindings findings={previewForVersion.findings} />
                    <Typography.Paragraph type="secondary">
                      共 {previewForVersion.files.length} 个文件
                      {previewForVersion.integrity
                        ? ` · 完整性依据：${
                            previewForVersion.integrity === 'snapshot'
                              ? '未声明发布摘要，仅记录下载快照'
                              : '声明的发布摘要'
                          }`
                        : ''}
                      {previewForVersion.alreadyInstalled ? ' · 本地已存在相同内容的安装' : ''}。
                    </Typography.Paragraph>
                    {previewForVersion.entryHead ? (
                      <pre className="skills-hub-file-preview">{previewForVersion.entryHead}</pre>
                    ) : null}
                    {confirm.error ? (
                      <Typography.Paragraph type="danger" role="alert">
                        {confirm.error.message}
                      </Typography.Paragraph>
                    ) : null}
                    {confirm.data?.status === 'installed' || confirm.data?.status === 'linked' ? (
                      <Typography.Paragraph type="success">
                        已安装
                        {confirm.data.actualVersion ? ` v${confirm.data.actualVersion}` : ''}
                        ；可在「已安装」中使用。
                      </Typography.Paragraph>
                    ) : (
                      <PrimaryActionButton
                        disabled={!previewForVersion.installable}
                        loading={confirm.isPending}
                        onClick={() =>
                          confirm.mutate(
                            {
                              acquisitionId: previewForVersion.id,
                              ...(previewForVersion.token ? { token: previewForVersion.token } : {})
                            },
                            {
                              onSuccess: () => {
                                void queryClient.invalidateQueries({
                                  queryKey: queryKeys.skillHub.detail(
                                    item.sourceKey,
                                    item.remoteAssetId
                                  )
                                });
                              }
                            }
                          )
                        }
                      >
                        确认安装
                      </PrimaryActionButton>
                    )}
                    {!previewForVersion.installable ? (
                      <Typography.Paragraph type="warning">
                        预检未通过，无法安装此版本。
                      </Typography.Paragraph>
                    ) : null}
                  </div>
                ) : null}

                <div className="skills-hub-assets">
                  <strong>
                    <FileText size={14} /> 版本文件
                  </strong>
                  {filesystemQuery.isLoading ? (
                    <Typography.Paragraph type="secondary">读取文件列表…</Typography.Paragraph>
                  ) : filesystemQuery.error ? (
                    <Typography.Paragraph type="warning" role="alert">
                      文件列表读取失败，可稍后重试。
                    </Typography.Paragraph>
                  ) : (
                    <ul>
                      {(filesystemQuery.data?.files ?? []).map((file) => (
                        <li key={file.path}>
                          <ControlButton
                            htmlType="button"
                            className="skills-hub-file-button"
                            aria-pressed={previewPath === file.path}
                            onClick={() =>
                              setPreviewPath(previewPath === file.path ? undefined : file.path)
                            }
                          >
                            <code>{file.path}</code>
                            {file.bytes != null ? <span>{file.bytes} B</span> : null}
                          </ControlButton>
                        </li>
                      ))}
                    </ul>
                  )}
                  {previewPath ? (
                    fileQuery.isLoading ? (
                      <Typography.Paragraph type="secondary">读取文件内容…</Typography.Paragraph>
                    ) : fileQuery.error ? (
                      <Typography.Paragraph type="warning" role="alert">
                        文件内容读取失败。
                      </Typography.Paragraph>
                    ) : (
                      <pre className="skills-hub-file-preview">
                        {fileQuery.data?.content ?? fileQuery.data?.reason ?? '暂无内容'}
                      </pre>
                    )
                  ) : null}
                </div>
              </>
            )}
          </QueryState>
        </div>
      ) : null}
    </Drawer>
  );
}

function AcquisitionFindings({ findings }: { findings: SkillHubAcquisitionFinding[] }) {
  if (!findings.length) return null;
  return (
    <ul className="skills-hub-findings">
      {findings.map((finding) => (
        <li key={`${finding.code}:${finding.message}`}>
          <Tag
            color={
              finding.severity === 'error'
                ? 'red'
                : finding.severity === 'warning'
                  ? 'orange'
                  : 'default'
            }
          >
            {finding.code}
          </Tag>
          {finding.message}
        </li>
      ))}
    </ul>
  );
}

function pickHubVersion(detail: SkillHubDetail | undefined, chosen: string | undefined) {
  if (chosen) return chosen;
  const versions = detail?.versions ?? [];
  const latest = detail?.latestVersion;
  if (latest && versions.some((v) => v.version === latest && v.packageAvailable)) return latest;
  return versions.find((v) => v.packageAvailable)?.version;
}

function HubInstalledSection({ signedIn }: { signedIn: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const launch = useSkillLaunch();
  const installedQuery = useSkillHubInstalled({ enabled: signedIn });
  if (!signedIn) {
    return <GuestAccessEmpty description={t('auth.skillsAfterLogin')} />;
  }
  return (
    <QueryState
      isLoading={installedQuery.isLoading}
      error={installedQuery.error}
      data={installedQuery.data ?? []}
      isEmpty={(data) => data.length === 0}
      onRetry={() => void installedQuery.refetch()}
      emptyDescription="尚未从技能来源安装任何技能；到「发现」获取。"
    >
      {(data) => (
        <CatalogLayout layout="list" surface="outlined">
          <div className="skills-hub-grid" data-layout="list">
            {data.map((entry) => {
              const canUse =
                entry.skill?.status === 'active' &&
                entry.revision?.id === entry.revisionId &&
                entry.revision?.status === 'ready' &&
                !entry.revision.revoked;
              return (
                <CatalogItem
                  key={entry.acquisitionId}
                  className="skills-hub-card"
                  item={{
                    title: entry.skill?.name ?? '技能不可用',
                    description: '从技能来源获取',
                    icon: <Sparkles size={22} strokeWidth={1.75} />,
                    source: entry.sourceKey,
                    tags: [entry.version ? `v${entry.version}` : '未标版本'],
                    status: canUse
                      ? '可使用'
                      : entry.skill?.status === 'archived'
                        ? '技能已归档'
                        : entry.revision?.revoked
                          ? '版本已撤销'
                          : '不可使用',
                    meta: formatFullDateTime(entry.installedAt)
                  }}
                  onOpen={
                    entry.skill ? () => navigate(marketSkillHref(entry.skill!.id)) : undefined
                  }
                  actions={
                    <>
                      <Button
                        size="small"
                        type="primary"
                        disabled={!canUse}
                        onClick={() => {
                          if (!canUse || !entry.skill || !entry.revisionId) return;
                          launch({
                            skillId: entry.skill.id,
                            revisionId: entry.revisionId,
                            name: entry.skill.name
                          });
                        }}
                      >
                        使用
                      </Button>
                    </>
                  }
                />
              );
            })}
          </div>
        </CatalogLayout>
      )}
    </QueryState>
  );
}
