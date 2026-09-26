import { Button, Descriptions, Drawer, Input, Tag, Typography } from 'antd';
import { BookOpen, FileText, LayoutGrid, Search, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { formatFullDateTime } from '@tlaic/shared/domain';
import { useTranslation } from 'react-i18next';
import { useSelfSkills, useSelfSkillRevision, useStandardPackageSkills } from '@tlaic/shared/hooks';
import {
  CatalogBrowseControls,
  CatalogItem,
  CatalogViewControls,
  QueryState,
  useResponsiveDrawerWidth,
  type CatalogBrowseOption
} from '@tlaic/shared/ui';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import type { StandardPackageSkillView, TenantSkillView } from '@tlaic/shared/api';
import { MarketProductCard, marketProductStatus } from './MarketProductCard';
import ModuleFeedbackRail from './ModuleFeedbackRail';
import { moduleConfigs } from './CoreModulePage';
import { marketPluginHref, marketSkillHref } from './marketRoutes';

const ASSET_KIND_LABELS: Record<string, string> = {
  instruction: '指令',
  reference: '参考',
  code: '脚本'
};

/**
 * App skills hub: the tenant skill catalog projected at L0 — names,
 * keys, descriptions, and revision metadata. Instruction bodies and asset
 * contents stay admin-side (agent.manage); employees browse what the agents
 * they use may load, and file plugin demands through the shared rail.
 */
export default function SkillsHubPage({ embedded = false }: { embedded?: boolean }) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const config = moduleConfigs.skills;
  const [search, setSearch] = useState(() => searchParams.get('keyword') ?? '');
  const [activeTag, setActiveTag] = useState('all');
  const [catalogSort, setCatalogSort] = useState<'default' | 'recent' | 'name'>('default');
  const [catalogLayout, setCatalogLayout] = useState<'list' | 'grid'>('list');
  const [selected, setSelected] = useState<TenantSkillView | null>(null);
  const skillsQuery = useSelfSkills({ enabled: signedIn });
  const packageSkillsQuery = useStandardPackageSkills({ enabled: signedIn });
  const drawerWidth = useResponsiveDrawerWidth('46vw');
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
          [item.name, item.key ?? '', item.description, ...(item.operations ?? [])]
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
            [item.name, item.description, item.packageKey]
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
        <div
          className={embedded ? 'aaas-plugin-grid' : 'skills-hub-grid'}
          data-layout={embedded ? catalogLayout : 'list'}
        >
          {data.map((entry) =>
            entry.kind === 'native' ? (
              <MarketProductCard
                key={entry.item.id}
                kind="skill"
                className={embedded ? 'aaas-plugin-card' : 'skills-hub-card'}
                product={entry.item}
                actionLabel="查看详情"
                onOpen={() =>
                  embedded ? navigate(marketSkillHref(entry.item.id)) : setSelected(entry.item)
                }
              />
            ) : (
              <StandardPackageSkillCard
                key={`${entry.item.packageId}:${entry.item.componentId}`}
                skill={entry.item}
                className={embedded ? 'aaas-plugin-card' : 'skills-hub-card'}
                onOpen={() => {
                  const id = entry.item.skillId;
                  if (entry.item.availability !== 'published' || !id) {
                    navigate(
                      marketPluginHref(entry.item.packageKey, 'agent-plugins', entry.item.packageId)
                    );
                    return;
                  }
                  if (embedded) {
                    navigate(marketSkillHref(id));
                    return;
                  }
                  const actual = (skillsQuery.data ?? []).find((skill) => skill.id === id);
                  if (actual) setSelected(actual);
                  else navigate(marketSkillHref(id));
                }}
                onOpenPackage={() =>
                  navigate(
                    marketPluginHref(entry.item.packageKey, 'agent-plugins', entry.item.packageId)
                  )
                }
              />
            )
          )}
        </div>
      )}
    </QueryState>
  );

  const detailDrawer = (
    <SkillDetailDrawer
      plugin={selected}
      width={drawerWidth}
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
        <section className="aaas-section" aria-label="技能目录">
          <CatalogBrowseControls
            searchLabel="搜索技能"
            searchPlaceholder="搜索技能名称、激活键或操作"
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
          {catalog}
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
              <strong>技能目录</strong>
              <span>当前租户可被智能体加载的技能；目录与指令正文仅元数据展示。</span>
            </div>
            <Input
              className="skills-hub-search"
              allowClear
              prefix={<Search size={14} />}
              placeholder="搜索名称、激活键或操作"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </header>
          {catalog}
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
        tags: [skill.packageKey],
        status: skill.availability === 'published' ? '已发布 · 可绑定' : '已导入 · 尚不可加载',
        meta: `${skill.version ? `v${skill.version}` : '内容版本'} · ${formatFullDateTime(skill.importedAt)}`
      }}
      onOpen={onOpen}
      actions={
        <>
          <Button size="small" onClick={onOpen}>
            {skill.availability === 'published' ? '查看技能' : '查看包详情'}
          </Button>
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
  width,
  onClose
}: {
  plugin: TenantSkillView | null;
  width: number | string;
  onClose: () => void;
}) {
  const revisionQuery = useSelfSkillRevision(plugin?.latestRevisionId);
  const revision = revisionQuery.data;
  const manifest = revision?.manifest;
  const assets = manifest?.assets ?? [];

  return (
    <Drawer
      open={Boolean(plugin)}
      onClose={onClose}
      size={width}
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
              ...(plugin.key
                ? [{ key: 'key', label: '激活键', children: <code>{plugin.key}</code> }]
                : []),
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
                  title={`版本 v${data.revisionNumber} 元数据`}
                  items={[
                    ...(data.manifestDigest
                      ? [
                          {
                            key: 'manifestDigest',
                            label: 'Manifest 摘要',
                            children: <code>{data.manifestDigest}</code>
                          }
                        ]
                      : []),
                    {
                      key: 'operations',
                      label: '操作',
                      children: (
                        <div className="skills-hub-operations">
                          {(data.manifest?.operations ?? []).map((operation) => (
                            <Tag key={operation}>{operation}</Tag>
                          ))}
                        </div>
                      )
                    },
                    ...(manifest?.pluginKeys?.length
                      ? [
                          {
                            key: 'pluginKeys',
                            label: '插件依赖',
                            children: (
                              <div className="skills-hub-operations">
                                {manifest.pluginKeys.map((key) => (
                                  <Tag key={key}>{key}</Tag>
                                ))}
                              </div>
                            )
                          }
                        ]
                      : []),
                    ...(manifest?.entry
                      ? [
                          {
                            key: 'entry',
                            label: '入口指令',
                            children: <code>{manifest.entry}</code>
                          }
                        ]
                      : [])
                  ]}
                />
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
                  <Typography.Paragraph type="secondary">
                    该版本没有内容寻址资产。
                  </Typography.Paragraph>
                )}
                <Typography.Paragraph type="secondary" className="skills-hub-note">
                  指令正文与资产内容由管理员在管理端查看（需要 agent.manage
                  权限）；此处仅展示目录级元数据。
                </Typography.Paragraph>
              </>
            )}
          </QueryState>
        </div>
      )}
    </Drawer>
  );
}
