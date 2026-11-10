import { useManagementFormDraft } from '@keeco/shared/auth/managementDrafts';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import type { ButtonProps } from '@keeco/components/basic';
import {
  Alert,
  App,
  Avatar,
  Button,
  Card,
  Col,
  DatePicker,
  Drawer,
  Form,
  Input,
  Modal,
  QueryState,
  Row,
  Select,
  Space,
  Tag,
  Tooltip,
  Typography,
  UnifiedSearchInput
} from '@keeco/components/basic';
import { CheckCircle2, Download, FileSearch, Save } from 'lucide-react';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useMemo, useState, type Key, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ProPageContainer } from '@keeco/components/advanced';
import {
  DataTable,
  DataTableBar,
  TableActionGroup,
  TableQueryForm,
  type TableActionItem
} from '@keeco/components';
import {
  isAccountMeResponse,
  type AuditEntry,
  type ObservabilityRiskTodo,
  type ObservabilityScope,
  type UsageStatisticsMeta
} from '@keeco/shared/api';
import { useCan } from '@keeco/shared/auth';
import { formatFullDateTime } from '@keeco/shared/domain';
import {
  useCenterAudit,
  useMe,
  useObservabilitySummary,
  usePlatformUsage,
  useRecordObservabilityAlertAction,
  useTenantAudit,
  useTenantUsage
} from '@keeco/shared/hooks';

const { Text } = Typography;

type RiskSeverity = 'critical' | 'warning' | 'info';
type RiskStatus = 'open' | 'processing' | 'review' | 'closed';
type RiskDomain = 'observability' | 'capacity' | 'usage' | 'audit';
type RiskSlaFilter = 'all' | 'overdue' | 'due30m' | 'due2h' | 'later';

interface RiskTodoItem {
  key: string;
  title: string;
  reason: string;
  evidence: string;
  suggestedAction: string;
  severity: RiskSeverity;
  status: RiskStatus;
  domain: RiskDomain;
  owner: string;
  impact: string;
  slaSeconds: number;
  createdAt?: string;
  source: string;
  alertKey?: string;
  auditTrail: AuditEntry[];
}

interface RiskFilterForm {
  keyword?: string;
  severity: RiskSeverity | 'all';
  status: RiskStatus | 'all';
  domain: RiskDomain | 'all';
  owner: string;
  sla: RiskSlaFilter;
  createdRange?: [Dayjs, Dayjs];
}

interface AssignForm {
  owner: string;
  note?: string;
}

interface CloseForm {
  conclusion: string;
}

interface SavedRiskFilterForm extends Omit<RiskFilterForm, 'createdRange'> {
  createdRange?: [string, string];
}

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const severityRank: Record<RiskSeverity, number> = {
  critical: 3,
  warning: 2,
  info: 1
};

interface RiskTodoPageProps {
  scope?: ObservabilityScope;
}

