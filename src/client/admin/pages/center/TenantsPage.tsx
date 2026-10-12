import {
  App,
  Avatar,
  Button,
  Card,
  Checkbox,
  Drawer,
  Form,
  Grid,
  Input,
  InputNumber,
  Modal,
  Progress,
  Space,
  Tag,
  Typography
} from '@keeco/components/basic';
import type { ProColumns, ProFormInstance } from '@ant-design/pro-components';
import {
  Activity,
  ArrowRight,
  Database,
  Download,
  Eye,
  LockKeyhole,
  Pencil,
  PieChart,
  Plus,
  Search,
  TrendingUp,
  Users
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type Key, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { tenantRoute } from '../../routing';
import { ProPageContainer } from '@keeco/components/advanced';
import { DataProTable } from '@keeco/components/advanced';
import { TableActionGroup, useRemoteTableState } from '../../components/DataTable';
import { ModalFormSection } from '../../components/ModalFormLayout';
import { buildAuditActivitySummary } from '../shared/auditDisplay';
import {
  type AuditEntry,
  type ObservabilityAttribution,
  type TenantDTO,
  type TenantQuota,
  type UpdateTenantQuotaRequest,
  type UsageBreakdown,
  type UsageTrendPoint
} from '@keeco/shared/api';
import { useCan } from '@keeco/shared/auth';
import { formatCostByCurrency, formatFullDateTime, formatTokens } from '@keeco/shared/domain';
import {
  useCenterAudit,
  useCenterTenantQuota,
  useCreateTenant,
  useObservabilitySummary,
  usePlatformUsage,
  useSuspendTenant,
  useTenants,
  useTenantsTable,
  useUpdateCenterTenantQuota,
  useUpdateTenant
} from '@keeco/shared/hooks';
import {
  CopyableText,
  QueryState,
  StatusTag,
  useResponsiveDrawerWidth,
  useResponsiveModalWidth
} from '@keeco/components/basic';
import {
  UsageInsightBoard,
  type UsageCallVolumePeriod,
  type UsageInsightMetric,
  type UsageInsightSummary
} from '@keeco/components/advanced';
import {
  PLATFORM_TENANT_ANALYSIS_SECTIONS,
  normalizeUsageInsightTrend,
  usageBreakdownToInsightSummary,
  usageTotalsToInsightSummary,
  useUsageInsightControls
} from '../shared/UsageInsightHelpers';

const { Text } = Typography;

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

interface TenantEditForm {
  name: string;
}

interface TenantQuotaForm {
  maxUsers: number;
  maxInstances: number;
  maxRunningInstances: number;
  billingCycleDay: number;
  monthlyTokenLimit: number;
  monthlyCostLimitCents: number;
  reason: string;
  acknowledged: boolean;
}

interface FreezeForm {
  reason: string;
  acknowledged: boolean;
}

interface TenantGovernanceView {
  usage?: UsageBreakdown;
  attribution?: ObservabilityAttribution;
  audit: AuditEntry[];
  health: 'healthy' | 'warning' | 'critical' | 'suspended' | 'unknown';
  healthLabel: string;
  riskScore?: number;
}

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export default function TenantsPage() {
  const screens = Grid.useBreakpoint();
  const compactModalWidth = useResponsiveModalWidth('42vw');
  const quotaModalWidth = useResponsiveModalWidth('68vw');
  const { message } = App.useApp();
  const navigate = useNavigate();
  const canViewAudit = useCan('platform.audit.view');
  const queryFormRef = useRef<ProFormInstance<TenantQueryForm> | undefined>(undefined);
  const [tableState, setTableState] = useRemoteTableState({ defaultPageSize: 10 });
  const [filters, setFilters] = useState<TenantQueryForm>(DEFAULT_TENANT_FILTERS);
  const [createOpen, setCreateOpen] = useState(false);
  const [detailTenant, setDetailTenant] = useState<TenantDTO | null>(null);
  const [editTenant, setEditTenant] = useState<TenantDTO | null>(null);
  const [quotaTenant, setQuotaTenant] = useState<TenantDTO | null>(null);
  const [freezeTenant, setFreezeTenant] = useState<TenantDTO | null>(null);
  const [createForm] = Form.useForm<TenantCreateForm>();
  const [editForm] = Form.useForm<TenantEditForm>();
  const [quotaForm] = Form.useForm<TenantQuotaForm>();
  const [freezeForm] = Form.useForm<FreezeForm>();
  const watchedQuotaValues = Form.useWatch([], quotaForm) as Partial<TenantQuotaForm> | undefined;
  const [selectedTenantKeys, setSelectedTenantKeys] = useState<Key[]>([]);
  const tenantUsageInsight = useUsageInsightControls(
    'tokens',
    PLATFORM_TENANT_ANALYSIS_SECTIONS,
    'month'
  );

  const month = currentMonth();
  const tenantsQuery = useTenants();
  const tableParams = useMemo(
    () => ({
      ...tableState,
      search: filters.keyword?.trim() || undefined,
      status: filters.status === 'all' ? undefined : filters.status
    }),
    [filters.keyword, filters.status, tableState]
  );
  const tenantsTableQuery = useTenantsTable(tableParams);
  const usageQuery = usePlatformUsage({ month, sections: 'totals,by_tenant,by_model' });
  const usageInsightQuery = usePlatformUsage(tenantUsageInsight.queryParams, {
    retry: false,
    staleTime: 60_000
  });
  const observabilityQuery = useObservabilitySummary('platform');
  const auditQuery = useCenterAudit({ enabled: canViewAudit });
  const createTenant = useCreateTenant();
  const updateTenant = useUpdateTenant();
  const suspendTenant = useSuspendTenant();
  const quotaQuery = useCenterTenantQuota(quotaTenant?.id, { enabled: Boolean(quotaTenant) });
  const updateQuota = useUpdateCenterTenantQuota();

  const tenants = tenantsQuery.data ?? [];
  const tableTenants = tenantsTableQuery.error ? [] : (tenantsTableQuery.data?.data ?? []);
  const total = tenantsTableQuery.data?.pagination?.total ?? tableTenants.length;
  const usageByTenant = usageQuery.data?.byTenant ?? [];
  const usageInsightByTenant = usageInsightQuery.data?.byTenant ?? [];
  const usageInsightByModel = usageInsightQuery.data?.byModel ?? [];
  const topTenants = observabilityQuery.data?.topTenants ?? [];
  const auditEntries = canViewAudit ? (auditQuery.data ?? []) : [];
  const governanceByTenant = useMemo(
    () => buildGovernanceMap(usageByTenant, topTenants, auditEntries),
    [auditEntries, topTenants, usageByTenant]
  );
  const selectedTenants = useMemo(
    () => tableTenants.filter((tenant) => selectedTenantKeys.includes(tenant.id)),
    [selectedTenantKeys, tableTenants]
  );
  const tenantUsageTrend = useMemo(
    () =>
      normalizeUsageInsightTrend(
        usageInsightQuery.data?.trend,
        tenantUsageInsight.period,
        tenantUsageInsight.anchorDate
      ),
    [tenantUsageInsight.anchorDate, tenantUsageInsight.period, usageInsightQuery.data?.trend]
  );
  const tenantUsageInsightSummary = useMemo(
    () =>
      usageTotalsToInsightSummary(
        usageInsightQuery.data?.totals,
        usageInsightQuery.data ? tenantUsageTrend : undefined
      ),
    [tenantUsageTrend, usageInsightQuery.data]
  );

  useEffect(() => {
    if (!quotaTenant || !quotaQuery.data) return;
    quotaForm.setFieldsValue(quotaToForm(quotaQuery.data));
  }, [quotaForm, quotaQuery.data, quotaTenant]);

  const openCreate = () => {
    createForm.resetFields();
    setCreateOpen(true);
  };

  const handleCreate = async () => {
    const values = await createForm.validateFields();
    try {
      await createTenant.mutateAsync({ name: values.name.trim() });
      message.success('租户已创建');
      setCreateOpen(false);
      createForm.resetFields();
    } catch (err) {
      message.error((err as Error).message || '创建失败');
    }
  };

  const handleTenantQuery = (values: TenantQueryForm) => {
    setTableState({ page: 1 });
    setFilters({
      keyword: values.keyword?.trim() ?? '',
      status: values.status ?? 'all'
    });
  };

  const resetTenantQuery = () => {
    queryFormRef.current?.setFieldsValue(DEFAULT_TENANT_FILTERS);
    setTableState({ page: 1, search: undefined, sort: undefined, order: undefined });
    setFilters(DEFAULT_TENANT_FILTERS);
  };

  const openFreeze = (record: TenantDTO) => {
    freezeForm.resetFields();
    setFreezeTenant(record);
  };

  const openEdit = (record: TenantDTO) => {
    editForm.setFieldsValue({ name: record.name });
    setEditTenant(record);
  };

  const openQuota = (record: TenantDTO) => {
    quotaForm.resetFields();
    setQuotaTenant(record);
  };

  const submitEdit = async () => {
    if (!editTenant) return;
    const values = await editForm.validateFields();
    try {
      await updateTenant.mutateAsync({
        id: editTenant.id,
        body: { name: values.name.trim() }
      });
      message.success('租户名称已更新');
      setEditTenant(null);
    } catch (err) {
      message.error((err as Error).message || '更新失败');
    }
  };

  const submitQuota = async () => {
    if (!quotaTenant) return;
    const values = await quotaForm.validateFields();
    const body: UpdateTenantQuotaRequest = {
      maxUsers: values.maxUsers,
      maxInstances: values.maxInstances,
      maxRunningInstances: values.maxRunningInstances,
      billingCycleDay: values.billingCycleDay,
      monthlyTokenLimit: values.monthlyTokenLimit,
      monthlyCostLimitCents: values.monthlyCostLimitCents,
      reason: values.reason.trim(),
      acknowledged: values.acknowledged
    };
    try {
      await updateQuota.mutateAsync({ id: quotaTenant.id, body });
      message.success('租户配额已更新');
      setQuotaTenant(null);
    } catch (err) {
      message.error((err as Error).message || '配额更新失败');
    }
  };

  const submitFreeze = async () => {
    if (!freezeTenant) return;
    const values = await freezeForm.validateFields();
    try {
      await suspendTenant.mutateAsync({
        id: freezeTenant.id,
        body: {
          reason: values.reason.trim(),
          acknowledged: values.acknowledged
        }
      });
      message.success('租户已冻结');
      setFreezeTenant(null);
    } catch (err) {
      message.error((err as Error).message || '冻结失败');
    }
  };

  const exportSelectedTenants = () => {
    const rows = selectedTenants.length > 0 ? selectedTenants : tableTenants;
    exportTenantRows(rows, governanceByTenant);
  };

  const openSelectedQuota = () => {
    const tenant = selectedTenants[0];
    if (tenant) openQuota(tenant);
  };

  const openSelectedFreeze = () => {
    const tenant = selectedTenants[0];
    if (tenant && tenant.status === 'active') openFreeze(tenant);
  };

  const columns: ProColumns<TenantDTO>[] = [
    {
      title: '关键词',
      dataIndex: 'keyword',
      key: 'keyword',
      hideInTable: true,
      order: 2,
      fieldProps: {
        allowClear: true,
        prefix: <Search size={14} aria-hidden />,
        placeholder: '租户名 / ID'
      }
    },
    {
      title: '租户',
      dataIndex: 'name',
      key: 'name',
      search: false,
      sorter: true,
      render: (_dom, record) => {
        const governance = governanceFor(record, governanceByTenant);
        return (
          <Space className="admin-table-identity-cell" align="center">
            <Avatar className={`tenant-workspace-avatar tenant-health-${governance.health}`}>
              {record.name.slice(0, 1)}
            </Avatar>
            <span className="tenant-workspace-name">
              <Text strong>{record.name}</Text>
              <Text type="secondary" ellipsis>
                {record.id}
              </Text>
            </span>
          </Space>
        );
      }
    },
    {
      title: '状态 / 健康',
      dataIndex: 'status',
      key: 'status',
      valueType: 'select',
      order: 1,
      sorter: true,
      fieldProps: {
        options: [
          { label: '全部状态', value: 'all' },
          { label: '启用', value: 'active' },
          { label: '冻结', value: 'suspended' }
        ],
        allowClear: false
      },
      render: (_dom, record) => {
        const governance = governanceFor(record, governanceByTenant);
        return (
          <Space orientation="vertical" size={2}>
            <StatusTag value={record.status} />
            {governance.health !== 'unknown' && (
              <Tag color={healthColor(governance.health)}>{governance.healthLabel}</Tag>
            )}
          </Space>
        );
      }
    },
    {
      title: '成员 / Agent',
      key: 'resource',
      search: false,
      render: (_dom, record) => {
        const governance = governanceFor(record, governanceByTenant);
        return (
          <div className="tenant-workspace-resource">
            <span>
              <Users size={14} />
              成员 {governance.attribution?.activeUsers ?? '未归因'}
            </span>
            <span>
              <Activity size={14} />
              Agent {governance.attribution?.runningInstances ?? 0}
            </span>
          </div>
        );
      }
    },
    {
      title: 'Token / 费用',
      key: 'usage',
      search: false,
      render: (_dom, record) => {
        const usage = governanceFor(record, governanceByTenant).usage;
        return usage ? (
          <Space orientation="vertical" size={2}>
            <Text strong>{formatTokens(usage.totalTokens)}</Text>
            <Text type="secondary">
              {formatCostByCurrency(usage.costByCurrency, usage.costCents)}
            </Text>
          </Space>
        ) : (
          <Text type="secondary">暂无用量归因</Text>
        );
      }
    },
    {
      title: '风险评分',
      key: 'risk',
      search: false,
      render: (_dom, record) => {
        const governance = governanceFor(record, governanceByTenant);
        if (governance.riskScore === undefined) {
          return <Text type="secondary">暂无风险数据</Text>;
        }
        return (
          <div className="tenant-risk-score">
            <Progress
              percent={Math.round(governance.riskScore)}
              size="small"
              strokeColor={riskColor(governance.riskScore)}
            />
            <span>{Math.round(governance.riskScore)}</span>
          </div>
        );
      }
    },
    {
      title: '最近活动',
      key: 'activity',
      search: false,
      render: (_dom, record) => {
        const latest = governanceFor(record, governanceByTenant).audit[0];
        if (!latest) return <Text type="secondary">暂无审计记录</Text>;
        const activity = buildAuditActivitySummary(latest);
        return (
          <Space orientation="vertical" size={2}>
            <Text title={`原始动作：${activity.action}`}>{activity.title}</Text>
            <Text type="secondary">{activity.time}</Text>
          </Space>
        );
      }
    },
    {
      title: '操作',
      key: 'action',
      search: false,
      fixed: 'right',
      render: (_dom, record) => (
        <TableActionGroup
          maxVisible={2}
          actions={[
            {
              key: 'detail',
              label: '详情',
              type: 'text',
              icon: <Eye size={13} />,
              onClick: () => setDetailTenant(record)
            },
            {
              key: 'enter',
              label: '进入',
              type: 'link',
              icon: <ArrowRight size={14} />,
              onClick: () => navigate(tenantRoute(record.id))
            },
            {
              key: 'edit',
              label: '编辑',
              icon: <Pencil size={13} />,
              onClick: () => openEdit(record)
            },
            {
              key: 'quota',
              label: '配额',
              icon: <Database size={13} />,
              onClick: () => openQuota(record)
            },
            ...(record.status === 'active'
              ? [
                  {
                    key: 'freeze',
                    label: '冻结',
                    icon: <LockKeyhole size={13} />,
                    danger: true,
                    onClick: () => openFreeze(record)
                  }
                ]
              : [])
          ]}
        />
      )
    }
  ];

  return (
    <ProPageContainer surface="admin" className="tenant-workspace-page">
      <DataProTable<TenantDTO, TenantQueryForm>
        rowKey="id"
        className="tenant-workspace-table"
        columns={columns}
        dataSource={tableTenants}
        loading={tenantsTableQuery.isLoading}
        listTitle="租户清单"
        total={total}
        totalUnit="个"
        columnsStateKey="center-tenants-protable-v1"
        loadError={
          tenantsTableQuery.error
            ? {
                message: '租户列表加载失败',
                onRetry: () => {
                  void tenantsTableQuery.refetch();
                }
              }
            : null
        }
        formRef={queryFormRef}
        form={{ initialValues: DEFAULT_TENANT_FILTERS }}
        onSubmit={handleTenantQuery}
        onReset={resetTenantQuery}
        options={{
          reload: () => {
            void tenantsTableQuery.refetch();
          }
        }}
        toolBarRender={() => [
          <Button
            key="create"
            type="primary"
            aria-label="新建租户"
            icon={<Plus size={14} aria-hidden />}
            onClick={openCreate}
          >
            {screens.sm ? '新建租户' : null}
          </Button>
        ]}
        rowSelection={{
          selectedRowKeys: selectedTenantKeys,
          onChange: setSelectedTenantKeys
        }}
        tableAlertOptionRender={() => (
          <Space wrap>
            <Button icon={<Download size={14} />} onClick={exportSelectedTenants}>
              批量导出
            </Button>
            <Button disabled={selectedTenants.length !== 1} onClick={openSelectedQuota}>
              调整配额
            </Button>
            <Button
              danger
              disabled={selectedTenants.length !== 1 || selectedTenants[0]?.status !== 'active'}
              onClick={openSelectedFreeze}
            >
              冻结
            </Button>
          </Space>
        )}
        pagination={{
          current: tenantsTableQuery.data?.pagination?.current ?? tableState.page,
          pageSize: tenantsTableQuery.data?.pagination?.pageSize ?? tableState.pageSize,
          total
        }}
        onChange={(pagination, _tableFilters, sorter) => {
          const activeSorter = Array.isArray(sorter) ? sorter.find((item) => item.order) : sorter;
          const field = activeSorter?.field;
          const sort =
            typeof activeSorter?.columnKey === 'string'
              ? activeSorter.columnKey
              : typeof field === 'string'
                ? field
                : undefined;
          const order =
            activeSorter?.order === 'ascend'
              ? 'asc'
              : activeSorter?.order === 'descend'
                ? 'desc'
                : undefined;
          setTableState({
            page: pagination.current ?? tableState.page,
            pageSize: pagination.pageSize ?? tableState.pageSize,
            sort,
            order
          });
        }}
        locale={{
          emptyText: '暂无租户'
        }}
      />

      <TenantAnalysisSection
        tenants={tenants}
        usageByTenant={usageInsightByTenant}
        usageByModel={usageInsightByModel}
        usageInsightSummary={tenantUsageInsightSummary}
        usageInsightTrend={tenantUsageTrend}
        usageInsightMetric={tenantUsageInsight.activeMetric}
        usageInsightPeriod={tenantUsageInsight.period}
        usageInsightAnchorDate={tenantUsageInsight.anchorDate}
        onUsageInsightMetricChange={tenantUsageInsight.setActiveMetric}
        onUsageInsightPeriodChange={tenantUsageInsight.setPeriod}
        onUsageInsightAnchorDateChange={tenantUsageInsight.setAnchorDate}
        usageTrendLoading={usageInsightQuery.isLoading && !usageInsightQuery.data}
        usageTrendError={usageInsightQuery.error ?? null}
        usageBreakdownLoading={usageInsightQuery.isLoading && !usageInsightQuery.data}
        usageBreakdownError={usageInsightQuery.error ?? null}
        onUsageTrendRetry={() => void usageInsightQuery.refetch()}
        onUsageBreakdownRetry={() => void usageInsightQuery.refetch()}
        auditEntries={auditEntries}
      />

      <TenantGovernanceDrawer
        tenant={detailTenant}
        governance={detailTenant ? governanceFor(detailTenant, governanceByTenant) : undefined}
        onClose={() => setDetailTenant(null)}
        onEnter={(tenantId) => navigate(tenantRoute(tenantId))}
        onEdit={(tenant) => openEdit(tenant)}
        onQuota={(tenant) => openQuota(tenant)}
      />

      <Modal
        title="新增租户"
        open={createOpen}
        width={compactModalWidth}
        onCancel={() => setCreateOpen(false)}
        onOk={handleCreate}
        confirmLoading={createTenant.isPending}
        okText="创建租户"
        cancelText="取消"
      >
        <Form form={createForm} layout="vertical">
          <Form.Item
            label="租户名称"
            name="name"
            rules={[{ required: true, whitespace: true, message: '请输入租户名称' }]}
          >
            <Input placeholder="例如：星云科技有限公司" maxLength={80} showCount />
          </Form.Item>
          <Text type="secondary">
            创建后使用“调整配额”设置资源上限，其他能力在租户管理台中配置。
          </Text>
        </Form>
      </Modal>

      <Modal
        title="编辑租户名称"
        open={Boolean(editTenant)}
        width={compactModalWidth}
        onCancel={() => setEditTenant(null)}
        onOk={submitEdit}
        confirmLoading={updateTenant.isPending}
        okText="保存"
        cancelText="取消"
      >
        <Form form={editForm} layout="vertical">
          <Form.Item
            label="租户名称"
            name="name"
            rules={[{ required: true, whitespace: true, message: '请输入租户名称' }]}
          >
            <Input maxLength={80} showCount />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`调整配额${quotaTenant ? `：${quotaTenant.name}` : ''}`}
        open={Boolean(quotaTenant)}
        width={quotaModalWidth}
        className="admin-form-modal"
        onCancel={() => setQuotaTenant(null)}
        onOk={submitQuota}
        confirmLoading={quotaQuery.isLoading || updateQuota.isPending}
        okText="保存配额"
        cancelText="取消"
      >
        <QueryState
          isLoading={quotaQuery.isLoading}
          error={quotaQuery.error}
          data={quotaQuery.data}
          isEmpty={(data) => !data}
          onRetry={() => quotaQuery.refetch()}
          emptyDescription="暂无租户配额"
        >
          {() => (
            <Form form={quotaForm} layout="vertical">
              <QuotaDeltaPreview current={quotaQuery.data} next={watchedQuotaValues} />
              <ModalFormSection title="容量边界">
                <div className="tenant-quota-form-grid">
                  <Form.Item
                    label="成员上限"
                    name="maxUsers"
                    rules={[{ required: true, message: '请输入成员上限' }]}
                  >
                    <InputNumber min={0} precision={0} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item
                    label="实例上限"
                    name="maxInstances"
                    rules={[{ required: true, message: '请输入实例上限' }]}
                  >
                    <InputNumber min={0} precision={0} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item
                    label="运行实例上限"
                    name="maxRunningInstances"
                    rules={[{ required: true, message: '请输入运行实例上限' }]}
                  >
                    <InputNumber min={0} precision={0} style={{ width: '100%' }} />
                  </Form.Item>
                </div>
              </ModalFormSection>
              <ModalFormSection title="结算周期与预算">
                <div className="tenant-quota-form-grid">
                  <Form.Item
                    label="每月结算日"
                    name="billingCycleDay"
                    extra="这是周期起始日；例如 6 日对应 08-06 至 09-05。短月不存在该日期时以月末为边界。"
                    rules={[
                      { required: true, message: '请输入每月结算日' },
                      { type: 'number', min: 1, max: 31, message: '结算日需为 1–31' }
                    ]}
                  >
                    <InputNumber
                      min={1}
                      max={31}
                      precision={0}
                      suffix="日"
                      style={{ width: '100%' }}
                    />
                  </Form.Item>
                  <Form.Item
                    label="Token 上限"
                    name="monthlyTokenLimit"
                    rules={[{ required: true, message: '请输入 Token 上限' }]}
                  >
                    <InputNumber min={0} precision={0} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item
                    label="费用上限（分）"
                    name="monthlyCostLimitCents"
                    rules={[{ required: true, message: '请输入费用上限' }]}
                  >
                    <InputNumber min={0} precision={0} style={{ width: '100%' }} />
                  </Form.Item>
                </div>
              </ModalFormSection>
              <ModalFormSection title="审计确认">
                <Form.Item
                  label="调整原因"
                  name="reason"
                  rules={[{ required: true, message: '请输入调整原因' }]}
                >
                  <Input.TextArea rows={3} placeholder="说明业务申请、审批依据和影响范围" />
                </Form.Item>
                <Form.Item
                  name="acknowledged"
                  valuePropName="checked"
                  rules={[
                    {
                      validator: (_, value) =>
                        value
                          ? Promise.resolve()
                          : Promise.reject(new Error('请确认配额调整影响范围'))
                    }
                  ]}
                >
                  <Checkbox>我已确认配额调整会影响租户成员、实例创建和模型调用预算。</Checkbox>
                </Form.Item>
              </ModalFormSection>
            </Form>
          )}
        </QueryState>
      </Modal>

      <Modal
        title={`冻结租户${freezeTenant ? `：${freezeTenant.name}` : ''}`}
        open={Boolean(freezeTenant)}
        okText="确认冻结"
        okButtonProps={{ danger: true }}
        cancelText="取消"
        confirmLoading={suspendTenant.isPending}
        onCancel={() => setFreezeTenant(null)}
        onOk={submitFreeze}
      >
        <Form form={freezeForm} layout="vertical">
          <FreezeImpact
            tenant={freezeTenant}
            governance={freezeTenant ? governanceFor(freezeTenant, governanceByTenant) : undefined}
          />
          <Form.Item
            label="冻结原因"
            name="reason"
            rules={[{ required: true, message: '危险操作必须填写原因' }]}
          >
            <Input.TextArea rows={4} placeholder="说明冻结原因、审批依据和通知范围" />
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
            <Checkbox>我已确认冻结影响范围，并会在审计中复核该操作。</Checkbox>
          </Form.Item>
        </Form>
      </Modal>
    </ProPageContainer>
  );
}

