import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { SaveButton } from '@keeco/components/basic/Controls';
import {
  Alert,
  App,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Progress,
  Select,
  Space,
  Tag,
  Typography
} from '@keeco/components/basic';
import { Activity, CircleDollarSign, Database, Save, Server, Users } from 'lucide-react';
import { type ReactNode } from 'react';
import {
  type OveragePolicy,
  type QuotaActionDetail,
  type TenantQuota,
  type UsageBillingPeriod,
  type UsageTotals
} from '@keeco/shared/api';
import {
  formatCost,
  formatCostByCurrency,
  formatFullDateTime,
  formatTokens,
  percentLabel
} from '@keeco/shared/domain';
import {
  useRecordQuotaAction,
  useTenantQuota,
  useTenantUsage,
  useUpdateTenantQuota,
  useUpsertQuotaPolicy
} from '@keeco/shared/hooks';
import { auroraTokens } from '@keeco/shared/theme';
import { QueryState } from '@keeco/components/basic';

const { Text } = Typography;

interface QuotaForm {
  maxUsers: number;
  maxInstances: number;
  maxRunningInstances: number;
  billingCycleDay: number;
  monthlyTokenLimit: number;
  monthlyCostLimitYuan: number;
  memberMonthlyTokenLimit: number;
  memberMonthlyCostLimitYuan: number;
}

interface PolicyForm {
  subjectType: 'tenant' | 'team' | 'user' | 'account';
  subjectId?: string;
  tokenLimit?: number;
  costLimitYuan?: number;
  warningThresholds?: string;
  overagePolicy: OveragePolicy;
  temporaryAllowanceTokens?: number;
  temporaryAllowanceCostYuan?: number;
  status: string;
}

interface ActionForm {
  subjectType: 'tenant' | 'team' | 'user' | 'account';
  subjectId?: string;
  action: string;
  detail?: string;
}

