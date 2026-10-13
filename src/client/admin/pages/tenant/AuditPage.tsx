import { Button, Card, Tag } from '@keeco/components/basic';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { type AuditEntry, type AuditQueryParams } from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import { useTenantAudit } from '@keeco/shared/hooks';
import { QueryState, CopyableText } from '@keeco/components/basic';
import { DataTable } from '@keeco/components';
import { AdminPageHeader } from '@keeco/components/advanced/AdminPageHeader';
import { AuditDetailDrawer } from '../shared/AuditDetailDrawer';
import { auditPayloadSummary } from '../shared/auditDisplay';

export default function AuditPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const auditParams = useMemo(() => auditParamsFromSearch(searchParams), [searchParams]);
  const isFiltered = hasAuditFilter(auditParams);
  const auditQuery = useTenantAudit(undefined, auditParams);
  const [detailId, setDetailId] = useState<string | undefined>();
  const entries = auditQuery.data ?? [];
  const detail = entries.find((e) => e.id === detailId);

  useEffect(() => {
    const requestedId = searchParams.get('id')?.trim();
    if (requestedId && entries.some((entry) => entry.id === requestedId)) {
      setDetailId(requestedId);
    }
  }, [entries, searchParams]);

  return (
    <main className="tenant-data-page admin-ui-page tenant-audit-page">
      <AdminPageHeader
        kicker="设置与集成"
        title="操作审计"
        description="追踪租户内配置、人员、模型和运行资源的关键操作。"
        extra={
          isFiltered ? (
            <Button size="small" onClick={() => setSearchParams({})}>
              清除筛选
            </Button>
          ) : undefined
        }
      />
      <Card title="审计流水" className="panel admin-ui-card admin-data-card">
        <QueryState
          isLoading={auditQuery.isLoading}
          error={auditQuery.error}
          data={entries}
          isEmpty={(d) => d.length === 0}
          onRetry={() => auditQuery.refetch()}
          emptyDescription="暂无审计记录"
        >
          {(data) => (
            <DataTable<AuditEntry>
              rowKey="id"
              dataSource={data}
              pagination={{ pageSize: 20 }}
              scroll={{ x: 900 }}
              onRow={(record) => ({ onClick: () => setDetailId(record.id) })}
              columns={[
                {
                  title: '时间',
                  dataIndex: 'createdAt',
                  width: 190,
                  render: (v: string) => <code>{formatFullDateTime(v)}</code>
                },
                {
                  title: '操作人',
                  render: (_v, r) => <CopyableText value={r.actorEmail ?? r.actorId} fallback="—" />
                },
                {
                  title: '动作',
                  dataIndex: 'action',
                  width: 200,
                  render: (v: string) => <Tag color="purple">{v}</Tag>
                },
                { title: '对象', dataIndex: 'resourceType', width: 140 },
                { title: '详情', render: (_v, r) => r.detail ?? auditPayloadSummary(r.payload) }
              ]}
            />
          )}
        </QueryState>
      </Card>

      <AuditDetailDrawer entry={detail} onClose={() => setDetailId(undefined)} />
    </main>
  );
}

function auditParamsFromSearch(searchParams: URLSearchParams): AuditQueryParams {
  return {
    id: valueOrUndefined(searchParams.get('id')),
    action: valueOrUndefined(searchParams.get('action')),
    resourceType: valueOrUndefined(searchParams.get('resourceType')),
    resourceId: valueOrUndefined(searchParams.get('resourceId')),
    limit: 100
  };
}

function valueOrUndefined(value: string | null): string | undefined {
  const trimmed = value?.trim();
  return trimmed || undefined;
}

function hasAuditFilter(params: AuditQueryParams): boolean {
  return Boolean(params.id || params.action || params.resourceType || params.resourceId);
}
