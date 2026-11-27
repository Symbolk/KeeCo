import { useId, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { storedBuiltinPackageName } from '@keeco/contracts';
import { Dropdown } from 'antd';
import { AtSign } from 'lucide-react';
import appweaveIcon from '@keeco/plugins/appweave/icon.svg';
import dataIcon from '@keeco/plugins/data/icon.svg';
import communityIcon from '@keeco/plugins/linkee-community/icon.svg';
import memoryIcon from '@keeco/plugins/memory/icon.svg';
import { ApplicationGlyph } from '@keeco/components/basic/ApplicationGlyph';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { CapabilityCatalogMark } from '@keeco/shared/icons/CapabilityCatalogMark';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { applicationCatalog } from '../../shared/applications/catalog';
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
import { pluginCatalog, pluginName } from '../pages/pluginLibraryPresentation';
import { loadStandardPluginPackages } from '../pages/standardPluginPackages';
import {
  agentMentionNavigationState,
  type AgentMentionNavigationState
} from '../agentLaunchNavigation';
import type { SessionPluginMention } from '../plugins/catalog/useSessionPlugins';
import type { SessionComposerSurface } from '../session/SessionComposerAdapter';
import { HomePanels } from './HomePanels';
import './HomeWelcome.css';

const recommendedPlugins = [
  { packageKey: '@keeco/plugins/linkee-community', name: '灵玑社区', icon: communityIcon },
  { packageKey: '@keeco/plugins/data', name: 'DataMind', icon: dataIcon },
  { packageKey: '@keeco/plugins/appweave', name: '织语', icon: appweaveIcon }
] as const;

export function HomeWelcome({
  active = true,
  composer,
  pluginMentions
}: {
  active?: boolean;
  composer?: ReactNode;
  pluginMentions?: SessionComposerSurface['pluginMentions'];
}) {
  const language = useInterfaceLanguage();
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
  const recommended = recent.length === 0;
  const directory = useQuery({
    queryKey: ['plugin-installations', subjectId, user?.tenantId, 'home-packages'],
    queryFn: ({ signal }) => loadStandardPluginPackages(signal),
    enabled:
      active &&
      status === 'authenticated' &&
      !!subjectId &&
      recent.some((item) => item.kind === 'plugin'),
    retry: false,
    staleTime: 60_000
  });
  const packages = new Map(
    pluginCatalog(directory.data?.packages ?? [], directory.data?.offers ?? []).map((pkg) => [
      storedBuiltinPackageName(pkg.packageKey),
      pkg
    ])
  );
  function mentionsFor(packageKey: string, installationId?: string) {
    const options = pluginMentions?.options ?? [];
    const matches = options.filter((option) =>
      installationId
        ? option.installationId === installationId
        : option.packageKey === storedBuiltinPackageName(packageKey)
    );
    return [...new Map(matches.map((option) => [option.id, option])).values()];
  }
  function recentShortcut(entry: HomeRecentEntry) {
    const key = homeRecentKey(entry);
    switch (entry.kind) {
      case 'application': {
        const app = applicationCatalog[entry.id];
        return <HomeShortcut key={key} name={app.name} href={app.href} glyph={app.icon} />;
      }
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
          <HomeShortcut
            key={key}
            name={entry.name}
            href={href}
            state={state}
            glyph={spectrumIcons.agent}
          />
        );
      }
      case 'template': {
        const params = new URLSearchParams({ id: entry.id });
        if (entry.projectId) {
          params.set('project', entry.projectId);
          params.set('tab', 'templates');
        } else params.set('section', 'templates');
        const href = (entry.projectId ? '/projects?' : '/files?') + params;
        return (
          <HomeShortcut key={key} name={entry.name} href={href} glyph={spectrumIcons.template} />
        );
      }
      case 'plugin': {
        const pkg = packages.get(entry.packageKey);
        const mentions = mentionsFor(entry.packageKey, entry.installationId);
        const bundled = recommendedPlugins.find(
          ({ packageKey }) => packageKey === entry.packageKey
        );
        return (
          <HomeShortcut
            key={key}
            href={capabilityHref(
              new URLSearchParams(),
              { plugin: entry.packageKey },
              '/market/plugins'
            )}
            name={
              pkg
                ? pluginName(pkg, language)
                : (mentions[0]?.name ?? (bundled ? interfaceCopy(bundled.name) : entry.name))
            }
            icon={pkg?.icon ?? entry.icon ?? bundled?.icon}
            mentions={mentions}
            loading={pluginMentions?.loading}
          />
        );
      }
    }
  }
  return (
    <div className="home-welcome" data-inline-composer={composer ? true : undefined}>
      <div className="home-welcome-content">
        <div className="home-welcome-compose">
          <h1>{interfaceCopy('今天，想做点什么？')}</h1>
          {composer}
        </div>
        <section className="home-apps" aria-labelledby={heading}>
          <h2 id={heading}>{interfaceCopy(recommended ? '推荐应用' : '最近常用')}</h2>
          <nav
            className={`home-shortcuts home-shortcuts-${mode}`}
            data-recommended={recommended || undefined}
            aria-label={interfaceCopy('首页快捷入口')}
          >
            {recommended ? (
              <>
                {recommendedPlugins.map(({ packageKey, name, icon }) => (
                  <HomeShortcut
                    key={packageKey}
                    name={interfaceCopy(name)}
                    href={capabilityHref(
                      new URLSearchParams(),
                      { plugin: packageKey },
                      '/market/plugins'
                    )}
                    icon={icon}
                    mentions={mentionsFor(packageKey)}
                    loading={pluginMentions?.loading}
                  />
                ))}
                <HomeShortcut
                  name={applicationCatalog.memory.name}
                  href={applicationCatalog.memory.href}
                  icon={memoryIcon}
                />
              </>
            ) : (
              recent.map(recentShortcut)
            )}
          </nav>
        </section>
        <HomePanels selection={panels} subjectId={subjectId} active={active} />
      </div>
    </div>
  );
}

function HomeShortcut({
  href,
  state,
  name,
  icon,
  glyph,
  mentions = [],
  loading
}: {
  href: string;
  state?: AgentMentionNavigationState | undefined;
  name: string;
  icon?: string | undefined;
  glyph?: typeof applicationCatalog.memory.icon | undefined;
  mentions?: readonly SessionPluginMention[];
  loading?: boolean | undefined;
}) {
  const content = (
    <>
      {glyph ? (
        <ApplicationGlyph icon={glyph} size={20} />
      ) : (
        <CapabilityCatalogMark category="plugins" src={icon} size={20} />
      )}
      <span className="home-shortcut-name">{name}</span>
    </>
  );
  const single = mentions.length === 1 ? mentions[0] : undefined;
  if (loading || mentions.length) {
    const trigger = (
      <button
        type="button"
        className="home-shortcut"
        title={interfaceCopy('在会话中使用：{{v0}}', { v0: name })}
        aria-busy={loading || undefined}
        aria-haspopup={mentions.length > 1 ? 'menu' : undefined}
        disabled={loading || mentions.every((option) => option.disabled)}
        onClick={single?.onSelect}
      >
        {content}
        <AtSign className="home-shortcut-action" size={16} aria-hidden />
      </button>
    );
    return mentions.length > 1 ? (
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
        {trigger}
      </Dropdown>
    ) : (
      trigger
    );
  }
  return (
    <Link className="home-shortcut" to={href} state={state}>
      {content}
    </Link>
  );
}