export default function QuotasPage() {
  const { message } = App.useApp();
  const quotaQuery = useTenantQuota();
  // 配额页只取当前结算周期 totals，用于额度占用展示；用量洞察已迁至「用量分析」。
  const usageQuery = useTenantUsage({ period: 'billing', sections: 'totals' });
  const updateQuota = useUpdateTenantQuota();
  const upsertPolicy = useUpsertQuotaPolicy();
  const recordAction = useRecordQuotaAction();
  const [form] = Form.useForm<QuotaForm>();
  const [policyForm] = Form.useForm<PolicyForm>();
  const [actionForm] = Form.useForm<ActionForm>();
  const policySubjectType = Form.useWatch('subjectType', policyForm);
  const actionSubjectType = Form.useWatch('subjectType', actionForm);
  const effectivePolicySubjectType = policySubjectType ?? 'tenant';
  const effectiveActionSubjectType = actionSubjectType ?? 'tenant';

  const quota = quotaQuery.data;
  const usage = usageQuery.data;

  const handleSave = async () => {
    const values = await form.validateFields();
    const { monthlyCostLimitYuan, memberMonthlyCostLimitYuan, ...rest } = values;
    try {
      await updateQuota.mutateAsync({
        ...rest,
        monthlyCostLimitCents: yuanToCents(monthlyCostLimitYuan),
        memberMonthlyCostLimitCents: yuanToCents(memberMonthlyCostLimitYuan)
      });
      message.success('配额已更新');
    } catch (err) {
      message.error((err as Error).message || '更新失败');
    }
  };

  const handleSavePolicy = async () => {
    const values = await policyForm.validateFields();
    if (values.subjectType !== 'tenant' && !values.subjectId?.trim()) {
      message.error(
        values.subjectType === 'team'
          ? '团队配额策略需要填写团队 ID'
          : '用户配额策略需要填写统一账号 ID'
      );
      return;
    }
    try {
      await upsertPolicy.mutateAsync({
        subjectType: values.subjectType,
        subjectId: values.subjectId?.trim() || undefined,
        tokenLimit: values.tokenLimit,
        costLimitYuan: values.costLimitYuan ?? 0,
        warningThresholds: parseThresholds(values.warningThresholds),
        overagePolicy: values.overagePolicy,
        temporaryAllowanceTokens: values.temporaryAllowanceTokens,
        temporaryAllowanceCostYuan: values.temporaryAllowanceCostYuan ?? 0,
        status: values.status
      });
      message.success('配额策略已保存');
    } catch (err) {
      message.error((err as Error).message || '策略保存失败');
    }
  };

  const handleRecordAction = async () => {
    const values = await actionForm.validateFields();
    if (values.subjectType !== 'tenant' && !values.subjectId?.trim()) {
      message.error(
        values.subjectType === 'team'
          ? '团队处置动作需要填写团队 ID'
          : '用户处置动作需要填写统一账号 ID'
      );
      return;
    }
    const detail = parseActionDetail(values.detail);
    if (!detail.ok) {
      message.error('动作详情不是有效 JSON');
      return;
    }
    try {
      await recordAction.mutateAsync({
        subjectType: values.subjectType,
        subjectId: values.subjectId?.trim() || undefined,
        action: values.action,
        detail: detail.value
      });
      actionForm.resetFields();
      actionForm.setFieldsValue({ subjectType: 'tenant', action: 'acknowledge' });
      message.success('处置动作已记录');
    } catch (err) {
      message.error((err as Error).message || '动作记录失败');
    }
  };

  return (
    <Space
      className="usage-quota-page admin-ui-page tenant-quota-page"
      orientation="vertical"
      size="middle"
      style={{ width: '100%' }}
    >
      <QueryState
        isLoading={quotaQuery.isLoading}
        error={quotaQuery.error}
        data={quota}
        isEmpty={() => false}
        onRetry={() => quotaQuery.refetch()}
        emptyDescription="暂无数据"
      >
        {(data) => (
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            <QuotaOverview
              quota={data}
              totals={usage?.totals}
              usageLoading={usageQuery.isLoading}
            />

            <Card
              className="panel quota-editor-panel"
              title="配额配置"
              extra={<Tag color="processing">即时生效</Tag>}
            >
              <Form
                form={form}
                layout="vertical"
                initialValues={{
                  maxUsers: data.maxUsers,
                  maxInstances: data.maxInstances,
                  maxRunningInstances: data.maxRunningInstances,
                  billingCycleDay: data.billingCycleDay,
                  monthlyTokenLimit: data.monthlyTokenLimit,
                  monthlyCostLimitYuan: centsToYuan(data.monthlyCostLimitCents),
                  memberMonthlyTokenLimit: data.memberMonthlyTokenLimit,
                  memberMonthlyCostLimitYuan: centsToYuan(data.memberMonthlyCostLimitCents)
                }}
                key={data.id /* reset when quota swaps */}
              >
                <Space className="quota-editor-content" orientation="vertical" size="middle">
                  <section className="quota-config-section">
                    <QuotaSectionHeader title="组织容量" count={3} />
                    <div className="quota-settings-list">
                      <QuotaSettingRow
                        label="最大成员数"
                        current={formatCountLimit(data.maxUsers)}
                        hint="0 表示无上限"
                        tone="blue"
                      >
                        <Form.Item name="maxUsers" noStyle>
                          <InputNumber
                            min={0}
                            precision={0}
                            suffix="人"
                            className="quota-control-input"
                            aria-label="最大成员数"
                          />
                        </Form.Item>
                      </QuotaSettingRow>

                      <QuotaSettingRow
                        label="最大实例数"
                        current={formatCountLimit(data.maxInstances)}
                        hint="0 表示无上限"
                        tone="teal"
                      >
                        <Form.Item name="maxInstances" noStyle>
                          <InputNumber
                            min={0}
                            precision={0}
                            suffix="个"
                            className="quota-control-input"
                            aria-label="最大实例数"
                          />
                        </Form.Item>
                      </QuotaSettingRow>

                      <QuotaSettingRow
                        label="最大运行实例数"
                        current={formatCountLimit(data.maxRunningInstances)}
                        hint="0 表示无上限"
                        tone="violet"
                      >
                        <Form.Item name="maxRunningInstances" noStyle>
                          <InputNumber
                            min={0}
                            precision={0}
                            suffix="个"
                            className="quota-control-input"
                            aria-label="最大运行实例数"
                          />
                        </Form.Item>
                      </QuotaSettingRow>
                    </div>
                  </section>

                  <section className="quota-config-section">
                    <QuotaSectionHeader title="结算周期与额度" count={3} />
                    <div className="quota-settings-list">
                      <QuotaSettingRow
                        label="每月结算日"
                        current={`每月 ${data.billingCycleDay} 日`}
                        hint={billingCycleHint(usage?.billingPeriod, data.billingCycleDay)}
                        tone="teal"
                      >
                        <Form.Item
                          name="billingCycleDay"
                          noStyle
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
                            className="quota-control-input"
                            aria-label="每月结算日"
                          />
                        </Form.Item>
                      </QuotaSettingRow>

                      <QuotaSettingRow
                        label="月度 Token 上限"
                        current={formatTokenLimit(data.monthlyTokenLimit)}
                        hint="0 表示无上限"
                        tone="blue"
                      >
                        <Form.Item name="monthlyTokenLimit" noStyle>
                          <InputNumber
                            min={0}
                            precision={0}
                            step={10000}
                            suffix="Token"
                            className="quota-control-input"
                            aria-label="月度 Token 上限"
                          />
                        </Form.Item>
                      </QuotaSettingRow>

                      <QuotaSettingRow
                        label="月度费用上限"
                        current={formatCostLimit(data.monthlyCostLimitCents)}
                        hint="按人民币元填写，0 表示无上限"
                        tone="amber"
                      >
                        <Form.Item name="monthlyCostLimitYuan" noStyle>
                          <InputNumber
                            min={0}
                            precision={2}
                            step={100}
                            suffix="元"
                            className="quota-control-input"
                            aria-label="月度费用上限（元）"
                          />
                        </Form.Item>
                      </QuotaSettingRow>
                    </div>
                  </section>

                  <section className="quota-config-section">
                    <QuotaSectionHeader title="全员标准额度" count={2} />
                    <Alert
                      showIcon
                      className="quota-policy-guidance"
                      type="info"
                      title="一处设置，全员生效"
                      description="保存后会同步为成员当前有效额度；团队额度或成员个人额度后续保存时，会按最后更新时间覆盖当前有效额度。"
                    />
                    <div className="quota-settings-list">
                      <QuotaSettingRow
                        label="成员默认月度 Token 上限"
                        current={formatTokenLimit(data.memberMonthlyTokenLimit)}
                        hint="0 表示无上限；保存后同步到每位成员"
                        tone="teal"
                      >
                        <Form.Item name="memberMonthlyTokenLimit" noStyle>
                          <InputNumber
                            min={0}
                            precision={0}
                            step={10000}
                            suffix="Token"
                            className="quota-control-input"
                            aria-label="成员默认月度 Token 上限"
                          />
                        </Form.Item>
                      </QuotaSettingRow>

                      <QuotaSettingRow
                        label="成员默认月度费用上限"
                        current={formatCostLimit(data.memberMonthlyCostLimitCents)}
                        hint="按人民币元填写，0 表示无上限；保存后同步到每位成员"
                        tone="violet"
                      >
                        <Form.Item name="memberMonthlyCostLimitYuan" noStyle>
                          <InputNumber
                            min={0}
                            precision={2}
                            step={10}
                            suffix="元"
                            className="quota-control-input"
                            aria-label="成员默认月度费用上限（元）"
                          />
                        </Form.Item>
                      </QuotaSettingRow>
                    </div>
                  </section>

                  <div className="quota-save-strip">
                    <div className="quota-save-summary">
                      <Text type="secondary">
                        保存后立即更新租户上限；最近更新 {formatFullDateTime(data.updatedAt)}
                      </Text>
                    </div>
                    <SaveButton
                      icon={<Save size={16} />}

                      loading={updateQuota.isPending}
                      onClick={handleSave}
                    >
                      保存更改
                    </SaveButton>
                  </div>
                </Space>
              </Form>
            </Card>

            <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <Card
                className="panel"
                title="高级配额策略"
                extra={<Tag color="blue">租户 / 用户</Tag>}
              >
                <Form
                  form={policyForm}
                  layout="vertical"
                  initialValues={{
                    subjectType: 'tenant',
                    overagePolicy: 'block',
                    warningThresholds: '80,90,100',
                    status: 'active'
                  }}
                >
                  <Alert
                    showIcon
                    className="quota-policy-guidance"
                    type="info"
                    title="费用额度与 Provider RPM/TPM 独立"
                    description="企业、团队和账号额度共同约束当前企业资源的消费。账号额度按费用来源持续累计，更换成员记录不会重置用量。Provider RPM/TPM 在供应商页面单独配置，填 0 表示不限速。"
                  />
                  <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <Form.Item name="subjectType" label="对象类型">
                      <Select
                        options={[
                          { value: 'tenant', label: subjectTypeLabel('tenant') },
                          { value: 'team', label: subjectTypeLabel('team') },
                          { value: 'account', label: '账号' }
                        ]}
                      />
                    </Form.Item>
                    <Form.Item
                      name="subjectId"
                      label="对象 ID"
                      extra={
                        effectivePolicySubjectType === 'account'
                          ? '账号策略必填统一账号 ID；该账号须为当前企业的有效成员。'
                          : effectivePolicySubjectType === 'team'
                            ? '团队策略必填团队 ID，可从团队页复制。'
                            : '租户策略可留空，默认当前租户。'
                      }
                    >
                      <Input
                        placeholder={
                          effectivePolicySubjectType === 'account'
                            ? '填写统一账号 ID'
                            : effectivePolicySubjectType === 'team'
                              ? '填写团队 ID'
                              : '默认当前租户'
                        }
                      />
                    </Form.Item>
                    <Form.Item name="tokenLimit" label="月度 Token 上限" extra="0 表示无上限。">
                      <InputNumber
                        min={0}
                        precision={0}
                        className="quota-control-input"
                        placeholder="0"
                      />
                    </Form.Item>
                    <Form.Item
                      name="costLimitYuan"
                      label="月度费用上限"
                      extra="按人民币元填写；例如 10 会保存为 10 元，0 表示无上限。"
                    >
                      <InputNumber
                        min={0}
                        precision={2}
                        suffix="元"
                        className="quota-control-input"
                        placeholder="例如 10"
                      />
                    </Form.Item>
                    <Form.Item
                      name="warningThresholds"
                      label="预警阈值"
                      extra="多个阈值用英文逗号分隔。"
                    >
                      <Input placeholder="80,90,100" />
                    </Form.Item>
                    <Form.Item
                      name="overagePolicy"
                      label="超额策略"
                      extra="选择阻断调用时，网关会在转发前返回 429 quota_exceeded。"
                    >
                      <Select
                        options={[
                          { value: 'notify', label: overagePolicyLabel('notify') },
                          { value: 'limit', label: overagePolicyLabel('limit') },
                          { value: 'block', label: overagePolicyLabel('block') },
                          { value: 'approve', label: overagePolicyLabel('approve') }
                        ]}
                      />
                    </Form.Item>
                    <Form.Item
                      name="temporaryAllowanceTokens"
                      label="临时 Token"
                      extra="临时放量会叠加到当前策略水位。"
                    >
                      <InputNumber
                        min={0}
                        precision={0}
                        className="quota-control-input"
                        placeholder="0"
                      />
                    </Form.Item>
                    <Form.Item
                      name="temporaryAllowanceCostYuan"
                      label="临时费用"
                      extra="按人民币元填写，0 表示不额外放量。"
                    >
                      <InputNumber
                        min={0}
                        precision={2}
                        suffix="元"
                        className="quota-control-input"
                        placeholder="0"
                      />
                    </Form.Item>
                    <Form.Item name="status" label="状态">
                      <Select
                        options={[
                          { value: 'active', label: '启用' },
                          { value: 'inactive', label: '停用' }
                        ]}
                      />
                    </Form.Item>
                  </section>
                  <SaveButton loading={upsertPolicy.isPending} onClick={handleSavePolicy}>
                    保存策略
                  </SaveButton>
                </Form>
              </Card>

              <Card className="panel" title="处置动作" extra={<Tag color="purple">审计记录</Tag>}>
                <Form
                  form={actionForm}
                  layout="vertical"
                  initialValues={{ subjectType: 'tenant', action: 'acknowledge' }}
                >
                  <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <Form.Item name="subjectType" label="对象类型">
                      <Select
                        options={[
                          { value: 'tenant', label: subjectTypeLabel('tenant') },
                          { value: 'team', label: subjectTypeLabel('team') },
                          { value: 'account', label: '账号' }
                        ]}
                      />
                    </Form.Item>
                    <Form.Item
                      name="subjectId"
                      label="对象 ID"
                      extra={
                        effectiveActionSubjectType === 'account'
                          ? '账号处置动作必填统一账号 ID。'
                          : effectiveActionSubjectType === 'team'
                            ? '团队处置动作必填团队 ID。'
                            : '租户处置动作可留空，默认当前租户。'
                      }
                    >
                      <Input
                        placeholder={
                          effectiveActionSubjectType === 'account'
                            ? '填写统一账号 ID'
                            : effectiveActionSubjectType === 'team'
                              ? '填写团队 ID'
                              : '默认当前租户'
                        }
                      />
                    </Form.Item>
                    <Form.Item name="action" label="动作">
                      <Select
                        options={[
                          { value: 'acknowledge', label: quotaActionLabel('acknowledge') },
                          {
                            value: 'temporaryAllowance',
                            label: quotaActionLabel('temporaryAllowance')
                          },
                          { value: 'block', label: quotaActionLabel('block') },
                          { value: 'unblock', label: quotaActionLabel('unblock') },
                          { value: 'approve', label: quotaActionLabel('approve') }
                        ]}
                      />
                    </Form.Item>
                    <Form.Item name="detail" label="详情">
                      <Input.TextArea
                        autoSize={{ minRows: 1, maxRows: 4 }}
                        placeholder='{"reason":"manual"}'
                      />
                    </Form.Item>
                  </section>
                  <Button
                    type="primary"
                    loading={recordAction.isPending}
                    onClick={handleRecordAction}
                  >
                    记录动作
                  </Button>
                </Form>
              </Card>
            </section>
          </Space>
        )}
      </QueryState>
    </Space>
  );
}

