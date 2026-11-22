import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import '@keeco/components/advanced/ConsolePolicy.css';
import { useManagementDraft } from '@keeco/shared/auth/managementDrafts';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Form,
  Input,
  InputNumber,
  Select,
  Table,
  Tabs,
  Tag,
  QueryState,
  Modal
} from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import {
  useActiveTenantScope,
  type AuditEntry,
  type WebSearchTenantPolicy,
  type WebSearchProviderKind
} from '@keeco/shared/api';
import { useCan } from '@keeco/shared/auth';
import { formatFullDateTime } from '@keeco/shared/domain';
import {
  useUpdateWebSearchPolicy,
  useWebSearchAudit,
  useWebSearchOverview,
  useWebSearchPolicy
} from './hooks';

type FormValues = {
  internetBlacklist: string;
  internalWhitelist: string;
  providerKind: WebSearchProviderKind;
  providerEnabled: boolean;
  keyMode: 'keep' | 'replace' | 'clear';
  providerApiKey?: string;
  userRateLimitPerMinute: number;
  tenantRateLimitPerMinute: number;
  siemWebhookUrl: string;
};
const asLines = (value: string) =>
  value
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
const fromPolicy = (p: WebSearchTenantPolicy): FormValues => ({
  internetBlacklist: p.internetBlacklist.join('\n'),
  internalWhitelist: p.internalWhitelist.join('\n'),
  providerKind: p.providerKind,
  providerEnabled: p.providerEnabled,
  userRateLimitPerMinute: p.userRateLimitPerMinute,
  tenantRateLimitPerMinute: p.tenantRateLimitPerMinute,
  siemWebhookUrl: p.siemWebhookUrl,
  keyMode: 'keep',
  providerApiKey: ''
});
const auditLabels: Record<string, string> = {
  durationMs: '耗时（毫秒）',
  status: '结果',
  errorCode: '错误码',
  revision: '策略版本',
  providerKind: '供应商',
  providerEnabled: '供应商启用',
  blacklistCount: '公网禁止域名数',
  whitelistCount: '内网允许域名数',
  hasProviderCredential: '已配置凭据'
};
const actionLabels: Record<string, string> = {
  'websearch.policy.update': '更新搜索策略',
  'websearch.acl.update': '更新地址规则',
  'websearch.search.denied': '搜索被拒绝',
  'websearch.search.allowed': '搜索通过',
  'websearch.fetch.denied': '抓取被拒绝',
  'websearch.fetch.allowed': '抓取通过'
};
export default function WebSearchPolicyPage() {
  const scope = useActiveTenantScope();
  return <PolicyWorkspace key={scope} scope={scope} />;
}
function PolicyWorkspace({ scope }: { scope: string | null }) {
  const manage = useCan('websearch.manage'),
    auditAllowed = useCan('audit.view');
  const [tab, setTab] = useState('policy'),
    [offset, setOffset] = useState(0);
  const [dirty, setDirty] = useState(false),
    [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<'refresh' | 'save'>();
  const [event, setEvent] = useState<AuditEntry>();
  const [form] = Form.useForm<FormValues>();
  const policy = useWebSearchPolicy(scope),
    modules = useWebSearchOverview(scope, { enabled: tab === 'modules' }),
    audit = useWebSearchAudit(scope, offset, { enabled: tab === 'audit' && auditAllowed });
  const mutation = useUpdateWebSearchPolicy(scope);
  useManagementDraft(dirty, mutation.isPending);
  const kind = Form.useWatch('providerKind', form),
    keyMode = Form.useWatch('keyMode', form);
  const baseline = useRef<WebSearchTenantPolicy | undefined>(undefined);
  const adopt = (value: WebSearchTenantPolicy) => {
    baseline.current = value;
    form.setFieldsValue(fromPolicy(value));
    setDirty(false);
  };
  useEffect(() => {
    if (policy.data && !dirty && !policy.error) {
      baseline.current = policy.data;
      form.setFieldsValue(fromPolicy(policy.data));
    }
  }, [policy.data, policy.error, form, dirty]);
  const refresh = async () => {
    setConfirmation(undefined);
    setNotice('');
    if (tab === 'modules') {
      await modules.refetch();
      return;
    }
    if (tab === 'audit' && auditAllowed) {
      await audit.refetch();
      return;
    }
    const result = await policy.refetch();
    if (!result.error && result.data) {
      adopt(result.data);
      setError('');
    }
  };
  const save = async (confirmed = false) => {
    if (!manage || !dirty || mutation.isPending || policy.error) return;
    let v: FormValues;
    try {
      v = await form.validateFields();
    } catch {
      return;
    }
    if (
      !confirmed &&
      ((v.providerKind === 'serpapi' && v.keyMode === 'clear') ||
        (!v.providerEnabled && baseline.current?.providerEnabled))
    ) {
      setConfirmation('save');
      return;
    }
    setConfirmation(undefined);
    setError('');
    setNotice('');
    try {
      const result = await mutation.mutateAsync({
        internetBlacklist: asLines(v.internetBlacklist),
        internalWhitelist: asLines(v.internalWhitelist),
        providerKind: v.providerKind,
        providerEnabled: v.providerEnabled,
        ...(v.providerKind === 'serpapi' && v.keyMode === 'replace'
          ? { providerApiKey: v.providerApiKey?.trim() }
          : {}),
        ...(v.providerKind === 'serpapi' && v.keyMode === 'clear'
          ? { clearProviderApiKey: true }
          : {}),
        userRateLimitPerMinute: v.userRateLimitPerMinute,
        tenantRateLimitPerMinute: v.tenantRateLimitPerMinute,
        siemWebhookUrl: v.siemWebhookUrl.trim()
      });
      adopt(result);
      setNotice('策略已保存。');
    } catch {
      setError('策略未保存。请核对权限、地址规则和通知地址后重试。');
    }
  };
  return (
    <ProPageContainer surface="admin">
      <header className="keeco-policy-header">
        <h2>WebSearch 策略</h2>
        <div className="keeco-policy-actions">
          {tab === 'policy' && dirty && <span className="keeco-policy-secondary">未保存</span>}
          {(tab !== 'audit' || auditAllowed) && (
            <Button
              type="text"
              loading={
                tab === 'policy'
                  ? policy.isFetching
                  : tab === 'audit'
                    ? audit.isFetching
                    : modules.isFetching
              }
              disabled={mutation.isPending}
              onClick={() =>
                tab === 'policy' && dirty ? setConfirmation('refresh') : void refresh()
              }
            >
              刷新
            </Button>
          )}
          {tab === 'policy' && manage && (
            <Button
              type="primary"
              disabled={!dirty || !!policy.error || !policy.data}
              loading={mutation.isPending}
              onClick={() => void save()}
            >
              保存策略
            </Button>
          )}
        </div>
      </header>
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'policy',
            label: '策略配置',
            children: (
              <QueryState
                isEmpty={(p) => !p}
                isLoading={policy.isLoading}
                error={policy.error}
                data={policy.data}
                onRetry={() => policy.refetch()}
              >
                {(p) => (
                  <>
                    {!manage && <Alert type="info" title="只读：当前账号不能修改策略。" />}
                    {error && <Alert type="error" showIcon title={error} />}{' '}
                    {notice && (
                      <StatusNotice as="div" tone="info" role="status">
                        {notice}
                      </StatusNotice>
                    )}
                    <Form
                      form={form}
                      layout="vertical"
                      disabled={!manage || mutation.isPending}
                      initialValues={fromPolicy(p)}
                      onValuesChange={(changed) => {
                        setDirty(true);
                        setNotice('');
                        setError('');
                        if ('providerKind' in changed || 'keyMode' in changed) {
                          form.setFieldValue('providerApiKey', '');
                          if ('providerKind' in changed) form.setFieldValue('keyMode', 'keep');
                        }
                      }}
                    >
                      <div className="keeco-policy-columns">
                        <div className="keeco-policy-column">
                          <section className="keeco-policy-section">
                            <h3>地址规则</h3>
                            <div>
                              <Form.Item
                                name="internetBlacklist"
                                label="禁止抓取的公网域名"
                                extra="每行一个域名；命中的公网目标拒绝抓取。"
                              >
                                <Input.TextArea rows={4} />
                              </Form.Item>
                              <Form.Item
                                name="internalWhitelist"
                                label="允许访问的内网域名"
                                extra="内网及私有地址默认拒绝，仅允许名单内的目标。"
                              >
                                <Input.TextArea rows={4} />
                              </Form.Item>
                            </div>
                          </section>
                          <section className="keeco-policy-section">
                            <h3>速率限制</h3>
                            <div className="keeco-policy-fields">
                              {(
                                [
                                  ['userRateLimitPerMinute', '每用户请求 / 分钟', 1000000],
                                  ['tenantRateLimitPerMinute', '企业总请求 / 分钟', 10000000]
                                ] as const
                              ).map(([name, label, max]) => (
                                <Form.Item
                                  key={name}
                                  name={name}
                                  label={label}
                                  rules={[
                                    {
                                      required: true,
                                      type: 'integer',
                                      min: 1,
                                      max,
                                      message: '请输入范围内的正整数'
                                    }
                                  ]}
                                >
                                  <InputNumber className="keeco-policy-field" min={1} max={max} />
                                </Form.Item>
                              ))}
                            </div>
                          </section>
                        </div>
                        <div className="keeco-policy-column">
                          <section className="keeco-policy-section">
                            <h3>搜索供应商</h3>
                            <div className="keeco-policy-fields">
                              <Form.Item name="providerKind" label="供应商">
                                <Select
                                  options={[
                                    { label: 'DuckDuckGo', value: 'duckduckgo' },
                                    { label: 'Bing', value: 'bing' },
                                    { label: 'SerpAPI（Google）', value: 'serpapi' }
                                  ]}
                                />
                              </Form.Item>
                              <Form.Item
                                name="providerEnabled"
                                label="供应商状态"
                                getValueProps={(value: boolean) => ({
                                  value: value ? 'enabled' : 'disabled'
                                })}
                                normalize={(v: string) => v === 'enabled'}
                              >
                                <Select
                                  options={[
                                    { label: '启用', value: 'enabled' },
                                    { label: '停用', value: 'disabled' }
                                  ]}
                                />
                              </Form.Item>
                            </div>
                            {kind === 'serpapi' && (
                              <div className="keeco-policy-secondary">
                                当前密钥：
                                {p.hasProviderCredential
                                  ? p.providerCredentialPreview || '已配置'
                                  : '未配置'}
                              </div>
                            )}
                            {kind === 'serpapi' && (
                              <Form.Item name="keyMode" label="密钥处理">
                                <Select
                                  options={[
                                    { label: '保留现有密钥', value: 'keep' },
                                    { label: '替换密钥', value: 'replace' },
                                    {
                                      label: '清除密钥',
                                      value: 'clear',
                                      disabled: !p.hasProviderCredential
                                    }
                                  ]}
                                />
                              </Form.Item>
                            )}
                            {kind === 'serpapi' && keyMode === 'replace' && (
                              <Form.Item
                                name="providerApiKey"
                                preserve={false}
                                label="新密钥"
                                rules={[
                                  { required: true, whitespace: true, message: '请输入新密钥' }
                                ]}
                              >
                                <Input.Password
                                  autoComplete="new-password"
                                  visibilityToggle={false}
                                />
                              </Form.Item>
                            )}
                          </section>
                          <section className="keeco-policy-section">
                            <h3>拒绝事件通知</h3>
                            <Form.Item
                              name="siemWebhookUrl"
                              label="Webhook URL"
                              extra="搜索或抓取被策略拒绝时，向此地址发送事件 JSON。"
                            >
                              <Input type="url" />
                            </Form.Item>
                          </section>
                        </div>
                      </div>{' '}
                    </Form>
                  </>
                )}
              </QueryState>
            )
          },
          {
            key: 'modules',
            label: '安全模块',
            children: (
              <QueryState
                isEmpty={(rows) => !rows.length}
                data={modules.data?.modules}
                error={modules.error}
                isLoading={modules.isLoading}
                onRetry={() => modules.refetch()}
                emptyDescription="暂无模块记录"
              >
                {(rows) => (
                  <Table
                    rowKey="name"
                    pagination={false}
                    dataSource={rows}
                    columns={[
                      { title: '模块', dataIndex: 'displayName' },
                      { title: '标识', dataIndex: 'name' },
                      { title: '阶段', dataIndex: 'phase' },
                      {
                        title: '状态',
                        dataIndex: 'enabled',
                        render: (v) => <Tag>{v ? '启用' : '停用'}</Tag>
                      }
                    ]}
                  />
                )}
              </QueryState>
            )
          },
          {
            key: 'audit',
            label: '审计记录',
            children: !auditAllowed ? (
              <Alert type="info" title="无权查看企业审计记录。" />
            ) : (
              <QueryState
                isEmpty={(p) => !p}
                data={audit.data}
                isLoading={audit.isLoading}
                error={audit.error}
                onRetry={() => audit.refetch()}
              >
                {(page) => (
                  <div className="keeco-policy-flow">
                    <Table<AuditEntry>
                      rowKey="id"
                      pagination={false}
                      dataSource={page.data}
                      locale={{ emptyText: '暂无 WebSearch 审计记录' }}
                      columns={[
                        {
                          title: '时间',
                          dataIndex: 'createdAt',
                          render: (v) => formatFullDateTime(v)
                        },
                        {
                          title: '动作',
                          dataIndex: 'action',
                          render: (v: string, r) => (
                            <Button type="link" onClick={() => setEvent(r)}>
                              {actionLabels[v] || v}
                            </Button>
                          )
                        },
                        { title: '操作人', dataIndex: 'actorId' },
                        { title: '资源', dataIndex: 'resourceId' }
                      ]}
                    />
                    <div className="keeco-policy-actions">
                      <Button disabled={!offset} onClick={() => setOffset(offset - 25)}>
                        上一页
                      </Button>
                      <span>第 {offset / 25 + 1} 页</span>
                      <Button disabled={!page.hasMore} onClick={() => setOffset(offset + 25)}>
                        下一页
                      </Button>
                    </div>
                  </div>
                )}
              </QueryState>
            )
          }
        ]}
      />
      <Modal
        open={!!confirmation}
        title={confirmation === 'save' ? '确认更改搜索策略' : '放弃未保存的修改？'}
        overlaySize="compact"
        onCancel={() => setConfirmation(undefined)}
        okText={confirmation === 'save' ? '确认保存' : '重新读取'}
        onOk={() => (confirmation === 'save' ? void save(true) : void refresh())}
      >
        {confirmation === 'save'
          ? '停用供应商或清除密钥会影响后续搜索。'
          : '重新读取成功后将替换当前草稿。'}
      </Modal>
      <Modal
        open={!!event && auditAllowed && !audit.error}
        title="审计事件"
        overlaySize="standard"
        onCancel={() => setEvent(undefined)}
        footer={null}
      >
        {event && (
          <dl className="keeco-policy-record">
            {Object.entries({
              时间: formatFullDateTime(event.createdAt),
              动作: event.action,
              操作人: event.actorId,
              资源: event.resourceId,
              '事件 ID': event.id,
              ...Object.fromEntries(
                Object.entries(event.payload ?? {}).map(([k, v]) => [auditLabels[k] || k, v])
              )
            }).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{typeof v === 'boolean' ? (v ? '是' : '否') : String(v ?? '—')}</dd>
              </div>
            ))}
          </dl>
        )}
      </Modal>
    </ProPageContainer>
  );
}
