import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { PageHeader, ListRow } from '@keeco/components/advanced/PageSkeletons';
import { Alert, Button, Input, Select } from '@keeco/components/basic';
import { ApiError } from '@keeco/shared/api/errors';
import { pluginGovernanceApi } from '@keeco/shared/api/runtimePlugins';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { AuthContext } from '@keeco/shared/auth/AuthContext';
import { useQuery } from '@tanstack/react-query';
import { useContext, useEffect, useRef, useState, type ComponentRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ManagementScopeContext } from '../../../shared/auth/ManagementScopeContext';
import { PluginGovernanceDetail } from './PluginGovernanceDetail';
import { EnterpriseCreatorReviewEntry } from './EnterpriseCreatorReviews';
import './PluginGovernance.css';

const initialFilters = { term: '', source: '', status: '' };
const sourceOptions = ['内置', 'KeeCo 扩展', '自建扩展'];
const statusOptions = [
  '已加载',
  '已停用',
  '启用中',
  '停用中',
  '停止未确认',
  '加载失败',
  '未确认加载'
];
const options = (labels: string[]) =>
  ['', ...labels].map((value) => ({ label: value || '全部', value }));
const restricted = (e: unknown) => e instanceof ApiError && [401, 403, 404].includes(e.status);
export default function PluginsPage() {
  const tenantId = useContext(ManagementScopeContext)?.tenantId;
  const subject = authSubjectId(useContext(AuthContext)?.user);
  return tenantId ? (
    <Governance key={tenantId + '/' + subject} tenantId={tenantId} subject={subject} />
  ) : (
    <Alert type="warning" title="请先进入企业管理" />
  );
}
function Governance({ tenantId, subject }: { tenantId: string; subject: string | undefined }) {
  const [params, setParams] = useSearchParams();
  const key = params.get('plugin');
  const [draft, setDraft] = useState(initialFilters);
  const [filters, setFilters] = useState(initialFilters);
  const [expanded, setExpanded] = useState(false);
  const [lost, setLost] = useState(false);
  const filterToggle = useRef<ComponentRef<typeof Button>>(null);
  const rowFocus = useRef<HTMLElement | null>(null);
  const returnScroll = useRef<{ element: HTMLElement; top: number }[]>([]);
  const detailRef = useRef<HTMLDivElement>(null);
  const query = useQuery({
    queryKey: ['cordis-governance', tenantId, subject],
    queryFn: ({ signal }) => pluginGovernanceApi.list(tenantId, signal),
    retry: false
  });
  const detail = useQuery({
    queryKey: ['cordis-governance', tenantId, subject, key],
    queryFn: ({ signal }) => pluginGovernanceApi.detail(tenantId, key!, signal),
    enabled: !!key,
    retry: false
  });
  const refresh = async () => {
    const [list, single] = await Promise.all([query.refetch(), key ? detail.refetch() : undefined]);
    if (!list.error && !single?.error) setLost(false);
  };
  const back = () =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete('plugin');
        return next;
      },
      { replace: true }
    );
  useEffect(() => {
    if (key) return;
    rowFocus.current?.focus({ preventScroll: true });
    for (const { element, top } of returnScroll.current) element.scrollTop = top;
  }, [key]);
  const hasDetail = Boolean(detail.data);
  useEffect(() => {
    if (key && hasDetail) detailRef.current?.focus({ preventScroll: true });
  }, [key, hasDetail]);
  const visible = (query.data?.entries ?? []).filter(
    (row) =>
      (!filters.source || row.source === filters.source) &&
      (!filters.status || row.status === filters.status) &&
      [row.name, row.identifier, row.entryId].some((value) =>
        value.toLocaleLowerCase().includes(filters.term.trim().toLocaleLowerCase())
      )
  );
  const activeFilters = Object.values(filters).some(Boolean);
  const failure = query.error || (key && detail.error);
  const denied = lost || restricted(query.error) || (!!key && restricted(detail.error));
  const missing = key && query.data && !query.data.entries.some((row) => row.key === key);
  return (
    <div className="keeco-plugin-page">
      {failure || lost || missing ? (
        <Alert
          type="error"
          showIcon
          title={missing ? '此插件已不可见' : denied ? '当前授权无法查看插件' : '插件状态读取失败'}
          action={
            <Button variant="outlined" onClick={() => void refresh()}>
              重试读取
            </Button>
          }
        />
      ) : null}
      <div hidden={!!key || denied}>
        <PageHeader
          title="插件"
          actions={
            <>
              <EnterpriseCreatorReviewEntry kind="plugin" tenantId={tenantId} />
              <Button
                type="link"
                ref={filterToggle}
                className="keeco-plugin-filter-toggle"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                筛选{activeFilters ? ' · 已选' : ''}
              </Button>
              <Button type="link" loading={query.isFetching} onClick={() => void refresh()}>
                刷新
              </Button>
              <span className="keeco-plugin-stamp">
                {query.data &&
                  '当前服务 · 更新于 ' +
                    new Date(query.data.observedAt).toLocaleTimeString('zh-CN', { hour12: false })}
              </span>
            </>
          }
        />
        <form
          className="keeco-plugin-filters"
          data-expanded={expanded}
          onSubmit={(e) => {
            e.preventDefault();
            setFilters({ ...draft });
            if (expanded) filterToggle.current?.focus();
            setExpanded(false);
          }}
        >
          <label>
            插件
            <Input
              aria-label="名称或插件标识"
              placeholder="名称或插件标识"
              value={draft.term}
              onChange={(e) => setDraft({ ...draft, term: e.target.value })}
            />
          </label>
          <label>
            来源
            <Select
              aria-label="来源"
              value={draft.source}
              options={options(sourceOptions)}
              onChange={(source) => setDraft({ ...draft, source })}
            />
          </label>
          <label>
            状态
            <Select
              aria-label="状态"
              value={draft.status}
              options={options(statusOptions)}
              onChange={(status) => setDraft({ ...draft, status })}
            />
          </label>
          <Button type="primary" htmlType="submit">
            查询
          </Button>
        </form>
        {query.isPending ? (
          <ContentState busy title="正在读取插件状态" />
        ) : query.data && !denied ? (
          <>
            {visible.length ? (
              <div className="keeco-plugin-records" aria-label="插件记录">
                <div className="keeco-plugin-columns" aria-hidden>
                  {['插件', '来源', '当前版本', '运行状态', '当前情况', '管理权限'].map((t) => (
                    <span key={t}>{t}</span>
                  ))}
                </div>
                {visible.map((row, index) => (
                  <ListRow
                    key={row.key}
                    className="keeco-plugin-record"
                    data-plugin-key={row.key}
                    data-last-plugin={index === visible.length - 1 ? '' : undefined}
                    aria-label={[
                      row.name,
                      row.identifier,
                      row.version,
                      row.source,
                      row.publisher,
                      row.status,
                      row.situation,
                      row.note,
                      row.manageable ? '可管理' : '只读',
                      row.manageable ? '' : row.permission
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    onOpen={() => {
                      rowFocus.current = document.querySelector<HTMLElement>(
                        '[data-plugin-key="' + CSS.escape(row.key) + '"]'
                      );
                      returnScroll.current = [];
                      for (let el = rowFocus.current?.parentElement; el; el = el.parentElement) {
                        if (el.scrollHeight > el.clientHeight)
                          returnScroll.current.push({ element: el, top: el.scrollTop });
                      }
                      setParams((previous) => {
                        const next = new URLSearchParams(previous);
                        next.set('plugin', row.key);
                        return next;
                      });
                    }}
                  >
                    <span className="keeco-plugin-name">
                      {row.name}
                      <small>{row.identifier}</small>
                    </span>
                    <span className="keeco-plugin-source">
                      {row.source}
                      <small>{row.publisher}</small>
                    </span>
                    <span className="keeco-plugin-version">{row.version}</span>
                    <span className="keeco-plugin-status">{row.status}</span>
                    <span className="keeco-plugin-situation">
                      {row.situation}
                      {row.note ? <small>{row.note}</small> : null}
                    </span>
                    <span className="keeco-plugin-right">
                      {row.manageable ? '可管理' : '只读'}
                      {row.manageable ? null : <small>{row.permission}</small>}
                    </span>
                    <span className="keeco-plugin-compact-line">
                      {row.status} · {row.manageable ? '可管理' : '只读 / ' + row.permission}
                    </span>
                    <span className="keeco-plugin-compact-line">
                      {row.note ? `${row.situation} · ${row.note}` : row.situation}
                    </span>
                    <span className="keeco-plugin-compact-line">
                      {row.source} · {row.publisher}
                    </span>
                  </ListRow>
                ))}
              </div>
            ) : (
              <StatusNotice as="p" tone="neutral" role="status">
                {activeFilters ? '没有匹配的插件' : '当前服务暂无可见插件'}
              </StatusNotice>
            )}
            <footer>
              当前服务 · {visible.length} 个插件{' '}
              {activeFilters && (
                <Button
                  type="link"
                  onClick={() => {
                    setFilters(initialFilters);
                    setDraft(initialFilters);
                  }}
                >
                  清除筛选
                </Button>
              )}
            </footer>
          </>
        ) : null}
      </div>
      {key && (
        <div ref={detailRef} tabIndex={-1}>
          {detail.data && !denied && !missing ? (
            <PluginGovernanceDetail
              key={key}
              data={detail.data}
              tenantId={tenantId}
              refresh={refresh}
              onBack={back}
              stale={Boolean(failure)}
              refreshing={detail.isFetching}
              deny={() => {
                setLost(true);
                void refresh();
              }}
            />
          ) : (
            <>
              <Button type="link" onClick={back}>
                返回插件列表
              </Button>
              {!failure && !missing && !lost && <ContentState busy title="正在读取插件详情" />}
            </>
          )}
        </div>
      )}
    </div>
  );
}