function QuotaOverview({
  quota,
  totals,
  usageLoading
}: {
  quota: TenantQuota;
  totals?: UsageTotals;
  usageLoading: boolean;
}) {
  const tokenPct = percentage(totals?.totalTokens ?? 0, quota.monthlyTokenLimit);
  const costPct = percentage(totals?.costCents ?? 0, quota.monthlyCostLimitCents);

  return (
    <section className="quota-summary-grid">
      <QuotaStatCard
        icon={<Users size={18} />}
        label="成员上限"
        value={formatCountLimit(quota.maxUsers)}
        meta="租户成员池"
      />
      <QuotaStatCard
        icon={<Server size={18} />}
        label="实例上限"
        value={formatCountLimit(quota.maxInstances)}
        meta="可创建实例"
      />
      <QuotaStatCard
        icon={<Activity size={18} />}
        label="运行实例"
        value={formatCountLimit(quota.maxRunningInstances)}
        meta="并发运行容量"
      />
      <QuotaStatCard
        icon={<Database size={18} />}
        label="月度 Token"
        value={formatTokenLimit(quota.monthlyTokenLimit)}
        meta={
          usageLoading
            ? '水位加载中'
            : `已用 ${formatTokens(totals?.totalTokens ?? 0)} · ${limitRatioLabel(tokenPct, quota.monthlyTokenLimit)}`
        }
        percent={quota.monthlyTokenLimit > 0 ? tokenPct : undefined}
      />
      <QuotaStatCard
        icon={<CircleDollarSign size={18} />}
        label="月度费用"
        value={formatCostLimit(quota.monthlyCostLimitCents)}
        meta={
          usageLoading
            ? '水位加载中'
            : `已用 ${formatCostByCurrency(totals?.costByCurrency, totals?.costCents ?? 0)} · ${limitRatioLabel(costPct, quota.monthlyCostLimitCents)}`
        }
        percent={quota.monthlyCostLimitCents > 0 ? costPct : undefined}
      />
    </section>
  );
}

