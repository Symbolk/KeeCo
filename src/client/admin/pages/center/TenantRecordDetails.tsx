import { useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Alert,
  App,
  Button,
  Checkbox,
  CopyableText,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  QueryState,
  StatusTag,
  Typography
} from '@keeco/components/basic';
import { ComparisonSummary } from '@keeco/components/advanced';
import { useCan } from '@keeco/shared/auth';
import type { TenantDTO, TenantQuota, UpdateTenantQuotaRequest } from '@keeco/shared/api';
import { formatCostByCurrency, formatFullDateTime, formatTokens } from '@keeco/shared/domain';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import {
  useCenterAudit,
  useCenterTenantQuota,
  useTenantsTable,
  useUpdateCenterTenantQuota,
  useUpdateTenant
} from '@keeco/shared/hooks';
import { buildAuditActivitySummary } from '../shared/auditDisplay';
import { rebaseAdminHref, tenantRoute } from '../../routing';
import { TenantDraftGuard } from './TenantDraftGuard';

const { Text } = Typography;

interface TenantEditForm {
  name: string;
}

interface TenantQuotaForm {
  maxUsers: number;
  maxInstances: number;
  maxRunningInstances: number;
  billingCycleDay: number;
  monthlyTokenLimit: number;
  monthlyCostLimitYuan: number;
  reason: string;
  acknowledged: boolean;
}

