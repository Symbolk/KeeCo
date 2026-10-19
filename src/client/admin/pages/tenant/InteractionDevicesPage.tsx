import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Form, Input, Space, Table, Tag, Typography } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { ConfirmActionButton, CopyableText } from '@keeco/components/basic';
import { RefreshCcw } from 'lucide-react';
import { enterpriseDevicesApi, type EnterpriseDevice } from '../../../shared/api/interactions';
import { formatFullDateTime } from '@keeco/shared/domain';

/**
 * 企业设备（WP12 步骤 1，A23 设备 overlay）——配置页。
 *
 * 企业让公司提供的已配对节点对全体 LIVE 成员可用，成员无需逐人配对。
 * 数据面即服务端三端点：成员发现（本账号所有企业的生效行）、企业管理员
 * 注册（nodeId + 可选 label）、企业管理员撤销（按 nodeId）。注册/撤销由
 * 服务端校验 tenant_admin；本页不预判身份，非管理员的写请求如实呈现 403。
 *
 * 语义要点（与 attach ref 的差异是刻意的，页面如实传达）：
 * - 并集语义：同一 node 被两个企业注册 = 双重授权，发现面两行都列出，
 *   没有歧义要拒绝——资格是对 node 身份的能力授予，不是模型引用别名。
 * - nodeId 是配对事实（UUID v7 实体 id），来自「节点配对」页的属主配对；
 *   label 只是运维标注，不是模型可解析的别名。
 */
const { Text } = Typography;

const KIND_LABELS: Record<string, string> = {
  organization: '组织',
  team: '团队'
};

interface RegisterFormValues {
  nodeId: string;
  label?: string;
}

/** 存值即 trim：校验与提交看到同一份已清理的值（规则不必重复容错）。 */
const trimmed = (value: unknown): unknown => (typeof value === 'string' ? value.trim() : value);

export default function TenantInteractionDevicesPage() {
  const [devices, setDevices] = useState<EnterpriseDevice[]>([]);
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
      const body = await enterpriseDevicesApi.list();
      setDevices(body.devices);
    } catch (cause) {
      setDevices([]);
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
        await enterpriseDevicesApi.register({
          nodeId: values.nodeId.trim(),
          ...(values.label === undefined || values.label.trim() === ''
            ? {}
            : { label: values.label.trim() })
        });
        form.resetFields();
        setNotice({ type: 'success', text: '设备已注册：全体 LIVE 成员即可使用该节点。' });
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
    async (device: EnterpriseDevice) => {
      setRevokingId(device.nodeId);
      setNotice(null);
      try {
        await enterpriseDevicesApi.revoke(device.nodeId);
        setNotice({
          type: 'success',
          text: `设备 ${device.label ?? device.nodeId} 已撤销：下一次资格解析不再命中该行。`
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
    <ProPageContainer surface="admin" className="tenant-interaction-devices-page">
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <Space>
          <Button icon={<RefreshCcw size={14} />} loading={loading} onClick={() => void refresh()}>
            刷新
          </Button>
          <Text type="secondary">
            列表为成员发现面（本账号所有企业的生效行）；成员资格即授权且是活的。
          </Text>
        </Space>

        {error ? (
          <Alert
            type="error"
            showIcon
            message="无法加载企业设备"
            description={`${error}——此时不展示任何设备状态。`}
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
            name="nodeId"
            normalize={trimmed}
            rules={[
              { required: true, message: '请输入节点 id（来自节点配对页）' },
              {
                pattern: /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
                message: 'nodeId 须为 UUID v7 实体 id（节点配对完成后复制）'
              }
            ]}
          >
            <Input placeholder="节点 id（UUID v7）" style={{ width: 340 }} />
          </Form.Item>
          <Form.Item name="label" normalize={trimmed}>
            <Input placeholder="标注（可选，如「前台 MacBook」）" style={{ width: 220 }} />
          </Form.Item>
          <Form.Item>
            <Button type="primary" htmlType="submit" loading={submitting}>
              注册设备
            </Button>
          </Form.Item>
        </Form>
        <Text type="secondary">
          注册与撤销是企业管理员操作（服务端校验 tenant_admin）；节点须先由属主完成配对。
        </Text>

        <Table
          rowKey="id"
          size="small"
          loading={loading}
          dataSource={devices}
          pagination={false}
          locale={{ emptyText: '你的企业尚无生效的共享设备' }}
          columns={[
            {
              title: '标注',
              dataIndex: 'label',
              render: (label: string | null) =>
                label ? <Tag color="blue">{label}</Tag> : <Text type="secondary">—</Text>
            },
            {
              title: '节点 id',
              dataIndex: 'nodeId',
              render: (nodeId: string) => <CopyableText value={nodeId} code ellipsis />
            },
            {
              title: '归属空间',
              dataIndex: 'tenantName',
              render: (name: string, row) => (
                <Space size={4}>
                  <span>{name || row.tenantId}</span>
                  {row.tenantKind ? (
                    <Tag>{KIND_LABELS[row.tenantKind] ?? row.tenantKind}</Tag>
                  ) : null}
                </Space>
              )
            },
            {
              title: '注册时间',
              dataIndex: 'createdAt',
              render: (at: string) => formatFullDateTime(at)
            },
            {
              title: '操作',
              key: 'actions',
              render: (_: unknown, row: EnterpriseDevice) => (
                <ConfirmActionButton
                  size="small"
                  loading={revokingId === row.nodeId}
                  confirmTitle={`撤销设备 ${row.label ?? shortId(row.nodeId)}？`}
                  confirmContent="撤销立即生效：下一次资格解析不再命中该行。"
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
                并集语义：同一节点被你的多个企业注册是双重授权（发现面多行并列），没有歧义要拒绝。
              </span>
              <span>
                撤销只影响企业授权：节点的凭据与它的配对属主不受影响（A23：个人资源保留，企业资源
                即时按策略失效）。
              </span>
            </Space>
          }
        />
      </Space>
    </ProPageContainer>
  );
}

const shortId = (id: string): string => (id.length > 12 ? `${id.slice(0, 12)}…` : id);
