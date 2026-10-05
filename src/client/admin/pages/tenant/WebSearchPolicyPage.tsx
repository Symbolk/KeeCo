import {
  Alert,
  App,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography
} from 'antd';
import { Globe, Save, Shield } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import {
  type AuditEntry,
  type WebSearchProviderKind,
  type WebSearchTenantPolicy
} from '@tlaic/shared/api';
import { RequirePermission, useCan } from '@tlaic/shared/auth';
import { formatFullDateTime } from '@tlaic/shared/domain';
import {
  useUpdateWebSearchPolicy,
  useWebSearchAudit,
  useWebSearchOverview,
  useWebSearchPolicy
} from '@tlaic/shared/hooks';
import { QueryState } from '@tlaic/shared/ui';
import { auditPayloadSummary } from '../shared/auditDisplay';

const { Text, Paragraph } = Typography;
const { TextArea } = Input;

interface PolicyFormValues {
  internetBlacklist: string;
  internalWhitelist: string;
  providerKind: WebSearchProviderKind;
  providerEnabled: boolean;
  providerApiKey?: string;
  clearProviderApiKey?: boolean;
  userRateLimitPerMinute: number;
  tenantRateLimitPerMinute: number;
  siemWebhookUrl: string;
}

function linesToList(value?: string): string[] {
  return (value ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function listToLines(values?: string[]): string {
  return (values ?? []).join('\n');
}

function toFormValues(policy: WebSearchTenantPolicy): PolicyFormValues {
  return {
    internetBlacklist: listToLines(policy.internetBlacklist),
    internalWhitelist: listToLines(policy.internalWhitelist),
    providerKind: policy.providerKind,
    providerEnabled: policy.providerEnabled,
    userRateLimitPerMinute: policy.userRateLimitPerMinute,
    tenantRateLimitPerMinute: policy.tenantRateLimitPerMinute,
    siemWebhookUrl: policy.siemWebhookUrl ?? ''
  };
}

export default function WebSearchPolicyPage() {
  const { message } = App.useApp();
  const canManage = useCan('websearch.manage');
  const [form] = Form.useForm<PolicyFormValues>();
  const policyQuery = useWebSearchPolicy();
  const overviewQuery = useWebSearchOverview();
  const auditQuery = useWebSearchAudit();
  const updatePolicy = useUpdateWebSearchPolicy({
    onSuccess: () => message.success('WebSearch 策略已保存')
  });

  const policy = policyQuery.data;

  useEffect(() => {
    if (policy) {
      form.setFieldsValue(toFormValues(policy));
    }
  }, [form, policy]);

  const providerKind = Form.useWatch('providerKind', form);

  const overviewModules = useMemo(
    () => overviewQuery.data?.modules ?? [],
    [overviewQuery.data?.modules]
  );

  const onSave = async () => {
    message.loading({ content: '正在保存…', key: 'websearch-save', duration: 0 });
    try {
      const values = await form.validateFields();
      await updatePolicy.mutateAsync({
        internetBlacklist: linesToList(values.internetBlacklist),
        internalWhitelist: linesToList(values.internalWhitelist),
        providerKind: values.providerKind ?? 'duckduckgo',
        providerEnabled: values.providerEnabled ?? true,
        providerApiKey: values.providerApiKey?.trim() || undefined,
        clearProviderApiKey: values.clearProviderApiKey,
        userRateLimitPerMinute: Number(values.userRateLimitPerMinute),
        tenantRateLimitPerMinute: Number(values.tenantRateLimitPerMinute),
        siemWebhookUrl: (values.siemWebhookUrl ?? '').trim()
      });
      form.setFieldValue('providerApiKey', undefined);
      form.setFieldValue('clearProviderApiKey', false);
      message.destroy('websearch-save');
    } catch (err) {
      message.destroy('websearch-save');
      if (err && typeof err === 'object' && 'errorFields' in err) {
        message.warning('请检查表单必填项（用户/租户 RPM 等）');
        return;
      }
      const msg =
        err &&
        typeof err === 'object' &&
        'message' in err &&
        typeof (err as { message: unknown }).message === 'string'
          ? (err as { message: string }).message
          : '保存失败，请确认 Admin 已用 VITE_API_BASE_URL=http://127.0.0.1:18080 启动';
      message.error(msg);
    }
  };

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Card className="panel">
        <Space align="start">
          <Shield size={22} />
          <div>
            <Typography.Title level={4} style={{ margin: 0 }}>
              WebSearch 网关
            </Typography.Title>
            <Paragraph type="secondary" style={{ marginBottom: 0 }}>
              管理出站搜索与抓取的安全策略、速率限制、搜索供应商与 SIEM 联动。
            </Paragraph>
          </div>
        </Space>
      </Card>

      {!canManage ? (
        <Alert
          type="info"
          showIcon
          title="当前账号仅可查看策略与审计记录；修改需要 websearch.manage 权限。"
        />
      ) : null}

      <Tabs
        items={[
          {
            key: 'policy',
            label: '策略配置',
            children: (
              <Card className="panel">
                <QueryState
                  isLoading={policyQuery.isLoading}
                  error={policyQuery.error}
                  data={policy}
                  isEmpty={(d) => !d}
                  onRetry={() => policyQuery.refetch()}
                  emptyDescription="暂无策略数据"
                >
                  {(loaded) => (
                    <>
                      <Form form={form} layout="vertical" disabled={!canManage}>
                        <Typography.Title level={5}>地址 ACL</Typography.Title>
                        <Form.Item
                          name="internetBlacklist"
                          label="公网黑名单（每行一个域名）"
                          extra="命中黑名单的公网目标将被拒绝抓取。"
                        >
                          <TextArea rows={4} placeholder="evil.example.com" />
                        </Form.Item>
                        <Form.Item
                          name="internalWhitelist"
                          label="内网白名单（每行一个域名）"
                          extra="内网/私有地址默认拒绝，仅白名单允许。"
                        >
                          <TextArea rows={4} placeholder="docs.internal.corp" />
                        </Form.Item>

                        <Typography.Title level={5}>速率限制</Typography.Title>
                        <Space size="large" wrap>
                          <Form.Item
                            name="userRateLimitPerMinute"
                            label="用户 RPM"
                            rules={[{ required: true, type: 'number', min: 1 }]}
                          >
                            <InputNumber min={1} max={10000} />
                          </Form.Item>
                          <Form.Item
                            name="tenantRateLimitPerMinute"
                            label="租户 RPM"
                            rules={[{ required: true, type: 'number', min: 1 }]}
                          >
                            <InputNumber min={1} max={100000} />
                          </Form.Item>
                        </Space>

                        <Typography.Title level={5}>搜索供应商</Typography.Title>
                        <Space size="large" wrap>
                          <Form.Item name="providerKind" label="供应商">
                            <Select
                              style={{ width: 220 }}
                              options={[
                                { label: 'DuckDuckGo（免密钥）', value: 'duckduckgo' },
                                { label: 'Bing（免密钥）', value: 'bing' },
                                { label: 'SerpAPI（Google）', value: 'serpapi' }
                              ]}
                            />
                          </Form.Item>
                          <Form.Item name="providerEnabled" label="启用" valuePropName="checked">
                            <Switch />
                          </Form.Item>
                        </Space>
                        {providerKind === 'serpapi' ? (
                          <>
                            {loaded.hasProviderCredential ? (
                              <Alert
                                type="success"
                                showIcon
                                style={{ marginBottom: 12 }}
                                title={`已配置 API Key：${loaded.providerCredentialPreview || '已保存'}`}
                              />
                            ) : (
                              <Alert
                                type="warning"
                                showIcon
                                style={{ marginBottom: 12 }}
                                title="SerpAPI 需要配置 API Key 后才能使用。"
                              />
                            )}
                            <Form.Item name="providerApiKey" label="SerpAPI Key（留空则保持不变）">
                              <Input.Password placeholder="仅在需要更新时填写" />
                            </Form.Item>
                            <Form.Item
                              name="clearProviderApiKey"
                              label="清除已保存的 Key"
                              valuePropName="checked"
                            >
                              <Switch />
                            </Form.Item>
                          </>
                        ) : null}

                        <Typography.Title level={5}>SIEM 联动</Typography.Title>
                        <Form.Item
                          name="siemWebhookUrl"
                          label="拒绝事件 Webhook URL"
                          extra="当 search/fetch 被安全策略拒绝时，异步 POST JSON 到该地址。"
                        >
                          <Input
                            prefix={<Globe size={14} />}
                            placeholder="https://siem.example.com/hooks/websearch"
                          />
                        </Form.Item>
                      </Form>
                      <RequirePermission perm="websearch.manage" fallback={null}>
                        <Button
                          type="primary"
                          htmlType="button"
                          icon={<Save size={16} />}
                          loading={updatePolicy.isPending}
                          onClick={() => void onSave()}
                          style={{ marginTop: 8 }}
                        >
                          保存策略
                        </Button>
                      </RequirePermission>
                    </>
                  )}
                </QueryState>
              </Card>
            )
          },
          {
            key: 'modules',
            label: '安全模块',
            children: (
              <Card className="panel" title="已启用安全链路">
                <QueryState
                  isLoading={overviewQuery.isLoading}
                  error={overviewQuery.error}
                  data={overviewModules}
                  isEmpty={(d) => d.length === 0}
                  onRetry={() => overviewQuery.refetch()}
                  emptyDescription="暂无模块信息"
                >
                  {(modules) => (
                    <Table
                      rowKey="name"
                      pagination={false}
                      dataSource={modules}
                      columns={[
                        { title: '模块', dataIndex: 'displayName' },
                        {
                          title: '标识',
                          dataIndex: 'name',
                          render: (v: string) => <code>{v}</code>
                        },
                        {
                          title: '阶段',
                          dataIndex: 'phase',
                          render: (v: string) => <Tag>Phase {v}</Tag>
                        },
                        {
                          title: '状态',
                          dataIndex: 'enabled',
                          render: (enabled: boolean) => (
                            <Tag color={enabled ? 'green' : 'default'}>
                              {enabled ? '启用' : '停用'}
                            </Tag>
                          )
                        }
                      ]}
                    />
                  )}
                </QueryState>
              </Card>
            )
          },
          {
            key: 'audit',
            label: 'WebSearch 审计',
            children: (
              <Card className="panel" title="最近 WebSearch 事件">
                <QueryState
                  isLoading={auditQuery.isLoading}
                  error={auditQuery.error}
                  data={auditQuery.data ?? []}
                  isEmpty={(d) => d.length === 0}
                  onRetry={() => auditQuery.refetch()}
                  emptyDescription="暂无 WebSearch 审计记录"
                >
                  {(entries) => (
                    <Table<AuditEntry>
                      rowKey="id"
                      dataSource={entries}
                      pagination={{ pageSize: 15 }}
                      scroll={{ x: 900 }}
                      columns={[
                        {
                          title: '时间',
                          dataIndex: 'created_at',
                          width: 190,
                          render: (v: string) => <code>{formatFullDateTime(v)}</code>
                        },
                        {
                          title: '动作',
                          dataIndex: 'action',
                          width: 220,
                          render: (v: string) => <Tag color="purple">{v}</Tag>
                        },
                        {
                          title: '操作人',
                          render: (_v, r) => r.actorEmail ?? r.actorId ?? '—'
                        },
                        {
                          title: '详情',
                          render: (_v, r) => (
                            <Text type="secondary">
                              {r.detail ?? auditPayloadSummary(r.payload)}
                            </Text>
                          )
                        }
                      ]}
                    />
                  )}
                </QueryState>
              </Card>
            )
          }
        ]}
      />
    </Space>
  );
}
