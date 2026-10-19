import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Form, Input, Space, Table, Tag, Typography } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { ConfirmActionButton, CopyableText } from '@keeco/components/basic';
import { RefreshCcw } from 'lucide-react';
import {
  enterpriseAttachApi,
  type EnterpriseAttachEndpoint
} from '../../../shared/api/interactions';
import { formatFullDateTime } from '@keeco/shared/domain';

/**
 * 企业浏览器 attach 端点（WP12 步骤 1，A23 企业 overlay）——配置页。
 *
 * 数据面即服务端三端点：成员发现（本账号当前属主的所有企业的生效行，
 * LIVE 成员资格即授权）、企业管理员注册（ref + URL）、企业管理员撤销。
 * 注册/撤销是集体租户行为：服务端直接校验 tenant_admin 角色，本页不预判
 * ——非管理员的写请求会收到如实的 403 呈现，而不是隐藏按钮的假象。
 *
 * 语义要点（页面如实传达）：
 * - 撤销立即生效：下一次 browser.open 的解析不再命中该行（无缓存、无
 *   纪元）；已打开的资源由撤销清扫主动失效（tombstone + fence），清扫
 *   失败时行仍已撤销（使用边界对撤销行一律 fail-closed）。
 * - 同一 ref 活跃在多个企业 = 诚实的歧义：模型引用的是裸 ref，必须由
 *   管理员重命名其一，运行时不会静默选一个浏览器。
 */
const { Text } = Typography;

const KIND_LABELS: Record<string, string> = {
  organization: '组织',
  team: '团队'
};

interface RegisterFormValues {
  ref: string;
  url: string;
}

/** 存值即 trim：校验与提交看到同一份已清理的值（规则不必重复容错）。 */
const trimmed = (value: unknown): unknown => (typeof value === 'string' ? value.trim() : value);

const shortId = (id: string): string => (id.length > 12 ? `${id.slice(0, 12)}…` : id);

