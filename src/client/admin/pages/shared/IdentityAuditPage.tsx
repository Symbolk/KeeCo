import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import {
  ListItemButton,
  Button,
  ContentState,
  Input,
  UnifiedSearchInput
} from '@keeco/components/basic';
import { DataTable } from '@keeco/components';
import { ProPageContainer } from '@keeco/components/advanced';
import { ApiError, auditApi, type AuditEntry } from '@keeco/shared/api';
import { useAuthChallenge } from '@keeco/shared/auth/authChallengeContext';
import { formatFullDateTime } from '@keeco/shared/domain';
import { AuditDetailDrawer } from './AuditDetailDrawer';
import { auditRecordTitle, auditResourceTypeLabel } from './auditDisplay';
import EnterpriseAuditPage from '../tenant/EnterpriseAuditPage';
import './IdentityAuditPage.css';

const PAGE_SIZE = 50;
const MAX_OFFSET = 100000;
const filterKeys = {
  action: 'auditAction',
  id: 'auditId',
  resourceType: 'auditResourceType',
  resourceId: 'auditResourceId'
} as const;
type Filters = Partial<Record<keyof typeof filterKeys, string>>;
type Failure = 'unauthorized' | 'forbidden' | 'invalid' | 'unavailable';
type HeldPage = { filtersKey: string; offset: number; rows: AuditEntry[]; hasMore: boolean };

function auditId(value: string | undefined, fallback = '未记录') {
  const exact = value?.trim();
  if (!exact) return fallback;
  const short = exact.length > 18 ? `${exact.slice(0, 8)}…${exact.slice(-4)}` : exact;
  return <span title={exact}>{short}</span>;
}

function objectLabel(type: string | undefined) {
  const exact = type?.trim();
  if (!exact) return '未记录';
  const label = auditResourceTypeLabel(exact);
  if (!label || label === '关联对象' || label === exact) return exact;
  return `${label} · ${exact}`;
}

function auditStamp(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { clock: '—', year: '' };
  const pad = (part: number) => String(part).padStart(2, '0');
  return {
    clock: `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`,
    year: String(date.getFullYear())
  };
}

function utcOffsetLabel(date = new Date()) {
  const minutes = -date.getTimezoneOffset();
  const sign = minutes >= 0 ? '+' : '-';
  const absolute = Math.abs(minutes);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `UTC${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`;
}

