import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { apiCommand } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { Modal, Select } from '@keeco/components/basic';
import {
  BookOpen,
  FileText,
  LayoutGrid,
  Search,
  Sparkles,
  SquarePen,
  Target,
  X
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { applicationCatalog } from '../../shared/applications/catalog';
import { accessibleEntryLocation } from '../../shared/menu/preferences';
import { visibleManagementApplications } from '../../shared/menu/visibility';
import { hasManagementSurface } from '../../shared/auth/productSurface';
import { desktopApplications } from '../workspace/applications';
import './WorkspaceSearch.css';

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
  { id: 'all', label: '全部' },
  { id: 'sessions', label: '会话' },
  { id: 'files', label: applicationCatalog.files.name },
  { id: 'knowledge', label: applicationCatalog.knowledge.name },
  { id: 'matters', label: applicationCatalog.matters.name },
  { id: 'memory', label: applicationCatalog.memory.name },
  { id: 'capabilities', label: '能力' },
  { id: 'other', label: '其他' }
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
  open: boolean;
  signedIn: boolean;
  onClose: () => void;
  onLogin: () => void;
  onAsk?: (query: string) => void;
  initialCategory?: Category;
  beforeNavigate?: () => boolean;
}

export function WorkspaceSearch(props: SearchProps) {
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
  onAsk,
  initialCategory = 'all',
  beforeNavigate
}: SearchProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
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
    if (!signedIn) return;
    const controller = new AbortController();
    if (offset === 0) setResponse({ items: [], unavailable: [], hasMore: false });
    setLoading(true);
    setError(false);
    const timer = window.setTimeout(
      () => {
        void apiCommand<Response>(
          '/api/v1/search/query',
          { query, category: requestCategory, offset },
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
  }, [requestCategory, offset, query, signedIn, retry]);

  // 本地应用索引：工作应用 + 统一菜单注册表里该身份可见的管理端大菜单
  // （2026-09-30 设计方案 §2.4；小菜单级搜索在“更多”窗口内）。
  const apps = useMemo(() => {
    if (category !== 'all' && category !== 'other') return [];
    const needle = query.trim().toLowerCase();
    const accessContext = {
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
        location: '应用入口',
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
        location: '应用入口',
        href: accessibleEntryLocation(app, accessContext) ?? '',
        updatedAt: '',
        matchedField: 'title' as const
      }));
    return [...local, ...managed];
  }, [category, query, signedIn, user]);

  const remoteItems = signedIn ? response.items : [];
  const groups = categories
    .filter((item) => item.id !== 'all')
    .map((item) => ({
      key: item.id,
      label: !query.trim() && item.id === 'sessions' ? '最近会话' : item.label,
      items: remoteItems.filter((result) => result.category === item.id)
    }))
    .filter((group) => group.items.length);
  if (query.trim() && apps.length) groups.push({ key: 'all', label: '应用', items: apps });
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
  const title = sessionsOnly ? '搜索会话' : '搜索工作空间';
  return (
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
          } else if (
            event.target === input.current &&
            ['ArrowDown', 'ArrowUp'].includes(event.key)
          ) {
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
            aria-label="搜索工作空间内容"
            placeholder={category === 'sessions' ? '搜索会话' : '搜索会话、文件或其他内容'}
            maxLength={120}
            value={query}
            onChange={changeQuery}
          />
          {!sessionsOnly ? (
            <Select<Category>
              className="os-search-category"
              aria-label="搜索范围"
              variant="borderless"
              value={category}
              options={categories.map(({ id, label }) => ({ value: id, label }))}
              onChange={changeCategory}
              popupMatchSelectWidth={false}
            />
          ) : null}
          <ControlButton htmlType="button" aria-label="关闭搜索" onClick={onClose}>
            <X size={16} />
          </ControlButton>
        </div>
        <div className="os-search-scroll">
          <div id={listId} role="listbox" aria-label="搜索结果" aria-busy={loading}>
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
                        <strong>{result.title || '未命名会话'}</strong>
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
            <p className="os-search-status" role="status">
              正在搜索…
            </p>
          ) : null}
          {!signedIn ? (
            <p className="os-search-status">
              登录后可搜索个人和团队工作内容。
              <ControlButton htmlType="button" onClick={onLogin}>
                登录 KeeCo
              </ControlButton>
            </p>
          ) : null}
          {signedIn && error ? (
            <p className="os-search-status" role="alert">
              搜索暂时不可用。
              <ControlButton htmlType="button" onClick={() => setRetry((value) => value + 1)}>
                重试
              </ControlButton>
            </p>
          ) : null}
          {signedIn && !loading && !error && response.unavailable.length ? (
            <p className="os-search-status" role="status">
              部分内容暂时无法搜索：
              {response.unavailable.map((item) => categoryName[item]).join('、')}
            </p>
          ) : null}
          {signedIn && !loading && !error && !items.length && !response.unavailable.length ? (
            <p className="os-search-status">{query.trim() ? '没有找到匹配内容' : '暂无最近记录'}</p>
          ) : null}
          {signedIn &&
          !loading &&
          !error &&
          (response.hasMore || (recent && remoteItems.length > 9)) ? (
            category === 'all' && !recent ? (
              <p className="os-search-status">选择搜索范围可查看更多结果</p>
            ) : recent ? (
              <ControlButton
                htmlType="button"
                className="os-search-more"
                onClick={() => changeCategory('sessions')}
              >
                显示更多会话
              </ControlButton>
            ) : (
              <ControlButton
                htmlType="button"
                className="os-search-more"
                onClick={() => setOffset((value) => value + 20)}
              >
                加载更多结果
              </ControlButton>
            )
          ) : null}
          <section className="os-search-quick" aria-label="快捷操作">
            <h2>快捷操作</h2>
            <ControlButton htmlType="button" onClick={() => openHref('/session')}>
              <SquarePen size={16} />
              新会话
            </ControlButton>
            {!sessionsOnly ? (
              <ControlButton htmlType="button" onClick={() => changeCategory('files')}>
                <Search size={16} />
                搜索文件
              </ControlButton>
            ) : null}
            <ControlButton htmlType="button" onClick={() => openHref('/applications')}>
              <LayoutGrid size={16} />
              打开应用
            </ControlButton>
            {query.trim() && onAsk ? (
              <ControlButton htmlType="button" onClick={() => onAsk(query.trim())}>
                <Sparkles size={16} />
                交给 KeeCo 处理
              </ControlButton>
            ) : null}
          </section>
        </div>
        <footer className="os-search-footer">
          <span>↑↓ 选择</span>
          <span>Enter 打开</span>
          <span>Ctrl 1–9 直达</span>
          <span>Esc 关闭</span>
        </footer>
      </section>
    </Modal>
  );
}