export default function RiskTodoPage({ scope = 'platform' }: RiskTodoPageProps) {
  const { message } = App.useApp();

  const navigate = useNavigate();
  const canManage = useCan(scope === 'platform' ? 'tenant.manage' : 'quota.manage');
  const canViewAudit = useCan(scope === 'platform' ? 'platform.audit.view' : 'audit.view');
  const meQuery = useMe();
  const [selectedKeys, setSelectedKeys] = useState<Key[]>([]);
  const [selectedRiskKey, setSelectedRiskKey] = useState<string | null>(null);
  const [assigningRisk, setAssigningRisk] = useState<RiskTodoItem | null>(null);
  const [closingRisk, setClosingRisk] = useState<RiskTodoItem | null>(null);
  const [filters, setFilters] = useState<RiskFilterForm>(() => savedRiskFilters(scope));
  const [filterForm] = Form.useForm<RiskFilterForm>();
  const [assignForm] = Form.useForm<AssignForm>();
  const [closeForm] = Form.useForm<CloseForm>();

  const month = currentMonth();
  const summaryQuery = useObservabilitySummary(scope, { enabled: canManage });
  const platformUsageQuery = usePlatformUsage(
    { month, interval: 'day' },
    { enabled: scope === 'platform' && canManage }
  );
  const tenantUsageQuery = useTenantUsage(
    { period: 'billing', interval: 'day' },
    { enabled: scope === 'tenant' && canManage }
  );
  const centerAuditQuery = useCenterAudit({ enabled: scope === 'platform' && canViewAudit });
  const tenantAuditQuery = useTenantAudit({ enabled: scope === 'tenant' && canViewAudit });
  const usageQuery = scope === 'platform' ? platformUsageQuery : tenantUsageQuery;
  const auditQuery = scope === 'platform' ? centerAuditQuery : tenantAuditQuery;
  const recordAlertAction = useRecordObservabilityAlertAction(scope, {
    onSuccess: () => {
      void summaryQuery.refetch();
      if (canViewAudit) void auditQuery.refetch();
    }
  });

  const risks = useMemo(
    () =>
      buildRiskTodos({
        riskTodos: summaryQuery.data?.riskTodos ?? [],
        usageMeta: usageQuery.data?.meta,
        auditEntries: auditQuery.data ?? []
      }),
    [auditQuery.data, summaryQuery.data, usageQuery.data]
  );
  const filteredRisks = useMemo(() => filterRisks(risks, filters), [filters, risks]);
  const ownerOptions = useMemo(() => buildOwnerOptions(risks), [risks]);
  const selectedActionable = useMemo(
    () =>
      canManage
        ? filteredRisks.filter((item) => selectedKeys.includes(item.key) && isRecordableRisk(item))
        : [],
    [canManage, filteredRisks, selectedKeys]
  );
  const activeRisk = useMemo(() => {
    if (!selectedRiskKey) return null;
    return risks.find((item) => item.key === selectedRiskKey) ?? null;
  }, [risks, selectedRiskKey]);
  const counters = useMemo(() => buildCounters(risks), [risks]);
  const inProgressRisks = useMemo(
    () =>
      risks
        .filter((item) => item.status !== 'closed')
        .sort((a, b) => {
          const severityDiff = severityRank[b.severity] - severityRank[a.severity];
          if (severityDiff !== 0) return severityDiff;
          return a.slaSeconds - b.slaSeconds;
        }),
    [risks]
  );
  const riskActivities = useMemo(
    () =>
      (auditQuery.data ?? [])
        .filter((entry) => entry.action === 'observability.alert.action')
        .slice(0, 8),
    [auditQuery.data]
  );
  const domainStats = useMemo(() => {
    const stats: Partial<Record<RiskDomain, number>> = {};
    risks
      .filter((item) => item.status !== 'closed')
      .forEach((item) => {
        stats[item.domain] = (stats[item.domain] || 0) + 1;
      });
    return Object.entries(stats) as Array<[RiskDomain, number]>;
  }, [risks]);
  const ownerStats = useMemo(() => {
    const stats: Record<string, number> = {};
    risks
      .filter((item) => item.status !== 'closed')
      .forEach((item) => {
        if (item.owner) stats[item.owner] = (stats[item.owner] || 0) + 1;
      });
    return Object.entries(stats)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
  }, [risks]);
  const riskListLoading = canManage
    ? summaryQuery.isLoading || usageQuery.isLoading
    : auditQuery.isLoading;
  const riskListError = canManage
    ? summaryQuery.error || usageQuery.error || (canViewAudit ? auditQuery.error : null)
    : auditQuery.error;

  const refreshAll = () => {
    if (canManage) {
      void summaryQuery.refetch();
      void usageQuery.refetch();
    }
    if (canViewAudit) void auditQuery.refetch();
  };

  const recordRiskAction = async (
    item: RiskTodoItem,
    action: 'acknowledge' | 'close' | 'note',
    note: string,
    payload?: Record<string, unknown>
  ) => {
    const reason = riskActionDisabledReason(item, canManage);
    if (reason) {
      message.warning(reason);
      return;
    }
    await recordAlertAction.mutateAsync({
      alertKey: item.alertKey!,
      body: {
        action,
        note,
        payload: {
          riskKey: item.key,
          riskScope: scope,
          riskSource: item.source,
          riskDomain: item.domain,
          riskImpact: item.impact,
          ...payload
        }
      }
    });
    message.success('处置动作已写入审计链路');
  };

  const openAssign = (item: RiskTodoItem) => {
    assignForm.setFieldsValue({ owner: item.owner === '待分派' ? '' : item.owner, note: '' });
    setAssigningRisk(item);
  };

  const assignmentDraft = useManagementFormDraft(
    Boolean(assigningRisk),
    recordAlertAction.isPending
  );
  const closureDraft = useManagementFormDraft(Boolean(closingRisk), recordAlertAction.isPending);
  const submitAssign = async () => {
    if (!assigningRisk) return;
    const values = await assignForm.validateFields();
    await recordRiskAction(assigningRisk, 'note', values.note || `分派给 ${values.owner}`, {
      assignee: values.owner,
      transition: 'assigned'
    });
    setAssigningRisk(null);
  };

  const submitClose = async () => {
    if (!closingRisk) return;
    const values = await closeForm.validateFields();
    await recordRiskAction(closingRisk, 'close', values.conclusion, { transition: 'closed' });
    closeForm.resetFields();
    setClosingRisk(null);
  };

  const batchReview = async () => {
    if (selectedActionable.length === 0) {
      message.warning('请选择可写入处置链路的风险项。');
      return;
    }
    await Promise.all(
      selectedActionable.map((item) =>
        recordRiskAction(item, 'note', '批量复核通过', { transition: 'batchReviewed' })
      )
    );
    setSelectedKeys([]);
  };

  const applyRiskFilters = (values: RiskFilterForm) => {
    setFilters(normalizeRiskFilterValues(values));
    setSelectedKeys([]);
  };
  const applyQuickFilter = (patch: Partial<RiskFilterForm>) => {
    const next = normalizeRiskFilterValues({
      ...defaultRiskFilters(),
      ...patch
    });
    filterForm.setFieldsValue(next);
    setFilters(next);
    setSelectedKeys([]);
    const queue = document.getElementById('risk-queue');
    queue?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const resetRiskFilters = () => {
    const next = defaultRiskFilters();
    filterForm.setFieldsValue(next);
    setFilters(next);
    setSelectedKeys([]);
  };
  const saveCurrentView = () => {
    const next = normalizeRiskFilterValues(filterForm.getFieldsValue());
    setFilters(next);
    setSelectedKeys([]);
    saveRiskFilters(scope, next);
    message.success('风险筛选视图已保存到本地');
  };
  const filterMine = () => {
    const current = meQuery.data;
    const account = isAccountMeResponse(current) ? current : undefined;
    const candidates = [account?.displayName, account?.email]
      .filter(Boolean)
      .map((value) => value!.trim().toLowerCase());
    if (candidates.length === 0) {
      message.info('当前账号暂无可匹配的负责人信息');
      return;
    }
    const mineOwners = [
      ...new Set(
        risks
          .filter((item) => {
            const owner = item.owner.toLowerCase();
            return candidates.some((candidate) => owner.includes(candidate));
          })
          .map((item) => item.owner)
      )
    ];
    if (mineOwners.length === 0) {
      message.info('当前没有指派给你的风险');
      return;
    }
    if (mineOwners.length === 1) {
      applyQuickFilter({ owner: mineOwners[0] });
      return;
    }
    applyQuickFilter({ keyword: candidates[0] });
  };
  const exportDisabledReason =
    filteredRisks.length === 0 ? '当前筛选结果为空，暂无可导出的风险。' : undefined;
  const batchReviewDisabledReason = batchReviewReason(
    canManage,
    selectedKeys.length,
    selectedActionable.length
  );
  const openRiskDetail = (item: RiskTodoItem) => {
    setSelectedRiskKey(item.key);
  };
  const buildRiskRowActions = (record: RiskTodoItem): TableActionItem[] => {
    const actionReason = riskActionDisabledReason(record, canManage);
    return [
      {
        key: 'assign',
        label: '分派',
        disabledReason: actionReason,
        onClick: () => openAssign(record)
      },
      {
        key: 'processing',
        label: '处理中',
        disabledReason: actionReason,
        loading: recordAlertAction.isPending,
        onClick: () =>
          recordRiskAction(record, 'acknowledge', '标记为处理中', {
            transition: 'processing'
          })
      },
      {
        key: 'review',
        label: '复核',
        disabledReason: actionReason,
        loading: recordAlertAction.isPending,
        onClick: () =>
          recordRiskAction(record, 'note', '复核通过', {
            transition: 'reviewed'
          })
      },
      {
        key: 'close',
        label: '关闭',
        danger: true,
        disabledReason: actionReason,
        onClick: () => {
          closeForm.resetFields();
          setClosingRisk(record);
        }
      }
    ];
  };

  return (
    <ProPageContainer surface="admin" className="risk-todo-page">
      {!canManage ? (
        <Alert
          showIcon
          type="info"
          className="risk-permission-alert"
          title="当前角色仅可查看风险证据"
          description={
            scope === 'platform'
              ? '分派、处理中、复核和关闭动作需要平台运营权限。'
              : '分派、处理中、复核和关闭动作需要租户配额 / 运维权限。'
          }
        />
      ) : null}

      <Row gutter={[16, 16]} className="risk-workplace-row">
        <Col xs={24} xl={16}>
          <Space orientation="vertical" size={16} style={{ width: '100%' }}>
            <Card
              className="panel admin-ui-card risk-workplace-card"
              title="进行中的风险"
              extra={
                <Button type="link" onClick={() => applyQuickFilter({})}>
                  全部队列
                </Button>
              }
            >
              {riskListLoading ? (
                <RiskInlineEmpty text="正在加载进行中的风险…" />
              ) : inProgressRisks.length === 0 ? (
                <RiskInlineEmpty text="当前没有进行中的风险" />
              ) : (
                <div className="risk-project-list">
                  {inProgressRisks.slice(0, 8).map((item) => (
                    <div key={item.key} className="risk-project-list-item">
                      <ControlButton
                        htmlType="button"
                        className="risk-project-card"
                        onClick={() => openRiskDetail(item)}
                      >
                        <div className="risk-project-card-head">
                          <strong>{item.title}</strong>
                          <Tag color={severityColor(item.severity)}>
                            {severityLabel(item.severity)}
                          </Tag>
                        </div>
                        <p>{item.reason}</p>
                        <div className="risk-project-card-meta">
                          <span>{domainLabel(item.domain)}</span>
                          <span>{item.owner}</span>
                          <SlaTag seconds={item.slaSeconds} />
                        </div>
                      </ControlButton>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="panel admin-ui-card risk-workplace-card" title="处置动态">
              {riskActivities.length === 0 ? (
                <RiskInlineEmpty text="暂无最近处置记录" />
              ) : (
                <div className="risk-activity-feed">
                  {riskActivities.map((entry) => (
                    <ControlButton
                      htmlType="button"
                      key={entry.id}
                      className="risk-activity-feed-item"
                      onClick={() => navigate(auditTraceUrl(scope, entry))}
                    >
                      <Avatar size="small">
                        {(entry.actorEmail || entry.actorId || '系').slice(0, 1).toUpperCase()}
                      </Avatar>
                      <span className="risk-activity-feed-copy">
                        <strong>
                          {entry.actorEmail || entry.actorId || '系统'}{' '}
                          {riskAuditActionLabel(entry)}
                        </strong>
                        <small>{formatFullDateTime(entry.createdAt)}</small>
                      </span>
                    </ControlButton>
                  ))}
                </div>
              )}
            </Card>
          </Space>
        </Col>

        <Col xs={24} xl={8}>
          <Space orientation="vertical" size={16} style={{ width: '100%' }}>
            <Card className="panel admin-ui-card risk-workplace-card" title="快捷筛选">
              <div className="risk-quick-start">
                <Button onClick={() => applyQuickFilter({ severity: 'critical' })}>严重风险</Button>
                <Button onClick={() => applyQuickFilter({ sla: 'overdue' })}>已超时</Button>
                <Button onClick={filterMine}>指派给我</Button>
                <Button onClick={() => applyQuickFilter({ status: 'review' })}>待复核</Button>
                <Button onClick={() => applyQuickFilter({ status: 'open' })}>待处理</Button>
                <Button onClick={() => applyQuickFilter({ status: 'processing' })}>处理中</Button>
              </div>
            </Card>

            <Card className="panel admin-ui-card risk-workplace-card" title="风险分布">
              <div className="risk-distribution-bars">
                {domainStats.length === 0 ? (
                  <RiskInlineEmpty text="暂无风险域分布" />
                ) : (
                  domainStats.map(([domain, count]) => (
                    <ControlButton
                      key={domain}
                      htmlType="button"
                      className="risk-distribution-row risk-distribution-row-button"
                      onClick={() => applyQuickFilter({ domain })}
                    >
                      <span className="risk-domain-label">{domainLabel(domain)}</span>
                      <div className="risk-bar-container">
                        <div
                          className="risk-bar-fill"
                          style={{
                            width: `${Math.min(100, (count / Math.max(1, counters.total)) * 100)}%`
                          }}
                        />
                      </div>
                      <span className="risk-bar-count">{count}</span>
                    </ControlButton>
                  ))
                )}
              </div>
            </Card>

            <Card className="panel admin-ui-card risk-workplace-card" title="SLA 紧急度">
              <div className="risk-sla-compact">
                {[
                  {
                    key: 'overdue' as const,
                    label: '已超时',
                    count: inProgressRisks.filter((item) => item.slaSeconds <= 0).length,
                    color: 'red' as const
                  },
                  {
                    key: 'due2h' as const,
                    label: '2 小时内',
                    count: inProgressRisks.filter(
                      (item) => item.slaSeconds > 0 && item.slaSeconds <= 7200
                    ).length,
                    color: 'orange' as const
                  },
                  {
                    key: 'later' as const,
                    label: '2 小时以上',
                    count: inProgressRisks.filter((item) => item.slaSeconds > 7200).length,
                    color: 'blue' as const
                  }
                ].map((item) => (
                  <ControlButton
                    key={item.key}
                    htmlType="button"
                    className="risk-sla-compact-item"
                    onClick={() => applyQuickFilter({ sla: item.key })}
                  >
                    <Tag color={item.color}>{item.count}</Tag>
                    <span>{item.label}</span>
                  </ControlButton>
                ))}
              </div>
            </Card>

            <Card className="panel admin-ui-card risk-workplace-card" title="负责人负荷">
              <div className="risk-distribution-bars">
                {ownerStats.length === 0 ? (
                  <RiskInlineEmpty text="暂无负责人负载" />
                ) : (
                  ownerStats.map(([owner, count]) => (
                    <ControlButton
                      key={owner}
                      htmlType="button"
                      className="risk-distribution-row risk-distribution-row-button"
                      onClick={() => applyQuickFilter({ owner })}
                    >
                      <span className="risk-domain-label">{owner}</span>
                      <div className="risk-bar-container">
                        <div
                          className="risk-bar-fill risk-bar-fill-blue"
                          style={{
                            width: `${Math.min(
                              100,
                              (count / Math.max(1, ownerStats[0]?.[1] || 1)) * 100
                            )}%`
                          }}
                        />
                      </div>
                      <span className="risk-bar-count">{count}</span>
                    </ControlButton>
                  ))
                )}
              </div>
            </Card>
          </Space>
        </Col>
      </Row>

      <section id="risk-queue" className="risk-workbench-grid">
        <Card className="panel admin-ui-card risk-table-card">
          <DataTableBar
            className="risk-table-toolbar"
            title="全部处理队列"
            total={filteredRisks.length}
            selectedCount={selectedKeys.length}
            selectedLabel={`已选择 ${selectedKeys.length} 项，其中 ${selectedActionable.length} 项可复核`}
            onClearSelection={() => setSelectedKeys([])}
            actions={[
              {
                key: 'save-view',
                label: '保存视图',
                icon: <Save size={15} />,
                onClick: saveCurrentView
              },
              {
                key: 'export',
                label: '导出',
                icon: <Download size={15} />,
                disabledReason: exportDisabledReason,
                onClick: () => exportRisks(filteredRisks)
              }
            ]}
            batchActions={[
              {
                key: 'batch-review',
                label: '批量复核',
                icon: <CheckCircle2 size={15} />,
                disabledReason: batchReviewDisabledReason,
                loading: recordAlertAction.isPending,
                onClick: batchReview
              }
            ]}
          />

          <TableQueryForm<RiskFilterForm>
            form={filterForm}
            initialValues={filters}
            onFinish={applyRiskFilters}
            onReset={resetRiskFilters}
          >
            <Form.Item label="关键词" name="keyword">
              <UnifiedSearchInput
                placeholder="风险标题 / 证据 / 负责人"
                searchLabel="筛选风险"
                onSearch={() => filterForm.submit()}
              />
            </Form.Item>
            <Form.Item label="严重等级" name="severity">
              <Select
                options={[
                  { label: '全部等级', value: 'all' },
                  { label: '严重', value: 'critical' },
                  { label: '警告', value: 'warning' },
                  { label: '提示', value: 'info' }
                ]}
              />
            </Form.Item>
            <Form.Item label="状态" name="status">
              <Select
                options={[
                  { label: '全部状态', value: 'all' },
                  { label: '待处理', value: 'open' },
                  { label: '处理中', value: 'processing' },
                  { label: '待复核', value: 'review' },
                  { label: '已关闭', value: 'closed' }
                ]}
              />
            </Form.Item>
            <Form.Item label="所属域" name="domain">
              <Select
                options={[
                  { label: '全部域', value: 'all' },
                  { label: '可观测', value: 'observability' },
                  { label: '容量调度', value: 'capacity' },
                  { label: '用量计量', value: 'usage' },
                  { label: '审计复核', value: 'audit' }
                ]}
              />
            </Form.Item>
            <Form.Item label="负责人" name="owner">
              <Select options={ownerOptions} />
            </Form.Item>
            <Form.Item label="SLA" name="sla">
              <Select
                options={[
                  { label: '全部 SLA', value: 'all' },
                  { label: '已超时', value: 'overdue' },
                  { label: '30 分钟内', value: 'due30m' },
                  { label: '2 小时内', value: 'due2h' },
                  { label: '2 小时以上', value: 'later' }
                ]}
              />
            </Form.Item>
            <Form.Item label="时间范围" name="createdRange">
              <DatePicker.RangePicker
                showTime
                allowClear
                style={{ width: '100%' }}
                placeholder={['开始时间', '结束时间']}
              />
            </Form.Item>
          </TableQueryForm>

          <QueryState
            isLoading={riskListLoading}
            error={riskListError}
            data={filteredRisks}
            isEmpty={(data) => data.length === 0}
            onRetry={refreshAll}
            emptyDescription="当前没有符合条件的风险待办"
          >
            {(data) => (
              <DataTable<RiskTodoItem>
                rowKey="key"
                dataSource={data}
                rowSelection={{
                  selectedRowKeys: selectedKeys,
                  onChange: setSelectedKeys,
                  getCheckboxProps: (record) => {
                    const reason = riskActionDisabledReason(record, canManage);
                    return {
                      disabled: Boolean(reason),
                      title: reason
                    };
                  }
                }}
                rowClassName={(record) =>
                  ['risk-row-clickable', activeRisk?.key === record.key ? 'risk-row-selected' : '']
                    .filter(Boolean)
                    .join(' ')
                }
                onRow={(record) => ({
                  onClick: (event) => {
                    const target = event.target as HTMLElement;
                    if (
                      target.closest(
                        '.risk-row-actions, .ant-checkbox-wrapper, button, a, input, textarea, .ant-select, .ant-picker'
                      )
                    ) {
                      return;
                    }
                    openRiskDetail(record);
                  },
                  onKeyDown: (event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      openRiskDetail(record);
                    }
                  },
                  tabIndex: 0,
                  'aria-label': `查看风险详情：${record.title}`
                })}
                scroll={{ x: 1120 }}
                pagination={{ hideOnSinglePage: true }}
                columns={[
                  {
                    title: '风险',
                    dataIndex: 'title',
                    key: 'title',
                    width: 260,
                    render: (_value, record) => (
                      <ControlButton
                        className="risk-title-button"
                        htmlType="button"
                        onClick={() => openRiskDetail(record)}
                      >
                        <strong>{record.title}</strong>
                        <small>{record.reason}</small>
                      </ControlButton>
                    )
                  },
                  {
                    title: '等级',
                    dataIndex: 'severity',
                    key: 'severity',
                    width: 86,
                    render: (value: RiskSeverity) => (
                      <Tag color={severityColor(value)}>{severityLabel(value)}</Tag>
                    )
                  },
                  {
                    title: '所属域',
                    dataIndex: 'domain',
                    key: 'domain',
                    width: 105,
                    render: (value: RiskDomain) => domainLabel(value)
                  },
                  {
                    title: '负责人',
                    dataIndex: 'owner',
                    key: 'owner',
                    width: 110
                  },
                  {
                    title: 'SLA',
                    dataIndex: 'slaSeconds',
                    key: 'sla',
                    width: 90,
                    render: (value: number) => <SlaTag seconds={value} />
                  },
                  {
                    title: '状态',
                    dataIndex: 'status',
                    key: 'status',
                    width: 92,
                    render: (value: RiskStatus) => <Tag>{statusLabel(value)}</Tag>
                  },
                  {
                    title: '更新时间',
                    dataIndex: 'createdAt',
                    key: 'createdAt',
                    width: 150,
                    render: (value?: string) => formatFullDateTime(value)
                  },
                  {
                    title: '操作',
                    key: 'action',
                    width: 156,
                    render: (_value, record) => (
                      <TableActionGroup
                        actions={buildRiskRowActions(record)}
                        className="risk-row-actions"
                        maxVisible={2}
                      />
                    )
                  }
                ]}
              />
            )}
          </QueryState>
        </Card>
      </section>

      <Drawer
        className="risk-detail-drawer"
        title="风险详情"
        overlaySize="standard"
        open={Boolean(activeRisk)}
        destroyOnHidden
        onClose={() => setSelectedRiskKey(null)}
      >
        <RiskDetailPanel
          scope={scope}
          item={activeRisk}
          canManage={canManage}
          isMutating={recordAlertAction.isPending}
          onAssign={openAssign}
          onProcessing={(item) =>
            recordRiskAction(item, 'acknowledge', '标记为处理中', {
              transition: 'processing'
            })
          }
          onReview={(item) =>
            recordRiskAction(item, 'note', '复核通过', {
              transition: 'reviewed'
            })
          }
          onCloseRisk={(item) => {
            closeForm.resetFields();
            setClosingRisk(item);
          }}
        />
      </Drawer>

      <Modal
        title="分派风险"
        open={Boolean(assigningRisk)}
        okText="写入分派备注"
        cancelText="取消"
        confirmLoading={recordAlertAction.isPending}
        onCancel={() => setAssigningRisk(null)}
        onOk={submitAssign}
      >
        <Form onValuesChange={assignmentDraft.changed} form={assignForm} layout="vertical">
          <Form.Item
            label="负责人"
            name="owner"
            rules={[{ required: true, message: '请输入负责人' }]}
          >
            <Input placeholder="例如：平台运维 / 安全审计员" />
          </Form.Item>
          <Form.Item label="备注" name="note">
            <Input.TextArea rows={3} placeholder="补充处理要求或交接信息" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="关闭风险"
        open={Boolean(closingRisk)}
        okText="关闭并写入审计"
        okButtonProps={{ danger: true }}
        cancelText="取消"
        confirmLoading={recordAlertAction.isPending}
        onCancel={() => setClosingRisk(null)}
        onOk={submitClose}
      >
        <Form onValuesChange={closureDraft.changed} form={closeForm} layout="vertical">
          <Form.Item
            label="处理结论"
            name="conclusion"
            rules={[{ required: true, message: '关闭风险必须填写处理结论' }]}
          >
            <Input.TextArea rows={4} placeholder="说明处理动作、证据和复核结论" />
          </Form.Item>
        </Form>
      </Modal>
    </ProPageContainer>
  );
}

function ReasonedButton({
  reason,
  disabled,
  children,
  ...props
}: ButtonProps & { reason?: string; children: ReactNode }) {
  const button = (
    <Button {...props} disabled={disabled || Boolean(reason)}>
      {children}
    </Button>
  );
  if (!reason) return button;
  return (
    <Tooltip title={reason}>
      <span className="risk-action-disabled-wrap">{button}</span>
    </Tooltip>
  );
}

function RiskInlineEmpty({ text }: { text: string }) {
  return (
    <div className="risk-inline-empty">
      <FileSearch size={16} />
      <span>{text}</span>
    </div>
  );
}

function RiskDetailPanel({
  canManage,
  scope,
  isMutating,
  item,
  onAssign,
  onCloseRisk,
  onProcessing,
  onReview
}: {
  canManage: boolean;
  scope: ObservabilityScope;
  isMutating: boolean;
  item: RiskTodoItem | null;
  onAssign: (item: RiskTodoItem) => void;
  onCloseRisk: (item: RiskTodoItem) => void;
  onProcessing: (item: RiskTodoItem) => void;
  onReview: (item: RiskTodoItem) => void;
}) {
  const navigate = useNavigate();
  const actionReason = item ? riskActionDisabledReason(item, canManage) : undefined;
  if (!item) {
    return (
      <div className="risk-detail-empty">
        <FileSearch size={22} />
        <strong>选择风险查看详情</strong>
      </div>
    );
  }

  return (
    <div className="risk-detail-panel">
      <section className="risk-detail-head">
        <Tag color={severityColor(item.severity)}>{severityLabel(item.severity)}</Tag>
        <Tag>{domainLabel(item.domain)}</Tag>
        <Tag>{statusLabel(item.status)}</Tag>
        <Tag>{sourceLabel(item.source)}</Tag>
      </section>
      <section className="risk-detail-summary">
        <h3>{item.title}</h3>
        <p>{item.reason}</p>
      </section>
      <section className="risk-detail-block">
        <Text type="secondary">风险原因</Text>
        <strong>{item.reason}</strong>
      </section>
      <section className="risk-detail-block">
        <Text type="secondary">证据</Text>
        <p>{item.evidence}</p>
      </section>
      <section className="risk-detail-block">
        <Text type="secondary">建议处理</Text>
        <p>{item.suggestedAction}</p>
      </section>
      <section className="risk-detail-facts">
        <span>
          <small>影响范围</small>
          <strong>{riskImpactLabel(item.impact)}</strong>
        </span>
        <span>
          <small>负责人</small>
          <strong>{item.owner}</strong>
        </span>
        <span>
          <small>SLA</small>
          <strong>{formatDuration(item.slaSeconds)}</strong>
        </span>
        <span>
          <small>创建时间</small>
          <strong>{formatFullDateTime(item.createdAt)}</strong>
        </span>
      </section>
      <section className="risk-timeline">
        <strong className="risk-timeline-title">审计时间线</strong>
        {item.auditTrail.length === 0 ? (
          <p className="risk-timeline-empty">暂无关联审计记录。</p>
        ) : (
          item.auditTrail.slice(0, 6).map((entry) => (
            <ControlButton
              key={entry.id}
              className="risk-timeline-link"
              htmlType="button"
              onClick={() => navigate(auditTraceUrl(scope, entry))}
            >
              <FileSearch size={15} />
              <strong>{riskAuditActionLabel(entry)}</strong>
              <small>
                {entry.actorEmail || entry.actorId || '系统'} ·{' '}
                {formatFullDateTime(entry.createdAt)}
              </small>
            </ControlButton>
          ))
        )}
      </section>
      <section className="risk-detail-actions">
        <ReasonedButton reason={actionReason} onClick={() => onAssign(item)}>
          分派
        </ReasonedButton>
        <ReasonedButton
          reason={actionReason}
          loading={isMutating}
          onClick={() => onProcessing(item)}
        >
          标记处理中
        </ReasonedButton>
        <ReasonedButton reason={actionReason} loading={isMutating} onClick={() => onReview(item)}>
          复核
        </ReasonedButton>
        <ReasonedButton danger reason={actionReason} onClick={() => onCloseRisk(item)}>
          关闭
        </ReasonedButton>
      </section>
    </div>
  );
}

function buildRiskTodos({
  riskTodos,
  usageMeta,
  auditEntries
}: {
  riskTodos: ObservabilityRiskTodo[];
  usageMeta?: UsageStatisticsMeta;
  auditEntries: AuditEntry[];
}): RiskTodoItem[] {
  const backendItems = riskTodos.map((item) => {
    const copy = riskTodoCopy(item);
    return {
      key: item.key,
      title: copy.title,
      reason: copy.reason,
      evidence: copy.evidence,
      suggestedAction: copy.suggestedAction,
      severity: item.severity,
      status: item.status,
      domain: item.domain,
      owner: ownerLabel(item.owner),
      impact: item.impact,
      slaSeconds: item.slaSeconds,
      createdAt: item.createdAt,
      source: item.source,
      alertKey: item.alertKey,
      auditTrail: matchAuditTrail(auditEntries, item.alertKey ?? item.key)
    };
  });

  const usageItems: RiskTodoItem[] = [];
  if (usageMeta?.healthStatus === 'degraded' || usageMeta?.hasMissingEvents) {
    usageItems.push({
      key: 'usage-health',
      title: '计量聚合健康待处理',
      reason: `计量状态 ${usageHealthStatusLabel(usageMeta.healthStatus)}，源延迟 ${formatDuration(
        usageMeta.sourceLagSeconds
      )}。`,
      evidence: `缺失事件 ${usageMeta.hasMissingEvents ? '是' : '否'}，失败投递 ${usageMeta.failedDeliveryEvents}`,
      suggestedAction: '复核 usage 事件投递、重算任务和配额动作审计。',
      severity: usageMeta.healthStatus === 'degraded' ? 'warning' : 'info',
      status: 'open',
      domain: 'usage',
      owner: '计量负责人',
      impact: 'usage / quota',
      slaSeconds: 7200,
      createdAt: usageMeta.generatedAt,
      source: 'usage',
      alertKey: 'usage:health',
      auditTrail: uniqueAuditTrail([
        ...matchAuditTrail(auditEntries, 'usage:health'),
        ...auditEntries.filter((entry) => entry.action.startsWith('usage.')).slice(0, 6)
      ])
    });
  }

  const auditReviewItems = auditEntries
    .filter((entry) => isHighRiskAudit(entry))
    .slice(0, 6)
    .map((entry) => ({
      key: `audit-${entry.id}`,
      title: `高风险操作复核：${auditEventLabel(entry.action)}`,
      reason: entry.detail || '敏感操作需要安全或审计角色复核。',
      evidence: `${entry.resourceType || '-'} / ${entry.resourceId || '-'}`,
      suggestedAction: '核对操作人、资源、变更内容和业务审批依据。',
      severity: 'info' as RiskSeverity,
      status: 'review' as RiskStatus,
      domain: 'audit' as RiskDomain,
      owner: '审计员',
      impact: entry.resourceType || 'audit',
      slaSeconds: 86400,
      createdAt: entry.createdAt,
      source: 'audit',
      alertKey: `audit:${entry.id}`,
      auditTrail: uniqueAuditTrail([entry, ...matchAuditTrail(auditEntries, `audit:${entry.id}`)])
    }));

  return [...backendItems, ...usageItems, ...auditReviewItems]
    .map(applyRiskAuditState)
    .sort((left, right) => {
      const severityDelta = severityRank[right.severity] - severityRank[left.severity];
      if (severityDelta !== 0) return severityDelta;
      return new Date(right.createdAt ?? 0).getTime() - new Date(left.createdAt ?? 0).getTime();
    });
}

function usageHealthStatusLabel(value: UsageStatisticsMeta['healthStatus']) {
  const labels: Record<UsageStatisticsMeta['healthStatus'], string> = {
    healthy: '健康',
    degraded: '降级',
    recalculating: '重算中'
  };
  return labels[value];
}

function riskTodoCopy(item: ObservabilityRiskTodo) {
  const predefined: Record<
    string,
    { evidence?: string; reason: string; suggestedAction: string; title: string }
  > = {
    'capacity.running.high': {
      title: '运行容量接近上限',
      reason: '运行实例正在接近已配置的容量上限。',
      suggestedAction: '扩容计算资源，或下调空闲工作负载。'
    },
    'scheduler.queue.waiting': {
      title: '调度队列存在等待实例',
      reason: '一个或多个实例暂时无法获得运行容量。',
      suggestedAction: '复核租户运行上限、节点容量和调度优先级。'
    },
    'container.unhealthy.detected': {
      title: '检测到异常运行容器',
      reason: '部分实例上报降级、不健康、失败或缺失状态。',
      suggestedAction: '检查运行事件、Docker 访问和容器健康检查。'
    },
    'metrics.collection.disabled': {
      title: '指标采集未启用',
      reason: '当前未启用运行指标采集。',
      suggestedAction: '启用运行指标，并确认 Prometheus 可以抓取 API /metrics。'
    },
    'notification.channel.missing': {
      title: '未启用告警通知渠道',
      reason: '当前仅能在控制台查看告警，尚未启用钉钉、企业微信、接口回调或邮箱。',
      suggestedAction: '请至少配置一个告警通知渠道。'
    }
  };
  const alertKey = item.alertKey ?? item.key.replace(/^alert-/, '');
  const matched = predefined[alertKey];
  return {
    title: matched?.title ?? translateKnownRiskText(item.title),
    reason:
      matched?.reason ??
      translateKnownRiskText(item.reason || item.suggestedAction || '风险详情待确认'),
    evidence: matched?.evidence ?? translateKnownRiskText(item.evidence || '证据待确认'),
    suggestedAction:
      matched?.suggestedAction ??
      translateKnownRiskText(item.suggestedAction || '请进入可观测详情核查。')
  };
}

function translateKnownRiskText(value: string) {
  const text = value.trim();
  const known: Record<string, string> = {
    'No notification channel is enabled': '未启用告警通知渠道',
    'Alerts can be shown in the console, but no DingTalk, WeCom, webhook, or email channel is enabled.':
      '当前仅能在控制台查看告警，尚未启用钉钉、企业微信、接口回调或邮箱。',
    'Configure at least one notification channel for delivery acceptance.':
      '请至少配置一个告警通知渠道。',
    'Running capacity is high': '运行容量接近上限',
    'Running instances are approaching the configured capacity limit.':
      '运行实例正在接近已配置的容量上限。',
    'Scale out compute capacity or lower idle workloads.': '扩容计算资源，或下调空闲工作负载。',
    'Instances are waiting in the scheduler queue': '调度队列存在等待实例',
    'Instance is waiting in the scheduler queue': '实例正在调度队列中等待',
    'One or more instances could not claim running capacity immediately.':
      '一个或多个实例暂时无法获得运行容量。',
    'Capacity scheduler queue is waiting.': '容量调度队列正在等待。',
    'Review tenant running limits and node capacity before retrying.':
      '复核租户运行上限和节点容量后再重试。',
    'Review running quota, node capacity, and scheduling priority.':
      '复核运行配额、节点容量和调度优先级。',
    'Unhealthy runtime containers detected': '检测到异常运行容器',
    'Some instances report degraded, unhealthy, failed, or missing runtime state.':
      '部分实例上报降级、不健康、失败或缺失状态。',
    'Inspect runtime events, Docker daemon access, and container health checks.':
      '检查运行事件、Docker 访问和容器健康检查。',
    'Metrics collection is disabled': '指标采集未启用',
    'RUNTIME_OPS_METRICS_ENABLED is false, so Prometheus scraping is not part of delivery acceptance.':
      '当前未启用运行指标采集。',
    'Enable runtime metrics and verify Prometheus can scrape the API /metrics endpoint.':
      '启用运行指标，并确认 Prometheus 可以抓取 Worker :8082/metrics。',
    'Review observability evidence and route to the owning operator.':
      '复核可观测证据，并分派给对应负责人。'
  };
  if (known[text]) return known[text];
  return text
    .replace(/\bcapacity\b/g, '运行容量')
    .replace(/\bconfiguration\b/g, '运行配置')
    .replace(/\bnotification_channels\b/g, '告警通知渠道');
}

function filterRisks(items: RiskTodoItem[], filters: RiskFilterForm) {
  const keyword = filters.keyword?.trim().toLowerCase();
  const [start, end] = filters.createdRange ?? [];
  const startTime = start?.valueOf();
  const endTime = end?.valueOf();
  return items.filter((item) => {
    if (filters.severity !== 'all' && item.severity !== filters.severity) return false;
    if (filters.status !== 'all' && item.status !== filters.status) return false;
    if (filters.domain !== 'all' && item.domain !== filters.domain) return false;
    if (filters.owner !== 'all' && item.owner !== filters.owner) return false;
    if (!matchesSlaFilter(item.slaSeconds, filters.sla)) return false;
    if (startTime || endTime) {
      const createdTime = item.createdAt ? new Date(item.createdAt).getTime() : 0;
      if (!createdTime) return false;
      if (startTime && createdTime < startTime) return false;
      if (endTime && createdTime > endTime) return false;
    }
    if (!keyword) return true;
    return [item.title, item.reason, item.evidence, item.owner, item.impact]
      .join(' ')
      .toLowerCase()
      .includes(keyword);
  });
}

function buildOwnerOptions(items: RiskTodoItem[]) {
  const owners = Array.from(new Set(items.map((item) => item.owner).filter(Boolean))).sort(
    (left, right) => left.localeCompare(right, interfaceLocale())
  );
  return [
    { label: '全部负责人', value: 'all' },
    ...owners.map((owner) => ({ label: owner, value: owner }))
  ];
}

function matchesSlaFilter(seconds: number, filter: RiskSlaFilter) {
  switch (filter) {
    case 'overdue':
      return seconds <= 0;
    case 'due30m':
      return seconds > 0 && seconds <= 1800;
    case 'due2h':
      return seconds > 1800 && seconds <= 7200;
    case 'later':
      return seconds > 7200;
    default:
      return true;
  }
}

function buildCounters(items: RiskTodoItem[]) {
  return {
    total: items.filter((item) => item.status !== 'closed').length,
    critical: items.filter((item) => item.severity === 'critical').length,
    warning: items.filter((item) => item.severity === 'warning').length,
    info: items.filter((item) => item.severity === 'info').length,
    overdue: items.filter((item) => item.slaSeconds <= 0 && item.status !== 'closed').length,
    review: items.filter((item) => item.status === 'review').length,
    unassigned: items.filter((item) => item.owner === '待分派').length,
    auditEvidence: items.reduce((sum, item) => sum + item.auditTrail.length, 0)
  };
}

function matchAuditTrail(entries: AuditEntry[], ...keys: string[]) {
  const validKeys = keys.filter(Boolean);
  return entries
    .filter((entry) => {
      const payload = JSON.stringify(entry.payload ?? {});
      return validKeys.some((key) => entry.resourceId === key || payload.includes(key));
    })
    .slice(0, 8);
}

function uniqueAuditTrail(entries: AuditEntry[]) {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
}

function applyRiskAuditState(item: RiskTodoItem): RiskTodoItem {
  const latestAction = item.auditTrail
    .filter(
      (entry) =>
        entry.action === 'observability.alert.action' && auditActionMatchesRisk(entry, item)
    )
    .sort(
      (left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
    )[0];
  if (!latestAction) return item;

  const requestPayload = actionRequestPayload(latestAction);
  const transition = typeof requestPayload.transition === 'string' ? requestPayload.transition : '';
  const action =
    typeof latestAction.payload?.action === 'string' ? latestAction.payload.action : '';
  const owner = typeof requestPayload.assignee === 'string' ? requestPayload.assignee.trim() : '';
  return {
    ...item,
    status: statusFromAuditAction(transition, action) ?? item.status,
    owner: owner || item.owner
  };
}

function auditActionMatchesRisk(entry: AuditEntry, item: RiskTodoItem) {
  if (item.alertKey && entry.resourceId === item.alertKey) return true;
  const requestPayload = actionRequestPayload(entry);
  return requestPayload.riskKey === item.key || requestPayload.riskSource === item.source;
}

function actionRequestPayload(entry: AuditEntry): Record<string, unknown> {
  const payload = entry.payload ?? {};
  const requestPayload = payload.requestPayload;
  return isRecord(requestPayload) ? requestPayload : payload;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function statusFromAuditAction(transition: string, action: string): RiskStatus | undefined {
  if (/closed|close/i.test(`${transition} ${action}`)) return 'closed';
  if (/review/i.test(transition)) return 'review';
  if (/processing|assigned|acknowledge/i.test(`${transition} ${action}`)) return 'processing';
  return undefined;
}

function isHighRiskAudit(entry: AuditEntry) {
  if (entry.action === 'observability.alert.action') return false;
  return /suspend|delete|quota|credential|alert|policy|role|permission/i.test(entry.action);
}

function ownerLabel(value: string) {
  const labels: Record<string, string> = {
    unassigned: '待分派',
    resourceOwner: '资源负责人'
  };
  return labels[value] ?? value;
}

function isRecordableRisk(item: RiskTodoItem) {
  return Boolean(
    item.alertKey && !item.alertKey.startsWith('usage:') && !item.alertKey.startsWith('audit:')
  );
}

function riskActionDisabledReason(item: RiskTodoItem, canManage: boolean) {
  if (!canManage) return '当前角色仅可查看风险证据，无法写入处置动作。';
  if (!item.alertKey) return '该风险缺少可追踪处置键，请进入来源页面处理。';
  if (!isRecordableRisk(item)) return '该风险来自用量或审计聚合，请进入来源页面完成处理。';
  return undefined;
}

function batchReviewReason(canManage: boolean, selectedCount: number, actionableCount: number) {
  if (!canManage) return '当前角色仅可查看风险证据，无法批量复核。';
  if (selectedCount === 0) return '请选择需要批量复核的风险项。';
  if (actionableCount === 0) return '已选风险均不能直接写入处置链路，请进入来源页面处理。';
  return undefined;
}

function sourceLabel(value: string) {
  const labels: Record<string, string> = {
    alertmanager: '告警通知',
    audit: '审计',
    prometheus: '指标采集',
    queue: '调度队列',
    runtime: '运行时',
    scheduler: '调度器',
    usage: '用量计量',
    observability: '可观测'
  };
  return labels[value] ?? value;
}

function riskImpactLabel(value: string) {
  const labels: Record<string, string> = {
    agentInstances: '运行实例',
    audit: '审计',
    capacity: '运行容量',
    configuration: '运行配置',
    notificationChannels: '告警通知渠道',
    platform: '平台',
    quota: '配额治理',
    schedulingQueue: '调度队列',
    usage: '用量计量',
    'usage / quota': '用量计量 / 配额治理'
  };
  return labels[value] ?? value;
}

function auditEventLabel(action: string) {
  if (/quota/i.test(action)) return '配额变更';
  if (/suspend/i.test(action)) return '租户冻结';
  if (/delete/i.test(action)) return '删除操作';
  if (/credential/i.test(action)) return '凭据变更';
  if (/role|permission/i.test(action)) return '权限变更';
  if (/policy/i.test(action)) return '策略变更';
  if (/alert/i.test(action)) return '告警配置变更';
  return '敏感操作';
}

function riskAuditActionLabel(entry: AuditEntry) {
  const payload = actionRequestPayload(entry);
  const transition = typeof payload.transition === 'string' ? payload.transition : '';
  const action = typeof payload.action === 'string' ? payload.action : '';
  const labelKey = transition || action || entry.action;
  const labels: Record<string, string> = {
    acknowledge: '标记处理中',
    assigned: '分派风险',
    batchReviewed: '批量复核通过',
    close: '关闭风险',
    closed: '关闭风险',
    note: '记录备注',
    processing: '标记处理中',
    reviewed: '复核通过'
  };
  return (
    labels[labelKey] ??
    (entry.action === 'observability.alert.action' ? '记录处置动作' : auditEventLabel(entry.action))
  );
}

function auditTraceUrl(scope: ObservabilityScope, entry: AuditEntry) {
  const params = new URLSearchParams();
  params.set('id', entry.id);
  params.set('action', entry.action);
  if (entry.resourceType) params.set('resourceType', entry.resourceType);
  if (entry.resourceId) params.set('resourceId', entry.resourceId);
  return `${scope === 'platform' ? '/center/audit' : '../audit'}?${params.toString()}`;
}

function severityColor(value: RiskSeverity) {
  return value === 'critical' ? 'red' : value === 'warning' ? 'gold' : 'blue';
}

function severityLabel(value: RiskSeverity) {
  return value === 'critical' ? '严重' : value === 'warning' ? '警告' : '提示';
}

function statusLabel(value: RiskStatus) {
  const labels: Record<RiskStatus, string> = {
    open: '待处理',
    processing: '处理中',
    review: '待复核',
    closed: '已关闭'
  };
  return labels[value];
}

function domainLabel(value: RiskDomain) {
  const labels: Record<RiskDomain, string> = {
    observability: '可观测',
    capacity: '容量调度',
    usage: '用量计量',
    audit: '审计复核'
  };
  return labels[value];
}

function SlaTag({ seconds }: { seconds: number }) {
  if (seconds <= 0) return <Tag color="red">已超时</Tag>;
  return <Tag color={seconds <= 1800 ? 'gold' : 'green'}>{formatDuration(seconds)}</Tag>;
}

function formatDuration(seconds: number) {
  if (seconds >= 86400) return `${Math.round(seconds / 86400)} 天`;
  if (seconds >= 3600) return `${Math.round(seconds / 3600)} 小时`;
  if (seconds >= 60) return `${Math.round(seconds / 60)} 分钟`;
  return `${seconds} 秒`;
}

function exportRisks(items: RiskTodoItem[]) {
  const header = [
    '风险项',
    '严重等级',
    '状态',
    '所属域',
    '负责人',
    '影响范围',
    '来源',
    'SLA',
    '创建时间'
  ];
  const rows = items.map((item) =>
    [
      item.title,
      severityLabel(item.severity),
      statusLabel(item.status),
      domainLabel(item.domain),
      item.owner,
      riskImpactLabel(item.impact),
      sourceLabel(item.source),
      formatDuration(item.slaSeconds),
      formatFullDateTime(item.createdAt)
    ].map(csvCell)
  );
  const csv = [header, ...rows].map((row) => row.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `risk-todo-${new Date().toISOString().slice(0, 10)}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function csvCell(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

function defaultRiskFilters(): RiskFilterForm {
  return {
    keyword: '',
    severity: 'all',
    status: 'all',
    domain: 'all',
    owner: 'all',
    sla: 'all',
    createdRange: undefined
  };
}

function normalizeRiskFilterValues(values: Partial<RiskFilterForm>): RiskFilterForm {
  const createdRange = values.createdRange;
  return {
    ...defaultRiskFilters(),
    ...values,
    createdRange: Array.isArray(createdRange) ? createdRange : undefined
  };
}

function riskFilterStorageKey(scope: ObservabilityScope) {
  return `tlaic.admin.risk-view.${scope}`;
}

function savedRiskFilters(scope: ObservabilityScope): RiskFilterForm {
  if (typeof window === 'undefined') return defaultRiskFilters();
  const raw = window.localStorage.getItem(riskFilterStorageKey(scope));
  if (!raw) return defaultRiskFilters();
  try {
    const saved = JSON.parse(raw) as SavedRiskFilterForm;
    return {
      ...defaultRiskFilters(),
      ...saved,
      createdRange: saved.createdRange
        ? [dayjs(saved.createdRange[0]), dayjs(saved.createdRange[1])]
        : undefined
    };
  } catch {
    return defaultRiskFilters();
  }
}

function saveRiskFilters(scope: ObservabilityScope, filters: RiskFilterForm) {
  const payload: SavedRiskFilterForm = {
    ...filters,
    createdRange: filters.createdRange
      ? [filters.createdRange[0].toISOString(), filters.createdRange[1].toISOString()]
      : undefined
  };
  window.localStorage.setItem(riskFilterStorageKey(scope), JSON.stringify(payload));
}