function QuotaDeltaPreview({
  current,
  next
}: {
  current?: TenantQuota;
  next?: Partial<TenantQuotaForm>;
}) {
  if (!current) return null;
  const rows = [
    {
      key: 'billingCycleDay',
      label: '每月结算日',
      current: current.billingCycleDay,
      next: next?.billingCycleDay,
      format: (value: number) => `每月 ${value} 日`
    },
    {
      key: 'monthlyTokenLimit',
      label: '月度 Token',
      current: current.monthlyTokenLimit,
      next: next?.monthlyTokenLimit,
      format: (value: number) => `${value.toLocaleString('zh-CN')} Token`
    },
    {
      key: 'monthlyCostLimitCents',
      label: '月度费用',
      current: current.monthlyCostLimitCents,
      next: next?.monthlyCostLimitCents,
      format: (value: number) => formatCostByCurrency(undefined, value)
    },
    {
      key: 'maxInstances',
      label: '实例上限',
      current: current.maxInstances,
      next: next?.maxInstances,
      format: (value: number) => `${value.toLocaleString('zh-CN')} 个`
    },
    {
      key: 'maxRunningInstances',
      label: '并发实例',
      current: current.maxRunningInstances,
      next: next?.maxRunningInstances,
      format: (value: number) => `${value.toLocaleString('zh-CN')} 个`
    }
  ];

  return (
    <div className="tenant-quota-delta">
      <div className="tenant-quota-delta-header">
        <span>配置项</span>
        <span>当前配额</span>
        <span>新配额</span>
        <span>变更幅度</span>
      </div>
      {rows.map((row) => {
        const nextValue = typeof row.next === 'number' ? row.next : row.current;
        return (
          <div key={row.key} className="tenant-quota-delta-row">
            <span>{row.label}</span>
            <span>{row.format(row.current)}</span>
            <span>{row.format(nextValue)}</span>
            <Tag
              color={
                nextValue === row.current ? 'default' : nextValue > row.current ? 'green' : 'orange'
              }
            >
              {row.key === 'billingCycleDay'
                ? nextValue === row.current
                  ? '未变更'
                  : '已调整'
                : quotaChangeLabel(row.current, nextValue)}
            </Tag>
          </div>
        );
      })}
    </div>
  );
}