export function TenantRecordDetails({ id, onClose }: { id: string; onClose: () => void }) {
  const { pathname } = useLocation();
  const canViewAudit = useCan('platform.audit.view');
  const [action, setAction] = useState<TenantRecordAction | null>(null);
  const detail = useTenantsTable({ page: 1, pageSize: 1, id });
  const tenant = detail.data?.data.find((row) => row.id === id);
  const consoleHref = rebaseAdminHref(
    tenantRoute(id),
    pathname.startsWith('/platform') ? '/console' : '/tenant'
  );
  const audit = useCenterAudit(
    { enabled: Boolean(tenant && !detail.error && canViewAudit) },
    { tenantId: tenant?.id, limit: 3 }
  );
  return (
    <>
      <Drawer
        overlaySize="standard"
        title={
          tenant && !detail.error ? (
            <div className="tenant-drawer-title">
              {tenant.name}
              <StatusTag value={tenant.status} />
            </div>
          ) : (
            '企业详情'
          )
        }
        open
        onClose={onClose}
        footer={
          tenant &&
          !detail.error && (
            <div className="tenant-drawer-footer">
              <Button variant="outlined" onClick={() => setAction({ kind: 'edit', tenant })}>
                修改名称
              </Button>
              <Button variant="outlined" onClick={() => setAction({ kind: 'quota', tenant })}>
                调整配额
              </Button>
              <Button
                type="primary"
                disabled={tenant.status === 'suspended'}
                onClick={() => window.open(consoleHref, '_blank', 'noopener,noreferrer')}
              >
                进入控制台
              </Button>
            </div>
          )
        }
      >
        <QueryState
          isLoading={detail.isLoading}
          isEmpty={(record) => !record}
          data={tenant}
          error={detail.error}
          onRetry={() => void detail.refetch()}
          emptyDescription="企业不存在或已不可见"
        >
          {(tenant) => (
            <div className="tenant-drawer-content">
              <div className="tenant-drawer-id">
                <span>企业 ID</span>
                <CopyableText value={tenant.id} />
              </div>
              <section className="tenant-drawer-facts">
                <Fact label="创建时间" value={formatFullDateTime(tenant.createdAt)} />
                <Fact label="更新时间" value={formatFullDateTime(tenant.updatedAt)} />
              </section>

              <section className="tenant-detail-section">
                <h2>资源与用量</h2>
                <div className="tenant-drawer-resource-grid">
                  <Fact label="活跃成员" value={tenant.summary?.activeMembers ?? '统计暂不可用'} />
                  <Fact
                    label="运行实例"
                    value={tenant.summary?.runningInstances ?? '统计暂不可用'}
                  />
                  <Fact
                    label="排队实例"
                    value={tenant.summary?.queuedInstances ?? '暂无排队数据'}
                  />
                </div>
                <div className="tenant-drawer-measurements">
                  <Fact
                    label="本月 Token"
                    value={
                      tenant.summary
                        ? tenant.summary.monthlyTokens === null
                          ? 'Token 计量不完整'
                          : formatTokens(tenant.summary.monthlyTokens, 'en')
                        : '统计暂不可用'
                    }
                  />
                  <Fact
                    label="本月费用"
                    value={
                      tenant.summary
                        ? tenant.summary.monthlyCostCents === null
                          ? '费用未完整计价'
                          : formatCostByCurrency(undefined, tenant.summary.monthlyCostCents)
                        : '统计暂不可用'
                    }
                  />
                  <Fact label="健康状态" value="暂无健康数据" />
                  <Fact label="风险评分" value="暂无风险数据" />
                </div>
              </section>
              <section className="tenant-detail-section">
                <h2>最近活动</h2>
                {!canViewAudit ? (
                  <Text type="secondary">无权查看</Text>
                ) : (
                  <QueryState
                    isLoading={audit.isLoading}
                    error={audit.error}
                    data={audit.data}
                    isEmpty={(rows) => !rows.length}
                    onRetry={() => void audit.refetch()}
                    emptyDescription="暂无审计记录"
                  >
                    {(rows) => (
                      <div className="tenant-drawer-audit-list">
                        {rows.map((entry) => {
                          const activity = buildAuditActivitySummary(entry);
                          return (
                            <div key={entry.id} title={entry.action}>
                              <Text strong>{activity.title}</Text>
                              <Text type="secondary">
                                <CopyableText value={entry.actorId} fallback="未记录" /> ·{' '}
                                {activity.time}
                              </Text>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </QueryState>
                )}
              </section>
            </div>
          )}
        </QueryState>
      </Drawer>
      {action && tenant && !detail.error && (
        <TenantActionDialog action={action} onClose={() => setAction(null)} />
      )}
    </>
  );
}

export type TenantRecordAction = { kind: 'edit' | 'quota'; tenant: TenantDTO };
export function TenantActionDialog({
  action,
  onClose
}: {
  action: TenantRecordAction;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const editTenant = action.kind === 'edit' ? action.tenant : null;
  const quotaTenant = action.kind === 'quota' ? action.tenant : null;
  const [quotaError, setQuotaError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [closingDraft, setClosingDraft] = useState(false);
  function requestClose() {
    if (dirty) setClosingDraft(true);
    else onClose();
  }
  const [editForm] = Form.useForm<TenantEditForm>();
  const [quotaForm] = Form.useForm<TenantQuotaForm>();
  const updateTenant = useUpdateTenant();
  const quotaQuery = useCenterTenantQuota(quotaTenant?.id, { enabled: Boolean(quotaTenant) });
  const updateQuota = useUpdateCenterTenantQuota();
  const currentQuota =
    quotaTenant && quotaQuery.data?.tenantId === quotaTenant.id ? quotaQuery.data : undefined;
  const submitEdit = async (values: TenantEditForm) => {
    if (!editTenant || updateTenant.isPending) return;
    try {
      await updateTenant.mutateAsync({
        id: editTenant.id,
        body: { name: values.name.trim() }
      });
      message.success('企业名称已更新');
      onClose();
    } catch (err) {
      message.error((err as Error).message || '更新失败');
    }
  };

  const submitQuota = async (values: TenantQuotaForm) => {
    if (!quotaTenant || !currentQuota || updateQuota.isPending) return;
    const body: UpdateTenantQuotaRequest = {
      maxUsers: values.maxUsers,
      maxInstances: values.maxInstances,
      maxRunningInstances: values.maxRunningInstances,
      billingCycleDay: values.billingCycleDay,
      monthlyTokenLimit: values.monthlyTokenLimit,
      monthlyCostLimitCents: Math.round(values.monthlyCostLimitYuan * 100),
      reason: values.reason.trim(),
      acknowledged: values.acknowledged
    };
    try {
      await updateQuota.mutateAsync({ id: quotaTenant.id, body });
      message.success('企业配额已更新');
      onClose();
    } catch (err) {
      setQuotaError((err as Error).message || '配额更新失败，请重试');
    }
  };

  return (
    <>
      <Modal
        title="修改企业名称"
        open={Boolean(editTenant)}
        destroyOnHidden
        overlaySize="standard"
        onCancel={() => {
          if (!updateTenant.isPending) requestClose();
        }}
        onOk={() => editForm.submit()}
        confirmLoading={updateTenant.isPending}
        okText={updateTenant.isPending ? '保存中…' : '保存'}
        cancelText="取消"
      >
        <Form
          key={editTenant?.id}
          form={editForm}
          layout="vertical"
          clearOnDestroy
          initialValues={{ name: editTenant?.name }}
          onValuesChange={(_, values) => setDirty(values.name !== editTenant?.name)}
          onFinish={submitEdit}
        >
          <Form.Item
            label="企业名称"
            name="name"
            rules={[{ required: true, whitespace: true, message: '请输入企业名称' }]}
          >
            <Input autoFocus maxLength={80} showCount placeholder="输入企业名称" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`调整配额${quotaTenant ? ` · ${quotaTenant.name}` : ''}`}
        open={Boolean(quotaTenant)}
        destroyOnHidden
        overlaySize="wide"
        className="admin-form-modal"
        onCancel={() => {
          if (!updateQuota.isPending) requestClose();
        }}
        onOk={() => quotaForm.submit()}
        confirmLoading={updateQuota.isPending}
        okButtonProps={{ disabled: !currentQuota || Boolean(quotaQuery.error) }}
        okText={updateQuota.isPending ? '保存中…' : '保存配额'}
        cancelText="取消"
      >
        <QueryState
          isLoading={quotaQuery.isLoading}
          error={quotaQuery.error}
          data={currentQuota}
          isEmpty={(data) => !data}
          onRetry={() => quotaQuery.refetch()}
          emptyDescription="暂无企业配额"
        >
          {(quota) => (
            <Form
              key={quota.tenantId}
              form={quotaForm}
              layout="vertical"
              clearOnDestroy
              initialValues={quotaToForm(quota)}
              onValuesChange={(_, values: TenantQuotaForm) => {
                const saved = quotaToForm(quota);
                setDirty(
                  (Object.keys(saved) as (keyof TenantQuotaForm)[]).some(
                    (field) => saved[field] !== values[field]
                  )
                );
              }}
              onFinish={submitQuota}
            >
              <div className="tenant-quota-layout">
                <div className="tenant-quota-fields">
                  <Form.Item
                    label="成员上限"
                    name="maxUsers"
                    rules={[{ required: true, message: '请输入成员上限' }]}
                  >
                    <InputNumber autoFocus min={0} precision={0} style={{ width: '100%' }} />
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

                  <Form.Item
                    label="计费周期起始日"
                    name="billingCycleDay"
                    rules={[
                      { required: true, message: '请输入计费周期起始日' },
                      { type: 'number', min: 1, max: 31, message: '起始日需为 1–31 日' }
                    ]}
                  >
                    <InputNumber
                      min={1}
                      max={31}
                      precision={0}
                      prefix="每月"
                      suffix="日"
                      style={{ width: '100%' }}
                    />
                  </Form.Item>
                  <Form.Item
                    label="每月 Token 上限"
                    name="monthlyTokenLimit"
                    rules={[{ required: true, message: '请输入每月 Token 上限' }]}
                  >
                    <InputNumber min={0} precision={0} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item
                    label="每月费用上限（元）"
                    name="monthlyCostLimitYuan"
                    rules={[{ required: true, message: '请输入费用上限' }]}
                  >
                    <InputNumber min={0} precision={2} style={{ width: '100%' }} />
                  </Form.Item>
                  <p>起始日为 1–31 日；当月没有该日期时，按月末计算。</p>
                </div>
                <Form.Item noStyle shouldUpdate>
                  {({ getFieldsValue }) => (
                    <QuotaDeltaPreview current={quota} next={getFieldsValue()} />
                  )}
                </Form.Item>
              </div>
              <Form.Item
                label="变更原因"
                name="reason"
                rules={[{ required: true, whitespace: true, message: '请输入变更原因' }]}
              >
                <Input.TextArea
                  rows={3}
                  maxLength={1000}
                  placeholder="扩充研发团队，提高本月资源预算。"
                />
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
                <Checkbox>我已确认配额变化对成员、实例和模型预算的影响。</Checkbox>
              </Form.Item>
              {quotaError && (
                <Alert type="error" showIcon title="配额保存失败" description={quotaError} />
              )}
            </Form>
          )}
        </QueryState>
      </Modal>
      {dirty && (
        <TenantDraftGuard
          closing={closingDraft}
          saving={updateTenant.isPending || updateQuota.isPending}
          onStay={() => setClosingDraft(false)}
          onDiscard={onClose}
        />
      )}
    </>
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
      key: 'maxUsers',
      label: '成员上限',
      current: current.maxUsers,
      next: next?.maxUsers,
      format: (value: number) => value.toLocaleString(interfaceLocale())
    },
    {
      key: 'maxInstances',
      label: '实例上限',
      current: current.maxInstances,
      next: next?.maxInstances,
      format: (value: number) => value.toLocaleString(interfaceLocale())
    },
    {
      key: 'maxRunningInstances',
      label: '运行实例上限',
      current: current.maxRunningInstances,
      next: next?.maxRunningInstances,
      format: (value: number) => value.toLocaleString(interfaceLocale())
    },
    {
      key: 'billingCycleDay',
      label: '计费起始日',
      current: current.billingCycleDay,
      next: next?.billingCycleDay,
      format: (value: number) => `每月 ${value} 日`
    },
    {
      key: 'monthlyTokenLimit',
      label: '每月 Token',
      current: Number(current.monthlyTokenLimit),
      next: next?.monthlyTokenLimit,
      format: (value: number) => value.toLocaleString(interfaceLocale())
    },
    {
      key: 'monthlyCostLimitCents',
      label: '每月费用',
      current: Number(current.monthlyCostLimitCents),
      next:
        typeof next?.monthlyCostLimitYuan === 'number'
          ? Math.round(next.monthlyCostLimitYuan * 100)
          : undefined,
      format: (value: number) => formatCostByCurrency(undefined, value)
    }
  ];

  return (
    <ComparisonSummary
      label="配额变更对比"
      headings={['配额项', '当前', '调整后', '差值']}
      rows={rows.map((row) => {
        const nextValue = typeof row.next === 'number' ? row.next : row.current;
        return {
          key: row.key,
          label: row.label,
          current: row.format(row.current),
          next: row.format(nextValue),
          change:
            nextValue === row.current
              ? '不变'
              : row.key === 'billingCycleDay'
                ? '已调整'
                : (nextValue > row.current ? '+' : '−') +
                  row.format(Math.abs(nextValue - row.current))
        };
      })}
    />
  );
}

function quotaToForm(quota: TenantQuota): TenantQuotaForm {
  return {
    maxUsers: quota.maxUsers,
    maxInstances: quota.maxInstances,
    maxRunningInstances: quota.maxRunningInstances,
    billingCycleDay: quota.billingCycleDay,
    monthlyTokenLimit: Number(quota.monthlyTokenLimit),
    monthlyCostLimitYuan: Number(quota.monthlyCostLimitCents) / 100,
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
