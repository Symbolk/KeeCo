import { Button, Tag } from '@keeco/components/basic';
import type { ProColumns, ProFormInstance } from '@keeco/components/advanced/ProControls';
import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { type AuditEntry, type AuditQueryParams } from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import { useCenterAudit } from '@keeco/shared/hooks';
import { CopyableText } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { DataProTable } from '@keeco/components/advanced';
import { AuditDetailDrawer } from '../shared/AuditDetailDrawer';
import { auditPayloadSummary } from '../shared/auditDisplay';

interface AuditQueryForm {
  action?: string;
  resourceType?: string;
  resourceId?: string;
}

export default function PlatformAuditPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryFormRef = useRef<ProFormInstance<AuditQueryForm> | undefined>(undefined);
  const auditParams = useMemo(() => auditParamsFromSearch(searchParams), [searchParams]);
  const isFiltered = hasAuditFilter(auditParams);
  const auditQuery = useCenterAudit(undefined, auditParams);
  const [detailId, setDetailId] = useState<string | undefined>();
  const entries = auditQuery.error ? [] : (auditQuery.data ?? []);
  const detail = entries.find((e) => e.id === detailId);

  useEffect(() => {
    const requestedId = searchParams.get('id')?.trim();
    if (requestedId && entries.some((entry) => entry.id === requestedId)) {
      setDetailId(requestedId);
    }
  }, [entries, searchParams]);

  const handleQuery = (values: AuditQueryForm) => {
    const next = new URLSearchParams();
    const id = searchParams.get('id')?.trim();
    if (id) next.set('id', id);
    const action = values.action?.trim();
    const resourceType = values.resourceType?.trim();
    const resourceId = values.resourceId?.trim();
    if (action) next.set('action', action);
    if (resourceType) next.set('resourceType', resourceType);
    if (resourceId) next.set('resourceId', resourceId);
    setSearchParams(next, { replace: true });
  };

  const resetQuery = () => {
    queryFormRef.current?.setFieldsValue({
      action: '',
      resourceType: '',
      resourceId: ''
    });
    setSearchParams({}, { replace: true });
  };

  const columns: ProColumns<AuditEntry>[] = [
    {
      title: '资源 ID',
      dataIndex: 'resourceId',
      key: 'resourceId',
      hideInTable: true,
      order: 1,
      fieldProps: {
        allowClear: true,
        placeholder: '资源 ID'
      }
    },
    {
      title: '时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      search: false,
      render: (_dom, record) => <code>{formatFullDateTime(record.createdAt)}</code>
    },
    {
      title: '操作人',
      key: 'actor',
      search: false,
      render: (_dom, record) => (
        <span>
          <CopyableText value={record.actorEmail ?? record.actorId} fallback="—" />
          {record.tenantId ? (
            <Tag style={{ marginLeft: 6 }}>
              <CopyableText value={record.tenantId}>{record.tenantId.slice(0, 8)}</CopyableText>
            </Tag>
          ) : null}
        </span>
      )
    },
    {
      title: '动作',
      dataIndex: 'action',
      key: 'action',
      order: 3,
      fieldProps: {
        allowClear: true,
        prefix: <Search size={14} aria-hidden />,
        placeholder: '动作名'
      },
      render: (_dom, record) => <Tag>{record.action}</Tag>
    },
    {
      title: '对象',
      dataIndex: 'resourceType',
      key: 'resourceType',
      order: 2,
      fieldProps: {
        allowClear: true,
        placeholder: '资源类型'
      }
    },
    {
      title: '详情',
      key: 'detail',
      search: false,
      render: (_dom, record) => record.detail ?? auditPayloadSummary(record.payload)
    }
  ];

  return (
    <ProPageContainer surface="admin" className="platform-audit-page">
      <DataProTable<AuditEntry, AuditQueryForm>
        rowKey="id"
        className="platform-audit-table"
        columns={columns}
        dataSource={entries}
        loading={auditQuery.isLoading}
        listTitle="动作流水"
        total={entries.length}
        totalUnit="条"
        columnsStateKey="center-platform-audit-protable-v1"
        loadError={
          auditQuery.error
            ? {
                message: '审计流水加载失败',
                onRetry: () => {
                  void auditQuery.refetch();
                }
              }
            : null
        }
        formRef={queryFormRef}
        form={{
          initialValues: {
            action: auditParams.action ?? '',
            resourceType: auditParams.resourceType ?? '',
            resourceId: auditParams.resourceId ?? ''
          }
        }}
        onSubmit={handleQuery}
        onReset={resetQuery}
        options={{
          reload: () => {
            void auditQuery.refetch();
          }
        }}
        toolBarRender={() =>
          isFiltered
            ? [
                <Button key="clear" onClick={resetQuery}>
                  清除筛选
                </Button>
              ]
            : []
        }
        rowClassName="admin-row-clickable"
        onRow={(record) => ({ onClick: () => setDetailId(record.id) })}
        pagination={{ pageSize: 20 }}
        locale={{ emptyText: '暂无审计记录' }}
      />

      <AuditDetailDrawer entry={detail} onClose={() => setDetailId(undefined)} />
    </ProPageContainer>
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
