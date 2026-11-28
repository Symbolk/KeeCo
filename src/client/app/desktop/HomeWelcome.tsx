import { useId, useLayoutEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { storedBuiltinPackageName } from '@keeco/contracts';
import { Dropdown } from 'antd';
import { AtSign, type LucideIcon } from 'lucide-react';
import appweaveIcon from '@keeco/plugins/appweave/icon.svg';
import dataIcon from '@keeco/plugins/data/icon.svg';
import communityIcon from '@keeco/plugins/linkee-community/icon.svg';
import memoryIcon from '@keeco/plugins/memory/icon.svg';
import { linkeeMemConnection } from '@keeco/plugins/memory/public';
import { useLinkeeMemWorkspaceStatus } from '@keeco/plugins/memory/client/marketRoute';
import { pluginMemoryScopeHref } from '@keeco/plugins/memory/client/sections';
import { GlobalTagList } from '@keeco/components/basic';
import { ApplicationGlyph } from '@keeco/components/basic/ApplicationGlyph';
import { CapabilityListItem } from '@keeco/components/advanced/market/CapabilityList';
import { LoadingLogo } from '@keeco/components/basic/LoadingLogo';
import { useAssetDisplay } from '@keeco/shared/assetLocalization';
import { LoadFailure } from '@keeco/components/basic/LoadFailure';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { CapabilityCatalogMark } from '@keeco/shared/icons/CapabilityCatalogMark';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { capabilityHref } from '../../shared/pluginUI/catalogLinks';
import { useHomeDisplayMode } from '../../shared/systemAppearance/homeDisplayMode';
import { favoriteOwnsPanel, useHomeFavorites } from '../../shared/systemAppearance/homeFavorites';
import {
  homeRecentKey,
  homeRecentScope,
  useHomeRecentUsage,
  type HomeRecentEntry
} from '../../shared/systemAppearance/homeRecentUsage';
import { homePanelScope, useHomePanels } from '../../shared/pluginUI/homePanels';
import {
  localText,
  packageKeywords,
  pluginCatalog,
  pluginName,
  type PluginPackage
} from '../pages/pluginLibraryPresentation';
import { loadStandardPluginPackages } from '../pages/standardPluginPackages';
import {
  agentMentionNavigationState,
  type AgentMentionNavigationState
} from '../agentLaunchNavigation';
import {
  sessionPluginIdentity,
  useSessionPluginCatalog,
  type SessionPluginMention
} from '../plugins/catalog/useSessionPlugins';
import type { SessionComposerSurface } from '../session/SessionComposerAdapter';
import { HomePanels } from './HomePanels';
import './HomeWelcome.css';

const recommendedPlugins = [
  { packageKey: '@keeco/plugins/linkee-community', name: '灵玑社区', icon: communityIcon },
  { packageKey: '@keeco/plugins/data', name: 'DataMind', icon: dataIcon },
  { packageKey: '@keeco/plugins/appweave', name: '织语', icon: appweaveIcon }
] as const;

function isMemoryWorkspace(entry: HomeRecentEntry) {
  return (
    entry.kind === 'plugin' &&
    entry.packageKey === linkeeMemConnection.serverName &&
    entry.entry === 'workspace'
  );
}

export function HomeWelcome({
  active = true,
  composer,
  reportStartupPending,
  pluginMentions
}: {
  active?: boolean;
  composer?: ReactNode;
  reportStartupPending?: ((pending: boolean | undefined) => void) | undefined;
  pluginMentions?: SessionComposerSurface['pluginMentions'];
}) {
  const language = useInterfaceLanguage();
  const display = useAssetDisplay();
  const { user, status } = useAuth();
  const subjectId = authSubjectId(user);
  const recent = useHomeRecentUsage(status === 'authenticated' ? homeRecentScope(user) : undefined);
  const [favorites] = useHomeFavorites(subjectId);
  const [mode] = useHomeDisplayMode(subjectId);
  const offered = useHomePanels({ scopeKey: homePanelScope(subjectId), active });
  const heading = useId();
  const panels = [
    ...new Set(
      favorites.flatMap((favorite) =>
        offered.filter((panel) => favoriteOwnsPanel(favorite, panel)).map((panel) => panel.id)
      )
    )
  ];
  const hasRecentPlugins = recent.some((item) => item.kind === 'plugin');
  const hasRecentSessionPlugins = recent.some(
    (item) => item.kind === 'plugin' && !isMemoryWorkspace(item)
  );
  const hasRecentMemory = recent.some(isMemoryWorkspace);
  const memoryWorkspaceStatus = useLinkeeMemWorkspaceStatus();
  const executionCatalog = useSessionPluginCatalog(active && hasRecentSessionPlugins);
  const directory = useQuery({
    queryKey: ['plugin-installations', subjectId, user?.tenantId, 'home-packages'],
    queryFn: ({ signal }) => loadStandardPluginPackages(signal),
    enabled:
      active &&
      status === 'authenticated' &&
      !!subjectId &&
      (recent.length === 0 || hasRecentPlugins),
    retry: false,
    staleTime: 60_000
  });
  const packages = indexCatalogPackages(
    pluginCatalog(directory.data?.packages ?? [], directory.data?.offers ?? [])
  );
  const availablePlugins = executionCatalog.isSuccess
    ? executionCatalog.data.items.flatMap((item) => {
        const identity = item.selectable && sessionPluginIdentity(item);
        return identity ? [{ identity, item }] : [];
      })
    : [];
  const loadingRecent =
    active &&
    (status === 'loading' ||
      (hasRecentPlugins && directory.isLoading) ||
      (hasRecentSessionPlugins && executionCatalog.isLoading) ||
      (hasRecentMemory && memoryWorkspaceStatus === 'loading'));
  useLayoutEffect(
    () => reportStartupPending?.(loadingRecent),
    [reportStartupPending, loadingRecent]
  );
  useLayoutEffect(() => () => reportStartupPending?.(undefined), [reportStartupPending]);
  function mentionsFor(packageKey: string, installationId?: string) {
    const options = pluginMentions?.options ?? [];
    const matches = options.filter(
      (option) =>
        option.packageKey === storedBuiltinPackageName(packageKey) &&
        (!installationId || option.installationId === installationId)
    );
    return [...new Map(matches.map((option) => [option.id, option])).values()];
  }
  function recentShortcut(entry: HomeRecentEntry) {
    const key = homeRecentKey(entry);
    switch (entry.kind) {
      case 'agent': {
        const href =
          entry.entry === 'workspace'
            ? '/workspace?' + new URLSearchParams({ installation: entry.id })
            : entry.entry === 'card'
              ? '/agent-cards/' + encodeURIComponent(entry.id)
              : '/session';
        const state = entry.entry
          ? undefined
          : agentMentionNavigationState({
              id: entry.id,
              name: entry.name,
              ...(entry.installationId ? { installationId: entry.installationId } : {}),
              ...(entry.installationRevisionId
                ? { installationRevisionId: entry.installationRevisionId }
                : {})
            });
        return (
          <HomeCapabilityCard
            key={key}
            name={entry.name}
            href={href}
            state={state}
            glyph={spectrumIcons.agent}
          />
        );
      }
      case 'plugin': {
        const pkg = packages.get(entry.packageKey);
        if (isMemoryWorkspace(entry)) {
          if (memoryWorkspaceStatus !== 'ready') return null;
          return (
            <HomeCapabilityCard
              key={key}
              href={pluginMemoryScopeHref()}
              name={pkg ? pluginName(pkg, language) : interfaceCopy('灵玑众忆')}
              icon={pkg?.icon ?? memoryIcon}
              {...pluginCardCopy(pkg, language)}
            />
          );
        }
        const packageKey = storedBuiltinPackageName(pkg?.packageKey ?? entry.packageKey);
        const current = availablePlugins.find(
          ({ identity }) =>
            identity.packageKey === packageKey &&
            (!entry.installationId || identity.installationId === entry.installationId)
        );
        if (!current) return null;
        const item = display(current.item);
        const mentions = mentionsFor(packageKey, entry.installationId);
        const copy = pluginCardCopy(pkg, language);
        return (
          <HomeCapabilityCard
            key={key}
            href={capabilityHref(
              new URLSearchParams(),
              { plugin: pkg?.packageKey ?? current.identity.packageKey },
              '/market/plugins'
            )}
            name={pkg ? pluginName(pkg, language) : item.name}
            icon={item.cordisDocument?.product.icon ?? pkg?.icon ?? item.icon}
            description={copy.description ?? item.summary}
            meta={copy.meta}
            mentions={mentions}
            loading={pluginMentions?.loading}
          />
        );
      }
    }
  }
  const shortcuts = loadingRecent ? [] : recent.map(recentShortcut).filter((card) => card !== null);
  const recommended = !loadingRecent && shortcuts.length === 0;
  const memoryPlugin = packages.get(linkeeMemConnection.serverName);
  return (
    <div className="home-welcome" data-inline-composer={composer ? true : undefined}>
      <div className="home-welcome-content">
        <div className="home-welcome-compose">
          <div className="home-welcome-title">
            <h1>{interfaceCopy('今天，想做点什么？')}</h1>
            {loadingRecent && !reportStartupPending && (
              <span
                className="home-welcome-loading"
                role="status"
                aria-label={interfaceCopy('加载中')}
              >
                <LoadingLogo size={20} />
              </span>
            )}
          </div>
          {composer}
        </div>
        {!loadingRecent && (
          <section className="home-apps" aria-labelledby={heading}>
            <h2 id={heading}>{interfaceCopy(recommended ? '推荐应用' : '最近常用')}</h2>
            {active && hasRecentSessionPlugins && executionCatalog.isError && (
              <LoadFailure
                title={interfaceCopy('插件状态读取失败')}
                onRetry={executionCatalog.refetch}
              />
            )}
            <nav aria-label={interfaceCopy('首页快捷入口')}>
              <div className="capability-list-section">
                <ul className="capability-list" data-layout={mode === 'list' ? 'list' : 'grid'}>
                  {recommended ? (
                    <>
                      {recommendedPlugins.map(({ packageKey, name, icon }) => {
                        const pkg = packages.get(packageKey);
                        return (
                          <HomeCapabilityCard
                            key={packageKey}
                            name={pkg ? pluginName(pkg, language) : interfaceCopy(name)}
                            href={capabilityHref(
                              new URLSearchParams(),
                              { plugin: packageKey },
                              '/market/plugins'
                            )}
                            icon={pkg?.icon ?? icon}
                            {...pluginCardCopy(pkg, language)}
                            mentions={mentionsFor(packageKey)}
                            loading={pluginMentions?.loading}
                          />
                        );
                      })}
                      {memoryPlugin && (
                        <HomeCapabilityCard
                          name={pluginName(memoryPlugin, language)}
                          href={capabilityHref(
                            new URLSearchParams(),
                            { plugin: memoryPlugin.packageKey },
                            '/market/plugins'
                          )}
                          icon={memoryPlugin.icon ?? memoryIcon}
                          {...pluginCardCopy(memoryPlugin, language)}
                        />
                      )}
                    </>
                  ) : (
                    shortcuts
                  )}
                </ul>
              </div>
            </nav>
          </section>
        )}
        <HomePanels selection={panels} subjectId={subjectId} active={active} />
      </div>
    </div>
  );
}

function indexCatalogPackages(packages: readonly PluginPackage[]) {
  const map = new Map<string, PluginPackage>();
  for (const pkg of packages) {
    for (const key of [
      pkg.packageKey,
      storedBuiltinPackageName(pkg.packageKey),
      pkg.hostKey,
      pkg.builtin,
      pkg.packageKey.replace(/^@keeco\/plugins\//, '')
    ]) {
      if (key && !map.has(key)) map.set(key, pkg);
    }
  }
  return map;
}

function pluginCardCopy(pkg: PluginPackage | undefined, language: string) {
  if (!pkg) return {};
  const description = localText(pkg.summary, language);
  const keywords = packageKeywords(pkg, 'plugins', language);
  return {
    ...(description ? { description } : {}),
    ...(keywords.length ? { meta: <GlobalTagList labels={keywords} max={3} size="small" /> } : {})
  };
}

function HomeCapabilityCard({
  href,
  state,
  name,
  icon,
  glyph,
  description,
  meta,
  mentions = [],
  loading
}: {
  href: string;
  state?: AgentMentionNavigationState | undefined;
  name: string;
  icon?: string | undefined;
  glyph?: LucideIcon | undefined;
  description?: string | undefined;
  meta?: ReactNode;
  mentions?: readonly SessionPluginMention[];
  loading?: boolean | undefined;
}) {
  const mark = glyph ? (
    <ApplicationGlyph icon={glyph} size={32} />
  ) : (
    <CapabilityCatalogMark category="plugins" src={icon} size={32} />
  );
  const single = mentions.length === 1 ? mentions[0] : undefined;
  const mention = single && !single.disabled && !loading ? single : undefined;
  const menu = mentions.length > 1 && !loading;
  return (
    <CapabilityListItem
      name={name}
      icon={mark}
      description={description}
      meta={meta}
      link={!mention ? { to: href, ...(state ? { state } : {}) } : undefined}
      onOpen={mention?.onSelect}
      actions={
        mention ? (
          <AtSign className="home-capability-mention-mark" size={16} aria-hidden />
        ) : menu ? (
          <Dropdown
            trigger={['click']}
            menu={{
              items: mentions.map((option) => ({
                key: option.id,
                label: option.source ? `${option.name} · ${option.source}` : option.name,
                disabled: option.disabled,
                onClick: option.onSelect
              }))
            }}
          >
            <button
              type="button"
              className="home-capability-mention"
              aria-label={interfaceCopy('在会话中使用：{{v0}}', { v0: name })}
            >
              <AtSign size={16} aria-hidden />
            </button>
          </Dropdown>
        ) : undefined
      }
    />
  );
}
