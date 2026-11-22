import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import type { InputRef } from '@keeco/components/basic';
import { Button, Modal } from '@keeco/components/basic';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { apiGet } from '@keeco/shared/api/client';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import {
  pluginCatalog,
  pluginName,
  localText,
  type PluginPackage,
  type BuiltinOffer
} from '../pages/pluginLibraryPresentation';
import { useAgentCatalog } from '@keeco/plugins/agents/client/hooks/catalog';
import { useSelfSkills } from '@keeco/plugins/skills/client/hooks/skills';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useQuery } from '@tanstack/react-query';
import { Bot, MessageSquare, Search, X } from 'lucide-react';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { agentMentionNavigationState } from '../agentLaunchNavigation';
import { GuestAccessEmpty } from '@keeco/components/advanced/auth/GuestAccess';
import { useSignedIn } from '@keeco/shared/auth/useSignedIn';
import { listSessions } from '../session/sessionApi';
import './AppSearch.css';
import {
  appSearchLimits,
  appPluginSearchHref,
  appSkillSearchHref,
  groupAppSearchItems,
  selectAppSearchItems,
  type AppSearchItem,
  type AppSearchKind
} from './appSearchModel';

const sectionIcons: Record<AppSearchKind, typeof Search> = {
  collaboration: MessageSquare,
  agent: Bot,
  skill: spectrumIcons.skill,
  plugin: spectrumIcons.plugin
};

