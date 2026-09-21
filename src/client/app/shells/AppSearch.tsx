import { Button, Input, Modal } from 'antd';
import type { InputRef } from 'antd';
import { Bot, MessageSquare, Plug, Search, Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useResponsiveModalWidth } from '@tlaic/shared/ui';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import {
  useAaasDiscoverAgents,
  useAaasMineAgents,
  useCollaborationRuns,
  usePluginMarketOffers,
  useSelfSkills
} from '@tlaic/shared/hooks';
import {
  appAgentSearchHref,
  appPluginSearchHref,
  appSearchLimits,
  appCollaborationSearchHref,
  appSkillSearchHref,
  groupAppSearchItems,
  selectAppSearchItems,
  type AppSearchItem,
  type AppSearchKind
} from './appSearchModel';
import './AppSearch.css';

const sectionIcons: Record<AppSearchKind, typeof Search> = {
  collaboration: MessageSquare,
  agent: Bot,
  skill: Sparkles,
  plugin: Plug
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
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { t } = useTranslation();
  const signedIn = useSignedIn();
  const inputRef = useRef<InputRef>(null);
  const modalWidth = useResponsiveModalWidth('40vw');
  const [keyword, setKeyword] = useState('');
  const query = keyword.trim();
  const marketplaceEnabled = signedIn && open && query.length > 0;

  const collaborationsQuery = useCollaborationRuns(20, undefined, { enabled: signedIn && open });
  const mineAgentsQuery = useAaasMineAgents(query, { enabled: marketplaceEnabled });
  const discoverAgentsQuery = useAaasDiscoverAgents(query, { enabled: marketplaceEnabled });
  const skillsQuery = useSelfSkills({ enabled: marketplaceEnabled });
  const pluginsQuery = usePluginMarketOffers({ pageSize: 200 }, { enabled: marketplaceEnabled });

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
      collaborationsQuery.data?.data ?? [],
      query,
      (collaboration) => [collaboration.title, collaboration.goal?.title],
      (collaboration) => ({
        kind: 'collaboration',
        id: collaboration.collaborationId,
        title: collaboration.title || collaboration.goal?.title || '未命名协作',
        href: appCollaborationSearchHref(collaboration.collaborationId, searchParams)
      }),
      appSearchLimits.collaboration
    );

    if (!query) return collaborations;

    const agentsById = new Map(
      [...(mineAgentsQuery.data ?? []), ...(discoverAgentsQuery.data ?? [])].map((agent) => [
        agent.id,
        agent
      ])
    );
    const agents = selectAppSearchItems(
      [...agentsById.values()],
      query,
      (agent) => [agent.name, agent.subtitle, agent.description, agent.key],
      (agent) => ({
        kind: 'agent',
        id: agent.id,
        title: agent.name,
        description: agent.subtitle || agent.description,
        href: appAgentSearchHref(agent.id)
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
        href: appSkillSearchHref(skill.id)
      }),
      appSearchLimits.marketplace
    );
    const plugins = selectAppSearchItems(
      pluginsQuery.data?.items ?? [],
      query,
      (plugin) => [
        plugin.display.name,
        plugin.display.summary,
        plugin.display.providerName,
        plugin.latestKnown.offerId,
        ...plugin.display.abilities
      ],
      (plugin) => ({
        kind: 'plugin',
        id: plugin.latestKnown.offerId,
        title: plugin.display.name,
        description: plugin.display.summary,
        href: appPluginSearchHref(plugin.latestKnown.offerId)
      }),
      appSearchLimits.marketplace
    );

    return [...collaborations, ...agents, ...skills, ...plugins];
  }, [
    discoverAgentsQuery.data,
    mineAgentsQuery.data,
    pluginsQuery.data,
    query,
    searchParams,
    collaborationsQuery.data,
    skillsQuery.data
  ]);

  const sections = useMemo(() => groupAppSearchItems(items), [items]);
  const searching =
    collaborationsQuery.isLoading ||
    (marketplaceEnabled &&
      (mineAgentsQuery.isLoading ||
        discoverAgentsQuery.isLoading ||
        skillsQuery.isLoading ||
        pluginsQuery.isLoading));

  function openItem(item: AppSearchItem) {
    onClose();
    navigate(item.href);
  }

  return (
    <Modal
      className="app-app-search-modal"
      open={open}
      onCancel={onClose}
      footer={null}
      closable={false}
      centered
      width={modalWidth}
      destroyOnHidden
    >
      <div className="app-app-search-panel" role="search">
        <div className="app-app-search-bar">
          <Search size={16} aria-hidden />
          <Input
            ref={inputRef}
            className="app-app-search-input"
            variant="borderless"
            value={keyword}
            placeholder="搜索..."
            aria-label="搜索协作、智能体、技能或插件"
            onChange={(event) => setKeyword(event.target.value)}
            onPressEnter={() => {
              if (items[0]) openItem(items[0]);
            }}
          />
          <Button
            className="app-app-search-close"
            type="text"
            aria-label="关闭搜索"
            icon={<X size={16} aria-hidden />}
            onClick={onClose}
          />
        </div>

        <div className="app-app-search-results">
          {!signedIn ? (
            <GuestAccessEmpty description={t('auth.searchAfterLogin')} />
          ) : searching && sections.length === 0 ? (
            <p className="app-app-search-empty">正在搜索…</p>
          ) : sections.length === 0 ? (
            <p className="app-app-search-empty">
              {query ? '没有匹配的协作或集市结果' : '暂无最近协作'}
            </p>
          ) : (
            sections.map((section) => {
              const Icon = sectionIcons[section.kind];
              return (
                <section key={section.kind} className="app-app-search-section">
                  <h2>{section.label}</h2>
                  <ul>
                    {section.items.map((item) => (
                      <li key={`${item.kind}-${item.id}`}>
                        <button type="button" onClick={() => openItem(item)}>
                          <Icon size={16} aria-hidden />
                          <span>
                            <strong>{item.title}</strong>
                            {item.description ? <small>{item.description}</small> : null}
                          </span>
                        </button>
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
  return (
    <Button
      className="app-app-sidebar-search"
      type="text"
      aria-label="搜索"
      icon={<Search size={16} aria-hidden />}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
