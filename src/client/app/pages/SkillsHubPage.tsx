import { Button, Descriptions, Drawer, Input, Tag, Typography } from 'antd';
import { FileText, LayoutGrid, Search, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { formatFullDateTime } from '@tlaic/shared/domain';
import { useTranslation } from 'react-i18next';
import { useSelfSkills, useSelfSkillRevision } from '@tlaic/shared/hooks';
import { QueryState, useResponsiveDrawerWidth } from '@tlaic/shared/ui';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import type { TenantSkillView } from '@tlaic/shared/api';
import { MarketProductCard, marketProductStatus } from './MarketProductCard';
import { MarketplaceTagFilter, type MarketplaceTagOption } from './MarketplaceTagFilter';
import ModuleFeedbackRail from './ModuleFeedbackRail';
import { moduleConfigs } from './CoreModulePage';
import { marketSkillHref } from './marketRoutes';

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
  const [selected, setSelected] = useState<TenantSkillView | null>(null);
  const skillsQuery = useSelfSkills({ enabled: signedIn });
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

  const tagOptions = useMemo(() => skillTagOptions(skillsQuery.data ?? []), [skillsQuery.data]);

  useEffect(() => {
    if (tagOptions.some((option) => option.value === activeTag)) return;
    setActiveTag('all');
  }, [activeTag, tagOptions]);

  const skills = useMemo(() => {
    const keyword = search.trim().toLocaleLowerCase();
    const items = skillsQuery.data ?? [];
    return items.filter((item) => {
      const matchesKeyword =
        !keyword ||
        [item.name, item.key ?? '', item.description, ...(item.operations ?? [])]
          .join('\n')
          .toLocaleLowerCase()
          .includes(keyword);
      const matchesTag = activeTag === 'all' || item.operations?.includes(activeTag);
      return matchesKeyword && matchesTag;
    });
  }, [activeTag, search, skillsQuery.data]);

  const catalog = (
    <QueryState
      isLoading={signedIn && skillsQuery.isLoading}
      error={signedIn ? skillsQuery.error : null}
      data={signedIn ? skills : []}
      isEmpty={(data) => data.length === 0}
      empty={signedIn ? undefined : <GuestAccessEmpty description={t('auth.skillsAfterLogin')} />}
      onRetry={() => skillsQuery.refetch()}
      emptyDescription={search.trim() || activeTag !== 'all' ? '没有匹配的技能' : '暂无可用技能'}
    >
      {(data) => (
        <div className={embedded ? 'aaas-plugin-grid' : 'skills-hub-grid'}>
          {data.map((item) => (
            <MarketProductCard
              key={item.id}
              kind="skill"
              className={embedded ? 'aaas-plugin-card' : 'skills-hub-card'}
              product={item}
              actionLabel="查看详情"
              onOpen={() => (embedded ? navigate(marketSkillHref(item.id)) : setSelected(item))}
            />
          ))}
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
          <header className="skills-hub-embedded-toolbar">
            <MarketplaceTagFilter
              ariaLabel="技能标签"
              options={tagOptions}
              value={activeTag}
              onChange={setActiveTag}
            />
          </header>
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

function skillTagOptions(skills: readonly TenantSkillView[]): MarketplaceTagOption[] {
  const values = new Set<string>();
  for (const skill of skills) {
    for (const operation of skill.operations ?? []) {
      const value = operation.trim();
      if (value) values.add(value);
    }
  }
  return [
    { label: '全部', value: 'all', icon: LayoutGrid },
    ...Array.from(values, (value) => ({ label: value, value }))
  ];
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
