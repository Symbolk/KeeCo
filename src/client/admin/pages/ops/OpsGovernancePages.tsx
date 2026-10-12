import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Progress,
  Space,
  Tag,
  Timeline,
  Tooltip,
  Typography
} from '@keeco/components/basic';
import type { ProColumns, ProFormInstance } from '@ant-design/pro-components';
import type { ColumnsType } from 'antd/es/table';
import {
  Bell,
  Download,
  FileSearch,
  Flame,
  Link2,
  MonitorUp,
  PlayCircle,
  Power,
  Search,
  ShieldAlert,
  Terminal,
  Workflow
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { ProPageContainer } from '@keeco/components/advanced';
import { AdminPageHeader } from '../../components/AdminPageHeader';
import { DataProTable } from '@keeco/components/advanced';
import { DataTable, DataTableBar, TableActionGroup } from '../../components/DataTable';
import { buildAuditActivitySummary, translateKnownOperationalText } from '../shared/auditDisplay';
import {
  type AuditEntry,
  type ObservabilityAlert,
  type ObservabilityAlertActionRequest,
  type ObservabilityActionPayload,
  type ObservabilityScope,
  type OpsActionRequest,
  type OpsAlertAction,
  type OpsAuditTrailRow,
  type OpsCapacityHeatmapCell,
  type OpsInstanceRow,
  type OpsMetric,
  type OpsNodePool,
  type OpsPayload,
  type OpsRuntimeEvent
} from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import {
  useOpsCapacityScheduling,
  useOpsInstancesRuntime,
  useOpsObservabilityAlerts,
  useOpsRuntimeEvents,
  useRecordObservabilityAlertAction,
  useRecordOpsCapacityAction,
  useRecordOpsRuntimeEventAction
} from '@keeco/shared/hooks';
import {
  CopyableText,
  QueryState,
  StatusTag,
  useResponsiveDrawerWidth
} from '@keeco/components/basic';

interface InstanceQueryForm {
  keyword?: string;
  tab: string;
}

const DEFAULT_INSTANCE_FILTERS: InstanceQueryForm = {
  keyword: '',
  tab: 'all'
};

const { Paragraph, Text, Title } = Typography;

interface OpsPageProps {
  scope: ObservabilityScope;
}

interface OpsActionState {
  title: string;
  action: string;
  resourceId?: string;
  dangerous?: boolean;
  payload?: OpsPayload;
}

const toneColor: Record<string, string> = {
  green: 'green',
  teal: 'cyan',
  blue: 'blue',
  orange: 'orange',
  red: 'red',
  warning: 'orange',
  critical: 'red',
  normal: 'green',
  info: 'blue',
  error: 'red'
};

function scopeKicker(scope: ObservabilityScope) {
  return scope === 'platform' ? '平台运行治理' : '租户运行治理';
}

const EVENT_LEVEL_META: Record<string, { label: string; color: string }> = {
  error: { label: '错误', color: 'red' },
  warning: { label: '警告', color: 'orange' },
  info: { label: '信息', color: 'blue' },
  critical: { label: '严重', color: 'red' },
  normal: { label: '正常', color: 'green' }
};

const EVENT_TYPE_LABELS: Record<string, string> = {
  instance: '实例运行时',
  agent: '智能体运行时',
  apiGateway: 'API 网关',
  audit: '操作审计'
};

const RUNTIME_EVENT_LABELS: Record<string, string> = {
  created: '实例已创建',
  starting: '实例启动中',
  started: '实例已启动',
  running: '实例运行中',
  restarted: '实例已重启',
  recreated: '实例已重建',
  stopping: '实例停止中',
  stopped: '实例已停止',
  suspended: '实例已挂起',
  resumed: '实例已恢复',
  queued: '实例排队中',
  scheduled: '实例已调度',
  degraded: '实例性能下降',
  unhealthy: '实例异常',
  failed: '实例运行失败',
  evicted: '实例被驱逐',
  missing: '实例缺失',
  recovering: '实例恢复中',
  gatewayRequestCompleted: '网关请求成功',
  gatewayRequestFailed: '网关请求失败'
};

const EVENT_RESOURCE_TYPE_LABELS: Record<string, string> = {
  agentInstance: '运行实例',
  agentInstances: '运行实例',
  capacity: '运行容量',
  schedulingQueue: '调度队列',
  notificationChannels: '通知渠道',
  configuration: '系统配置',
  gatewayRequest: '网关请求',
  apiGateway: 'API 网关',
  tenant: '租户',
  user: '成员'
};

const OPS_METRIC_META: Record<string, string> = {
  'runtime/audit/gateway': '实例 / 审计 / 网关',
  'level=warning/error': '仅统计警告与错误',
  requestId: '含请求关联',
  alertKey: '含告警关联',
  'observed_state=running': '运行中实例',
  'schedule_status=queued': '排队等待调度',
  'failed/unhealthy/missing': '失败 / 异常 / 缺失',
  instanceRuntimeEvents: '实例运行事件',
  'summary.alerts': '当前活跃告警',
  'severity=critical': '严重级别',
  'severity=warning': '警告级别',
  'alert_actions.silence': '已静默处理',
  'alert_actions.close': '已关闭处理',
  computeNodes: '计算节点',
  schedulingQueue: '调度队列',
  'node max(cpu,mem)': '节点 CPU / 内存峰值'
};

const ADMISSION_STATUS_META: Record<string, { label: string; color: string }> = {
  pass: { label: '通过', color: 'green' },
  fail: { label: '未通过', color: 'red' },
  warn: { label: '注意', color: 'orange' },
  pending: { label: '待定', color: 'default' }
};

const OBSERVABILITY_ALERT_TITLES: Record<string, string> = {
  'capacity.running.high': '运行容量接近上限',
  'scheduler.queue.waiting': '调度队列存在等待实例',
  'container.unhealthy.detected': '检测到异常运行容器',
  'metrics.collection.disabled': '指标采集未启用',
  'notification.channel.missing': '未启用告警通知渠道'
};

const OBSERVABILITY_ALERT_TEXT: Record<string, string> = {
  'No notification channel is enabled': '未启用告警通知渠道',
  'Alerts can be shown in the console, but no DingTalk, WeCom, webhook, or email channel is enabled.':
    '当前仅能在控制台查看告警，尚未启用钉钉、企业微信、接口回调或邮箱。',
  'Configure at least one notification channel for delivery acceptance.':
    '请至少配置一个告警通知渠道用于告警送达。',
  'Running capacity is high': '运行容量接近上限',
  'Running instances are approaching the configured capacity limit.':
    '运行实例正在接近已配置的容量上限。',
  'Instances are waiting in the scheduler queue': '调度队列存在等待实例',
  'One or more instances could not claim running capacity immediately.':
    '一个或多个实例暂时无法获得运行容量。',
  'Unhealthy runtime containers detected': '检测到异常运行容器',
  'Some instances report degraded, unhealthy, failed, or missing runtime state.':
    '部分实例上报降级、不健康、失败或缺失状态。',
  'Metrics collection is disabled': '指标采集未启用'
};

function observabilityAlertTitle(key: string, title: string) {
  const normalizedKey = key.replace(/^alert-/, '');
  return OBSERVABILITY_ALERT_TITLES[normalizedKey] ?? observabilityAlertText(title);
}

function observabilityAlertText(value: string) {
  const text = value.trim();
  return OBSERVABILITY_ALERT_TEXT[text] ?? translateKnownOperationalText(text);
}

function admissionStatusMeta(status: string) {
  return ADMISSION_STATUS_META[status] ?? { label: status || '未知', color: 'default' };
}

const EVENT_LEVEL_OPTIONS = [
  { label: '全部等级', value: 'all' },
  { label: '错误', value: 'error' },
  { label: '警告', value: 'warning' },
  { label: '信息', value: 'info' }
];

const EVENT_TYPE_OPTIONS = [
  { label: '全部类型', value: 'all' },
  { label: '实例运行时', value: 'instance' },
  { label: '智能体运行时', value: 'agent' },
  { label: 'API 网关', value: 'apiGateway' },
  { label: '操作审计', value: 'audit' }
];

interface RuntimeEventQuery {
  keyword?: string;
  level: string;
  eventType: string;
}

const RUNTIME_EVENT_QUERY_DEFAULTS: RuntimeEventQuery = {
  keyword: '',
  level: 'all',
  eventType: 'all'
};

function eventLevelMeta(level: string) {
  return EVENT_LEVEL_META[level] ?? { label: '未知等级', color: 'default' };
}

function eventTypeLabel(type: string) {
  return EVENT_TYPE_LABELS[type] ?? '其他事件';
}

function eventResourceTypeLabel(type?: string) {
  if (!type) return '关联对象';
  return EVENT_RESOURCE_TYPE_LABELS[type] ?? '关联对象';
}

function runtimeEventTitle(record: OpsRuntimeEvent) {
  const mapped = RUNTIME_EVENT_LABELS[record.event];
  if (mapped) return mapped;
  if (record.eventType === 'audit') {
    return buildAuditActivitySummary({
      id: record.id,
      action: record.event,
      resourceType: record.resourceType,
      resourceId: record.resourceId,
      payload: record.payload,
      createdAt: record.createdAt
    } as AuditEntry).title;
  }
  return record.event || '运行事件';
}

function translateMetricMeta(meta: string) {
  const mapped = OPS_METRIC_META[meta];
  if (mapped) return mapped;
  return translateKnownOperationalText(meta)
    .replace(/\bunits\b/gi, '计算单元')
    .replace(/\bMB\b/g, 'MB');
}

function capacitySuggestedActionLabel(action: string) {
  const labels: Record<string, string> = {
    reviewQueuedInstances: '复核排队实例',
    registerComputeNode: '登记计算节点',
    scaleOutComputeNodes: '扩容计算节点',
    repairUnhealthyRuntime: '修复异常运行实例',
    raisePriorityOrDrainIdleInstances: '提高优先级或释放空闲容量'
  };
  return labels[action] ?? '复核运行容量';
}

function capacitySimulationSubjectLabel(subject?: string) {
  if (!subject || subject === 'next-small-instance') return '下一小型实例准入检查';
  return subject;
}

function admissionDetailLabel(detail: string) {
  return detail.replace(/\bunits\b/gi, '计算单元');
}

function translateMetrics(metrics: OpsMetric[]) {
  return metrics.map((item) => ({ ...item, meta: translateMetricMeta(item.meta) }));
}

const ALERT_SOURCE_LABELS: Record<string, string> = {
  scheduler: '调度器',
  runtime: '运行时',
  prometheus: '指标采集',
  alertmanager: '告警通道',
  observability: '可观测',
  queue: '调度队列',
  gateway: 'API 网关',
  apiGateway: 'API 网关'
};

const ALERT_ACTION_LABELS: Record<string, string> = {
  acknowledge: '确认',
  silence: '静默',
  close: '关闭',
  reopen: '重新打开',
  assign: '分派',
  note: '记录备注'
};

const SECRET_STATUS_LABELS: Record<string, string> = {
  redacted: '已脱敏',
  mounted: '已挂载',
  active: '生效中',
  missing: '缺失',
  pending: '待挂载',
  expired: '已过期'
};

const EGRESS_MODE_LABELS: Record<string, string> = {
  restricted: '受限出网',
  open: '放行出网',
  none: '禁止出网',
  proxy: '代理出网',
  allowlist: '白名单出网'
};

const ALERT_SEVERITY_OPTIONS = [
  { label: '全部等级', value: 'all' },
  { label: '严重', value: 'critical' },
  { label: '错误', value: 'error' },
  { label: '警告', value: 'warning' },
  { label: '信息', value: 'info' }
];

interface AlertQuery {
  keyword?: string;
  severity: string;
}

const ALERT_QUERY_DEFAULTS: AlertQuery = { keyword: '', severity: 'all' };

function alertSourceLabel(source?: string) {
  if (!source) return '—';
  return ALERT_SOURCE_LABELS[source] ?? source;
}

function alertActionLabel(action?: string) {
  if (!action) return '—';
  return ALERT_ACTION_LABELS[action] ?? action;
}

function secretStatusLabel(status?: string) {
  if (!status) return '未知';
  return SECRET_STATUS_LABELS[status] ?? status;
}

function egressModeLabel(mode?: string) {
  if (!mode) return '—';
  return EGRESS_MODE_LABELS[mode] ?? mode;
}

function metricColor(tone: string) {
  return toneColor[tone] ?? 'blue';
}

function compactDate(value?: string) {
  if (!value) return '-';
  return formatFullDateTime(value);
}

function metricCards(metrics: OpsMetric[]) {
  return (
    <div className="ops-metric-grid">
      {metrics.map((item) => (
        <Card className="ops-metric-card" key={item.key}>
          <Text type="secondary">{item.label}</Text>
          <div className="ops-metric-value">
            <span>{item.value}</span>
            {item.unit ? <small>{item.unit}</small> : null}
          </div>
          <Tag color={metricColor(item.tone)}>{item.meta}</Tag>
        </Card>
      ))}
    </div>
  );
}

function stateTag(value?: string, tone?: string) {
  return <Tag color={metricColor(tone || value || 'blue')}>{value || '-'}</Tag>;
}

function jsonText(payload?: Record<string, unknown>) {
  if (!payload || Object.keys(payload).length === 0) return '{}';
  return JSON.stringify(payload, null, 2);
}

function auditTimeline(items: OpsAuditTrailRow[], resourceId?: string) {
  const scoped = resourceId ? items.filter((item) => item.resourceId === resourceId) : items;
  return (
    <Timeline
      items={scoped.slice(0, 8).map((item) => {
        const activity = buildAuditActivitySummary(item);
        return {
          color: activity.tone,
          content: (
            <Space orientation="vertical" size={2}>
              <Text strong title={`原始动作：${activity.action}`}>
                {activity.title}
              </Text>
              <Text type="secondary">
                {compactDate(item.createdAt)} ·{' '}
                <CopyableText value={item.actorEmail || item.actorId} fallback="-" />
              </Text>
            </Space>
          )
        };
      })}
    />
  );
}

function OpsActionModal({
  state,
  loading,
  onCancel,
  onSubmit
}: {
  state: OpsActionState | null;
  loading: boolean;
  onCancel: () => void;
  onSubmit: (body: OpsActionRequest) => void;
}) {
  const [form] = Form.useForm<{ reason?: string; acknowledged?: boolean }>();
  return (
    <Modal
      title={state?.title}
      open={Boolean(state)}
      okText="提交"
      cancelText="取消"
      confirmLoading={loading}
      onCancel={onCancel}
      onOk={() => {
        form.validateFields().then((values) => {
          if (!state) return;
          onSubmit({
            action: state.action,
            resourceId: state.resourceId,
            reason: values.reason,
            acknowledged: values.acknowledged,
            payload: state.payload
          });
        });
      }}
      afterOpenChange={(open) => {
        if (open) form.resetFields();
      }}
    >
      <Form form={form} layout="vertical">
        <Form.Item
          name="reason"
          label="原因"
          rules={state?.dangerous ? [{ required: true, message: '请输入操作原因' }] : undefined}
        >
          <Input.TextArea rows={3} />
        </Form.Item>
        {state?.dangerous ? (
          <Form.Item
            name="acknowledged"
            valuePropName="checked"
            rules={[
              {
                validator: (_, value) =>
                  value ? Promise.resolve() : Promise.reject(new Error('请确认风险'))
              }
            ]}
          >
            <Checkbox>确认执行高风险操作</Checkbox>
          </Form.Item>
        ) : null}
      </Form>
    </Modal>
  );
}

function filterInstanceRows(instances: OpsInstanceRow[], filters: InstanceQueryForm) {
  const search = filters.keyword?.trim().toLowerCase();
  const tab = filters.tab ?? 'all';
  return instances.filter((item) => {
    if (tab === 'running' && item.observedState !== 'running') return false;
    if (tab === 'queued' && item.scheduleStatus !== 'queued') return false;
    if (
      tab === 'abnormal' &&
      !['failed', 'unhealthy', 'missing', 'degraded'].includes(item.observedState)
    ) {
      return false;
    }
    if (tab === 'alert' && !item.alertKey) return false;
    if (search) {
      const haystack = [
        item.id,
        item.agentName,
        item.tenantName,
        item.tenantId,
        item.ownerLabel,
        item.image
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
}

export function InstancesRuntimeGovernancePage({ scope }: OpsPageProps) {
  const detailDrawerWidth = useResponsiveDrawerWidth('44vw');
  const { message } = App.useApp();
  const query = useOpsInstancesRuntime(scope);
  const action = useRecordOpsRuntimeEventAction(scope, {
    onSuccess: (result) => {
      message.success(
        result.expiresAt ? `已记录，权限到期 ${compactDate(result.expiresAt)}` : '操作已记录'
      );
    }
  });
  const queryFormRef = useRef<ProFormInstance<InstanceQueryForm> | undefined>(undefined);
  const [filters, setFilters] = useState<InstanceQueryForm>(DEFAULT_INSTANCE_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selected, setSelected] = useState<OpsInstanceRow | null>(null);
  const [actionState, setActionState] = useState<OpsActionState | null>(null);

  const runtimeTabs = query.data?.runtimeTabs ?? [];
  const allInstances = query.data?.instances ?? [];
  const filteredRows = useMemo(
    () => filterInstanceRows(allInstances, filters),
    [allInstances, filters]
  );

  const handleInstanceQuery = (values: InstanceQueryForm) => {
    setPage(1);
    setFilters({
      keyword: values.keyword?.trim() ?? '',
      tab: values.tab ?? 'all'
    });
  };

  const resetInstanceQuery = () => {
    queryFormRef.current?.setFieldsValue(DEFAULT_INSTANCE_FILTERS);
    setPage(1);
    setFilters(DEFAULT_INSTANCE_FILTERS);
  };

  const columns: ProColumns<OpsInstanceRow>[] = useMemo(
    () => [
      {
        title: '搜索',
        dataIndex: 'keyword',
        key: 'keyword',
        hideInTable: true,
        order: 2,
        fieldProps: {
          allowClear: true,
          placeholder: '实例 / 租户 / 所有人 / 镜像'
        }
      },
      {
        title: '视图',
        dataIndex: 'tab',
        key: 'tab',
        valueType: 'select',
        hideInTable: true,
        order: 1,
        fieldProps: {
          options: runtimeTabs.map((item) => ({
            label: `${item.label} ${item.count}`,
            value: item.key
          })),
          allowClear: false,
          popupMatchSelectWidth: false
        }
      },
      {
        title: '实例',
        dataIndex: 'id',
        key: 'id',
        search: false,
        width: 190,
        render: (_dom, record) => (
          <Space orientation="vertical" size={0}>
            <CopyableText strong value={record.id} />
            <Text type="secondary">{record.agentName}</Text>
          </Space>
        )
      },
      {
        title: '租户 / 所有人',
        key: 'tenantOwner',
        search: false,
        width: 190,
        render: (_dom, record) => (
          <Space orientation="vertical" size={0}>
            {record.tenantName ? (
              <Text>{record.tenantName}</Text>
            ) : (
              <CopyableText value={record.tenantId} />
            )}
            <Text type="secondary">{record.ownerLabel}</Text>
          </Space>
        )
      },
      {
        title: 'Runtime',
        key: 'runtime',
        search: false,
        width: 190,
        render: (_dom, record) => (
          <Space orientation="vertical" size={0}>
            <Text>{record.runtimeProvider}</Text>
            <Text type="secondary" ellipsis>
              {record.image}
            </Text>
          </Space>
        )
      },
      {
        title: '状态',
        key: 'status',
        search: false,
        width: 160,
        render: (_dom, record) => (
          <Space wrap size={4}>
            <StatusTag value={record.observedState} />
            {record.scheduleStatus ? <StatusTag value={record.scheduleStatus} /> : null}
          </Space>
        )
      },
      {
        title: '规格 / 资源',
        key: 'resources',
        search: false,
        width: 230,
        render: (_dom, record) => (
          <Space orientation="vertical" size={4} className="ops-resource-stack">
            <Text>{record.resourceProfile}</Text>
            <Progress percent={record.cpuPercent} size="small" showInfo={false} />
            <Progress percent={record.memoryPercent} size="small" showInfo={false} />
          </Space>
        )
      },
      {
        title: '事件 / 审计',
        key: 'eventsAudit',
        search: false,
        width: 120,
        render: (_dom, record) => (
          <Space orientation="vertical" size={0}>
            <Text>{record.eventCount} 事件</Text>
            <Text type="secondary">{record.auditCount} 审计</Text>
          </Space>
        )
      },
      {
        title: '操作',
        key: 'action',
        valueType: 'option',
        search: false,
        width: 250,
        fixed: 'right',
        render: (_dom, record) => (
          <Space size={4} wrap>
            <Tooltip title="详情">
              <Button icon={<FileSearch size={15} />} onClick={() => setSelected(record)} />
            </Tooltip>
            <Tooltip title="终端">
              <Button
                icon={<Terminal size={15} />}
                onClick={() =>
                  setActionState({
                    title: '申请终端访问',
                    action: 'terminalAccess',
                    resourceId: record.id,
                    dangerous: true
                  })
                }
              />
            </Tooltip>
            <Tooltip title="导出日志">
              <Button
                icon={<Download size={15} />}
                onClick={() =>
                  setActionState({
                    title: '导出实例日志',
                    action: 'exportLogs',
                    resourceId: record.id
                  })
                }
              />
            </Tooltip>
            <Tooltip title="强制停止">
              <Button
                danger
                icon={<Power size={15} />}
                onClick={() =>
                  setActionState({
                    title: '强制停止实例',
                    action: 'forceStop',
                    resourceId: record.id,
                    dangerous: true
                  })
                }
              />
            </Tooltip>
          </Space>
        )
      }
    ],
    [runtimeTabs]
  );

  const pageData = query.data;

  return (
    <ProPageContainer
      surface="admin"
      className={`ops-instances-runtime-page ops-instances-runtime-page-${scope}`}
    >
      <DataProTable<OpsInstanceRow, InstanceQueryForm>
        rowKey="id"
        className="ops-instances-runtime-table"
        columns={columns}
        dataSource={query.error ? [] : filteredRows}
        loading={query.isLoading}
        listTitle="运行实例"
        total={filteredRows.length}
        totalUnit="个"
        columnsStateKey={`${scope}-instances-runtime-protable-v1`}
        loadError={
          query.error
            ? {
                message: '运行实例加载失败',
                onRetry: () => {
                  void query.refetch();
                }
              }
            : null
        }
        formRef={queryFormRef}
        form={{
          initialValues: {
            keyword: filters.keyword ?? '',
            tab: filters.tab
          }
        }}
        onSubmit={handleInstanceQuery}
        onReset={resetInstanceQuery}
        options={{
          reload: () => {
            void query.refetch();
          }
        }}
        pagination={{
          current: page,
          pageSize,
          total: filteredRows.length
        }}
        onChange={(pagination) => {
          setPage(pagination.current ?? page);
          setPageSize(pagination.pageSize ?? pageSize);
        }}
        locale={{
          emptyText: '暂无符合条件的运行实例'
        }}
      />

      <Drawer
        size={detailDrawerWidth}
        title="运行时详情"
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
      >
        {selected && pageData ? (
          <Space orientation="vertical" size="large" className="ops-drawer-stack">
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="容器">
                <CopyableText value={selected.containerId} fallback="-" />
              </Descriptions.Item>
              <Descriptions.Item label="路由">{selected.stableUrl || '-'}</Descriptions.Item>
              <Descriptions.Item label="数据卷">{selected.dataVolumeName || '-'}</Descriptions.Item>
              <Descriptions.Item label="网络">
                {egressModeLabel(selected.networkPolicy.egressMode)} ·{' '}
                {selected.networkPolicy.privateCidr}
              </Descriptions.Item>
            </Descriptions>
            <div>
              <Title level={5}>挂载凭据</Title>
              <Space wrap>
                {selected.mountedSecrets.map((secret) => (
                  <Tag key={secret.name} color="purple">
                    {secret.name}：{secretStatusLabel(secret.status)}
                  </Tag>
                ))}
              </Space>
            </div>
            <div>
              <Title level={5}>运行事件</Title>
              <Timeline
                items={pageData.events
                  .filter((event) => event.resourceId === selected.id)
                  .slice(0, 8)
                  .map((event) => ({
                    color: eventLevelMeta(event.level).color,
                    content: (
                      <Space orientation="vertical" size={2}>
                        <Text strong title={`原始事件：${event.event}`}>
                          {runtimeEventTitle(event)}
                        </Text>
                        <Text type="secondary">{compactDate(event.createdAt)}</Text>
                        <Text>{event.message}</Text>
                      </Space>
                    )
                  }))}
              />
            </div>
            <div>
              <Title level={5}>审计</Title>
              {auditTimeline(pageData.auditTrail, selected.id)}
            </div>
          </Space>
        ) : null}
      </Drawer>
      <OpsActionModal
        state={actionState}
        loading={action.isPending}
        onCancel={() => setActionState(null)}
        onSubmit={(body) => {
          action.mutate(body);
          setActionState(null);
        }}
      />
    </ProPageContainer>
  );
}

export function CapacitySchedulingGovernancePage({ scope }: OpsPageProps) {
  const { message } = App.useApp();
  const query = useOpsCapacityScheduling(scope);
  const action = useRecordOpsCapacityAction(scope, {
    onSuccess: () => message.success('容量动作已记录')
  });
  const [actionState, setActionState] = useState<OpsActionState | null>(null);

  return (
    <section className="ops-governance-page">
      <AdminPageHeader kicker={scopeKicker(scope)} title="容量与调度治理" />
      <QueryState
        isLoading={query.isLoading}
        error={query.error}
        data={query.data}
        isEmpty={() => false}
        onRetry={() => query.refetch()}
      >
        {(data) => {
          const nodePools = data.nodePools ?? [];
          const heatmap = data.heatmap ?? [];
          const queue = data.queue ?? [];
          const admissionChecks = data.simulation?.admissionChecks ?? [];
          const suggestedActions = data.simulation?.suggestedActions ?? [];
          const nodeColumns: ColumnsType<OpsNodePool> = [
            { title: '节点池', dataIndex: 'name', width: 180 },
            { title: '区域', dataIndex: 'region', width: 110 },
            {
              title: '在线',
              width: 110,
              render: (_, record) => `${record.onlineNodeCount}/${record.nodeCount}`
            },
            {
              title: 'CPU',
              width: 180,
              render: (_, record) => (
                <Progress
                  percent={percentOf(record.cpuUnitsUsed, record.cpuUnitsTotal)}
                  size="small"
                />
              )
            },
            {
              title: '内存',
              width: 180,
              render: (_, record) => (
                <Progress
                  percent={percentOf(record.memoryMbUsed, record.memoryMbTotal)}
                  size="small"
                />
              )
            },
            {
              title: '压力',
              width: 110,
              render: (_, record) => stateTag(`${record.pressurePercent}%`, record.pressureLevel)
            },
            {
              title: '操作',
              width: 180,
              render: (_, record) => (
                <TableActionGroup
                  maxVisible={2}
                  actions={[
                    {
                      key: 'scale',
                      label: '扩容',
                      ariaLabel: '扩容节点池',
                      icon: <MonitorUp size={15} />,
                      onClick: () =>
                        setActionState({
                          title: '扩容节点池',
                          action: 'scaleOut',
                          resourceId: record.id
                        })
                    },
                    {
                      key: 'drain',
                      label: '节点排空',
                      ariaLabel: '节点排空',
                      icon: <Workflow size={15} />,
                      danger: true,
                      onClick: () =>
                        setActionState({
                          title: '节点排空',
                          action: 'drainNode',
                          resourceId: record.id,
                          dangerous: true
                        })
                    }
                  ]}
                />
              )
            }
          ];
          const queueColumns: ColumnsType<(typeof queue)[number]> = [
            { title: '实例', dataIndex: 'instanceId', width: 170 },
            { title: '租户', dataIndex: 'tenantName', width: 160 },
            { title: '规格', dataIndex: 'resourceProfile', width: 100 },
            {
              title: '阻塞原因',
              dataIndex: 'reason',
              width: 240,
              render: (value: string) => translateKnownOperationalText(value || '') || '—'
            },
            { title: '优先级', dataIndex: 'priority', width: 90 },
            {
              title: '等待',
              width: 100,
              render: (_, record) => `${record.waitSeconds}s`
            },
            {
              title: '操作',
              width: 150,
              render: (_, record) => (
                <TableActionGroup
                  actions={[
                    {
                      key: 'rerun',
                      label: '重跑准入',
                      ariaLabel: '重跑准入检查',
                      icon: <PlayCircle size={15} />,
                      onClick: () =>
                        setActionState({
                          title: '重跑准入检查',
                          action: 'rerunAdmission',
                          resourceId: record.instanceId,
                          payload: { queueId: record.id }
                        })
                    }
                  ]}
                />
              )
            }
          ];
          return (
            <>
              {metricCards(translateMetrics(data.metrics))}
              <div className="ops-split-layout">
                <Card className="ops-panel" title="节点容量">
                  <DataTable<OpsNodePool>
                    rowKey="id"
                    columns={nodeColumns}
                    dataSource={nodePools}
                    pagination={false}
                    scroll={{ x: 960 }}
                  />
                </Card>
                <Card className="ops-panel" title="调度模拟">
                  <Space orientation="vertical" size="middle" className="ops-drawer-stack">
                    <Text strong>{capacitySimulationSubjectLabel(data.simulation?.subject)}</Text>
                    {admissionChecks.map((check) => {
                      const status = admissionStatusMeta(check.status);
                      return (
                        <div className="ops-check-row" key={check.key}>
                          <Tag color={status.color}>{status.label}</Tag>
                          <span>{check.label}</span>
                          <Text type="secondary">{admissionDetailLabel(check.detail)}</Text>
                        </div>
                      );
                    })}
                    <div className="ops-action-list">
                      {suggestedActions.length > 0 ? (
                        suggestedActions.map((item) => (
                          <Tag color="blue" key={item}>
                            {capacitySuggestedActionLabel(item)}
                          </Tag>
                        ))
                      ) : (
                        <Text type="secondary">当前无需执行额外容量动作</Text>
                      )}
                    </div>
                  </Space>
                </Card>
              </div>
              <Card className="ops-panel" title="容量热力图">
                {heatmap.length > 0 ? (
                  <div className="ops-heatmap">
                    {heatmap.map((cell) => (
                      <HeatmapCell cell={cell} key={`${cell.nodePoolId}-${cell.resource}`} />
                    ))}
                  </div>
                ) : (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="尚未登记计算节点，暂无节点资源分布"
                  />
                )}
              </Card>
              <Card className="ops-panel">
                <DataTableBar
                  title="调度队列"
                  description="等待准入的实例与阻塞原因"
                  total={queue.length}
                />
                <DataTable
                  rowKey="id"
                  columns={queueColumns}
                  dataSource={queue}
                  pagination={queue.length > 8 ? { pageSize: 8, hideOnSinglePage: true } : false}
                  scroll={{ x: 1000 }}
                />
              </Card>
              <OpsActionModal
                state={actionState}
                loading={action.isPending}
                onCancel={() => setActionState(null)}
                onSubmit={(body) => {
                  action.mutate(body);
                  setActionState(null);
                }}
              />
            </>
          );
        }}
      </QueryState>
    </section>
  );
}

export function ObservabilityAlertsGovernancePage({ scope }: OpsPageProps) {
  const { message } = App.useApp();
  const queryFormRef = useRef<ProFormInstance<AlertQuery> | undefined>(undefined);
  const query = useOpsObservabilityAlerts(scope);
  const recordAlert = useRecordObservabilityAlertAction(scope, {
    onSuccess: () => message.success('告警动作已记录')
  });
  const [closeAlert, setCloseAlert] = useState<ObservabilityAlert | null>(null);
  const [alertFilters, setAlertFilters] = useState<AlertQuery>(ALERT_QUERY_DEFAULTS);

  const alerts = query.error ? [] : (query.data?.alerts ?? []);
  const alertActions = query.data?.alertActions ?? [];
  const riskTodos = query.data?.summary.riskTodos ?? [];

  const filteredAlerts = useMemo(() => {
    const alertKeyword = alertFilters.keyword?.trim().toLowerCase();
    return alerts.filter((alert) => {
      if (alertFilters.severity !== 'all' && alert.severity !== alertFilters.severity) {
        return false;
      }
      if (alertKeyword) {
        const haystack = [
          alert.title,
          alert.key,
          alert.resourceType,
          alert.source,
          alert.suggestedAction
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(alertKeyword)) return false;
      }
      return true;
    });
  }, [alertFilters, alerts]);

  const submitAlertAction = (alert: ObservabilityAlert, body: ObservabilityAlertActionRequest) => {
    recordAlert.mutate({ alertKey: alert.key, body });
  };

  const applyAlertQuery = (values: AlertQuery) => {
    setAlertFilters({
      keyword: values.keyword?.trim() ?? '',
      severity: values.severity ?? 'all'
    });
  };

  const resetAlertQuery = () => {
    queryFormRef.current?.setFieldsValue(ALERT_QUERY_DEFAULTS);
    setAlertFilters(ALERT_QUERY_DEFAULTS);
  };

  const alertColumns: ProColumns<ObservabilityAlert>[] = useMemo(
    () => [
      {
        title: '关键词',
        dataIndex: 'keyword',
        key: 'keyword',
        hideInTable: true,
        order: 2,
        fieldProps: {
          allowClear: true,
          prefix: <Search size={14} aria-hidden />,
          placeholder: '告警 / 资源 / 来源'
        }
      },
      {
        title: '告警',
        dataIndex: 'title',
        key: 'title',
        search: false,
        render: (_dom, record) => (
          <Space orientation="vertical" size={0}>
            <Text strong>{observabilityAlertTitle(record.key, record.title)}</Text>
            <Text type="secondary">{record.key}</Text>
          </Space>
        )
      },
      {
        title: '来源',
        dataIndex: 'source',
        key: 'source',
        search: false,
        render: (_dom, record) => alertSourceLabel(record.source)
      },
      {
        title: '等级',
        dataIndex: 'severity',
        key: 'severity',
        valueType: 'select',
        order: 1,
        fieldProps: {
          options: ALERT_SEVERITY_OPTIONS,
          allowClear: false
        },
        render: (_dom, record) => {
          const meta = eventLevelMeta(record.severity);
          return <Tag color={meta.color}>{meta.label}</Tag>;
        }
      },
      {
        title: '资源',
        dataIndex: 'resourceType',
        key: 'resourceType',
        search: false,
        render: (_dom, record) => eventResourceTypeLabel(record.resourceType)
      },
      {
        title: '建议动作',
        dataIndex: 'suggestedAction',
        key: 'suggestedAction',
        search: false,
        render: (_dom, record) => observabilityAlertText(record.suggestedAction || '') || '—'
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
                key: 'acknowledge',
                label: '确认',
                icon: <Bell size={15} />,
                onClick: () =>
                  submitAlertAction(record, { action: 'acknowledge', note: 'acknowledged' })
              },
              {
                key: 'silence',
                label: '静默',
                icon: <ShieldAlert size={15} />,
                onClick: () =>
                  submitAlertAction(record, {
                    action: 'silence',
                    note: 'silenced from governance console',
                    payload: { durationMinutes: 60 }
                  })
              },
              {
                key: 'close',
                label: '关闭',
                icon: <Flame size={15} />,
                danger: true,
                onClick: () => setCloseAlert(record)
              }
            ]}
          />
        )
      }
    ],
    []
  );

  const actionColumns: ProColumns<OpsAlertAction>[] = useMemo(
    () => [
      { title: '告警', dataIndex: 'alertKey', key: 'alertKey', search: false },
      {
        title: '动作',
        dataIndex: 'action',
        key: 'action',
        search: false,
        render: (_dom, record) => alertActionLabel(record.action)
      },
      {
        title: '处理人',
        dataIndex: 'actorEmail',
        key: 'actorEmail',
        search: false,
        render: (_dom, record) => record.actorEmail || '系统'
      },
      { title: '备注', dataIndex: 'note', key: 'note', search: false },
      {
        title: '时间',
        dataIndex: 'createdAt',
        key: 'createdAt',
        search: false,
        render: (_dom, record) => compactDate(record.createdAt)
      }
    ],
    []
  );

  return (
    <ProPageContainer
      surface="admin"
      className={`ops-governance-page ops-observability-alerts-page-${scope}`}
    >
      <DataProTable<ObservabilityAlert, AlertQuery>
        rowKey="key"
        className="ops-observability-alerts-table"
        columns={alertColumns}
        dataSource={filteredAlerts}
        loading={query.isLoading}
        listTitle="告警队列"
        total={filteredAlerts.length}
        totalUnit="条"
        columnsStateKey={`${scope}-observability-alerts-protable-v1`}
        loadError={
          query.error
            ? {
                message: '告警列表加载失败',
                onRetry: () => {
                  void query.refetch();
                }
              }
            : null
        }
        formRef={queryFormRef}
        form={{ initialValues: ALERT_QUERY_DEFAULTS }}
        onSubmit={applyAlertQuery}
        onReset={resetAlertQuery}
        options={{
          reload: () => {
            void query.refetch();
          }
        }}
        pagination={{ pageSize: 8 }}
        locale={{ emptyText: '暂无告警' }}
      />

      <div className="ops-split-layout">
        <DataProTable<OpsAlertAction>
          rowKey="id"
          className="ops-alert-actions-table"
          columns={actionColumns}
          dataSource={query.error ? [] : alertActions}
          loading={query.isLoading}
          listTitle="处理时间线"
          total={alertActions.length}
          totalUnit="条"
          search={false}
          options={false}
          columnsStateKey={`${scope}-observability-alert-actions-protable-v1`}
          pagination={{ pageSize: 6 }}
          locale={{ emptyText: '暂无处理记录' }}
        />
        <Card className="ops-panel" title="风险回流">
          {riskTodos.length === 0 ? (
            <Empty description="暂无风险回流" image={Empty.PRESENTED_IMAGE_SIMPLE} />
          ) : (
            <Space orientation="vertical" size="small" className="ops-drawer-stack">
              {riskTodos.slice(0, 8).map((risk) => (
                <Alert
                  key={risk.key}
                  type={risk.severity === 'critical' ? 'error' : 'warning'}
                  showIcon
                  title={observabilityAlertTitle(risk.key, risk.title)}
                  description={observabilityAlertText(risk.evidence)}
                />
              ))}
            </Space>
          )}
        </Card>
      </div>

      <CloseAlertModal
        alert={closeAlert}
        loading={recordAlert.isPending}
        onCancel={() => setCloseAlert(null)}
        onSubmit={(alert, payload) => {
          submitAlertAction(alert, {
            action: 'close',
            note: String(payload.conclusion),
            payload
          });
          setCloseAlert(null);
        }}
      />
    </ProPageContainer>
  );
}

export function RuntimeEventsGovernancePage({ scope }: OpsPageProps) {
  const eventDrawerWidth = useResponsiveDrawerWidth('48vw');
  const { message } = App.useApp();
  const queryFormRef = useRef<ProFormInstance<RuntimeEventQuery> | undefined>(undefined);
  const query = useOpsRuntimeEvents(scope);
  const action = useRecordOpsRuntimeEventAction(scope, {
    onSuccess: () => message.success('事件动作已记录')
  });
  const [selected, setSelected] = useState<OpsRuntimeEvent | null>(null);
  const [actionState, setActionState] = useState<OpsActionState | null>(null);
  const [filters, setFilters] = useState<RuntimeEventQuery>(RUNTIME_EVENT_QUERY_DEFAULTS);

  const events = query.error ? [] : (query.data?.events ?? []);
  const auditTrail = query.data?.auditTrail ?? [];

  const filteredEvents = useMemo(() => {
    return events.filter((event) => {
      if (filters.level !== 'all' && event.level !== filters.level) return false;
      if (filters.eventType !== 'all' && event.eventType !== filters.eventType) return false;
      const keyword = filters.keyword?.trim().toLowerCase();
      if (keyword) {
        const haystack = [
          runtimeEventTitle(event),
          event.event,
          event.message,
          event.resourceName,
          event.resourceId,
          event.requestId,
          event.alertKey
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(keyword)) return false;
      }
      return true;
    });
  }, [events, filters]);

  const applyQuery = (values: RuntimeEventQuery) => {
    setFilters({
      keyword: values.keyword?.trim() ?? '',
      level: values.level ?? 'all',
      eventType: values.eventType ?? 'all'
    });
  };

  const resetQuery = () => {
    queryFormRef.current?.setFieldsValue(RUNTIME_EVENT_QUERY_DEFAULTS);
    setFilters(RUNTIME_EVENT_QUERY_DEFAULTS);
  };

  const eventColumns: ProColumns<OpsRuntimeEvent>[] = useMemo(
    () => [
      {
        title: '关键词',
        dataIndex: 'keyword',
        key: 'keyword',
        hideInTable: true,
        order: 3,
        fieldProps: {
          allowClear: true,
          prefix: <Search size={14} aria-hidden />,
          placeholder: '事件 / 消息 / 资源 / 请求'
        }
      },
      {
        title: '事件',
        dataIndex: 'event',
        key: 'event',
        search: false,
        render: (_dom, record) => (
          <Space orientation="vertical" size={0}>
            <Text strong title={`原始事件：${record.event}`}>
              {runtimeEventTitle(record)}
            </Text>
            <Text type="secondary">{eventTypeLabel(record.eventType)}</Text>
          </Space>
        )
      },
      {
        title: '等级',
        dataIndex: 'level',
        key: 'level',
        valueType: 'select',
        order: 2,
        fieldProps: {
          options: EVENT_LEVEL_OPTIONS,
          allowClear: false
        },
        render: (_dom, record) => {
          const meta = eventLevelMeta(record.level);
          return <Tag color={meta.color}>{meta.label}</Tag>;
        }
      },
      {
        title: '类型',
        dataIndex: 'eventType',
        key: 'eventType',
        valueType: 'select',
        hideInTable: true,
        order: 1,
        fieldProps: {
          options: EVENT_TYPE_OPTIONS,
          allowClear: false
        }
      },
      {
        title: '资源',
        key: 'resource',
        search: false,
        render: (_dom, record) => (
          <Space orientation="vertical" size={0}>
            {record.resourceName ? (
              <Text>{record.resourceName}</Text>
            ) : (
              <CopyableText value={record.resourceId} fallback="-" />
            )}
            <Text type="secondary">{eventResourceTypeLabel(record.resourceType)}</Text>
          </Space>
        )
      },
      {
        title: '关联',
        key: 'relation',
        search: false,
        render: (_dom, record) => (
          <Space orientation="vertical" size={4}>
            {record.alertKey ? (
              <Tag color="orange" title={`告警：${record.alertKey}`}>
                已关联告警
              </Tag>
            ) : (
              <Text type="secondary">—</Text>
            )}
            {record.requestId ? (
              <Tag color="blue" title={`请求：${record.requestId}`}>
                含请求
              </Tag>
            ) : null}
          </Space>
        )
      },
      {
        title: '时间',
        dataIndex: 'createdAt',
        key: 'createdAt',
        search: false,
        render: (_dom, record) => compactDate(record.createdAt)
      },
      {
        title: '操作',
        key: 'action',
        search: false,
        fixed: 'right',
        render: (_dom, record) => (
          <TableActionGroup
            maxVisible={1}
            actions={[
              {
                key: 'link',
                label: '关联告警',
                ariaLabel: '关联告警',
                icon: <Link2 size={15} />,
                onClick: () =>
                  setActionState({
                    title: '关联告警',
                    action: 'linkAlert',
                    resourceId: record.id
                  })
              },
              {
                key: 'export',
                label: '导出事件',
                ariaLabel: '导出事件',
                icon: <Download size={15} />,
                onClick: () =>
                  setActionState({
                    title: '导出事件',
                    action: 'exportEvent',
                    resourceId: record.id
                  })
              },
              {
                key: 'reveal',
                label: '查看敏感载荷',
                ariaLabel: '查看敏感载荷',
                icon: <ShieldAlert size={15} />,
                danger: true,
                onClick: () =>
                  setActionState({
                    title: '查看敏感载荷',
                    action: 'revealPayload',
                    resourceId: record.id,
                    dangerous: true
                  })
              }
            ]}
          />
        )
      }
    ],
    []
  );

  return (
    <ProPageContainer
      surface="admin"
      className={`ops-governance-page ops-runtime-events-page-${scope}`}
    >
      <DataProTable<OpsRuntimeEvent, RuntimeEventQuery>
        rowKey="id"
        className="ops-runtime-events-table"
        columns={eventColumns}
        dataSource={filteredEvents}
        loading={query.isLoading}
        listTitle="运行事件"
        total={filteredEvents.length}
        totalUnit="条"
        columnsStateKey={`${scope}-runtime-events-protable-v1`}
        loadError={
          query.error
            ? {
                message: '运行事件加载失败',
                onRetry: () => {
                  void query.refetch();
                }
              }
            : null
        }
        formRef={queryFormRef}
        form={{ initialValues: RUNTIME_EVENT_QUERY_DEFAULTS }}
        onSubmit={applyQuery}
        onReset={resetQuery}
        options={{
          reload: () => {
            void query.refetch();
          }
        }}
        rowClassName="admin-row-clickable"
        onRow={(record) => ({ onClick: () => setSelected(record) })}
        pagination={{ pageSize: 10 }}
        locale={{ emptyText: '暂无运行事件' }}
      />

      <Drawer
        size={eventDrawerWidth}
        title="事件详情"
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
      >
        {selected ? (
          <Space orientation="vertical" size="large" className="ops-drawer-stack">
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="事件">
                <Space orientation="vertical" size={0}>
                  <Text strong title={`原始事件：${selected.event}`}>
                    {runtimeEventTitle(selected)}
                  </Text>
                  <Text type="secondary">
                    {eventTypeLabel(selected.eventType)} · {eventLevelMeta(selected.level).label}
                  </Text>
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="资源">
                <Space orientation="vertical" size={0}>
                  {selected.resourceName ? (
                    <Text>{selected.resourceName}</Text>
                  ) : (
                    <CopyableText value={selected.resourceId} fallback="-" />
                  )}
                  <Text type="secondary">{eventResourceTypeLabel(selected.resourceType)}</Text>
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="请求 ID">
                <CopyableText value={selected.requestId} fallback="-" />
              </Descriptions.Item>
              <Descriptions.Item label="Trace ID">
                <CopyableText value={selected.traceId} fallback="-" />
              </Descriptions.Item>
              <Descriptions.Item label="关联告警">
                {selected.alertKey ? <CopyableText value={selected.alertKey} /> : '未关联告警'}
              </Descriptions.Item>
            </Descriptions>
            <div>
              <Title level={5}>事件说明</Title>
              <Paragraph>{selected.message}</Paragraph>
            </div>
            <div>
              <Title level={5}>事件载荷</Title>
              {selected.payloadRedacted ? (
                <Text type="secondary">
                  敏感字段已脱敏；如需完整载荷，请通过操作列的「查看敏感载荷」按审计流程申请。
                </Text>
              ) : null}
              <pre className="ops-payload">{jsonText(selected.payload)}</pre>
            </div>
            <div>
              <Title level={5}>审计</Title>
              {auditTimeline(auditTrail, selected.id)}
            </div>
          </Space>
        ) : null}
      </Drawer>
      <OpsActionModal
        state={actionState}
        loading={action.isPending}
        onCancel={() => setActionState(null)}
        onSubmit={(body) => {
          action.mutate(body);
          setActionState(null);
        }}
      />
    </ProPageContainer>
  );
}

function HeatmapCell({ cell }: { cell: OpsCapacityHeatmapCell }) {
  return (
    <div className={`ops-heatmap-cell ops-heatmap-cell-${cell.tone}`}>
      <Text strong>{cell.nodePool}</Text>
      <span>{cell.resource}</span>
      <b>{cell.percent}%</b>
      <small>{cell.label}</small>
    </div>
  );
}

function CloseAlertModal({
  alert,
  loading,
  onCancel,
  onSubmit
}: {
  alert: ObservabilityAlert | null;
  loading: boolean;
  onCancel: () => void;
  onSubmit: (alert: ObservabilityAlert, payload: ObservabilityActionPayload) => void;
}) {
  const [form] = Form.useForm<Record<string, string>>();
  return (
    <Modal
      title="关闭告警"
      open={Boolean(alert)}
      okText="关闭"
      cancelText="取消"
      confirmLoading={loading}
      onCancel={onCancel}
      onOk={() => {
        form.validateFields().then((values) => {
          if (alert) onSubmit(alert, values);
        });
      }}
      afterOpenChange={(open) => {
        if (open) form.resetFields();
      }}
    >
      <Form form={form} layout="vertical">
        <Form.Item name="rootCause" label="根因" rules={[{ required: true }]}>
          <Input.TextArea rows={2} />
        </Form.Item>
        <Form.Item name="conclusion" label="结论" rules={[{ required: true }]}>
          <Input.TextArea rows={2} />
        </Form.Item>
        <Form.Item name="evidenceLink" label="证据链接" rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item name="prevention" label="预防措施" rules={[{ required: true }]}>
          <Input.TextArea rows={2} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function percentOf(used: number, limit: number) {
  if (!limit || used <= 0) return 0;
  return Math.min(100, Math.round((used / limit) * 100));
}
