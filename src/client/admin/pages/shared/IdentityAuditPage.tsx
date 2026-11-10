import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
  ListItemButton,
  Button,
  ContentState,
  Input,
  Space,
  UnifiedSearchInput
} from '@keeco/components/basic';
import { DataTable } from '@keeco/components';
import { ProPageContainer } from '@keeco/components/advanced';
import { auditApi, type AuditEntry } from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import { AuditDetailDrawer } from './AuditDetailDrawer';
import { auditResourceTypeLabel, buildAuditActivitySummary } from './auditDisplay';
import './IdentityAuditPage.css';

const filterKeys = {
  action: 'auditAction',
  id: 'auditId',
  resourceType: 'auditResourceType',
  resourceId: 'auditResourceId'
} as const;
type Filters = Partial<Record<keyof typeof filterKeys, string>>;

function auditId(value: string | undefined, fallback = '未记录') {
  if (!value) return fallback;
  return (
    <span title={value}>
      {value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value}
    </span>
  );
}

function AuditFilters({
  filters,
  onApply,
  onRefresh,
  refreshing
}: {
  filters: Filters;
  onApply: (filters: Filters) => void;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const [draft, setDraft] = useState(filters);
  const [expanded, setExpanded] = useState(
    Boolean(filters.id || filters.resourceType || filters.resourceId)
  );
  return (
    <form
      className="identity-audit-filters"
      onSubmit={(event) => {
        event.preventDefault();
        onApply(draft);
      }}
    >
      <div className="identity-audit-toolbar">
        <UnifiedSearchInput
          placeholder="动作代码（完整匹配）"
          maxLength={160}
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
          type="text"
          aria-expanded={expanded}
          aria-controls="identity-audit-extra"
          onClick={() => setExpanded(!expanded)}
        >
          更多筛选
        </Button>
        <Button className="identity-audit-refresh" loading={refreshing} onClick={onRefresh}>
          刷新
        </Button>
      </div>
      <div id="identity-audit-extra" className="identity-audit-extra" hidden={!expanded}>
        {(
          [
            ['id', '记录 ID', 128],
            ['resourceType', '对象类型', 160],
            ['resourceId', '对象 ID', 256]
          ] as const
        ).map(([key, label, maxLength]) => (
          <label key={key}>
            {label}
            <Input
              allowClear
              maxLength={maxLength}
              value={draft[key] ?? ''}
              onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
            />
          </label>
        ))}
      </div>
    </form>
  );
}

export default function IdentityAuditPage({ scope }: { scope: 'platform' | 'tenant' }) {
  const [search, setSearch] = useSearchParams();
  const [selected, setSelected] = useState<string>();
  const rawOffset = Number(search.get('auditOffset') ?? 0);
  const offset =
    Number.isInteger(rawOffset) && rawOffset >= 0 && rawOffset <= 100000 ? rawOffset : 0;
  const filters: Filters = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(filterKeys)
          .map(([key, param]) => [key, search.get(param)?.trim()])
          .filter(([, value]) => Boolean(value))
      ),
    [search]
  );
  const params = { limit: 50, offset, ...filters };
  const query = useQuery({
    queryKey: [
      'audit',
      scope === 'platform' ? 'center' : 'tenant',
      search.get('tid'),
      'page',
      params
    ],
    queryFn: () => (scope === 'platform' ? auditApi.center(params) : auditApi.tenant(params))
  });
  const rows = query.data?.data ?? [];
  const entry = query.error ? undefined : rows.find((row) => row.id === selected);
  const changePage = (next: number) => {
    const copy = new URLSearchParams(search);
    if (next) copy.set('auditOffset', String(next));
    else copy.delete('auditOffset');
    setSelected(undefined);
    setSearch(copy);
  };
  const apply = (next: Filters) => {
    const copy = new URLSearchParams(search);
    for (const [key, param] of Object.entries(filterKeys)) {
      const value = next[key as keyof Filters]?.trim();
      if (value) copy.set(param, value);
      else copy.delete(param);
    }
    copy.delete('auditOffset');
    setSelected(undefined);
    setSearch(copy);
  };
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <ProPageContainer surface="admin">
      <section className="identity-audit">
        <AuditFilters
          key={JSON.stringify(filters)}
          filters={filters}
          onApply={apply}
          refreshing={query.isFetching}
          onRefresh={() => void query.refetch()}
        />
        <header className="identity-audit-heading">
          <h2>{scope === 'platform' ? '身份与授权记录' : '操作审计'}</h2>
          <span>时间倒序 · {timezone}</span>
        </header>
        {query.error ? (
          <ContentState
            tone="error"
            title="审计记录加载失败"
            description={query.error.message}
            actions={
              <Button loading={query.isFetching} onClick={() => void query.refetch()}>
                重试
              </Button>
            }
          />
        ) : (
          <DataTable<AuditEntry>
            rowKey="id"
            dataSource={rows}
            loading={query.isFetching}
            pagination={false}
            tableLayout="auto"
            scroll={{ x: 'max-content' }}
            locale={{
              emptyText: Object.keys(filters).length
                ? '暂无匹配的身份与授权记录'
                : '暂无身份与授权记录'
            }}
            onRow={(row) => ({ onClick: () => setSelected(row.id) })}
            columns={[
              {
                title: '时间',
                dataIndex: 'createdAt',
                render: (value: string) => formatFullDateTime(value)
              },
              {
                title: '动作',
                render: (_, row) => (
                  <ListItemButton
                    variant="cell"
                    className="identity-audit-action"
                    onClick={() => setSelected(row.id)}
                  >
                    <strong>{buildAuditActivitySummary(row).title}</strong>
                    <span>{row.action}</span>
                  </ListItemButton>
                )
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
                    <span>
                      {row.resourceType
                        ? `${auditResourceTypeLabel(row.resourceType)} · ${row.resourceType}`
                        : '未记录'}
                    </span>
                    <span>{auditId(row.resourceId)}</span>
                  </div>
                )
              }
            ]}
          />
        )}
        <div className="identity-audit-paging">
          {query.data && !query.error && (
            <span>
              第 {Math.floor(offset / 50) + 1} 页 · 本页 {rows.length} 条 · 每页最多 50 条
            </span>
          )}
          <Space>
            <Button
              disabled={offset === 0 || query.isFetching}
              onClick={() => changePage(Math.max(0, offset - 50))}
            >
              上一页
            </Button>
            <Button
              disabled={
                !query.data?.hasMore || offset >= 100000 || query.isFetching || Boolean(query.error)
              }
              onClick={() => changePage(offset + 50)}
            >
              下一页
            </Button>
          </Space>
        </div>
      </section>
      <AuditDetailDrawer
        entry={entry}
        timezone={timezone}
        onClose={() => setSelected(undefined)}
        onAction={(action) => apply({ action })}
        onObject={(resourceType, resourceId) => apply({ resourceType, resourceId })}
      />
    </ProPageContainer>
  );
}
