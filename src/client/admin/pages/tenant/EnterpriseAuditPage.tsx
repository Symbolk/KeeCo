import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Input, ListItemButton } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { ApiError, auditApi, type AuditEntry } from '@keeco/shared/api';
import { useAuthChallenge } from '@keeco/shared/auth/authChallengeContext';
import { formatFullDateTime } from '@keeco/shared/domain';
import { auditResourceTypeLabel } from '../shared/auditDisplay';
import '@keeco/components/advanced/ConsolePolicy.css';
import './EnterpriseAuditPage.css';

const PAGE_SIZE = 50;
const MAX_OFFSET = 100000;

type Failure = 'unauthorized' | 'forbidden' | 'invalid' | 'unavailable';

function failureOf(error: unknown): Failure | undefined {
  if (!error) return;
  if (error instanceof ApiError) {
    if (error.status === 401) return 'unauthorized';
    if (error.status === 403) return 'forbidden';
    if (error.status === 400) return 'invalid';
  }
  return 'unavailable';
}

function resourceLabel(type: string | undefined) {
  const exact = type?.trim();
  if (!exact) return '未记录';
  const label = auditResourceTypeLabel(exact);
  if (!label || label === '关联对象' || label === exact) return exact;
  return label;
}

function shortId(value: string | undefined) {
  const exact = value?.trim() ?? '';
  if (!exact) return { exact: '', short: '未记录' };
  return {
    exact,
    short: exact.length > 12 ? `${exact.slice(0, 4)}…${exact.slice(-4)}` : exact
  };
}

function listTime(value: string) {
  const full = formatFullDateTime(value);
  const matched = /^(\d{4})-(\d{2}-\d{2} \d{2}:\d{2}:\d{2})$/.exec(full);
  return { full, short: matched ? matched[2]! : full };
}

function eventText(entry: AuditEntry) {
  if (entry.action === 'enterprise_code.issue') {
    const expires = formatFullDateTime(entry.expiresAt);
    return expires === '—' ? '生成成员邀请。' : `生成成员邀请；有效至 ${expires.slice(0, 16)}。`;
  }
  if (entry.action === 'enterprise_code.revoke') return '撤销成员邀请。';
  if (entry.action === 'enterprise_code.redeem') return '使用成员邀请加入企业。';
  return '没有记录可展示的事件内容。';
}

function Notice({
  tone,
  title,
  description
}: {
  tone: 'info' | 'error' | 'warning';
  title: string;
  description: string;
}) {
  return (
    <StatusNotice
      as="div"
      tone={tone === 'info' ? 'info' : 'error'}
      className={`keeco-policy-notice${tone === 'warning' ? '' : ` keeco-policy-notice--${tone}`}`}
      role={tone === 'info' ? 'status' : 'alert'}
    >
      <strong>{title}</strong>
      <p>{description}</p>
    </StatusNotice>
  );
}

function ActionFilter({ value, onApply }: { value: string; onApply: (action: string) => void }) {
  const [draft, setDraft] = useState(value);
  return (
    <form
      className="enterprise-audit-filter"
      onSubmit={(event) => {
        event.preventDefault();
        onApply(draft);
      }}
    >
      <label className="keeco-policy-field">
        <span>动作名称（完整匹配）</span>
        <Input maxLength={160} value={draft} onChange={(event) => setDraft(event.target.value)} />
      </label>
      <Button type="text" color="primary" htmlType="submit">
        查询
      </Button>
    </form>
  );
}

