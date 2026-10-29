import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { localizedAssetField, localizedAssetTags } from '@keeco/contracts';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { i18n as assetI18n } from '@keeco/shared/i18n';
import { localizedAsset } from '@keeco/contracts';
import { assetSearchText } from '@keeco/contracts';
import { PrimaryActionButton } from '@keeco/components/basic';
import { AssetIdentifier } from '@keeco/components/basic/AssetIdentifier';
import { CatalogLayout } from '@keeco/components/advanced/CatalogItem';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { skillHubApi, type SkillHubUpdate } from '@keeco/shared/api/skillHub';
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
  Tabs,
  Select,
  Tag,
  Typography,
  type CatalogBrowseOption
} from '@keeco/components/basic';
import { CatalogItem } from '@keeco/components/advanced';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { BookOpen, CloudDownload, FileText, LayoutGrid, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ResourceDocument } from '@keeco/components/advanced/resourceDocument/ResourceDocument';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import { skillLaunchNavigationState } from '../skillLaunchNavigation';
import { moduleConfigs } from './CoreModulePage';
import { marketDetailOrigin } from './MarketDetailBack';
import { useCatalogBrowseState } from './useCatalogBrowseState';
import { MarketProductCard, marketProductStatus } from './MarketProductCard';
import { marketPluginHref, marketSkillHref } from './marketRoutes';
import ModuleFeedbackRail from './ModuleFeedbackRail';
import { SkillCommunityContribution } from './SkillCommunityContribution';
import './SkillsHubPage.css';

const ASSET_KIND_LABELS: Record<string, string> = {
  instruction: '指令',
  get reference() {
    return interfaceCopy('参考');
  },
  code: '脚本'
};

/**
 * Skill catalog, remote discovery and locally installed versions. Instruction
 * reads use the existing authorized asset API; lifecycle facts and exact pins
 * come from the skills owner rather than UI reconstruction.
 */