function QuotaStatCard({
  icon,
  label,
  value,
  meta,
  percent
}: {
  icon: ReactNode;
  label: string;
  value: string;
  meta: string;
  percent?: number;
}) {
  return (
    <Card className="metric-card quota-stat-card">
      <div className="usage-metric-topline">
        <span className="usage-metric-icon">{icon}</span>
        <Text type="secondary">{label}</Text>
      </div>
      <div className="metric-value">{value}</div>
      <div className="metric-description">{meta}</div>
      {percent !== undefined && (
        <Progress
          className="quota-stat-progress"
          percent={Math.round(percent)}
          showInfo={false}
          strokeColor={quotaProgressColor(percent)}
          railColor="rgba(148, 177, 205, 0.18)"
        />
      )}
    </Card>
  );
}

function QuotaSectionHeader({ title, count }: { title: string; count: number }) {
  return (
    <div className="quota-section-header">
      <span className="quota-section-title">
        <Text strong>{title}</Text>
      </span>
      <Tag>{count} 项配置</Tag>
    </div>
  );
}

function QuotaSettingRow({
  label,
  current,
  hint,
  tone,
  children
}: {
  label: string;
  current: string;
  hint: string;
  tone: 'blue' | 'teal' | 'violet' | 'amber';
  children: ReactNode;
}) {
  return (
    <div className={`quota-setting-card quota-setting-card-${tone}`}>
      <div className="quota-setting-head">
        <Text strong>{label}</Text>
        <span className="quota-setting-current">
          <small>当前</small>
          <strong>{current}</strong>
        </span>
      </div>
      <div className="quota-setting-field">
        {children}
        <Text type="secondary">{hint}</Text>
      </div>
    </div>
  );
}