function FreezeImpact({
  governance,
  tenant
}: {
  governance?: TenantGovernanceView;
  tenant: TenantDTO | null;
}) {
  if (!tenant) return null;
  const items = [
    {
      label: '成员',
      value:
        governance?.attribution?.activeUsers !== undefined
          ? `${governance.attribution.activeUsers} 人`
          : '未归因'
    },
    {
      label: '运行中 Agent',
      value: `${governance?.attribution?.runningInstances ?? 0} 个`
    },
    {
      label: '本月费用',
      value: governance?.usage
        ? formatCostByCurrency(governance.usage.costByCurrency, governance.usage.costCents)
        : '暂无归因'
    }
  ];
  return (
    <div className="tenant-freeze-impact">
      <LockKeyhole size={18} />
      <div>
        <strong>冻结后，该租户将无法访问平台服务，以下资源将受影响：</strong>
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

function TenantAnalysisSection({
  tenants,
  usageByTenant,
  usageByModel,
  usageInsightSummary,
  usageInsightTrend,
  usageInsightMetric,
  usageInsightPeriod,
  usageInsightAnchorDate,
  onUsageInsightMetricChange,
  onUsageInsightPeriodChange,
  onUsageInsightAnchorDateChange,
  usageTrendLoading,
  usageTrendError,
  usageBreakdownLoading,
  usageBreakdownError,
  onUsageTrendRetry,
  onUsageBreakdownRetry,
  auditEntries
}: {
  tenants: TenantDTO[];
  usageByTenant: UsageBreakdown[];
  usageByModel: UsageBreakdown[];
  usageInsightSummary: UsageInsightSummary;
  usageInsightTrend: UsageTrendPoint[];
  usageInsightMetric: UsageInsightMetric;
  usageInsightPeriod: UsageCallVolumePeriod;
  usageInsightAnchorDate: Date;
  onUsageInsightMetricChange: (metric: UsageInsightMetric) => void;
  onUsageInsightPeriodChange: (period: UsageCallVolumePeriod) => void;
  onUsageInsightAnchorDateChange: (date: Date) => void;
  usageTrendLoading: boolean;
  usageTrendError: Error | null;
  usageBreakdownLoading: boolean;
  usageBreakdownError: Error | null;
  onUsageTrendRetry: () => void;
  onUsageBreakdownRetry: () => void;
  auditEntries: AuditEntry[];
}) {
  const statusDistribution = useMemo(() => {
    const active = tenants.filter((tenant) => tenant.status === 'active').length;
    const suspended = tenants.filter((tenant) => tenant.status === 'suspended').length;
    return [
      { label: '启用', count: active },
      { label: '冻结', count: suspended }
    ];
  }, [tenants]);

  const recentTenantActivity = useMemo(
    () =>
      auditEntries.filter((entry) => entry.tenantId || entry.resourceType === 'tenant').slice(0, 6),
    [auditEntries]
  );

  return (
    <Card className="panel admin-ui-card tenant-analysis-card" title="租户分析与活动">
      <UsageInsightBoard
        className="tenant-analysis-usage-board"
        subject={{
          scope: 'platform',
          type: 'tenant',
          name: '租户',
          detail: '平台租户维度'
        }}
        summary={usageInsightSummary}
        trend={usageInsightTrend}
        activeMetric={usageInsightMetric}
        onMetricChange={onUsageInsightMetricChange}
        period={usageInsightPeriod}
        anchorDate={usageInsightAnchorDate}
        onPeriodChange={onUsageInsightPeriodChange}
        onAnchorDateChange={onUsageInsightAnchorDateChange}
        isLoading={usageTrendLoading}
        error={usageTrendError}
        onRetry={onUsageTrendRetry}
        chartType="bar"
        breakdown={usageByTenant}
        breakdownTitle="租户用量分布"
        breakdownLoading={usageBreakdownLoading}
        breakdownError={usageBreakdownError}
        breakdownEmptyDescription="暂无租户用量分布"
        onBreakdownRetry={onUsageBreakdownRetry}
        modelBreakdown={usageByModel}
        modelBreakdownTitle="模型调用量"
        modelBreakdownLoading={usageBreakdownLoading}
        modelBreakdownError={usageBreakdownError}
        onModelBreakdownRetry={onUsageBreakdownRetry}
      />
      <div className="tenant-analysis-grid">
        <div className="tenant-analysis-chart">
          <h4>
            <PieChart size={16} /> 租户状态分布
          </h4>
          <div className="tenant-distribution-bars">
            {statusDistribution.map((item, i) => (
              <div key={i} className="tenant-distribution-row">
                <span className="tenant-distribution-label">{item.label}</span>
                <div className="tenant-bar-container">
                  <div
                    className="tenant-bar-fill"
                    style={{
                      width: `${Math.min(100, (item.count / Math.max(1, tenants.length)) * 100)}%`
                    }}
                  />
                </div>
                <span className="tenant-bar-count">{item.count}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="tenant-analysis-chart">
          <h4>
            <TrendingUp size={16} /> 近期租户活动
          </h4>
          <div className="tenant-activity-list">
            {recentTenantActivity.length === 0 ? (
              <div className="tenant-activity-item">
                <Text type="secondary" style={{ fontSize: 11 }}>
                  --
                </Text>
                <span>暂无近期活动</span>
              </div>
            ) : (
              recentTenantActivity.map((entry) => {
                const activity = buildAuditActivitySummary(entry);
                return (
                  <div key={entry.id} className="tenant-activity-item">
                    <Text type="secondary" style={{ fontSize: 11 }}>
                      {activity.time}
                    </Text>
                    <span title={`原始动作：${activity.action}`}>
                      <CopyableText value={entry.actorEmail || entry.actorId} fallback="系统" /> ·{' '}
                      {activity.title}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

function TenantGovernanceDrawer({
  tenant,
  governance,
  onClose,
  onEnter,
  onEdit,
  onQuota
}: {
  tenant: TenantDTO | null;
  governance: TenantGovernanceView | undefined;
  onClose: () => void;
  onEnter: (tenantId: string) => void;
  onEdit: (tenant: TenantDTO) => void;
  onQuota: (tenant: TenantDTO) => void;
}) {
  const drawerWidth = useResponsiveDrawerWidth('44vw');
  return (
    <Drawer size={drawerWidth} title="租户详情" open={Boolean(tenant)} onClose={onClose}>
      {tenant && governance ? (
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          <section className="tenant-drawer-identity">
            <Avatar className={`tenant-workspace-avatar tenant-health-${governance.health}`}>
              {tenant.name.slice(0, 1)}
            </Avatar>
            <div>
              <strong>{tenant.name}</strong>
              <CopyableText value={tenant.id} type="secondary" />
            </div>
            <StatusTag value={tenant.status} />
          </section>

          <section className="tenant-drawer-facts">
            <Fact label="创建时间" value={formatFullDateTime(tenant.createdAt)} />
            <Fact label="更新时间" value={formatFullDateTime(tenant.updatedAt)} />
            <Fact label="健康状态" value={governance.healthLabel} />
            <Fact
              label="风险评分"
              value={
                governance.riskScore === undefined
                  ? '暂无风险数据'
                  : `${Math.round(governance.riskScore)}`
              }
            />
          </section>

          <Card className="panel admin-ui-card" title="资源与用量">
            <UsageInsightBoard
              className="tenant-drawer-usage-insight"
              trendMode="hidden"
              metricLayout="stacked"
              subject={{
                scope: 'tenant',
                type: 'tenant',
                id: tenant.id,
                name: tenant.name,
                detail: '租户本月'
              }}
              summary={usageBreakdownToInsightSummary(governance.usage)}
            />
            <div className="tenant-drawer-resource-grid">
              <Fact
                label="活跃成员"
                value={String(governance.attribution?.activeUsers ?? '未归因')}
              />
              <Fact
                label="运行实例"
                value={String(governance.attribution?.runningInstances ?? 0)}
              />
              <Fact label="排队实例" value={String(governance.attribution?.queuedInstances ?? 0)} />
            </div>
          </Card>

          <Card className="panel admin-ui-card" title="最近活动">
            <div className="tenant-drawer-audit-list">
              {governance.audit.length === 0 ? (
                <Text type="secondary">暂无审计记录。</Text>
              ) : (
                governance.audit.slice(0, 6).map((entry) => {
                  const activity = buildAuditActivitySummary(entry);
                  return (
                    <span key={entry.id} title={`原始动作：${activity.action}`}>
                      <Text strong>{activity.title}</Text>
                      <Text type="secondary">
                        <CopyableText value={entry.actorEmail || entry.actorId} fallback="系统" /> ·{' '}
                        {activity.time}
                      </Text>
                    </span>
                  );
                })
              )}
            </div>
          </Card>

          <Space wrap>
            <Button
              type="primary"
              icon={<ArrowRight size={15} />}
              onClick={() => onEnter(tenant.id)}
            >
              进入租户场景
            </Button>
            <Button onClick={() => onEdit(tenant)}>编辑信息</Button>
            <Button onClick={() => onQuota(tenant)}>调整配额</Button>
          </Space>
        </Space>
      ) : null}
    </Drawer>
  );
}

function quotaToForm(quota: TenantQuota): TenantQuotaForm {
  return {
    maxUsers: quota.maxUsers,
    maxInstances: quota.maxInstances,
    maxRunningInstances: quota.maxRunningInstances,
    billingCycleDay: quota.billingCycleDay,
    monthlyTokenLimit: quota.monthlyTokenLimit,
    monthlyCostLimitCents: quota.monthlyCostLimitCents,
    reason: '',
    acknowledged: false
  };
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <span>
      <small>{label}</small>
      <strong>{value}</strong>
    </span>
  );
}

function buildGovernanceMap(
  usageItems: UsageBreakdown[],
  attributionItems: ObservabilityAttribution[],
  auditEntries: AuditEntry[]
) {
  const map = new Map<string, TenantGovernanceView>();
  const touch = (id: string) => {
    const current = map.get(id);
    if (current) return current;
    const next: TenantGovernanceView = {
      audit: [],
      health: 'unknown',
      healthLabel: '暂无风险数据'
    };
    map.set(id, next);
    return next;
  };

  for (const usage of usageItems) {
    touch(usage.id).usage = usage;
  }
  for (const attribution of attributionItems) {
    const view = touch(attribution.id);
    view.attribution = attribution;
    view.riskScore = attribution.riskScore;
    view.health =
      attribution.riskScore >= 80
        ? 'critical'
        : attribution.riskScore >= 50
          ? 'warning'
          : 'healthy';
    view.healthLabel =
      attribution.riskScore >= 80 ? '高风险' : attribution.riskScore >= 50 ? '需关注' : '健康';
  }
  for (const entry of auditEntries) {
    const tenantId = entry.tenantId;
    if (tenantId) touch(tenantId).audit.push(entry);
  }
  return map;
}

function governanceFor(
  tenant: TenantDTO,
  map: Map<string, TenantGovernanceView>
): TenantGovernanceView {
  const fallback: TenantGovernanceView = {
    audit: [],
    health: 'unknown',
    healthLabel: '暂无风险数据'
  };
  const view = map.get(tenant.id) ?? fallback;
  if (tenant.status === 'suspended') {
    return {
      ...view,
      health: 'suspended',
      healthLabel: '已冻结'
    };
  }
  return view;
}

function quotaChangeLabel(current: number, next: number) {
  if (next === current) return '0%';
  if (current === 0) return next > 0 ? '新增' : '0%';
  const percent = ((next - current) / current) * 100;
  return `${percent > 0 ? '+' : ''}${Math.round(percent)}%`;
}

function exportTenantRows(rows: TenantDTO[], governanceMap: Map<string, TenantGovernanceView>) {
  const header = [
    'tenantId',
    'name',
    'status',
    'activeUsers',
    'runningAgents',
    'tokens',
    'costCents',
    'riskScore',
    'updatedAt'
  ];
  const body = rows.map((tenant) => {
    const governance = governanceFor(tenant, governanceMap);
    return [
      tenant.id,
      tenant.name,
      tenant.status,
      String(governance.attribution?.activeUsers ?? ''),
      String(governance.attribution?.runningInstances ?? 0),
      String(governance.usage?.totalTokens ?? ''),
      String(governance.usage?.costCents ?? ''),
      governance.riskScore === undefined ? '' : String(Math.round(governance.riskScore)),
      tenant.updatedAt
    ].map(csvCell);
  });
  const csv = [header, ...body].map((row) => row.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `tenant-workspaces-${new Date().toISOString().slice(0, 10)}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function csvCell(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

function healthColor(value: TenantGovernanceView['health']) {
  if (value === 'critical') return 'red';
  if (value === 'warning' || value === 'suspended') return 'gold';
  if (value === 'unknown') return 'default';
  return 'green';
}

function riskColor(value: number) {
  if (value >= 80) return 'var(--admin-ui-red)';
  if (value >= 50) return 'var(--admin-ui-orange)';
  return 'var(--admin-ui-green)';
}