export function AppSearch({
  open,
  onOpen,
  onClose
}: {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const inputRef = useRef<InputRef>(null);

  const [keyword, setKeyword] = useState('');
  const query = keyword.trim();
  const marketplaceEnabled = signedIn && open && query.length > 0;

  const collaborationsQuery = useQuery({
    queryKey: ['sessions', 'app-search'],
    queryFn: () => listSessions({ limit: 100 }),
    enabled: signedIn && open
  });
  const agentsQuery = useAgentCatalog(query, { enabled: marketplaceEnabled });
  const skillsQuery = useSelfSkills({ enabled: marketplaceEnabled });
  const pluginsQuery = useQuery({
    queryKey: ['search-plugin-catalog', authSubjectId(user), user?.tenantId],
    queryFn: async ({ signal }) => {
      const { packages, builtins } = await apiGet<{
        packages: PluginPackage[];
        builtins?: BuiltinOffer[];
      }>('/api/v1/standard-plugins/packages', { signal });
      return pluginCatalog(packages, builtins ?? []);
    },
    enabled: marketplaceEnabled
  });

  useEffect(() => {
    if (!open) {
      setKeyword('');
      return;
    }
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        (!open && event.target instanceof Element && event.target.closest('[role="dialog"]'))
      )
        return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (open) onClose();
        else onOpen();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, onOpen, open]);

  const items = useMemo(() => {
    const collaborations = selectAppSearchItems(
      collaborationsQuery.data?.sessions ?? [],
      query,
      (collaboration) => [collaboration.title],
      (collaboration) => ({
        kind: 'collaboration',
        id: collaboration.id,
        title: collaboration.title || interfaceCopy('未命名会话'),
        href: `/session/${encodeURIComponent(collaboration.id)}`
      }),
      appSearchLimits.collaboration
    );

    if (!query) return collaborations;

    const agents = selectAppSearchItems(
      agentsQuery.data ?? [],
      query,
      (agent) => [agent.name, agent.subtitle, agent.description, agent.key],
      (agent) => ({
        kind: 'agent',
        id: agent.id,
        title: agent.name,
        description: agent.subtitle || agent.description,
        href: '/'
      }),
      appSearchLimits.marketplace
    );
    const skills = selectAppSearchItems(
      skillsQuery.data ?? [],
      query,
      (skill) => [skill.name, skill.key, skill.description, ...(skill.operations ?? [])],
      (skill) => ({
        kind: 'skill',
        id: skill.id,
        title: skill.name,
        description: skill.description,
        href: appSkillSearchHref(skill.name)
      }),
      appSearchLimits.marketplace
    );
    const plugins = selectAppSearchItems(
      pluginsQuery.data ?? [],
      query,
      (plugin) => [
        pluginName(plugin, interfaceLanguage),
        localText(plugin.summary, interfaceLanguage),
        plugin.publisher,
        plugin.packageKey
      ],
      (plugin) => ({
        kind: 'plugin',
        id: plugin.packageId || plugin.packageKey,
        title: pluginName(plugin, interfaceLanguage),
        description: localText(plugin.summary, interfaceLanguage),
        href: appPluginSearchHref(plugin.packageKey)
      }),
      appSearchLimits.marketplace
    );
    return [...collaborations, ...agents, ...skills, ...plugins];
  }, [
    agentsQuery.data,
    pluginsQuery.data,
    query,
    collaborationsQuery.data,
    skillsQuery.data,
    interfaceLanguage
  ]);

  const sections = useMemo(() => groupAppSearchItems(items), [items, interfaceLanguage]);
  const searching =
    collaborationsQuery.isLoading ||
    (marketplaceEnabled &&
      (agentsQuery.isLoading || skillsQuery.isLoading || pluginsQuery.isLoading));

  function openItem(item: AppSearchItem) {
    onClose();
    navigate(
      item.href,
      item.kind === 'agent'
        ? {
            state: agentMentionNavigationState({
              id: item.id,
              name: item.title,
              subtitle: item.description
            })
          }
        : undefined
    );
  }

  return (
    <Modal
      className="app-app-search-modal"
      open={open}
      onCancel={onClose}
      footer={null}
      closable={false}
      centered
      overlaySize="compact"
      destroyOnHidden
    >
      <div className="app-app-search-panel" role="search">
        <div className="app-app-search-bar">
          <UnifiedSearchInput
            ref={inputRef}
            className="app-app-search-input"
            value={keyword}
            placeholder={interfaceCopy('搜索...')}
            aria-label={interfaceCopy('搜索会话、智能体、技能或插件')}
            onChange={(value) => setKeyword(value)}
            onPressEnter={() => {
              if (items[0]) openItem(items[0]);
            }}
          />
          <Button
            className="app-app-search-close"
            type="text"
            aria-label={interfaceCopy('关闭搜索')}
            icon={<X size={16} aria-hidden />}
            onClick={onClose}
          />
        </div>

        <div className="app-app-search-results">
          {!signedIn ? (
            <GuestAccessEmpty description={t('auth.searchAfterLogin')} />
          ) : searching && sections.length === 0 ? (
            <StatusNotice as="p" tone="loading" className="app-app-search-empty">
              {interfaceCopy('正在搜索…')}
            </StatusNotice>
          ) : sections.length === 0 ? (
            <StatusNotice as="p" tone="neutral" className="app-app-search-empty">
              {query ? interfaceCopy('没有匹配的会话或集市结果') : interfaceCopy('暂无最近会话')}
            </StatusNotice>
          ) : (
            sections.map((section) => {
              const Icon = sectionIcons[section.kind];
              return (
                <section key={section.kind} className="app-app-search-section">
                  <h2>{section.label}</h2>
                  <ul>
                    {section.items.map((item) => (
                      <li key={`${item.kind}-${item.id}`}>
                        <ControlButton htmlType="button" onClick={() => openItem(item)}>
                          <Icon size={16} aria-hidden />
                          <span>
                            <strong>{item.title}</strong>
                            {item.description ? <small>{item.description}</small> : null}
                          </span>
                        </ControlButton>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}

export function AppSearchButton({
  onClick,
  children
}: {
  onClick: () => void;
  children?: ReactNode;
}) {
  useInterfaceLanguage();
  return (
    <Button
      className="app-app-sidebar-search"
      type="text"
      aria-label={interfaceCopy('搜索')}
      icon={<Search size={16} aria-hidden />}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