function percentage(used: number, limit: number): number {
  return limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
}

function quotaProgressColor(value: number): string {
  if (value >= 90) return auroraTokens.error;
  if (value >= 70) return auroraTokens.warning;
  return auroraTokens.purple;
}

function formatCountLimit(value: number): string {
  return value > 0 ? value.toLocaleString(interfaceLocale()) : '无上限';
}

function formatTokenLimit(value: number): string {
  return value > 0 ? formatTokens(value) : '无上限';
}

function formatCostLimit(value: number): string {
  return value > 0 ? formatCost(value) : '无上限';
}

function billingCycleHint(period: UsageBillingPeriod | undefined, cycleDay: number): string {
  const start = period?.start.match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
  const exclusiveEnd = period?.end.match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
  if (start && exclusiveEnd) {
    const end = new Date(`${exclusiveEnd}T12:00:00Z`);
    end.setUTCDate(end.getUTCDate() - 1);
    return `当前周期 ${start} ～ ${end.toISOString().slice(0, 10)}；每月 ${cycleDay} 日 00:00 开始新周期`;
  }
  return `这是周期起始日；例如 6 日对应 08-06 至 09-05。短月不存在该日期时以月末为边界`;
}

function limitRatioLabel(percent: number, limit: number): string {
  return limit > 0 ? percentLabel(percent) : '无上限';
}

