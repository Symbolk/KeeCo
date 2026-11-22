import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import {
  TenantActionDialog,
  TenantRecordDetails,
  type TenantRecordAction
} from './TenantRecordDetails';
import {
  App,
  Button,
  Checkbox,
  Dropdown,
  Select,
  Table,
  Tooltip,
  Alert,
  Form,
  Grid,
  Input,
  UnifiedSearchInput,
  Modal
} from '@keeco/components/basic';
import type { TableProps } from '@keeco/components/basic';
import { LockKeyhole, RefreshCw, ArrowUpRight, ChevronDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type Key } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { rebaseAdminHref, tenantRoute } from '../../routing';
import { TenantUsageAnalysis } from './TenantUsageAnalysis';
import { TenantDraftGuard } from './TenantDraftGuard';
import { ProPageContainer } from '@keeco/components/advanced';
import { useRemoteTableState } from '@keeco/components';
import {
  ManagementList,
  ManagementListSortIcon,
  managementListColumnWidth
} from '@keeco/components/advanced/ManagementList';
import { formatActivityDateTime } from '@keeco/shared/format';

import { buildAuditActivitySummary } from '../shared/auditDisplay';
import { type TenantDTO } from '@keeco/shared/api';
import { useCan } from '@keeco/shared/auth';
import { formatCostByCurrency, formatTokens } from '@keeco/shared/domain';
import { useCreateTenant, useSuspendTenant, useTenantsTable } from '@keeco/shared/hooks';

type TenantFilterStatus = TenantDTO['status'] | 'all';
interface TenantQueryForm {
  keyword?: string;
  status?: TenantFilterStatus;
}

const DEFAULT_TENANT_FILTERS: TenantQueryForm = {
  keyword: '',
  status: 'all'
};

interface TenantCreateForm {
  name: string;
}

interface FreezeForm {
  reason: string;
  acknowledged: boolean;
}

