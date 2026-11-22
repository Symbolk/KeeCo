import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useTranslation } from 'react-i18next';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { apiCommand } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Modal } from '@keeco/components/basic';
import { BookOpen, FileText, LayoutGrid, Sparkles, Target, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { applicationCatalog } from '../../shared/applications/catalog';
import { accessibleEntryLocation } from '../../shared/menu/preferences';
import { visibleManagementApplications } from '../../shared/menu/visibility';
import { hasManagementSurface } from '@keeco/shared/auth/managementSurface';
import { useManagementScopes } from '../../shared/auth/useManagementScopes';
import { desktopApplications } from '../workspace/applications';
import './WorkspaceSearch.css';
import { useNativeOverlayBackClaim } from '../../shared/hooks/useNativeBackIntent';
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';

type Category =
  'all' | 'files' | 'knowledge' | 'sessions' | 'matters' | 'memory' | 'capabilities' | 'other';
type Result = {
  id: string;
  kind: string;
  category: Exclude<Category, 'all'>;
  title: string;
  excerpt: string;
  location: string;
  href: string;
  updatedAt: string;
  matchedField: 'title' | 'content';
};
type Response = { items: Result[]; unavailable: Exclude<Category, 'all'>[]; hasMore: boolean };
const categories: { id: Category; label: string }[] = [
  {
    id: 'all',
    get label() {
      return interfaceCopy('全部');
    }
  },
  {
    id: 'sessions',
    get label() {
      return interfaceCopy('会话');
    }
  },
  { id: 'files', label: applicationCatalog.files.name },
  { id: 'knowledge', label: applicationCatalog.knowledge.name },
  { id: 'matters', label: applicationCatalog.matters.name },
  { id: 'memory', label: applicationCatalog.memory.name },
  {
    id: 'capabilities',
    get label() {
      return interfaceCopy('能力');
    }
  },
  {
    id: 'other',
    get label() {
      return interfaceCopy('其他');
    }
  }
];
const categoryName = Object.fromEntries(categories.map(({ id, label }) => [id, label]));
const icons = {
  sessions: null,
  files: FileText,
  knowledge: BookOpen,
  matters: Target,
  memory: Sparkles,
  capabilities: Sparkles,
  other: LayoutGrid
};
interface SearchProps {
  headerContent?: ReactNode;
  inline?: boolean;
  emptyContent?: ReactNode;
  open: boolean;
  signedIn: boolean;
  onClose: () => void;
  onLogin: () => void;
  initialCategory?: Category;
  beforeNavigate?: () => boolean;
}

export function WorkspaceSearch(props: SearchProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { user } = useAuth();
  // Remount for each opening or identity so a previous account's results never flash.
  if (!props.open) return null;
  return (
    <WorkspaceSearchPanel
      key={`${user?.tenantId}:${user?.id}:${props.initialCategory}`}
      {...props}
    />
  );
}

function WorkspaceSearchPanel({
  signedIn,
  onClose,
  onLogin,
  initialCategory = 'all',
  beforeNavigate,
  inline = false,
  emptyContent,
  headerContent
}: SearchProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  useNativeOverlayBackClaim(inline, onClose);
  const { i18n } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const management = useManagementScopes(user);
  const input = useRef<HTMLInputElement>(null);
  const returnFocus = useRef(
    document.activeElement instanceof HTMLElement ? document.activeElement : null
  );
  const listId = useId();
  const [query, setQuery] = useState('');
  const sessionsOnly = initialCategory === 'sessions';
  const [category, setCategory] = useState<Category>(initialCategory);
  const [response, setResponse] = useState<Response>({
    items: [],
    unavailable: [],
    hasMore: false
  });
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(signedIn);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [active, setActive] = useState(0);
  const changeQuery = (value: string) => {
    setQuery(value);
    setOffset(0);
    setActive(0);
  };
  const recent = !query.trim() && category === 'all';
  const requestCategory = recent ? 'sessions' : category;
  useEffect(() => {
    input.current?.focus();
    const frame = window.requestAnimationFrame(() => input.current?.focus());
    return () => {
      window.cancelAnimationFrame(frame);
      if (returnFocus.current?.isConnected) returnFocus.current.focus();
    };
  }, []);
  useEffect(() => {
    if (!signedIn || (inline && !query.trim())) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    if (offset === 0) setResponse({ items: [], unavailable: [], hasMore: false });
    setLoading(true);
    setError(false);
    const timer = window.setTimeout(
      () => {
        void apiCommand<Response>(
          '/api/v1/search/query',
          {
            query,
            category: requestCategory,
            offset,
            language: i18n.language.startsWith('en') ? 'en' : 'zh'
          },
          { signal: controller.signal }
        )
          .then((result) => {
            if (!controller.signal.aborted)
              setResponse((previous) =>
                offset === 0
                  ? result
                  : {
                      items: [
                        ...previous.items,
                        ...result.items.filter(
                          (item) =>
                            !previous.items.some(
                              (old) => old.kind === item.kind && old.id === item.id
                            )
                        )
                      ],
                      unavailable: [...new Set([...previous.unavailable, ...result.unavailable])],
                      hasMore: result.hasMore
                    }
              );
          })
          .catch(() => {
            if (!controller.signal.aborted) setError(true);
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false);
          });
      },
      query ? 220 : 0
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [requestCategory, offset, query, signedIn, retry, i18n.language, inline]);

  // 功能入口与该身份可见的管理菜单共用全局搜索。
  const apps = useMemo(() => {
    if (category !== 'all' && category !== 'other') return [];
    const needle = query.trim().toLowerCase();
    const accessContext = {
      localOwner: user?.kind === 'local-owner',
      managementScopes: management.scopes,
      managementEnabled: hasManagementSurface(user),
      signedIn,
      roles: user?.roles ?? [],
      tenantId: user?.tenantId
    };
    const matches = (text: string) => text.toLowerCase().includes(needle);
    const local = desktopApplications
      .filter((app) => matches(`${app.name} ${app.description}`))
      .map((app) => ({
        id: `app:${app.id}`,
        kind: 'app',
        category: 'other' as const,
        title: app.name,
        excerpt: app.description,
        location: interfaceCopy('应用入口'),
        href: app.href,
        updatedAt: '',
        matchedField: 'title' as const
      }));
    const managed = visibleManagementApplications(accessContext)
      .filter((app) => matches(`${app.name} ${app.description} ${(app.aliases ?? []).join(' ')}`))
      .map((app) => ({
        id: `app:${app.id}`,
        kind: 'app',
        category: 'other' as const,
        title: app.name,
        excerpt: app.description,
        location: interfaceCopy('应用入口'),
        href: accessibleEntryLocation(app, accessContext) ?? '',
        updatedAt: '',
        matchedField: 'title' as const
      }));
    return [...local, ...managed];
  }, [category, query, signedIn, user, management.scopes, interfaceLanguage]);

  const remoteItems = signedIn ? response.items : [];
  const groups = categories
    .filter((item) => item.id !== 'all')
    .map((item) => ({
      key: item.id,
      label: !query.trim() && item.id === 'sessions' ? interfaceCopy('最近会话') : item.label,
      items: remoteItems.filter((result) => result.category === item.id)
    }))
    .filter((group) => group.items.length);
  if (query.trim() && apps.length)
    groups.push({ key: 'all', label: interfaceCopy('应用'), items: apps });
  if (recent)
    groups.forEach((group) => {
      group.items = group.items.slice(0, 9);
    });
  const items = groups.flatMap((group) => group.items);
  const selectedIndex = Math.min(active, items.length - 1);
  const selected = items[selectedIndex];
  useEffect(() => {
    document.getElementById(`${listId}-${selectedIndex}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [listId, selectedIndex]);
  function openHref(href: string) {
    if (beforeNavigate && !beforeNavigate()) return;
    onClose();
    navigate(href);
  }
  function changeCategory(next: Category) {
    setCategory(next);
    setOffset(0);
    setActive(0);
    input.current?.focus();
  }
  const title = sessionsOnly ? interfaceCopy('搜索会话') : interfaceCopy('搜索工作空间');
  const panel = (
    <section
      className="os-search-panel"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        } else if (event.target === input.current && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
          event.preventDefault();
          setActive((value) =>
            Math.max(0, Math.min(value + (event.key === 'ArrowDown' ? 1 : -1), items.length - 1))
          );
        } else if (event.target === input.current && event.key === 'Enter' && selected) {
          event.preventDefault();
          openHref(selected.href);
        } else if ((event.metaKey || event.ctrlKey) && /^[1-9]$/.test(event.key)) {
          const item = items[Number(event.key) - 1];
          if (item) {
            event.preventDefault();
            event.stopPropagation();
            openHref(item.href);
          }
        }
      }}
    >
      <div className="os-search-toolbar">
        {!sessionsOnly ? (
          <div
            className="os-search-categories tm-option-tags"
            role="tablist"
            aria-label={interfaceCopy('搜索范围')}
          >
            {categories.map(({ id, label }, index) => (
              <ControlButton
                key={id}
                id={`${listId}-tab-${id}`}
                htmlType="button"
                role="tab"
                aria-selected={category === id}
                aria-controls={`${listId}-panel`}
                tabIndex={category === id ? 0 : -1}
                onClick={() => changeCategory(id)}
                onKeyDown={(event) => {
                  const nextIndex =
                    event.key === 'ArrowRight'
                      ? (index + 1) % categories.length
                      : event.key === 'ArrowLeft'
                        ? (index + categories.length - 1) % categories.length
                        : event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? categories.length - 1
                            : -1;
                  if (nextIndex < 0) return;
                  event.preventDefault();
                  const next = categories[nextIndex].id;
                  changeCategory(next);
                  document.getElementById(`${listId}-tab-${next}`)?.focus();
                }}
              >
                {label}
              </ControlButton>
            ))}
          </div>
        ) : null}
        <ControlButton htmlType="button" aria-label={interfaceCopy('关闭搜索')} onClick={onClose}>
          <X size={16} />
        </ControlButton>
      </div>
      <div className="os-search-input-row">
        <UnifiedSearchInput
          inputRef={input}
          autoFocus
          type="search"
          role="combobox"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={selected ? `${listId}-${selectedIndex}` : undefined}
          aria-label={interfaceCopy('搜索工作空间内容')}
          placeholder={
            category === 'sessions'
              ? interfaceCopy(hasMobileNativeCarrier() ? '搜索会话标题' : '搜索会话')
              : interfaceCopy('搜索会话、文件或其他内容')
          }
          maxLength={120}
          value={query}
          onChange={changeQuery}
        />
      </div>
      {headerContent}
      {inline && !query.trim() ? (
        emptyContent
      ) : (
        <div
          className="os-search-scroll"
          id={`${listId}-panel`}
          role={sessionsOnly ? undefined : 'tabpanel'}
          aria-labelledby={sessionsOnly ? undefined : `${listId}-tab-${category}`}
        >
          <div
            id={listId}
            role="listbox"
            aria-label={interfaceCopy('搜索结果')}
            aria-busy={loading}
          >
            {groups.map((group) => (
              <div
                role="group"
                aria-label={group.label}
                key={group.key}
                className="os-search-group"
              >
                <h2>{group.label}</h2>
                {group.items.map((result) => {
                  const index = items.indexOf(result);
                  const Icon = icons[result.category];
                  return (
                    <ControlButton
                      htmlType="button"
                      role="option"
                      id={`${listId}-${index}`}
                      aria-selected={index === selectedIndex}
                      className={`os-search-result${index === selectedIndex ? ' is-active' : ''}`}
                      key={`${result.kind}:${result.id}`}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => openHref(result.href)}
                    >
                      {Icon ? (
                        <Icon size={15} aria-hidden />
                      ) : (
                        <span className="os-search-icon-spacer" aria-hidden="true" />
                      )}
                      <span className="os-search-result-body">
                        <strong>{result.title || interfaceCopy('未命名会话')}</strong>
                        {query.trim() && result.matchedField === 'content' && result.excerpt ? (
                          <small>{result.excerpt}</small>
                        ) : null}
                      </span>
                      <span className="os-search-result-location" title={result.location}>
                        {result.location}
                      </span>
                      {index < 9 ? (
                        <kbd aria-hidden="true">⌃{index + 1}</kbd>
                      ) : (
                        <span className="os-search-key-spacer" />
                      )}
                    </ControlButton>
                  );
                })}
              </div>
            ))}
          </div>
          {loading ? (
            <StatusNotice as="p" tone="loading" className="os-search-status" role="status">
              {interfaceCopy('正在搜索…')}
            </StatusNotice>
          ) : null}
          {!signedIn ? (
            <p className="os-search-status">
              {interfaceCopy('登录后可搜索个人和团队工作内容。')}
              <ControlButton htmlType="button" onClick={onLogin}>
                {interfaceCopy('登录 KeeCo')}
              </ControlButton>
            </p>
          ) : null}
          {signedIn && error ? (
            <StatusNotice as="p" tone="warning" className="os-search-status" role="alert">
              {interfaceCopy('搜索暂时不可用。')}
              <ControlButton htmlType="button" onClick={() => setRetry((value) => value + 1)}>
                {interfaceCopy('重试')}
              </ControlButton>
            </StatusNotice>
          ) : null}
          {signedIn && !loading && !error && response.unavailable.length ? (
            <StatusNotice as="p" tone="warning" className="os-search-status" role="status">
              {interfaceCopy('部分内容暂时无法搜索：')}
              {response.unavailable.map((item) => categoryName[item]).join('、')}
            </StatusNotice>
          ) : null}
          {signedIn && !loading && !error && !items.length && !response.unavailable.length ? (
            <StatusNotice as="p" tone="neutral" className="os-search-status">
              {query.trim() ? interfaceCopy('没有找到匹配内容') : interfaceCopy('暂无最近记录')}
            </StatusNotice>
          ) : null}
          {signedIn &&
          !loading &&
          !error &&
          (response.hasMore || (recent && remoteItems.length > 9)) ? (
            category === 'all' && !recent ? (
              <p className="os-search-status">{interfaceCopy('选择搜索范围可查看更多结果')}</p>
            ) : recent ? (
              <ControlButton
                htmlType="button"
                className="os-search-more"
                onClick={() => changeCategory('sessions')}
              >
                {interfaceCopy('显示更多会话')}
              </ControlButton>
            ) : (
              <ControlButton
                htmlType="button"
                className="os-search-more"
                onClick={() => setOffset((value) => value + 20)}
              >
                {interfaceCopy('加载更多结果')}
              </ControlButton>
            )
          ) : null}
        </div>
      )}
    </section>
  );
  return inline ? (
    <div className="mobile-inline-search">{panel}</div>
  ) : (
    <Modal
      open
      centered
      overlaySize="standard"
      footer={null}
      closable={false}
      onCancel={onClose}
      className="os-search-modal"
      title={title}
      headerHidden
      zIndex={1500}
      afterOpenChange={(visible) => {
        if (visible) input.current?.focus();
      }}
    >
      {panel}
    </Modal>
  );
}