export default function EnterpriseAuditPage() {
  const [search, setSearch] = useSearchParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const challenge = useAuthChallenge();
  const askedLogin = useRef(false);
  const pendingFocus = useRef('');
  const recordId = search.get('auditRecord')?.trim() || undefined;
  const appliedAction = search.get('auditAction')?.trim() ?? '';
  const offsetText = search.get('auditOffset');
  const parsedOffset = Number(offsetText ?? 0);
  const offsetInvalid =
    offsetText !== null &&
    (!Number.isInteger(parsedOffset) || parsedOffset < 0 || parsedOffset > MAX_OFFSET);
  const offset = offsetInvalid ? 0 : parsedOffset;
  const listParams = {
    limit: PAGE_SIZE,
    offset,
    ...(appliedAction ? { action: appliedAction } : {})
  };
  const list = useQuery({
    queryKey: ['audit', 'tenant', search.get('tid'), 'list', listParams],
    enabled: !recordId && !offsetInvalid,
    queryFn: () => auditApi.tenant(listParams)
  });
  const detail = useQuery({
    queryKey: ['audit', 'tenant', search.get('tid'), 'record', recordId],
    enabled: Boolean(recordId),
    queryFn: () => auditApi.tenant({ id: recordId, limit: 1 })
  });
  const active = recordId ? detail : list;
  const failure = !recordId && offsetInvalid ? 'invalid' : failureOf(active.error);
  const rows = list.isSuccess ? (list.data?.data ?? []) : [];
  const entry = detail.isSuccess ? detail.data?.data.find((row) => row.id === recordId) : undefined;
  const busy = active.isFetching;
  const refetch = active.refetch;

  useEffect(() => {
    if (challenge.loginOpen) askedLogin.current = true;
    if (!challenge.loginOpen && askedLogin.current && failure === 'unauthorized') {
      askedLogin.current = false;
      void refetch();
    }
  }, [challenge.loginOpen, failure, refetch]);

  useEffect(() => {
    const id = pendingFocus.current;
    if (!id || recordId || !list.isSuccess || list.isFetching) return;
    pendingFocus.current = '';
    document.querySelector<HTMLElement>(`[data-audit-row="${CSS.escape(id)}"]`)?.focus();
  }, [list.isFetching, list.isSuccess, recordId, rows]);

  const apply = (action: string) => {
    const copy = new URLSearchParams(search);
    const value = action.trim();
    if (value) copy.set('auditAction', value);
    else copy.delete('auditAction');
    copy.delete('auditOffset');
    copy.delete('auditRecord');
    setSearch(copy);
  };
  const changePage = (next: number) => {
    const copy = new URLSearchParams(search);
    if (next) copy.set('auditOffset', String(next));
    else copy.delete('auditOffset');
    copy.delete('auditRecord');
    setSearch(copy);
  };
  const openRecord = (id: string) => {
    const copy = new URLSearchParams(search);
    copy.set('auditRecord', id);
    setSearch(copy);
  };
  const closeRecord = () => {
    pendingFocus.current = recordId ?? '';
    const copy = new URLSearchParams(search);
    copy.delete('auditRecord');
    setSearch(copy);
  };
  const shownPage = Math.floor(offset / PAGE_SIZE) + 1;
  const nextOffset = offset + PAGE_SIZE;
  const nextExceeds = nextOffset > MAX_OFFSET;
  const hasMore = Boolean(list.data?.hasMore);
  const showFilter = failure !== 'forbidden' && failure !== 'unauthorized';

  return (
    <ProPageContainer surface="admin">
      <section className="enterprise-audit" aria-busy={busy || undefined}>
        <header className="keeco-policy-header">
          <h1>{recordId ? '审计记录' : '操作审计'}</h1>
          <div className="enterprise-audit-actions">
            <Button
              type="text"
              color="primary"
              loading={busy}
              onClick={() => {
                if (!offsetInvalid || recordId) void refetch();
              }}
            >
              刷新
            </Button>
            {recordId ? (
              <Button type="text" color="primary" onClick={closeRecord}>
                返回审计列表
              </Button>
            ) : null}
          </div>
        </header>
        {!recordId && showFilter ? (
          <ActionFilter key={appliedAction} value={appliedAction} onApply={apply} />
        ) : null}
        {failure === 'forbidden' ? (
          <>
            <Notice
              tone="warning"
              title="无法查看审计记录"
              description="当前账号没有该企业的审计查看权限。"
            />
            <Button
              type="text"
              color="primary"
              onClick={() => navigate(pathname.replace(/\/audit\/?$/, '') || '/')}
            >
              返回首页
            </Button>
          </>
        ) : failure === 'unauthorized' ? (
          <>
            <Notice
              tone="warning"
              title="登录已过期"
              description="登录状态已过期，请重新登录。重新验证权限后恢复原查询。"
            />
            <Button
              type="text"
              color="primary"
              onClick={() => {
                askedLogin.current = true;
                challenge.requestLogin('manual');
              }}
            >
              重新登录
            </Button>
          </>
        ) : failure === 'invalid' ? (
          <Notice tone="error" title="查询条件无效" description="请检查动作名称和页码后再查询。" />
        ) : failure === 'unavailable' ? (
          <>
            <Notice
              tone="error"
              title="审计记录加载失败"
              description="未能读取当前页；这不表示没有审计记录。"
            />
            <Button type="text" color="primary" loading={busy} onClick={() => void refetch()}>
              重试
            </Button>
          </>
        ) : recordId ? (
          detail.isSuccess ? (
            entry ? (
              <AuditRecord entry={entry} />
            ) : (
              <Notice tone="info" title="没有这条记录" description="当前企业下没有这条审计记录。" />
            )
          ) : (
            <StatusNotice as="p" tone="loading" role="status">
              读取中
            </StatusNotice>
          )
        ) : list.isSuccess ? (
          rows.length === 0 ? (
            <>
              <Notice
                tone="info"
                title="暂无匹配记录"
                description={
                  appliedAction ? '当前企业、当前动作下没有返回记录。' : '当前企业没有返回记录。'
                }
              />
              {appliedAction ? (
                <Button type="text" color="primary" onClick={() => apply('')}>
                  清除动作筛选
                </Button>
              ) : null}
            </>
          ) : (
            <>
              <div className="enterprise-audit-table-wrap">
                <table className="enterprise-audit-table">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>动作</th>
                      <th>操作人</th>
                      <th>对象类型</th>
                      <th>对象 ID</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const stamp = listTime(row.createdAt);
                      const resource = shortId(row.resourceId);
                      return (
                        <tr key={row.id} onClick={() => openRecord(row.id)}>
                          <td>
                            <time dateTime={row.createdAt} title={stamp.full}>
                              {stamp.short}
                            </time>
                          </td>
                          <td>
                            <ListItemButton
                              variant="cell"
                              data-audit-row={row.id}
                              onClick={(event) => {
                                event.stopPropagation();
                                openRecord(row.id);
                              }}
                            >
                              {row.action}
                            </ListItemButton>
                          </td>
                          <td>{row.actorEmail?.trim() || '未记录'}</td>
                          <td>{resourceLabel(row.resourceType)}</td>
                          <td title={resource.exact}>{resource.short}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="enterprise-audit-paging">
                <span>
                  当前第 {shownPage} 页 · 每页最多 {PAGE_SIZE} 条
                  {hasMore && nextExceeds ? ' · 已到查询范围上限，请缩小查询条件。' : ''}
                </span>
                <div className="enterprise-audit-actions">
                  <Button
                    type="text"
                    color="primary"
                    disabled={offset === 0 || busy}
                    onClick={() => changePage(Math.max(0, offset - PAGE_SIZE))}
                  >
                    上一页
                  </Button>
                  <Button
                    type="text"
                    color="primary"
                    disabled={!hasMore || nextExceeds || busy}
                    onClick={() => changePage(nextOffset)}
                  >
                    下一页
                  </Button>
                </div>
              </div>
            </>
          )
        ) : (
          <StatusNotice as="p" tone="loading" role="status">
            读取中
          </StatusNotice>
        )}
      </section>
    </ProPageContainer>
  );
}

function AuditRecord({ entry }: { entry: AuditEntry }) {
  const resource = entry.resourceId?.trim() || '未记录';
  const actor = entry.actorId?.trim() || '未记录';
  const facts = [
    ['时间', formatFullDateTime(entry.createdAt)],
    ['动作', entry.action],
    ['管理企业', entry.tenantName?.trim() || '未记录'],
    ['操作人', entry.actorEmail?.trim() || '未记录'],
    ['操作人 ID', actor],
    ['对象类型', resourceLabel(entry.resourceType)],
    ['对象 ID', resource],
    ['记录 ID', entry.id]
  ];
  return (
    <>
      <dl className="enterprise-audit-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <hr className="enterprise-audit-divider" />
      <h2>事件内容</h2>
      <p>{eventText(entry)}</p>
      {entry.action.startsWith('enterprise_code.') ? (
        <p className="enterprise-audit-note">邀请密钥原文不在审计详情中展示。</p>
      ) : null}
    </>
  );
}