export default function SkillsHubPage({ embedded = false }: { embedded?: boolean }) {
  useInterfaceLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const setSearchParams = (params: URLSearchParams, options: { replace: boolean }) =>
    navigate(
      { pathname: location.pathname, search: params.toString() },
      { ...options, state: location.state }
    );
  const { t, i18n } = useTranslation();
  const signedIn = useSignedIn();
  const config = moduleConfigs.skills;
  const {
    search,
    setSearch,
    tag: activeTag,
    setTag: setActiveTag,
    sort: catalogSort,
    setSort: setCatalogSort,
    layout: selectedLayout,
    setLayout: setCatalogLayout
  } = useCatalogBrowseState(['default', 'recent', 'name'] as const, 'grid');
  const tabParam = searchParams.get('tab');
  const tab: SkillsHubTab =
    tabParam === 'browse' || tabParam === 'discover' ? 'browse' : 'installed';
  const changeTab = (next: string | number) => {
    const params = new URLSearchParams(searchParams);
    params.set('tab', String(next));
    params.delete('skill');
    setSearchParams(params, { replace: true });
  };
  const settings = useSettingsLayout();
  const catalogLayout = settings ? 'list' : selectedLayout;
  const [selected, setSelected] = useState<TenantSkillView | null>(null);
  const skillsQuery = useSelfSkills({ enabled: signedIn });
  const packageSkillsQuery = useStandardPackageSkills({ enabled: signedIn });
  const acquisitionsQuery = useSkillHubInstalled({ enabled: signedIn && tab === 'installed' });

  const selectedSkillId = searchParams.get('skill')?.trim();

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
    () =>
      skillTagOptions(
        [
          ...(skillsQuery.data ?? []),
          ...(acquisitionsQuery.data ?? []).flatMap((entry) =>
            entry.skill?.status === 'active' ? [entry.skill] : []
          )
        ],
        packageSkillsQuery.data ?? []
      ),
    [skillsQuery.data, packageSkillsQuery.data, acquisitionsQuery.data, i18n.language]
  );

  useEffect(() => {
    if (
      skillsQuery.isLoading ||
      packageSkillsQuery.isLoading ||
      acquisitionsQuery.isLoading ||
      skillsQuery.error ||
      packageSkillsQuery.error ||
      acquisitionsQuery.error
    )
      return;
    if (tagOptions.some((option) => option.value === activeTag)) return;
    setActiveTag('all');
  }, [
    activeTag,
    tagOptions,
    setActiveTag,
    skillsQuery.isLoading,
    packageSkillsQuery.isLoading,
    skillsQuery.error,
    packageSkillsQuery.error,
    acquisitionsQuery.isLoading,
    acquisitionsQuery.error
  ]);

  const skills = useMemo(() => {
    const keyword = search.trim().toLocaleLowerCase();
    const packageSkillIds = new Set(
      (packageSkillsQuery.data ?? []).filter((item) => item.skillId).map((item) => item.skillId)
    );
    const acquiredSkillIds = new Set(
      (acquisitionsQuery.data ?? [])
        .filter((entry) => entry.skill?.status === 'active')
        .map((entry) => entry.skill!.id)
    );
    const native = (skillsQuery.data ?? [])
      .filter((item) => {
        if (
          item.status !== 'active' ||
          packageSkillIds.has(item.id) ||
          acquiredSkillIds.has(item.id)
        )
          return false;
        const matchesKeyword =
          !keyword ||
          [
            assetSearchText(item),
            item.key ?? '',
            ...(item.operations ?? []),
            ...localizedAssetTags(item, assetI18n.language).map((tag) => tag.label)
          ]
            .join('\n')
            .toLocaleLowerCase()
            .includes(keyword);
        const matchesTag =
          activeTag === 'all' ||
          localizedAssetTags(item, assetI18n.language).some((tag) => tag.value === activeTag);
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
          (!item.skillId || !acquiredSkillIds.has(item.skillId)) &&
          (activeTag === 'all' ||
            activeTag === 'agent-plugins' ||
            localizedAssetTags(item, assetI18n.language).some((tag) => tag.value === activeTag)) &&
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
          left.name.localeCompare(right.name, interfaceLocale())
        : catalogSort === 'name'
          ? left.name.localeCompare(right.name, interfaceLocale())
          : 0
    );
  }, [
    activeTag,
    catalogSort,
    search,
    skillsQuery.data,
    packageSkillsQuery.data,
    acquisitionsQuery.data,
    i18n.language
  ]);

  const localCards = skills
    .map((entry) =>
      entry.kind === 'native' ? (
        <MarketProductCard
          key={entry.item.id}
          kind="skill"
          className="skills-hub-card"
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
          className="skills-hub-card"
          onOpen={() => {
            const id = entry.item.skillId;
            if (entry.item.availability !== 'published' || !id) {
              navigate(
                marketPluginHref(entry.item.packageKey, 'agent-plugins', entry.item.packageId),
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
              marketPluginHref(entry.item.packageKey, 'agent-plugins', entry.item.packageId),
              { state: marketDetailOrigin(location) }
            )
          }
        />
      )
    )
    .map((node, index) => ({
      node,
      name: skills[index]!.name,
      updatedAt: skills[index]!.updatedAt
    }));

  const catalog = (
    <>
      {signedIn && skills.length > 0 && (skillsQuery.error || packageSkillsQuery.error) ? (
        <div role="alert" className="skills-hub-load-warning">
          <span>{interfaceCopy('部分技能加载失败')}</span>
          <Button
            type="text"
            onClick={() => {
              void skillsQuery.refetch();
              void packageSkillsQuery.refetch();
            }}
          >
            {interfaceCopy('重试')}
          </Button>
        </div>
      ) : null}
      <QueryState
        layout="section"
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
        emptyDescription={
          search.trim() || activeTag !== 'all'
            ? interfaceCopy('没有匹配的技能')
            : interfaceCopy('暂无可用技能')
        }
      >
        {() => null}
      </QueryState>
    </>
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
  const installedContent = (
    <>
      {(skillsQuery.isLoading ||
        packageSkillsQuery.isLoading ||
        skillsQuery.error ||
        packageSkillsQuery.error) &&
        catalog}
      <HubInstalledSection
        signedIn={signedIn}
        keyword={search}
        tag={activeTag}
        localCards={localCards}
        sort={catalogSort}
        layout={embedded ? catalogLayout : 'list'}
        showEmpty={
          skills.length === 0 &&
          !skillsQuery.isLoading &&
          !packageSkillsQuery.isLoading &&
          !skillsQuery.error &&
          !packageSkillsQuery.error
        }
      />
    </>
  );

  if (embedded) {
    return (
      <>
        <section
          className="market-section skills-hub-section"
          aria-label={interfaceCopy('技能目录')}
        >
          <Tabs
            aria-label={interfaceCopy('技能范围')}
            activeKey={tab}
            onChange={changeTab}
            items={[
              { label: interfaceCopy('已安装'), key: 'installed' },
              { label: interfaceCopy('浏览'), key: 'browse' }
            ]}
          />
          {tab === 'installed' ? (
            <CatalogBrowseControls
              presentation="compact"
              searchLabel={interfaceCopy('搜索技能')}
              searchPlaceholder={interfaceCopy('搜索技能名称或用途')}
              searchValue={search}
              onSearchChange={setSearch}
              filterLabel={interfaceCopy('技能标签')}
              options={tagOptions}
              value={activeTag}
              onFilterChange={setActiveTag}
              searchActions={
                <CatalogViewControls
                  compact
                  allowLayoutChange={!settings}
                  label={interfaceCopy('技能目录')}
                  sort={catalogSort}
                  sortOptions={[
                    { value: 'default', label: interfaceCopy('默认排序') },
                    { value: 'recent', label: interfaceCopy('最近更新') },
                    { value: 'name', label: interfaceCopy('名称排序') }
                  ]}
                  onSortChange={setCatalogSort}
                  layout={catalogLayout}
                  onLayoutChange={setCatalogLayout}
                />
              }
            />
          ) : null}
          {tab === 'browse' ? <HubDiscoverSection signedIn={signedIn} /> : installedContent}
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
        {signedIn ? <SkillCommunityContribution /> : null}
        <section className="core-module-hero panel">
          <div className="core-module-hero-copy">
            <h1>{config.title}</h1>
            <div className="core-module-actions">
              <Button type="primary" onClick={() => navigate(config.primaryAction.to)}>
                {config.primaryAction.label}
              </Button>
              <Button onClick={() => navigate(config.secondaryAction.to)}>
                {config.secondaryAction.label}
              </Button>
            </div>
          </div>
        </section>

        <section
          className="core-module-catalog skills-hub-catalog panel"
          aria-label={interfaceCopy('技能目录')}
        >
          <header>
            <div>
              <strong>{interfaceCopy('技能')}</strong>
            </div>
            <Tabs
              aria-label={interfaceCopy('技能范围')}
              activeKey={tab}
              onChange={changeTab}
              items={[
                { label: interfaceCopy('已安装'), key: 'installed' },
                { label: interfaceCopy('浏览'), key: 'browse' }
              ]}
            />
            {tab === 'installed' ? (
              <UnifiedSearchInput
                className="skills-hub-search"
                allowClear

                placeholder={interfaceCopy('搜索技能名称或用途')}
                value={search}
                onChange={(value) => setSearch(value)}
              />
            ) : null}
          </header>
          {tab === 'browse' ? <HubDiscoverSection signedIn={signedIn} /> : installedContent}
        </section>
      </main>

      {detailDrawer}
    </div>
  );
}

function skillTagOptions(
  skills: readonly Parameters<typeof localizedAssetTags>[0][],
  packages: readonly StandardPackageSkillView[]
): CatalogBrowseOption[] {
  const values = new Map<string, string>();
  for (const skill of [...skills, ...packages]) {
    for (const tag of localizedAssetTags(skill, assetI18n.language)) {
      values.set(tag.value, tag.label);
    }
  }
  return [
    { label: interfaceCopy('全部'), value: 'all', icon: LayoutGrid },
    ...(packages.length > 0 ? [{ label: 'Agent Plugins', value: 'agent-plugins' }] : []),
    ...Array.from(values, ([value, label]) => ({ label, value }))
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
  useInterfaceLanguage();
  return (
    <CatalogItem
      className={`market-product-card ${className}`}
      item={{
        title: skill.name,
        identifier: skill.componentId.replace(/^skill:/, ''),
        description: skill.description,
        icon: <BookOpen size={22} strokeWidth={1.75} />,
        source: 'Agent Plugins',
        tags: localizedAssetTags(skill, assetI18n.language).map((tag) => tag.label),
        status:
          skill.availability === 'published'
            ? interfaceCopy('已发布 · 可绑定')
            : interfaceCopy('已导入 · 尚不可加载'),
        meta: `${skill.version ? `v${skill.version}` : interfaceCopy('内容版本')} · ${formatFullDateTime(skill.importedAt)}`
      }}
      onOpen={onOpen}
      actions={
        <>
          {skill.availability === 'published' && (
            <Button size="small" type="link" onClick={onOpenPackage}>
              {interfaceCopy('来源包')}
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
  useInterfaceLanguage();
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
      title={plugin?.name ?? interfaceCopy('技能详情')}
    >
      {plugin && (
        <div className="skills-hub-detail">
          <AssetIdentifier value={plugin.key} />
          {plugin.description ? <p>{plugin.description}</p> : null}
          {localizedAssetTags(plugin, assetI18n.language).map((tag) => (
            <Tag key={tag.value}>{tag.label}</Tag>
          ))}
          <Descriptions
            size="small"
            column={1}
            bordered
            items={[
              {
                key: 'revision',
                label: interfaceCopy('最新版本'),
                children:
                  plugin.latestRevisionNumber > 0
                    ? `v${plugin.latestRevisionNumber}（${marketProductStatus(plugin).label}）`
                    : interfaceCopy('尚未发布')
              },
              {
                key: 'updatedAt',
                label: interfaceCopy('更新时间'),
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
            emptyDescription={interfaceCopy('该项目还没有版本')}
          >
            {(data) => (
              <>
                <Descriptions
                  size="small"
                  column={1}
                  bordered
                  title={interfaceCopy('版本 v{{v0}}', { v0: data.revisionNumber })}
                  items={[
                    {
                      key: 'status',
                      label: interfaceCopy('状态'),
                      children: data.revoked
                        ? interfaceCopy('版本已撤销')
                        : data.status === 'ready'
                          ? interfaceCopy('已发布')
                          : interfaceCopy('尚不可使用')
                    }
                  ]}
                />
                <Typography.Title level={5}>{interfaceCopy('使用说明')}</Typography.Title>
                <QueryState
                  isLoading={!hasInlineInstruction && instructionQuery.isLoading}
                  error={hasInlineInstruction ? null : instructionQuery.error}
                  data={instruction}
                  isEmpty={(body) => !body}
                  onRetry={() => void instructionQuery.refetch()}
                  emptyDescription={interfaceCopy('该版本未提供使用说明')}
                >
                  {(body) => <ResourceDocument markdown={body} />}
                </QueryState>
                {assets.length > 0 ? (
                  <div className="skills-hub-assets">
                    <strong>
                      <FileText size={14} /> {interfaceCopy(' 资产清单（')}
                      {assets.length}）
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
                  <Typography.Paragraph type="secondary">
                    {interfaceCopy('该版本没有附加文件。')}
                  </Typography.Paragraph>
                )}
              </>
            )}
          </QueryState>
        </div>
      )}
    </Drawer>
  );
}

type SkillsHubTab = 'browse' | 'installed';

/**
 * 「使用」= carry the installed skill reference into a Session. The client
 * only attests 'discovered' here; 'read'/'applied' facts come from backend
 * execution evidence. Navigation carries the pair — the server re-verifies
 * the revision at admission, so this grants nothing by itself.
 */
function useSkillLaunch() {
  useInterfaceLanguage();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const sessionId = params.get('hubSession');
  const destination =
    sessionId &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(sessionId)
      ? `/session/${sessionId}`
      : '/session';
  const recordDiscovery = useRecordSkillDiscovery();
  return (skill: { skillId: string; revisionId: string; name: string }) => {
    recordDiscovery.mutate({ skillId: skill.skillId, revisionId: skill.revisionId });
    navigate(destination, { state: skillLaunchNavigationState(skill) });
  };
}

function HubDiscoverSection({ signedIn }: { signedIn: boolean }) {
  useInterfaceLanguage();
  const { t, i18n } = useTranslation();
  const launch = useSkillLaunch();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const sourceKey = params.get('hubSource') ?? undefined;
  const keyword = params.get('hubQuery') ?? '';
  const page = Math.max(1, Number(params.get('hubPage')) || 1);
  const updateParams = (values: Record<string, string>) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(values)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true, state: location.state }
    );
  const setSourceKey = (value: string) => updateParams({ hubSource: value, hubPage: '1' });
  const setKeyword = (value: string) => updateParams({ hubQuery: value, hubPage: '1' });
  const setPage = (value: number) => updateParams({ hubPage: String(value) });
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
      uninstalledOnly: true,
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
  const linkedAsset = params.get('hubAsset');
  useEffect(() => {
    if (linkedAsset && effectiveSource)
      setOpenItem({
        sourceKey: effectiveSource,
        remoteAssetId: linkedAsset,
        name: linkedAsset,
        description: '',
        tags: [],
        installed: null,
        lastModifiedAt: null,
        subscribeTimes: 0
      });
  }, [linkedAsset, effectiveSource]);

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
        emptyDescription={interfaceCopy('尚未配置任何技能来源')}
      >
        {() => (
          <div className="skills-hub-discover">
            <div className="skills-hub-discover-controls">
              <Select
                aria-label={interfaceCopy('技能来源')}
                className="skills-hub-source-select"
                value={effectiveSource}
                onChange={setSourceKey}
                options={sources.map((source) => ({
                  value: source.key,
                  label: source.key === 'community' ? interfaceCopy('灵玑社区') : source.key
                }))}
              />
              <UnifiedSearchInput
                className="skills-hub-search"
                allowClear

                placeholder={interfaceCopy('搜索远程技能')}
                aria-label={interfaceCopy('搜索远程技能')}
                defaultValue={keyword}
                onSearch={setKeyword}
              />
            </div>
            <QueryState
              isLoading={searchQuery.isLoading && !searchPage}
              error={searchQuery.error}
              data={searchPage}
              isEmpty={(data) => (data?.items ?? []).length === 0}
              onRetry={() => void searchQuery.refetch()}
              emptyDescription={
                keyword.trim()
                  ? interfaceCopy('没有匹配的远程技能')
                  : interfaceCopy('该来源暂无技能')
              }
            >
              {(data) => (
                <>
                  {data.stale ? (
                    <Typography.Paragraph type="warning">
                      {interfaceCopy('上游暂时不可用，正在显示 ')}
                      {formatFullDateTime(data.fetchedAt)} {interfaceCopy(' 的缓存结果。')}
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
                            identifier: item.key,
                            description: localizedAsset(item, i18n.language).description,
                            icon: <CloudDownload size={22} strokeWidth={1.75} />,
                            source:
                              item.publishSource ?? effectiveSource ?? interfaceCopy('远程技能'),
                            tags: item.tags
                              .slice(0, 4)
                              .map((tag) => localizedAssetField(tag, 'label', assetI18n.language)),
                            status: item.installed
                              ? interfaceCopy('已安装{{v0}}', {
                                  v0: item.installed.version ? ` · v${item.installed.version}` : ''
                                })
                              : item.version
                                ? `v${item.version}`
                                : undefined,
                            meta: interfaceCopy('{{v0}} · 订阅 {{v1}} 次', {
                              v0: item.lastModifiedAt
                                ? formatFullDateTime(item.lastModifiedAt)
                                : '—',
                              v1: item.subscribeTimes
                            })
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
                                  {interfaceCopy('使用')}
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
      <HubItemDrawer
        item={openItem}
        onClose={() => {
          setOpenItem(null);
          updateParams({ hubAsset: '' });
        }}
      />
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
  useInterfaceLanguage();
  const { i18n } = useTranslation();
  const detailQuery = useSkillHubDetail(item?.sourceKey, item?.remoteAssetId, {
    enabled: Boolean(item)
  });
  const detail = detailQuery.data;
  const [version, setVersion] = useState<string>();
  const [previewPath, setPreviewPath] = useState<string>();
  const itemKey = item ? `${item.sourceKey}:${item.remoteAssetId}` : '';
  useEffect(() => {
    setVersion(new URLSearchParams(window.location.search).get('hubVersion') ?? undefined);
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
    preview.data &&
    preview.data.sourceKey === item?.sourceKey &&
    preview.data.remoteAssetId === item?.remoteAssetId &&
    preview.data.requestedVersion === effectiveVersion
      ? preview.data
      : null;
  useEffect(() => {
    preview.reset();
    confirm.reset();
  }, [itemKey, effectiveVersion, preview.reset, confirm.reset]);

  return (
    <Drawer
      open={Boolean(item)}
      onClose={onClose}
      overlaySize="standard"
      destroyOnHidden
      title={item ? localizedAsset(detail ?? item, i18n.language).name : interfaceCopy('远程技能')}
    >
      {item ? (
        <div className="skills-hub-detail">
          <QueryState
            isLoading={detailQuery.isLoading}
            error={detailQuery.error}
            data={detail}
            isEmpty={(data) => !data}
            onRetry={() => void detailQuery.refetch()}
            emptyDescription={interfaceCopy('读取远程详情失败')}
          >
            {(data) => (
              <>
                <AssetIdentifier value={data.key} />
                {localizedAsset({ ...item, ...data }, i18n.language).description ? (
                  <p>{localizedAsset({ ...item, ...data }, i18n.language).description}</p>
                ) : null}
                <Descriptions
                  size="small"
                  column={1}
                  bordered
                  items={[
                    ...(data.publishSource
                      ? [
                          {
                            key: 'source',
                            label: interfaceCopy('发布来源'),
                            children: data.publishSource
                          }
                        ]
                      : []),
                    ...(data.helpUrl
                      ? [{ key: 'help', label: interfaceCopy('帮助'), children: data.helpUrl }]
                      : []),
                    {
                      key: 'installed',
                      label: interfaceCopy('本地安装'),
                      children: data.installed
                        ? interfaceCopy('已安装{{v0}}', {
                            v0: data.installed.version ? ` · v${data.installed.version}` : ''
                          })
                        : interfaceCopy('未安装')
                    },
                    {
                      key: 'updatedAt',
                      label: interfaceCopy('更新时间'),
                      children: data.lastModifiedAt ? formatFullDateTime(data.lastModifiedAt) : '—'
                    }
                  ]}
                />
                {data.stale ? (
                  <Typography.Paragraph type="warning">
                    {interfaceCopy('上游暂时不可用，正在显示 ')}
                    {formatFullDateTime(data.fetchedAt)} {interfaceCopy(' 的缓存结果。')}
                  </Typography.Paragraph>
                ) : null}

                <div className="skills-hub-discover-controls">
                  <Select
                    aria-label={interfaceCopy('选择版本')}
                    style={{ minWidth: 220 }}
                    value={effectiveVersion}
                    onChange={setVersion}
                    options={data.versions.map((entry) => ({
                      value: entry.version,
                      label: entry.packageAvailable
                        ? `v${entry.version}${localizedAssetField(entry, 'changelog', i18n.language) ? ` · ${localizedAssetField(entry, 'changelog', i18n.language)}` : ''}`
                        : interfaceCopy('v{{v0}}（无安装包）', { v0: entry.version }),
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
                    {interfaceCopy('获取 v')}
                    {effectiveVersion ?? '—'}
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
                      {interfaceCopy('使用已安装版本')}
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
                    <strong>{interfaceCopy('安装预检')}</strong>
                    <AcquisitionFindings findings={previewForVersion.findings} />
                    <Typography.Paragraph type="secondary">
                      {interfaceCopy('共 ')}
                      {previewForVersion.files.length} {interfaceCopy(' 个文件')}
                      {previewForVersion.integrity
                        ? interfaceCopy(' · 完整性依据：{{v0}}', {
                            v0:
                              previewForVersion.integrity === 'snapshot'
                                ? interfaceCopy('未声明发布摘要，仅记录下载快照')
                                : interfaceCopy('声明的发布摘要')
                          })
                        : ''}
                      {previewForVersion.alreadyInstalled
                        ? interfaceCopy(' · 本地已存在相同内容的安装')
                        : ''}
                      。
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
                      <>
                        <Typography.Paragraph type="success">
                          {interfaceCopy('已安装')}
                          {confirm.data.actualVersion ? ` v${confirm.data.actualVersion}` : ''}
                          {interfaceCopy('；可在「已安装」中使用。')}
                        </Typography.Paragraph>
                        {confirm.data.localSkillId && confirm.data.localRevisionId ? (
                          <Button
                            type="primary"
                            onClick={() =>
                              launch({
                                skillId: confirm.data!.localSkillId!,
                                revisionId: confirm.data!.localRevisionId!,
                                name: localizedAsset(
                                  { ...item, ...data, name: data.name },
                                  i18n.language
                                ).name
                              })
                            }
                          >
                            {interfaceCopy('使用')}
                          </Button>
                        ) : null}
                      </>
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
                        {interfaceCopy('确认安装')}
                      </PrimaryActionButton>
                    )}
                    {!previewForVersion.installable ? (
                      <Typography.Paragraph type="warning">
                        {interfaceCopy('预检未通过，无法安装此版本。')}
                      </Typography.Paragraph>
                    ) : null}
                  </div>
                ) : null}

                <div className="skills-hub-assets">
                  <strong>
                    <FileText size={14} /> {interfaceCopy(' 版本文件')}
                  </strong>
                  {filesystemQuery.isLoading ? (
                    <Typography.Paragraph type="secondary">
                      {interfaceCopy('读取文件列表…')}
                    </Typography.Paragraph>
                  ) : filesystemQuery.error ? (
                    <Typography.Paragraph type="warning" role="alert">
                      {interfaceCopy('文件列表读取失败，可稍后重试。')}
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
                      <Typography.Paragraph type="secondary">
                        {interfaceCopy('读取文件内容…')}
                      </Typography.Paragraph>
                    ) : fileQuery.error ? (
                      <Typography.Paragraph type="warning" role="alert">
                        {interfaceCopy('文件内容读取失败。')}
                      </Typography.Paragraph>
                    ) : (
                      <pre className="skills-hub-file-preview">
                        {fileQuery.data?.content ??
                          fileQuery.data?.reason ??
                          interfaceCopy('暂无内容')}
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
  useInterfaceLanguage();
  const { t } = useTranslation();
  if (!findings.length) return null;
  return (
    <ul className="skills-hub-findings">
      {findings.map((finding) => (
        <li key={`${finding.code}:${finding.message}`}>
          <Tag
            color={
              finding.severity === 'error' || finding.severity === 'blocking'
                ? 'red'
                : finding.severity === 'warning'
                  ? 'orange'
                  : 'default'
            }
          >
            {interfaceCopy(
              finding.severity === 'blocking' || finding.severity === 'error'
                ? '无法安装'
                : finding.severity === 'warning'
                  ? '注意'
                  : '提示'
            )}
          </Tag>
          {t(
            finding.code.startsWith('hub_')
              ? `errors.${finding.code}`
              : `skillHub.findings.${finding.code}`,
            { defaultValue: finding.message, ...finding.details }
          )}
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

function HubInstalledSection({
  signedIn,
  keyword = '',
  tag = 'all',
  layout = 'list',
  showEmpty = true,
  localCards,
  sort
}: {
  signedIn: boolean;
  keyword?: string;
  tag?: string;
  layout?: 'list' | 'grid';
  showEmpty?: boolean;
  localCards: { node: ReactNode; name: string; updatedAt: string }[];
  sort: 'default' | 'recent' | 'name';
}) {
  useInterfaceLanguage();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const launch = useSkillLaunch();
  const installedQuery = useSkillHubInstalled({ enabled: signedIn });
  const queryClient = useQueryClient();
  const [openItem, setOpenItem] = useState<SkillHubSearchItem | null>(null);
  const updates = useMutation({ mutationFn: async () => (await skillHubApi.checkUpdates()).data });
  const uninstall = useMutation({
    mutationFn: skillHubApi.uninstall,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['skillHub'] });
      await queryClient.invalidateQueries({ queryKey: queryKeys.selfSkills.skills });
    }
  });
  const currentEntries = (installedQuery.data ?? []).filter(
    (entry, index, all) =>
      (!entry.skill ||
        (entry.skill.status === 'active' &&
          all.findIndex((other) => other.skill?.id === entry.skill?.id) === index)) &&
      (!keyword.trim() ||
        (entry.skill &&
          [
            assetSearchText(entry.skill),
            entry.skill.key,
            ...localizedAssetTags(entry.skill, assetI18n.language).map((item) => item.label)
          ]
            .join('\n')
            .toLocaleLowerCase()
            .includes(keyword.trim().toLocaleLowerCase()))) &&
      (tag === 'all' ||
        localizedAssetTags(entry.skill, assetI18n.language).some((item) => item.value === tag))
  );
  const openCommunity = (entry: (typeof currentEntries)[number]) =>
    setOpenItem({
      sourceKey: entry.sourceKey,
      remoteAssetId: entry.remoteAssetId,
      name: entry.skill?.name ?? entry.remoteAssetId,
      description: '',
      tags: [],
      installed:
        entry.skill && entry.revisionId
          ? { skillId: entry.skill.id, revisionId: entry.revisionId, version: entry.version }
          : null,
      lastModifiedAt: null,
      subscribeTimes: 0
    });
  if (!signedIn) {
    return <GuestAccessEmpty description={t('auth.skillsAfterLogin')} />;
  }
  if (
    !showEmpty &&
    !currentEntries.length &&
    !localCards.length &&
    !installedQuery.isLoading &&
    !installedQuery.error
  )
    return null;
  return (
    <>
      {currentEntries.length > 0 && (
        <Button type="text" loading={updates.isPending} onClick={() => updates.mutate()}>
          {interfaceCopy('检查来源更新')}
        </Button>
      )}
      {updates.error || uninstall.error ? (
        <Typography.Paragraph type="danger" role="alert">
          {(updates.error ?? uninstall.error)?.message}
        </Typography.Paragraph>
      ) : null}
      <QueryState
        layout="section"
        isLoading={installedQuery.isLoading}
        error={installedQuery.error}
        data={currentEntries}
        isEmpty={(data) => showEmpty && localCards.length === 0 && data.length === 0}
        onRetry={() => void installedQuery.refetch()}
        emptyDescription={interfaceCopy(
          keyword.trim() || tag !== 'all' ? '没有匹配的技能' : '暂无已安装技能'
        )}
        emptyActions={
          <Button
            type="text"
            onClick={() => {
              const next = new URLSearchParams(params);
              next.set('tab', 'browse');
              setParams(next, { replace: true, state: location.state });
            }}
          >
            {interfaceCopy('浏览技能')}
          </Button>
        }
      >
        {() => null}
      </QueryState>
      <CatalogLayout layout={layout} surface="plain" density="gallery" iconTone="transparent">
        <div className="skills-hub-grid" data-layout={layout}>
          {[
            ...localCards,
            ...(installedQuery.error ? [] : currentEntries).map((entry) => {
              const update = updates.data?.find(
                (item: SkillHubUpdate) => item.skillId === entry.skill?.id
              );
              const canUse =
                entry.skill?.status === 'active' &&
                entry.revision?.id === entry.revisionId &&
                entry.revision?.status === 'ready' &&
                !entry.revision.revoked;
              const node = (
                <CatalogItem
                  key={entry.acquisitionId}
                  className="skills-hub-card"
                  item={{
                    title: entry.skill
                      ? localizedAsset(entry.skill, assetI18n.language).name
                      : interfaceCopy('技能不可用'),
                    identifier: entry.skill?.key,
                    description: entry.skill
                      ? localizedAsset(entry.skill, assetI18n.language).description
                      : '',
                    icon: <Sparkles size={22} strokeWidth={1.75} />,
                    source:
                      entry.sourceKey === 'community' ? interfaceCopy('灵玑社区') : entry.sourceKey,
                    tags: localizedAssetTags(entry.skill, assetI18n.language).map(
                      (tag) => tag.label
                    ),
                    status: canUse
                      ? interfaceCopy('可使用')
                      : entry.skill?.status === 'archived'
                        ? interfaceCopy('技能已归档')
                        : entry.revision?.revoked
                          ? interfaceCopy('版本已撤销')
                          : interfaceCopy('不可使用'),
                    meta: `${entry.version ? `v${entry.version}` : interfaceCopy('未标版本')} · ${formatFullDateTime(entry.installedAt)}`
                  }}
                  onOpen={
                    entry.skill
                      ? () =>
                          navigate(marketSkillHref(entry.skill!.id), {
                            state: marketDetailOrigin(location)
                          })
                      : undefined
                  }
                  actions={
                    <>
                      {update?.status === 'unavailable' ? (
                        <span role="status">{interfaceCopy('更新检查失败，请重试')}</span>
                      ) : null}
                      <Button type="text" onClick={() => openCommunity(entry)}>
                        {update?.updateAvailable
                          ? interfaceCopy('更新到 {{version}}', { version: update.latestVersion })
                          : interfaceCopy('版本')}
                      </Button>
                      <Button
                        type="text"
                        loading={uninstall.isPending && uninstall.variables === entry.skill?.id}
                        disabled={!entry.skill || uninstall.isPending}
                        onClick={() => entry.skill && uninstall.mutate(entry.skill.id)}
                      >
                        {interfaceCopy('卸载')}
                      </Button>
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
                        {interfaceCopy('使用')}
                      </Button>
                    </>
                  }
                />
              );
              return { node, name: entry.skill?.name ?? '', updatedAt: entry.installedAt };
            })
          ]
            .sort((left, right) =>
              sort === 'recent'
                ? right.updatedAt.localeCompare(left.updatedAt) ||
                  left.name.localeCompare(right.name, interfaceLocale())
                : sort === 'name'
                  ? left.name.localeCompare(right.name, interfaceLocale())
                  : 0
            )
            .map((card) => card.node)}
        </div>
      </CatalogLayout>
      <HubItemDrawer item={openItem} onClose={() => setOpenItem(null)} />
    </>
  );
}
