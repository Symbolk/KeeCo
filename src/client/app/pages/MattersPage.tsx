import { WindowToolbar } from '../../shared/workspace/WindowToolbar';
import { useDesktopWindow } from '../../shared/workspace/DesktopWindowContext';
import { Alert, Button, Input, Select, Skeleton } from 'antd';
import { ArrowDown, ArrowUpRight, ListTodo, Search, SquarePen, UserRound } from 'lucide-react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import type { MatterListParams, MatterState } from '@tlaic/shared/api';
import { useAuth } from '@tlaic/shared/auth';
import { useMatters } from '@tlaic/shared/hooks';
import { GuestAccessEmpty } from '../guestAccess';
import './MattersPage.css';

const states: { value: MatterState; label: string }[] = [
  { value: 'draft', label: '草稿' },
  { value: 'active', label: '进行中' },
  { value: 'blocked', label: '受阻' },
  { value: 'completed', label: '已完成' },
  { value: 'cancelled', label: '已取消' }
];
const relationships = [
  { value: 'all', label: '全部事项' },
  { value: 'owned', label: '我负责' },
  { value: 'participating', label: '我参与' }
] as const;

export default function MattersPage() {
  const embedded = useDesktopWindow()?.embedded;
  const { status, user } = useAuth();
  const [search, setSearch] = useSearchParams();
  const location = useLocation();
  const relationship =
    relationships.find((item) => item.value === search.get('relationship'))?.value ?? 'all';
  const state = states.find((item) => item.value === search.get('state'))?.value;
  const keyword = search.get('keyword')?.trim() ?? '';
  const cursor = search.get('cursor') ?? '';
  const params: MatterListParams = {
    limit: 20,
    relationship,
    state,
    keyword: keyword || undefined,
    cursor: cursor || undefined
  };
  const signedIn = status === 'authenticated';
  const matters = useMatters(params, { enabled: signedIn, retry: false });
  const items = matters.data?.data ?? [];
  const filtered = relationship !== 'all' || Boolean(state || keyword);

  function changeFilter(key: string, value: string) {
    const next = new URLSearchParams(search);
    next.delete('cursor');
    if (value) next.set(key, value);
    else next.delete(key);
    setSearch(next);
  }

  function movePage(nextCursor: string) {
    const next = new URLSearchParams(search);
    if (nextCursor) next.set('cursor', nextCursor);
    else next.delete('cursor');
    setSearch(next);
  }

  return (
    <main className="matters-page" aria-label="事项">
      <WindowToolbar as="header" className="matters-page-heading">
        <div>
          {!embedded && (
            <span className="matters-page-eyebrow">
              <ListTodo size={16} aria-hidden />
              持续工作
            </span>
          )}
          <h1>事项</h1>
          {!embedded && <p>找到正在推进的工作，把目标、成果与下一步留在一起。</p>}
        </div>
        <Link className="matters-start-link" to="/agent">
          <SquarePen size={15} aria-hidden />
          发起协作
        </Link>
      </WindowToolbar>

      {!signedIn ? (
        <GuestAccessEmpty description="登录后查看你负责和参与的事项" />
      ) : (
        <>
          <div className="matters-toolbar">
            <nav className="matters-relationship tm-option-switch" aria-label="事项范围">
              {relationships.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={relationship === item.value}
                  onClick={() =>
                    changeFilter('relationship', item.value === 'all' ? '' : item.value)
                  }
                >
                  {item.label}
                </button>
              ))}
            </nav>
            <div className="matters-query-controls">
              <Select
                aria-label="事项状态"
                value={state ?? ''}
                options={[{ value: '', label: '全部状态' }, ...states]}
                onChange={(value) => changeFilter('state', value)}
              />
              <Input.Search
                key={keyword}
                aria-label="搜索事项"
                placeholder="搜索标题或背景"
                defaultValue={keyword}
                maxLength={200}
                allowClear
                onSearch={(value) => changeFilter('keyword', value.trim())}
              />
            </div>
          </div>

          <div className="matters-list-heading">
            <span>{cursor ? '较早更新的事项' : '最近更新'}</span>
            {!matters.isLoading && !matters.error && items.length > 0 && (
              <span>本页 {items.length} 项</span>
            )}
          </div>

          {matters.isLoading ? (
            <div className="matters-list-loading" aria-label="正在加载事项">
              <Skeleton active />
              <Skeleton active />
            </div>
          ) : matters.error ? (
            <Alert
              type="error"
              showIcon
              title="事项暂时无法加载"
              description="请重试；如果链接中的筛选条件已经变化，可以回到最新事项。"
              action={
                <div className="matters-error-actions">
                  <Button onClick={() => void matters.refetch()}>重试</Button>
                  {cursor && <Button onClick={() => movePage('')}>回到最新</Button>}
                </div>
              }
            />
          ) : items.length === 0 ? (
            <div className="matters-empty">
              {filtered ? <Search size={25} aria-hidden /> : <ListTodo size={25} aria-hidden />}
              <h2>
                {filtered
                  ? '没有符合条件的事项'
                  : cursor
                    ? '已到最后一页'
                    : '把值得持续跟进的工作留下来'}
              </h2>
              <p>
                {filtered
                  ? '试试其他关键词或筛选条件。'
                  : '在协作中将工作保存为事项，之后可以在这里找回、跟进与验收。'}
              </p>
              {filtered ? (
                <Button onClick={() => setSearch({})}>清除筛选</Button>
              ) : cursor ? (
                <Button onClick={() => movePage('')}>回到最新</Button>
              ) : (
                <Link to="/agent">
                  发起协作 <ArrowUpRight size={14} aria-hidden />
                </Link>
              )}
            </div>
          ) : (
            <ul className="matters-list" aria-label="事项列表">
              {items.map((item) => (
                <li key={item.matterId}>
                  <Link
                    className="matter-list-link"
                    to={`/matter?matterId=${encodeURIComponent(item.matterId)}`}
                    state={{ from: `${location.pathname}${location.search}` }}
                  >
                    <div className="matter-list-content">
                      <div className="matter-list-title">
                        <span className="matter-list-state" data-state={item.state}>
                          {states.find((candidate) => candidate.value === item.state)?.label ??
                            item.state}
                        </span>
                        <h2>{item.title}</h2>
                      </div>
                      {item.description && (
                        <p className="matter-list-description">{item.description}</p>
                      )}
                      <div className="matter-list-meta">
                        <span>
                          <UserRound size={13} aria-hidden />
                          {item.ownerDisplayName ||
                            (item.accountableOwner.id === user?.id ? '我' : '事项负责人')}
                        </span>
                        <time dateTime={item.updatedAt}>
                          更新于{' '}
                          {new Date(item.updatedAt).toLocaleString('zh-CN', {
                            month: 'numeric',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </time>
                      </div>
                    </div>
                    <ArrowUpRight className="matter-list-arrow" size={18} aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {!matters.error && !matters.isLoading && items.length > 0 && (
            <footer className="matters-pagination">
              {cursor && <Button onClick={() => movePage('')}>回到最新</Button>}
              {matters.data?.nextCursor && (
                <Button
                  icon={<ArrowDown size={14} />}
                  onClick={() => movePage(matters.data?.nextCursor ?? '')}
                >
                  查看更早事项
                </Button>
              )}
            </footer>
          )}
        </>
      )}
    </main>
  );
}