export default function TenantsPage() {
  const { message } = App.useApp();
  const compactList = Grid.useBreakpoint().md === false;
  const { pathname } = useLocation();
  const consoleLink = (id: string) =>
    rebaseAdminHref(tenantRoute(id), pathname.startsWith('/platform') ? '/console' : '/tenant');
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedDetail = searchParams.get('detail');
  const canViewAudit = useCan('platform.audit.view');
  const [queryForm] = Form.useForm<TenantQueryForm>();
  const detailTrigger = useRef<HTMLElement | null>(null);
  const [tableState, setTableState] = useRemoteTableState({ defaultPageSize: 10 });
  const filters: TenantQueryForm = {
    keyword: tableState.search ?? '',
    status:
      searchParams.get('status') === 'suspended'
        ? 'suspended'
        : searchParams.get('status') === 'active'
          ? 'active'
          : 'all'
  };
  const analysisOpen = searchParams.get('view') === 'analysis';
  const canManage = useCan('tenant.manage');
  const filterSignature = JSON.stringify([tableState, filters.status]);
  useEffect(() => {
    setSelectedTenantKeys([]);
  }, [filterSignature]);
  // The toolbar form mirrors the URL filters. Sync only when the keyword or
  // status actually change (submit, reset, back/forward), never on page or
  // sort changes, so an unsent draft survives unrelated list updates.
  useEffect(() => {
    queryForm.setFieldsValue(filters);
  }, [filters.keyword, filters.status]);

  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createDirty, setCreateDirty] = useState(false);
  const [createClosing, setCreateClosing] = useState(false);
  const [freezeDirty, setFreezeDirty] = useState(false);
  const [freezeClosing, setFreezeClosing] = useState(false);
  const [selectedDetailId, setSelectedDetailId] = useState<string | null>(null);
  const detailId = selectedDetailId ?? requestedDetail;
  const [action, setAction] = useState<TenantRecordAction | null>(null);
  const [freezeTenant, setFreezeTenant] = useState<TenantDTO | null>(null);
  // Only one row's 更多 menu is open at a time, and choosing an action from it
  // always closes it (the stopPropagation below keeps rc-dropdown's own
  // close-on-click from firing, so the open state is controlled explicitly).
  const [moreMenuFor, setMoreMenuFor] = useState<string | null>(null);
  const [createForm] = Form.useForm<TenantCreateForm>();
  const [freezeForm] = Form.useForm<FreezeForm>();
  const [selectedTenantKeys, setSelectedTenantKeys] = useState<Key[]>([]);
  const tableParams = useMemo(
    () => ({
      ...tableState,
      search: filters.keyword?.trim() || undefined,
      status: filters.status === 'all' ? undefined : filters.status
    }),
    [filters.keyword, filters.status, tableState]
  );
  const tenantsTableQuery = useTenantsTable(tableParams);
  const createTenant = useCreateTenant();
  const suspendTenant = useSuspendTenant();
  const tableTenants = tenantsTableQuery.data?.data ?? [];
  useEffect(() => {
    const current = tenantsTableQuery.data?.pagination?.current;
    if (!tenantsTableQuery.isPlaceholderData && current && current !== tableState.page)
      setTableState({ page: current });
  }, [tenantsTableQuery.data, tenantsTableQuery.isPlaceholderData, tableState.page]);
  const total = tenantsTableQuery.data?.pagination?.total ?? tableTenants.length;
  const selectedTenants = useMemo(
    () => tableTenants.filter((tenant) => selectedTenantKeys.includes(tenant.id)),
    [selectedTenantKeys, tableTenants]
  );
  const openCreate = () => {
    setCreateError('');
    setCreateOpen(true);
  };

  const closeCreate = () => {
    setCreateOpen(false);
    setCreateDirty(false);
    setCreateClosing(false);
  };

  const requestCloseCreate = () => {
    if (createTenant.isPending) return;
    if (createDirty) setCreateClosing(true);
    else closeCreate();
  };

  const handleCreate = async (values: TenantCreateForm) => {
    if (createTenant.isPending) return;
    try {
      const created = await createTenant.mutateAsync({ name: values.name.trim() });
      setSelectedDetailId(created.id);
      if (
        (filters.keyword &&
          !created.name.toLowerCase().includes(filters.keyword.toLowerCase()) &&
          !created.id.includes(filters.keyword)) ||
        filters.status === 'suspended'
      )
        message.info('企业已创建，但不符合当前筛选条件');
      message.success('企业已创建');
      closeCreate();
    } catch (err) {
      setCreateError((err as Error).message || '创建失败，请重试');
    }
  };

  const handleTenantQuery = (values: TenantQueryForm) => {
    const next = new URLSearchParams(searchParams);
    next.delete('page');
    if (values.keyword?.trim()) next.set('q', values.keyword.trim());
    else next.delete('q');
    if (values.status && values.status !== 'all') next.set('status', values.status);
    else next.delete('status');
    setSelectedTenantKeys([]);
    setSearchParams(next, { replace: true });
  };

  const resetTenantQuery = () => {
    const next = new URLSearchParams(searchParams);
    for (const key of ['q', 'status', 'page', 'sort', 'order']) next.delete(key);
    queryForm.setFieldsValue(DEFAULT_TENANT_FILTERS);
    setSelectedTenantKeys([]);
    setSearchParams(next, { replace: true });
  };

  const openDetail = (record: TenantDTO, trigger?: HTMLElement) => {
    detailTrigger.current = trigger ?? (document.activeElement as HTMLElement);
    setSelectedDetailId(record.id);
  };
  const setAnalysisOpen = (open: boolean) => {
    const next = new URLSearchParams(searchParams);
    if (open) next.set('view', 'analysis');
    else next.delete('view');
    setSearchParams(next);
  };
  const refreshList = () => {
    void tenantsTableQuery.refetch();
  };
  const closeFreeze = () => {
    setFreezeTenant(null);
    setFreezeDirty(false);
    setFreezeClosing(false);
  };

  const requestCloseFreeze = () => {
    if (suspendTenant.isPending) return;
    if (freezeDirty) setFreezeClosing(true);
    else closeFreeze();
  };

  const submitFreeze = async (values: FreezeForm) => {
    if (!freezeTenant || suspendTenant.isPending) return;
    try {
      await suspendTenant.mutateAsync({
        id: freezeTenant.id,
        body: {
          reason: values.reason.trim(),
          acknowledged: values.acknowledged
        }
      });
      message.success('企业已冻结');
      closeFreeze();
    } catch (err) {
      message.error((err as Error).message || '冻结失败');
    }
  };

  const exportSelectedTenants = () => {
    const rows = selectedTenants.length > 0 ? selectedTenants : tableTenants;
    exportTenantRows(rows);
  };

  const openSelectedQuota = () => {
    const tenant = selectedTenants[0];
    if (tenant) setAction({ kind: 'quota', tenant });
  };

  const openSelectedFreeze = () => {
    const tenant = selectedTenants[0];
    if (tenant && tenant.status === 'active') setFreezeTenant(tenant);
  };

  const cells = {
    instances: (record: TenantDTO) =>
      record.summary?.runningInstances ?? (
        <StatusNotice as="span" tone="warning" className="keeco-management-list-muted">
          统计暂不可用
        </StatusNotice>
      ),
    members: (record: TenantDTO) =>
      record.summary?.activeMembers ?? (
        <StatusNotice as="span" tone="warning" className="keeco-management-list-muted">
          统计暂不可用
        </StatusNotice>
      ),
    name: (record: TenantDTO) => (
      <Tooltip title={record.name} trigger={['hover', 'focus']}>
        <Button
          className="keeco-management-list-name"
          onClick={(event) => openDetail(record, event.currentTarget)}
        >
          {record.name}
        </Button>
      </Tooltip>
    ),
    status: (record: TenantDTO) => (
      <span className="keeco-management-list-status" data-status={record.status}>
        <i />
        {record.status === 'active' ? '正常' : '已冻结'}
      </span>
    ),
    usage: (record: TenantDTO) => {
      const summary = record.summary;
      return summary ? (
        <div className="keeco-management-list-cell-stack">
          <span>
            {summary.monthlyTokens === null
              ? 'Token 计量不完整'
              : formatTokens(summary.monthlyTokens, 'en')}
          </span>
          <small>
            {summary.monthlyCostCents === null
              ? '费用未完整计价'
              : formatCostByCurrency(undefined, summary.monthlyCostCents)}
          </small>
        </div>
      ) : (
        <StatusNotice as="span" tone="warning" className="keeco-management-list-muted">
          统计暂不可用
        </StatusNotice>
      );
    },

    activity: (record: TenantDTO) => {
      const latest = record.summary?.latestActivity;
      if (!latest)
        return (
          <StatusNotice
            as="span"
            tone={!canViewAudit ? 'warning' : record.summary ? 'neutral' : 'warning'}
            className="keeco-management-list-muted"
          >
            {!canViewAudit ? '无权查看' : record.summary ? '暂无审计记录' : '活动暂不可用'}
          </StatusNotice>
        );
      const activity = buildAuditActivitySummary(latest);
      return (
        <div className="keeco-management-list-cell-stack">
          <span>{activity.title}</span>
          <small className="keeco-management-list-time" title={activity.time}>
            {formatActivityDateTime(activity.timeValue)}
          </small>
        </div>
      );
    },
    action: (record: TenantDTO) => (
      <div className="keeco-management-list-actions">
        <Tooltip
          title={
            record.status === 'suspended' ? '企业已冻结，无法进入控制台' : '在新页面打开控制台'
          }
        >
          <span>
            <Button
              type="link"
              className="keeco-management-list-console"
              href={consoleLink(record.id)}
              target="_blank"
              rel="noopener noreferrer"
              disabled={record.status === 'suspended'}
            >
              控制台 <ArrowUpRight size={14} />
            </Button>
          </span>
        </Tooltip>
        {canManage && (
          <Dropdown
            trigger={['click']}
            open={moreMenuFor === record.id}
            onOpenChange={(next) => setMoreMenuFor(next ? record.id : null)}
            menu={{
              onClick: ({ domEvent }) => domEvent.stopPropagation(),
              items: [
                {
                  key: 'edit',
                  label: '修改名称',
                  onClick: () => {
                    setMoreMenuFor(null);
                    setAction({ kind: 'edit', tenant: record });
                  }
                },
                {
                  key: 'quota',
                  label: '调整配额',
                  onClick: () => {
                    setMoreMenuFor(null);
                    setAction({ kind: 'quota', tenant: record });
                  }
                },
                ...(record.status === 'active'
                  ? [
                      { type: 'divider' as const },
                      {
                        key: 'freeze',
                        label: '冻结企业',
                        danger: true,
                        onClick: () => {
                          setMoreMenuFor(null);
                          setFreezeTenant(record);
                        }
                      }
                    ]
                  : [])
              ]
            }}
          >
            <Button
              type="link"
              className="keeco-management-list-more"
              aria-label={record.name + '的更多操作'}
            >
              更多
            </Button>
          </Dropdown>
        )}
      </div>
    )
  };
  const columns: NonNullable<TableProps<TenantDTO>['columns']> = [
    {
      title: '企业名称',
      dataIndex: 'name',
      key: 'name',
      width: managementListColumnWidth(240),
      sorter: true,
      sortIcon: ManagementListSortIcon,
      sortOrder:
        tableState.sort === 'name' ? (tableState.order === 'asc' ? 'ascend' : 'descend') : null,
      render: (_, record) => cells.name(record)
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: managementListColumnWidth(80),
      sorter: true,
      sortIcon: ManagementListSortIcon,
      sortOrder:
        tableState.sort === 'status' ? (tableState.order === 'asc' ? 'ascend' : 'descend') : null,
      render: (_, record) => cells.status(record)
    },
    {
      title: '活跃成员',
      key: 'members',
      width: managementListColumnWidth(88),
      render: (_, record) => cells.members(record)
    },
    {
      title: '运行实例',
      key: 'instances',
      width: managementListColumnWidth(88),
      render: (_, record) => cells.instances(record)
    },
    {
      title: '本月用量',
      key: 'usage',
      width: managementListColumnWidth(160),
      render: (_, record) => cells.usage(record)
    },
    {
      title: '最近活动',
      key: 'activity',
      render: (_, record) => cells.activity(record)
    },
    {
      title: '操作',
      key: 'action',
      // The 1440 design reserves 140px for the actions and 112px to their right.
      width: 252,
      render: (_, record) => cells.action(record)
    }
  ];

  const createButton = canManage && (
    <Button type="primary" className="keeco-management-list-button" onClick={openCreate}>
      创建企业
    </Button>
  );

  return (
    <ProPageContainer surface="admin" className="tenant-workspace-page">
      {!analysisOpen ? (
        <ManagementList>
          {compactList && (
            <div className="tenant-compact-heading">
              <h1>企业</h1>
              {createButton}
            </div>
          )}
          <Form
            form={queryForm}
            className="keeco-management-list-toolbar tenant-list-toolbar"
            initialValues={filters}
            onFinish={handleTenantQuery}
          >
            <div className="tenant-list-search-field">
              <Form.Item name="keyword" noStyle>
                <UnifiedSearchInput
                  className="keeco-management-list-search"
                  aria-label="搜索企业名称或 ID"
                  placeholder="搜索企业名称或 ID"
                  allowClear
                />
              </Form.Item>
            </div>
            <div className="tenant-list-filters">
              <Form.Item name="status" noStyle>
                <Select
                  className="keeco-management-list-filter"
                  suffixIcon={<ChevronDown size={14} />}
                  aria-label="企业状态"
                  options={[
                    { value: 'all', label: '全部状态' },
                    { value: 'active', label: '正常' },
                    { value: 'suspended', label: '已冻结' }
                  ]}
                />
              </Form.Item>
              <Button variant="outlined" htmlType="submit" className="keeco-management-list-button">
                查询
              </Button>
              <Button
                color="primary"
                className="keeco-management-list-button"
                onClick={resetTenantQuery}
              >
                重置
              </Button>
            </div>
            <div className="tenant-list-actions">
              {canManage && (
                <Button
                  color="primary"
                  className="keeco-management-list-button"
                  onClick={() => setAnalysisOpen(true)}
                >
                  用量分析
                </Button>
              )}
              <Button
                color="primary"
                className="keeco-management-list-button"
                disabled={!tableTenants.length || tenantsTableQuery.isPlaceholderData}
                onClick={() => exportTenantRows(tableTenants)}
              >
                导出当前页
              </Button>
              <Button
                className="keeco-management-list-refresh"
                aria-label="刷新企业列表"
                title="刷新"
                loading={tenantsTableQuery.isFetching && !tenantsTableQuery.isLoading}
                icon={<RefreshCw size={18} />}
                onClick={refreshList}
              />
              {!compactList && createButton}
            </div>
          </Form>
          {tenantsTableQuery.error && (
            <Alert
              type="error"
              showIcon
              title={tableTenants.length ? '刷新失败，当前显示上次结果' : '企业列表加载失败'}
              action={<Button onClick={refreshList}>重试</Button>}
            />
          )}
          {tableTenants.some((tenant) => tenant.summary === null) && (
            <Alert
              type="warning"
              title="部分统计或活动读取失败"
              action={<Button onClick={refreshList}>重试</Button>}
            />
          )}
          {selectedTenantKeys.length > 0 && (
            <div className="keeco-management-list-selection">
              <span>已选 {selectedTenantKeys.length} 家</span>
              <Button color="primary" onClick={() => setSelectedTenantKeys([])}>
                清除
              </Button>
              <div className="keeco-management-list-toolbar-spacer" />
              <Button color="primary" onClick={exportSelectedTenants}>
                导出所选
              </Button>
              {canManage && selectedTenants.length === 1 && (
                <Button color="primary" onClick={openSelectedQuota}>
                  调整配额
                </Button>
              )}
              {canManage &&
                selectedTenants.length === 1 &&
                selectedTenants[0]?.status === 'active' && (
                  <Button danger onClick={openSelectedFreeze}>
                    冻结
                  </Button>
                )}
            </div>
          )}
          {compactList && tableTenants.length > 0 ? (
            <div className="tenant-compact-list">
              <div className="tenant-compact-controls">
                <Checkbox
                  aria-label="选择本页全部企业"
                  checked={selectedTenantKeys.length === tableTenants.length}
                  indeterminate={
                    selectedTenantKeys.length > 0 && selectedTenantKeys.length < tableTenants.length
                  }
                  disabled={tenantsTableQuery.isPlaceholderData}
                  onChange={(event) =>
                    setSelectedTenantKeys(
                      event.target.checked ? tableTenants.map((row) => row.id) : []
                    )
                  }
                >
                  全选
                </Checkbox>
                {(['name', 'status'] as const).map((sort) => (
                  <Button
                    key={sort}
                    type="text"
                    onClick={() =>
                      setTableState({
                        page: 1,
                        sort,
                        order:
                          tableState.sort === sort && tableState.order === 'asc' ? 'desc' : 'asc'
                      })
                    }
                  >
                    {sort === 'name' ? '企业名称' : '状态'}{' '}
                    {tableState.sort === sort ? (tableState.order === 'asc' ? '↑' : '↓') : '↕'}
                  </Button>
                ))}
              </div>
              <ul>
                {tableTenants.map((row) => (
                  <li key={row.id}>
                    <div className="tenant-compact-identity">
                      <Checkbox
                        aria-label={'选择' + row.name}
                        checked={selectedTenantKeys.includes(row.id)}
                        disabled={tenantsTableQuery.isPlaceholderData}
                        onChange={(event) =>
                          setSelectedTenantKeys(
                            event.target.checked
                              ? [...selectedTenantKeys, row.id]
                              : selectedTenantKeys.filter((id) => id !== row.id)
                          )
                        }
                      />
                      {cells.name(row)}
                      {cells.status(row)}
                    </div>
                    <dl>
                      <div>
                        <dt>活跃成员</dt>
                        <dd>{cells.members(row)}</dd>
                      </div>
                      <div>
                        <dt>运行实例</dt>
                        <dd>{cells.instances(row)}</dd>
                      </div>
                      <div className="tenant-compact-usage">
                        <dt>本月用量</dt>
                        <dd>{cells.usage(row)}</dd>
                      </div>
                      <div className="tenant-compact-activity">
                        <dt>最近活动</dt>
                        <dd>{cells.activity(row)}</dd>
                      </div>
                    </dl>
                    {cells.action(row)}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <Table<TenantDTO>
              rowKey="id"
              className="keeco-management-list-table"
              columns={columns}
              dataSource={tableTenants}
              loading={tenantsTableQuery.isLoading}
              pagination={false}
              tableLayout="fixed"
              scroll={{ x: 1152 }}
              rowClassName="keeco-management-list-row"
              onRow={(record) => ({
                onClick: (event) => {
                  if (
                    (event.target as HTMLElement).closest('a,button,input,label,[role="checkbox"]')
                  )
                    return;
                  openDetail(
                    record,
                    (event.currentTarget as HTMLElement).querySelector<HTMLButtonElement>(
                      '.keeco-management-list-name'
                    ) ?? undefined
                  );
                }
              })}
              rowSelection={{
                columnWidth: 44,
                selectedRowKeys: selectedTenantKeys,
                onChange: setSelectedTenantKeys,
                getCheckboxProps: (record) => ({
                  'aria-label': '选择' + record.name,
                  disabled: tenantsTableQuery.isPlaceholderData
                })
              }}
              onChange={(_, __, sorter) => {
                const selected = Array.isArray(sorter) ? sorter[0] : sorter;
                setSelectedTenantKeys([]);
                setTableState({
                  page: 1,
                  sort: selected.order ? String(selected.columnKey) : undefined,
                  order:
                    selected.order === 'ascend'
                      ? 'asc'
                      : selected.order === 'descend'
                        ? 'desc'
                        : undefined
                });
              }}
              locale={{
                emptyText: tenantsTableQuery.error ? (
                  '列表读取失败'
                ) : (
                  <div className="keeco-management-list-empty">
                    <StatusNotice as="strong" tone="neutral">
                      {filters.keyword || filters.status !== 'all'
                        ? '未找到符合条件的企业'
                        : '暂无企业'}
                    </StatusNotice>
                    {filters.keyword || filters.status !== 'all' ? (
                      <Button variant="outlined" onClick={resetTenantQuery}>
                        清除筛选
                      </Button>
                    ) : canManage ? (
                      <Button type="primary" onClick={openCreate}>
                        创建企业
                      </Button>
                    ) : null}
                  </div>
                )
              }}
            />
          )}
          <div className="keeco-management-list-pagination">
            <span>共 {total} 家企业</span>
            <div className="keeco-management-list-toolbar-spacer" />
            <Select
              aria-label="每页企业数量"
              className="keeco-management-list-page-size"
              suffixIcon={<ChevronDown size={14} />}
              value={tableState.pageSize}
              options={[10, 20, 50, 100].map((value) => ({ value, label: value + ' 条 / 页' }))}
              onChange={(pageSize) => {
                setSelectedTenantKeys([]);
                setTableState({ page: 1, pageSize });
              }}
            />
            <Button
              className="keeco-management-list-button"
              disabled={tableState.page <= 1 || tenantsTableQuery.isFetching}
              onClick={() => setTableState({ page: tableState.page - 1 })}
            >
              上一页
            </Button>
            <span className="keeco-management-list-page-current" aria-current="page">
              {tableState.page}
            </span>
            <Button
              className="keeco-management-list-button"
              disabled={
                tableState.page * tableState.pageSize >= total || tenantsTableQuery.isFetching
              }
              onClick={() => setTableState({ page: tableState.page + 1 })}
            >
              下一页
            </Button>
          </div>
        </ManagementList>
      ) : (
        <TenantUsageAnalysis onBack={() => setAnalysisOpen(false)} />
      )}

      {detailId && (
        <TenantRecordDetails
          key={detailId}
          id={detailId}
          onClose={() => {
            setSelectedDetailId(null);
            if (requestedDetail) {
              const next = new URLSearchParams(searchParams);
              next.delete('detail');
              setSearchParams(next, { replace: true });
            }
            detailTrigger.current?.focus({ preventScroll: true });
          }}
        />
      )}
      {action && (
        <TenantActionDialog
          key={action.tenant.id}
          action={action}
          onClose={() => setAction(null)}
        />
      )}

      <Modal
        title="新增企业"
        open={createOpen}
        destroyOnHidden
        overlaySize="standard"
        onCancel={requestCloseCreate}
        onOk={() => createForm.submit()}
        confirmLoading={createTenant.isPending}
        closable={!createTenant.isPending}
        cancelButtonProps={{ disabled: createTenant.isPending }}
        okText={createTenant.isPending ? '创建中…' : '创建'}
        cancelText="取消"
      >
        <Form
          form={createForm}
          layout="vertical"
          clearOnDestroy
          onFinish={handleCreate}
          onValuesChange={(_, values) => setCreateDirty(Boolean(values.name?.trim()))}
        >
          {createError && (
            <Alert type="error" showIcon title="创建失败" description={createError} />
          )}
          <Form.Item
            label="企业名称"
            name="name"
            rules={[{ required: true, whitespace: true, message: '请输入企业名称' }]}
          >
            <Input autoFocus placeholder="输入企业名称" maxLength={80} showCount />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`冻结企业${freezeTenant ? `：${freezeTenant.name}` : ''}`}
        open={Boolean(freezeTenant)}
        destroyOnHidden
        overlaySize="standard"
        okText={suspendTenant.isPending ? '冻结中…' : '确认冻结'}
        okButtonProps={{ danger: true }}
        cancelText="取消"
        confirmLoading={suspendTenant.isPending}
        onCancel={requestCloseFreeze}
        onOk={() => freezeForm.submit()}
      >
        <Form
          key={freezeTenant?.id}
          form={freezeForm}
          layout="vertical"
          clearOnDestroy
          onFinish={submitFreeze}
          onValuesChange={(_, values) =>
            setFreezeDirty(Boolean(values.reason?.trim()) || values.acknowledged === true)
          }
        >
          <FreezeImpact tenant={freezeTenant} />
          <Form.Item
            label="冻结原因"
            name="reason"
            rules={[{ required: true, message: '危险操作必须填写原因' }]}
          >
            <Input.TextArea autoFocus rows={4} placeholder="合同暂停，已通知企业管理员。" />
          </Form.Item>
          <Form.Item
            name="acknowledged"
            valuePropName="checked"
            rules={[
              {
                validator: (_, value) =>
                  value ? Promise.resolve() : Promise.reject(new Error('请确认影响范围'))
              }
            ]}
          >
            <Checkbox>我已确认受影响企业与资源，并完成必要通知。</Checkbox>
          </Form.Item>
        </Form>
      </Modal>
      {createDirty && (
        <TenantDraftGuard
          closing={createClosing}
          saving={createTenant.isPending}
          onStay={() => setCreateClosing(false)}
          onDiscard={closeCreate}
        />
      )}
      {freezeDirty && (
        <TenantDraftGuard
          closing={freezeClosing}
          saving={suspendTenant.isPending}
          onStay={() => setFreezeClosing(false)}
          onDiscard={closeFreeze}
        />
      )}
    </ProPageContainer>
  );
}

function FreezeImpact({ tenant }: { tenant: TenantDTO | null }) {
  if (!tenant) return null;
  const items = [
    {
      label: '活跃成员',
      value: tenant.summary ? String(tenant.summary.activeMembers) : '统计暂不可用'
    },
    {
      label: '运行实例',
      value: tenant.summary ? String(tenant.summary.runningInstances) : '统计暂不可用'
    },
    {
      label: '本月费用',
      value: tenant.summary
        ? tenant.summary.monthlyCostCents === null
          ? '费用未完整计价'
          : formatCostByCurrency(undefined, tenant.summary.monthlyCostCents)
        : '统计暂不可用'
    }
  ];
  return (
    <div className="tenant-freeze-impact">
      <LockKeyhole size={18} />
      <div>
        <StatusNotice as="strong" tone="warning">
          冻结后，该企业将无法访问平台服务，以下资源将受影响：
        </StatusNotice>
        <div className="tenant-freeze-impact-grid">
          {items.map((item) => (
            <span key={item.label}>
              <small>{item.label}</small>
              <b>{item.value}</b>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function exportTenantRows(rows: TenantDTO[]) {
  const header = [
    'tenantId',
    'name',
    'status',
    'activeMembers',
    'runningInstances',
    'monthlyTokens',
    'monthlyCostCents',
    'latestActivity',
    'latestActivityAt',
    'updatedAt'
  ];
  const body = rows.map((tenant) => {
    return [
      tenant.id,
      tenant.name,
      tenant.status,
      String(tenant.summary?.activeMembers ?? ''),
      String(tenant.summary?.runningInstances ?? ''),
      String(tenant.summary?.monthlyTokens ?? ''),
      String(tenant.summary?.monthlyCostCents ?? ''),
      tenant.summary?.latestActivity
        ? buildAuditActivitySummary(tenant.summary.latestActivity).title
        : '',
      tenant.summary?.latestActivity?.createdAt ?? '',
      tenant.updatedAt
    ].map(csvCell);
  });
  const csv = [header, ...body].map((row) => row.join(',')).join('\n');
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `tenant-workspaces-${new Date().toISOString().slice(0, 10)}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function csvCell(value: string) {
  const safe = /^[=+@\-\t\r]/.test(value) ? "'" + value : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