function subjectTypeLabel(value?: string): string {
  switch (value) {
    case 'tenant':
      return '租户';
    case 'team':
      return '团队';
    case 'account':
      return '账号';
    case 'user':
      return '历史成员';
    default:
      return value || '未知对象';
  }
}

function overagePolicyLabel(value?: string): string {
  switch (value) {
    case 'notify':
      return '仅通知';
    case 'limit':
      return '限制用量';
    case 'block':
      return '阻断调用';
    case 'approve':
      return '审批后放行';
    default:
      return value || '未知策略';
  }
}

function quotaActionLabel(value?: string): string {
  switch (value) {
    case 'acknowledge':
      return '确认已知';
    case 'temporary_allowance':
      return '临时放量';
    case 'block':
      return '阻断';
    case 'unblock':
      return '解除阻断';
    case 'approve':
      return '审批通过';
    default:
      return value || '未知动作';
  }
}

function centsToYuan(value: number): number {
  return Number((value / 100).toFixed(2));
}

function yuanToCents(value: number | undefined): number {
  return Math.round(Number(value ?? 0) * 100);
}

function parseThresholds(value: string | undefined): number[] {
  if (!value) return [80, 90, 100];
  return value
    .split(',')
    .map((item) => Number(item.trim()))
    .filter((item) => Number.isFinite(item) && item > 0)
    .sort((a, b) => a - b);
}

function parseActionDetail(
  value: string | undefined
): { ok: true; value: QuotaActionDetail } | { ok: false } {
  if (!value?.trim()) {
    return { ok: true, value: {} };
  }
  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false };
    }
    return { ok: true, value: parsed as QuotaActionDetail };
  } catch {
    return { ok: false };
  }
}
