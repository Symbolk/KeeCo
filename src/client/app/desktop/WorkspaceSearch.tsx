import { applicationCatalog } from '../../shared/applications/catalog';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Search, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { apiCommand } from '@tlaic/shared/api';
import { useAuth } from '@tlaic/shared/auth';
import { desktopApplications } from '../workspace/applications';
import { accessibleEntryLocation } from '../../shared/menu/preferences';
import { visibleManagementApplications } from '../../shared/menu/visibility';
import './WorkspaceSearch.css';

type Category =
  | 'all'
  | 'files'
  | 'knowledge'
  | 'collaborations'
  | 'matters'
  | 'memory'
  | 'capabilities'
  | 'other';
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
  { id: 'files', label: applicationCatalog.files.name },
  { id: 'knowledge', label: applicationCatalog.knowledge.name },
  { id: 'collaborations', label: '会话' },
  { id: 'matters', label: applicationCatalog.matters.name },
  { id: 'memory', label: applicationCatalog.memory.name },
  { id: 'capabilities', label: '能力' },
  { id: 'other', label: '其他' }
];
const categoryName = Object.fromEntries(categories.map(({ id, label }) => [id, label]));

export function WorkspaceSearch({
  open,
  signedIn,
  onClose,
  onLogin,
  onAsk
}: {
  open: boolean;
  signedIn: boolean;
  onClose: () => void;
  onLogin: () => void;
  onAsk: (query: string) => void;
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category>('all');
  const [response, setResponse] = useState<Response>({
    items: [],
    unavailable: [],
    hasMore: false
  });
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (open) input.current?.focus();
    else {
      setQuery('');
      setCategory('all');
      setResponse({ items: [], unavailable: [], hasMore: false });
      setOffset(0);
      setActive(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !signedIn) return;
    const controller = new AbortController();
    if (offset === 0) setResponse({ items: [], unavailable: [], hasMore: false });
    setLoading(true);
    setError(false);
    const timer = window.setTimeout(
      () => {
        void apiCommand<Response>(
          '/api/v1/search/query',
          { query, category, offset },
          { signal: controller.signal }
        )
          .then((result) => {
            if (!controller.signal.aborted)
              setResponse((previous) =>
                offset === 0
                  ? result
                  : {
                      items: [...previous.items, ...result.items],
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
  }, [category, offset, open, query, signedIn]);

  // 本地应用索引：工作应用 + 统一菜单注册表里该身份可见的管理端大菜单
  // （2026-09-30 设计方案 §2.4；小菜单级搜索在“更多”窗口内）。
  const apps = useMemo(() => {
    if (category !== 'all' && category !== 'other') return [];
    const needle = query.trim().toLowerCase();
    const accessContext = {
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
  const items = [
    ...(signedIn ? response.items : []),
    ...(query.trim() ? apps : apps.slice(0, signedIn ? 5 : undefined))
  ];
  const selected = items[Math.min(active, items.length - 1)];

  function openResult(result: Result) {
    onClose();
    navigate(result.href);
  }

  if (!open) return null;
  return (
    <div
      className="os-search-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="搜索工作空间"
        className="os-search-panel"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          } else if (event.target === input.current && event.key === 'ArrowDown') {
            event.preventDefault();
            setActive((value) => Math.min(value + 1, Math.max(0, items.length - 1)));
          } else if (event.target === input.current && event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((value) => Math.max(0, value - 1));
          } else if (event.target === input.current && event.key === 'Enter' && selected) {
            event.preventDefault();
            openResult(selected);
          }
        }}
      >
        <div className="os-search-input-row">
          <Search size={21} aria-hidden />
          <input
            ref={input}
            type="search"
            aria-label="搜索工作空间内容"
            placeholder="搜索文件、知识、会话、任务、记忆或能力"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setOffset(0);
              setActive(0);
            }}
          />
          <button type="button" aria-label="关闭搜索" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="os-search-filters" role="group" aria-label="搜索范围">
          {categories.map((item) => (
            <button
              type="button"
              key={item.id}
              className={category === item.id ? 'is-active' : ''}
              aria-pressed={category === item.id}
              onClick={() => {
                setCategory(item.id);
                setOffset(0);
                setActive(0);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="os-search-results" role="listbox" aria-label="搜索结果">
          {items.map((result, index) => (
            <button
              type="button"
              role="option"
              aria-selected={index === active}
              className={index === active ? 'is-active' : ''}
              key={`${result.kind}:${result.id}`}
              onMouseEnter={() => setActive(index)}
              onClick={() => openResult(result)}
            >
              <span className="os-search-result-type">
                {result.kind === 'app' ? '应用' : categoryName[result.category]}
              </span>
              <span className="os-search-result-body">
                <strong>{result.title}</strong>
                <small>
                  {result.location}
                  {result.matchedField === 'content' ? ' · 内容匹配' : ''}
                  {result.excerpt ? ` · ${result.excerpt}` : ''}
                </small>
              </span>
              <ArrowRight size={15} aria-hidden />
            </button>
          ))}
          {loading && (
            <p className="os-search-status" role="status">
              正在搜索…
            </p>
          )}
          {!signedIn && (
            <p className="os-search-status">
              登录后可搜索个人和团队工作内容。
              <button type="button" onClick={onLogin}>
                登录 KeeCo
              </button>
            </p>
          )}
          {signedIn && error && (
            <p className="os-search-status" role="alert">
              搜索服务暂时不可用，应用入口仍可使用。
            </p>
          )}
          {signedIn && !loading && !error && response.unavailable.length > 0 && (
            <p className="os-search-status" role="status">
              部分内容暂时无法搜索：
              {response.unavailable.map((item) => categoryName[item]).join('、')}
            </p>
          )}
          {signedIn &&
            !loading &&
            !error &&
            items.length === 0 &&
            response.unavailable.length === 0 && (
              <p className="os-search-status">没有找到匹配内容</p>
            )}
          {signedIn && !loading && !error && response.hasMore && category !== 'all' && (
            <button
              type="button"
              className="os-search-more"
              onClick={() => setOffset((value) => value + 20)}
            >
              加载更多结果
            </button>
          )}
          {signedIn && !loading && !error && response.hasMore && category === 'all' && (
            <p className="os-search-status">选择类别可查看更多结果</p>
          )}
        </div>
        <footer className="os-search-footer">
          <span>↑↓ 选择 · Enter 打开 · Esc 关闭</span>
          {query.trim() && (
            <button type="button" onClick={() => onAsk(query.trim())}>
              交给 KeeCo 处理
            </button>
          )}
        </footer>
      </section>
    </div>
  );
}