function auditRow(id: string) {
  return `[data-audit-row="${id.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
}

function failureOf(error: unknown): Failure | undefined {
  if (!error) return;
  if (error instanceof ApiError) {
    if (error.status === 401) return 'unauthorized';
    if (error.status === 403) return 'forbidden';
    if (error.status === 400) return 'invalid';
  }
  return 'unavailable';
}

function AuditFilters({
  filters,
  invalid,
  objectReturn,
  onApply,
  onRefresh,
  refreshing
}: {
  filters: Filters;
  invalid: boolean;
  objectReturn: boolean;
  onApply: (filters: Filters) => void;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const [draft, setDraft] = useState(filters);
  const [expanded, setExpanded] = useState(
    Boolean(filters.id || ((filters.resourceType || filters.resourceId) && !objectReturn))
  );
  const summary = (
    [
      ['id', '记录 ID'],
      ['resourceType', '对象类型'],
      ['resourceId', '对象 ID']
    ] as const
  )
    .filter(([key]) => filters[key] && !(objectReturn && key !== 'id'))
    .map(([key, label]) => `${label}：${filters[key]}`)
    .join(' · ');
  return (
    <form
      className="identity-audit-filters"
      aria-invalid={invalid || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        onApply(draft);
      }}
    >
      <div className="identity-audit-toolbar">
        <UnifiedSearchInput
          className="identity-audit-action-query"
          placeholder="动作代码（完整匹配）"
          maxLength={160}
          showSearchButton={false}
          value={draft.action ?? ''}
          onChange={(action) => setDraft({ ...draft, action })}
        />
        <Button type="primary" htmlType="submit">
          查询
        </Button>
        <Button
          type="link"
          onClick={() => {
            setDraft({});
            onApply({});
          }}
        >
          重置
        </Button>
        <Button
          type="link"
          aria-expanded={expanded}
          aria-controls="identity-audit-extra"
          onClick={() => setExpanded((open) => !open)}
        >
          更多筛选
          <ChevronDown size={14} aria-hidden />
        </Button>
        <Button
          className="identity-audit-refresh"
          variant="outlined"
          loading={refreshing}
          onClick={onRefresh}
        >
          刷新
        </Button>
      </div>
      {!expanded && summary && <p className="identity-audit-summary">{summary}</p>}
      <div id="identity-audit-extra" className="identity-audit-extra" hidden={!expanded}>
        {(
          [
            ['id', '记录 ID', '输入完整记录 ID', 128],
            ['resourceType', '对象类型', '如 user、tenant', 160],
            ['resourceId', '对象 ID', '输入完整对象 ID', 256]
          ] as const
        ).map(([key, label, placeholder, maxLength]) => (
          <label key={key}>
            {label}
            <Input
              allowClear
              maxLength={maxLength}
              placeholder={placeholder}
              aria-invalid={invalid || undefined}
              value={draft[key] ?? ''}
              onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
            />
          </label>
        ))}
      </div>
      {invalid && (
        <StatusNotice as="p" tone="error" className="identity-audit-invalid" role="alert">
          查询条件无效
        </StatusNotice>
      )}
    </form>
  );
}

function PlatformAuditPage() {
  const scope = 'platform' as const;
  const [search, setSearch] = useSearchParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const challenge = useAuthChallenge();
  const [selected, setSelected] = useState<string>();
  const [held, setHeld] = useState<HeldPage>();
  const askedLogin = useRef(false);
  const pendingFocus = useRef('');
  const pendingScroll = useRef<number | null>(null);
  const offsetText = search.get('auditOffset');
  const parsedOffset = Number(offsetText ?? 0);
  const offsetInvalid =
    offsetText !== null &&
    (!Number.isInteger(parsedOffset) || parsedOffset < 0 || parsedOffset > MAX_OFFSET);
  const offset = offsetInvalid ? 0 : parsedOffset;
  const filters: Filters = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(filterKeys)
          .map(([key, param]) => [key, search.get(param)?.trim()])
          .filter(([, value]) => Boolean(value))
      ),
    [search]
  );
  const filtersKey = JSON.stringify(filters);
  const params = { limit: PAGE_SIZE, offset, ...filters };
  const query = useQuery({
    queryKey: ['audit', scope === 'platform' ? 'center' : 'tenant', search.get('tid'), params],
    enabled: !offsetInvalid,
    queryFn: () => (scope === 'platform' ? auditApi.center(params) : auditApi.tenant(params))
  });
  const failure = offsetInvalid ? 'invalid' : failureOf(query.error);
  const committed = held?.filtersKey === filtersKey ? held : undefined;
  const blocking = failure === 'unauthorized' || failure === 'forbidden' || failure === 'invalid';
  const showCommitted = Boolean(
    committed && !blocking && !query.isSuccess && (committed.offset !== offset || failure)
  );
  const rows = query.isSuccess ? (query.data?.data ?? []) : showCommitted ? committed!.rows : [];
  const shownOffset = query.isSuccess ? offset : showCommitted ? committed!.offset : offset;
  const shownHasMore = query.isSuccess
    ? Boolean(query.data?.hasMore)
    : showCommitted
      ? committed!.hasMore
      : false;
  const pageFailed = Boolean(
    showCommitted && failure === 'unavailable' && committed!.offset !== offset
  );
  const refreshFailed = Boolean(
    showCommitted && failure === 'unavailable' && committed!.offset === offset
  );
  const entry = rows.find((row) => row.id === selected);
  const missing = Boolean(selected && query.isSuccess && !query.isFetching && !entry);
  const filtered = Object.keys(filters).length > 0;
  const timezone = utcOffsetLabel();
  const objectReturn = search.has('auditOrigin');
  const refetch = query.refetch;

  useEffect(() => {
    if (!query.isSuccess || !query.data) return;
    setHeld({
      filtersKey,
      offset,
      rows: query.data.data,
      hasMore: Boolean(query.data.hasMore)
    });
  }, [filtersKey, offset, query.data, query.isSuccess]);

  useEffect(() => {
    if (challenge.loginOpen) askedLogin.current = true;
    if (!challenge.loginOpen && askedLogin.current && failure === 'unauthorized') {
      askedLogin.current = false;
      void refetch();
    }
  }, [challenge.loginOpen, failure, refetch]);

  useEffect(() => {
    const id = pendingFocus.current;
    if (!id || !query.isSuccess || query.isFetching) return;
    pendingFocus.current = '';
    const node = document.querySelector<HTMLElement>(auditRow(id));
    if (node) node.focus();
    if (pendingScroll.current !== null) {
      window.scrollTo({ top: pendingScroll.current });
      pendingScroll.current = null;
    }
  }, [query.isFetching, query.isSuccess, rows]);

  const changePage = (next: number) => {
    const copy = new URLSearchParams(search);
    if (next) copy.set('auditOffset', String(next));
    else copy.delete('auditOffset');
    setSelected(undefined);
    setSearch(copy);
  };
  const apply = (next: Filters, extra?: { origin?: string; focus?: string; scroll?: number }) => {
    const copy = new URLSearchParams(search);
    for (const [key, param] of Object.entries(filterKeys)) {
      const value = next[key as keyof Filters]?.trim();
      if (value) copy.set(param, value);
      else copy.delete(param);
    }
    copy.delete('auditOffset');
    copy.delete('login');
    if (extra?.origin !== undefined) copy.set('auditOrigin', extra.origin);
    else copy.delete('auditOrigin');
    if (extra?.focus) copy.set('auditReturnFocus', extra.focus);
    else copy.delete('auditReturnFocus');
    if (extra?.scroll !== undefined) pendingScroll.current = extra.scroll;
    setSelected(undefined);
    setSearch(copy);
  };
  const openRow = (id: string) => setSelected(id);
  const closeDetail = () => {
    const id = selected;
    setSelected(undefined);
    if (!id) return;
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(auditRow(id))?.focus();
    });
  };
  const restoreOrigin = () => {
    pendingFocus.current = search.get('auditReturnFocus') ?? '';
    const origin = new URLSearchParams(search.get('auditOrigin') ?? '');
    origin.delete('auditReturnFocus');
    setSelected(undefined);
    setSearch(origin);
  };
  const nextOffset = shownOffset + PAGE_SIZE;
  const nextExceeds = nextOffset > MAX_OFFSET;
  const busy = query.isFetching;
  const showTable = !blocking && (query.isSuccess || showCommitted || query.isLoading || busy);
  const showEmpty = query.isSuccess && !busy && rows.length === 0;
  const requestedPage = Math.floor(offset / PAGE_SIZE) + 1;
  const shownPage = Math.floor(shownOffset / PAGE_SIZE) + 1;

  return (
    <ProPageContainer surface="admin">
      <section className="identity-audit" aria-busy={busy || undefined}>
        <AuditFilters
          key={filtersKey}
          filters={filters}
          invalid={failure === 'invalid'}
          objectReturn={objectReturn}
          onApply={apply}
          refreshing={busy && offset === 0}
          onRefresh={() => {
            if (offset) changePage(0);
            else void query.refetch();
          }}
        />
        {objectReturn && (
          <div className="identity-audit-return">
            <span>对象类型：{filters.resourceType || '未记录'}</span>
            <span>对象 ID：{filters.resourceId || '未记录'}</span>
            <Button type="link" onClick={restoreOrigin}>
              返回原查询
            </Button>
          </div>
        )}
        <header className="identity-audit-heading">
          <h2>{scope === 'platform' ? '身份与授权记录' : '操作审计'}</h2>
          <span>时间倒序 · {timezone}</span>
        </header>
        {pageFailed && (
          <StatusNotice as="div" tone="error" className="identity-audit-page-error" role="alert">
            <p>
              第 {requestedPage} 页加载失败，仍显示第 {shownPage} 页记录。
            </p>
            <Button variant="outlined" loading={busy} onClick={() => void query.refetch()}>
              重试下一页
            </Button>
          </StatusNotice>
        )}
        {refreshFailed && (
          <StatusNotice as="div" tone="error" className="identity-audit-page-error" role="alert">
            <p>审计记录加载失败</p>
            <p>暂时无法获取记录，请稍后重试。</p>
            <Button variant="outlined" loading={busy} onClick={() => void query.refetch()}>
              重试
            </Button>
          </StatusNotice>
        )}
        {failure === 'forbidden' ? (
          <ContentState
            tone="error"
            title="无权查看"
            description={
              scope === 'platform'
                ? '你没有查看平台审计的权限。企业审计权限不能替代平台权限。'
                : '你没有查看操作审计的权限。'
            }
            actions={
              <Button
                variant="outlined"
                onClick={() => navigate(pathname.replace(/\/audit\/?$/, '') || '/')}
              >
                返回首页
              </Button>
            }
          />
        ) : failure === 'unauthorized' ? (
          <ContentState
            tone="error"
            title="登录已过期"
            description="登录状态已过期，请重新登录。重新验证权限后恢复原查询。"
            actions={
              <Button
                variant="outlined"
                onClick={() => {
                  askedLogin.current = true;
                  challenge.requestLogin('manual');
                }}
              >
                重新登录
              </Button>
            }
          />
        ) : failure === 'unavailable' && !showCommitted ? (
          <ContentState
            tone="error"
            title="审计记录加载失败"
            description="暂时无法获取记录，请稍后重试。"
            actions={
              <Button variant="outlined" loading={busy} onClick={() => void query.refetch()}>
                重试
              </Button>
            }
          />
        ) : showEmpty ? (
          <ContentState
            title={
              filtered
                ? '没有匹配当前条件的记录。'
                : scope === 'platform'
                  ? '暂无身份与授权记录。'
                  : '暂无操作审计记录。'
            }
            actions={
              filtered ? (
                <Button variant="outlined" onClick={() => apply({})}>
                  清除筛选
                </Button>
              ) : undefined
            }
          />
        ) : (
          showTable && (
            <DataTable<AuditEntry>
              rowKey="id"
              dataSource={rows}
              loading={busy}
              pagination={false}
              tableLayout="auto"
              scroll={{ x: 'max-content' }}
              locale={{ emptyText: ' ' }}
              rowClassName={() => 'identity-audit-row'}
              onRow={(row) => ({ onClick: () => openRow(row.id) })}
              columns={[
                {
                  title: '时间',
                  dataIndex: 'createdAt',
                  render: (value: string) => {
                    const stamp = auditStamp(value);
                    return (
                      <span className="identity-audit-time" title={formatFullDateTime(value)}>
                        <span>{stamp.clock}</span>
                        <span>{stamp.year}</span>
                      </span>
                    );
                  }
                },
                {
                  title: '动作',
                  render: (_, row) => {
                    const title = auditRecordTitle(row.action);
                    return (
                      <ListItemButton
                        variant="cell"
                        className="identity-audit-action"
                        data-audit-row={row.id}
                        onClick={() => openRow(row.id)}
                      >
                        <strong>{title}</strong>
                        {title !== row.action && <span>{row.action}</span>}
                      </ListItemButton>
                    );
                  }
                },
                ...(scope === 'platform'
                  ? [
                      {
                        title: '企业 ID',
                        dataIndex: 'tenantId',
                        render: (value?: string) => auditId(value, '未关联企业')
                      }
                    ]
                  : []),
                {
                  title: '操作主体 ID',
                  dataIndex: 'actorId',
                  render: (value?: string) => auditId(value)
                },
                {
                  title: '关联对象',
                  render: (_, row) => (
                    <div className="identity-audit-object">
                      <span>{objectLabel(row.resourceType)}</span>
                      <span>{auditId(row.resourceId)}</span>
                    </div>
                  )
                }
              ]}
            />
          )
        )}
        {!blocking && (query.isSuccess || showCommitted) && (
          <div className="identity-audit-paging">
            <span>
              第 {shownPage} 页 · 本页 {rows.length} 条 · 每页最多 {PAGE_SIZE} 条
            </span>
            <div className="identity-audit-paging-actions">
              {shownHasMore && nextExceeds && <span>已到查询范围上限，请缩小查询条件。</span>}
              <Button
                type="link"
                disabled={shownOffset === 0 || busy}
                onClick={() => changePage(Math.max(0, shownOffset - PAGE_SIZE))}
              >
                上一页
              </Button>
              <Button
                type="link"
                disabled={!shownHasMore || nextExceeds || busy || pageFailed}
                onClick={() => changePage(nextOffset)}
              >
                下一页
              </Button>
            </div>
          </div>
        )}
      </section>
      <AuditDetailDrawer
        entry={entry}
        missing={missing}
        timezone={timezone}
        onClose={closeDetail}
        onAction={(action) => apply({ action })}
        onObject={(resourceType, resourceId) => {
          const origin = new URLSearchParams(search);
          origin.delete('auditReturnFocus');
          apply(
            { resourceType, resourceId },
            {
              origin: origin.toString(),
              focus: entry?.id,
              scroll: window.scrollY
            }
          );
        }}
      />
    </ProPageContainer>
  );
}

export default function IdentityAuditPage({ scope }: { scope: 'platform' | 'tenant' }) {
  if (scope === 'tenant') return <EnterpriseAuditPage />;
  return <PlatformAuditPage />;
}