export default function TenantInteractionEndpointsPage() {
  const [endpoints, setEndpoints] = useState<EnterpriseAttachEndpoint[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [form] = Form.useForm<RegisterFormValues>();

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const body = await enterpriseAttachApi.list();
      setEndpoints(body.endpoints);
    } catch (cause) {
      setEndpoints([]);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const register = useCallback(
    async (values: RegisterFormValues) => {
      setSubmitting(true);
      setNotice(null);
      try {
        await enterpriseAttachApi.register({ ref: values.ref.trim(), url: values.url.trim() });
        form.resetFields();
        setNotice({ type: 'success', text: `端点 ${values.ref.trim()} 已注册生效。` });
        await refresh();
      } catch (cause) {
        setNotice({
          type: 'error',
          text: cause instanceof Error ? cause.message : String(cause)
        });
      } finally {
        setSubmitting(false);
      }
    },
    [form, refresh]
  );

  const revoke = useCallback(
    async (endpoint: EnterpriseAttachEndpoint) => {
      setRevokingId(endpoint.id);
      setNotice(null);
      try {
        const body = await enterpriseAttachApi.revoke(endpoint.id);
        setNotice({
          type: body.sweep === 'failed' ? 'warning' : 'success',
          text:
            body.sweep === 'failed'
              ? `端点 ${endpoint.ref} 已撤销，但已打开资源的失效清扫失败——使用边界仍会对撤销行拒绝（fail-closed），请稍后重试或等待租约到期。`
              : `端点 ${endpoint.ref} 已撤销；已打开资源已主动失效（tombstone + fence）。`
        });
        await refresh();
      } catch (cause) {
        setNotice({
          type: 'error',
          text: cause instanceof Error ? cause.message : String(cause)
        });
      } finally {
        setRevokingId(null);
      }
    },
    [refresh]
  );

  return (
    <ProPageContainer surface="admin" className="tenant-interaction-endpoints-page">
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <Space>
          <Button icon={<RefreshCcw size={14} />} loading={loading} onClick={() => void refresh()}>
            刷新
          </Button>
          <Text type="secondary">
            列表为成员发现面（本账号所有企业的生效行）；成员资格即授权且是活的，退出租户即失效。
          </Text>
        </Space>

        {error ? (
          <Alert
            type="error"
            showIcon
            message="无法加载企业 attach 端点"
            description={`${error}——此时不展示任何端点状态。`}
          />
        ) : null}
        {notice ? <Alert type={notice.type} showIcon message={notice.text} /> : null}

        <Form
          form={form}
          layout="inline"
          onFinish={(values) => void register(values)}
          requiredMark={false}
        >
          <Form.Item
            name="ref"
            normalize={trimmed}
            rules={[
              { required: true, message: '请输入 ref' },
              {
                pattern: /^[a-z][a-z0-9-]{0,63}$/,
                message: 'ref 须以小写字母开头，仅含小写字母/数字/连字符，最长 64 字符'
              }
            ]}
          >
            <Input placeholder="ref（如 team-browser）" style={{ width: 220 }} />
          </Form.Item>
          <Form.Item
            name="url"
            normalize={trimmed}
            rules={[
              { required: true, message: '请输入 attach 端点 URL' },
              {
                pattern: /^https?:|^wss?:/,
                message: 'URL 须为 http(s)/ws(s) 地址'
              }
            ]}
          >
            <Input placeholder="http(s)/ws(s) 端点 URL" style={{ width: 360 }} />
          </Form.Item>
          <Form.Item>
            <Button type="primary" htmlType="submit" loading={submitting}>
              注册端点
            </Button>
          </Form.Item>
        </Form>
        <Text type="secondary">
          注册与撤销是企业管理员操作（服务端校验 tenant_admin）；个人或平台空间不能注册。
        </Text>

        <Table
          rowKey="id"
          size="small"
          loading={loading}
          dataSource={endpoints}
          pagination={false}
          locale={{ emptyText: '你的企业尚无生效的 attach 端点' }}
          columns={[
            {
              title: 'ref',
              dataIndex: 'ref',
              render: (ref: string) => <Tag color="blue">{ref}</Tag>
            },
            {
              title: '归属空间',
              dataIndex: 'tenantName',
              render: (name: string, row) => (
                <Space size={4}>
                  <span>{name || shortId(row.tenantId)}</span>
                  {row.tenantKind ? (
                    <Tag>{KIND_LABELS[row.tenantKind] ?? row.tenantKind}</Tag>
                  ) : null}
                </Space>
              )
            },
            {
              title: '端点 id',
              dataIndex: 'id',
              render: (id: string) => <CopyableText value={id} code ellipsis />
            },
            {
              title: '注册时间',
              dataIndex: 'createdAt',
              render: (at: string) => formatFullDateTime(at)
            },
            {
              title: '操作',
              key: 'actions',
              render: (_: unknown, row: EnterpriseAttachEndpoint) => (
                <ConfirmActionButton
                  size="small"
                  loading={revokingId === row.id}
                  confirmTitle={`撤销端点 ${row.ref}？`}
                  confirmContent="撤销立即生效：下一次解析不再命中；已打开资源被主动失效。"
                  onConfirm={() => revoke(row)}
                >
                  撤销
                </ConfirmActionButton>
              )
            }
          ]}
        />

        <Alert
          type="info"
          showIcon
          message="语义说明"
          description={
            <Space direction="vertical" size={4}>
              <span>
                模型在 browser.open 中引用的是裸 ref；同一 ref 活跃在你的多个企业时是诚实歧义，
                运行时拒绝静默二选一——请重命名其中一个端点。
              </span>
              <span>
                撤销只影响企业授权：节点凭据、配对账号与个人资源不受影响（A23：个人资源保留，
                企业资源即时按策略失效）。
              </span>
            </Space>
          }
        />
      </Space>
    </ProPageContainer>
  );
}
