import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  Select,
  Space,
  Steps,
  Table,
  Tag,
  Typography
} from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { ConfirmActionButton, CopyableText } from '@keeco/components/basic';
import { RefreshCcw } from 'lucide-react';
import { nodePairingApi, type PairedNodeRow } from '../../../shared/api/interactions';
import { formatFullDateTime } from '@keeco/shared/domain';

/**
 * 节点配对引导页（slice ③，WP10 design §14）——属主（账号）视角。
 *
 * 配对三步：本页签发一次性配对码（只有摘要落库，码只在响应里出现一次）→
 * 节点机器上 `interaction-node pair --code` 消费（单次使用，过期作废，
 * 换取长期凭据写入 0600 文件）→ `interaction-node serve` 常驻运行。本页
 * 同时是节点台账：列出本账号全部节点（含撤销事实），可撤销凭据。
 *
 * 边界如实呈现：kinds/providers 是配对确认的能力范围（恰好此范围，绝不
 * 更宽）；撤销的是凭据（节点的活认证），设备行/配对账号是另一层事实。
 * 一切按键是权威账号——本页任何操作都以当前会话账号为属主。
 */
const { Text } = Typography;

const KIND_LABELS: Record<string, string> = {
  browser: '浏览器',
  computer: '桌面'
};

/** 节点进程当前真实支持的 provider（serve 侧钉的是 Playwright 适配器）。 */
const KNOWN_PROVIDERS = ['playwright'];

const TTL_CHOICES = [
  { value: 10 * 60_000, label: '10 分钟（默认）' },
  { value: 30 * 60_000, label: '30 分钟' },
  { value: 60 * 60_000, label: '1 小时（上限）' }
];

interface IssueFormValues {
  kinds: string[];
  providers: string[];
  deviceId?: string;
  ttlMs: number;
}

/** 撤销原因落审计事实：属主从控制台撤销（服务端要求 1–200 字符）。 */
const REVOKE_REASON = 'owner-revoked-from-console';

const shortId = (id: string): string => (id.length > 12 ? `${id.slice(0, 12)}…` : id);

export default function TenantNodePairingGuidePage() {
  const [nodes, setNodes] = useState<PairedNodeRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [issued, setIssued] = useState<{ code: string; expiresMs: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [form] = Form.useForm<IssueFormValues>();

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const body = await nodePairingApi.listNodes();
      setNodes(body.nodes);
    } catch (cause) {
      setNodes([]);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const issue = useCallback(async (values: IssueFormValues) => {
    setSubmitting(true);
    setNotice(null);
    setIssued(null);
    try {
      const body = await nodePairingApi.issue({
        kinds: values.kinds,
        providers: values.providers,
        ttlMs: values.ttlMs,
        ...(values.deviceId === undefined || values.deviceId.trim() === ''
          ? {}
          : { deviceId: values.deviceId.trim() })
      });
      // 码只在此刻展示一次；刷新/离开后不可再取。
      setIssued(body);
      setNotice({ type: 'success', text: '配对码已签发——请立即在节点机器上执行配对。' });
    } catch (cause) {
      setNotice({
        type: 'error',
        text: cause instanceof Error ? cause.message : String(cause)
      });
    } finally {
      setSubmitting(false);
    }
  }, []);

  const revoke = useCallback(
    async (node: PairedNodeRow) => {
      setRevokingId(node.nodeId);
      setNotice(null);
      try {
        await nodePairingApi.revoke(node.nodeId, REVOKE_REASON);
        setNotice({
          type: 'success',
          text: `节点 ${shortId(node.nodeId)} 的凭据已撤销：该节点的命令通道立即失效。`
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
    <ProPageContainer surface="admin" className="tenant-node-pairing-guide-page">
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <Space>
          <Button icon={<RefreshCcw size={14} />} loading={loading} onClick={() => void refresh()}>
            刷新
          </Button>
          <Text type="secondary">
            列表是本账号的节点台账（含已撤销事实）；配对与撤销都以当前会话的权威账号为属主。
          </Text>
        </Space>

        {error ? (
          <Alert
            type="error"
            showIcon
            message="无法加载节点台账"
            description={`${error}——此时不展示任何节点状态。`}
          />
        ) : null}
        {notice ? <Alert type={notice.type} showIcon message={notice.text} /> : null}

        {issued ? (
          <Alert
            type="warning"
            showIcon
            message="配对码（仅此一次展示）"
            description={
              <Space direction="vertical" size={4}>
                <Text copyable={{ text: issued.code }} style={{ fontSize: 'calc(20px * var(--tlaic-font-size-scale, 1))', letterSpacing: 2 }}>
                  {issued.code}
                </Text>
                <span>
                  有效期至 {formatFullDateTime(new Date(issued.expiresMs).toISOString())}；
                  单次使用，过期作废——过期后回本页重新签发。
                </span>
              </Space>
            }
          />
        ) : null}

        <Form
          form={form}
          layout="inline"
          onFinish={(values) => void issue(values)}
          initialValues={{ kinds: ['browser'], providers: KNOWN_PROVIDERS, ttlMs: 10 * 60_000 }}
          requiredMark={false}
        >
          <Form.Item name="kinds" rules={[{ required: true, message: '至少选择一种能力范围' }]}>
            <Checkbox.Group
              options={[
                { value: 'browser', label: KIND_LABELS['browser']! },
                { value: 'computer', label: KIND_LABELS['computer']! }
              ]}
            />
          </Form.Item>
          <Form.Item
            name="providers"
            rules={[{ required: true, message: '至少选择一个 provider' }]}
          >
            <Select
              mode="multiple"
              style={{ width: 200 }}
              options={KNOWN_PROVIDERS.map((p) => ({ value: p, label: p }))}
            />
          </Form.Item>
          <Form.Item name="deviceId" normalize={(v) => (typeof v === 'string' ? v.trim() : v)}>
            <Input placeholder="复用设备 id（可选，重新配对时）" style={{ width: 260 }} />
          </Form.Item>
          <Form.Item name="ttlMs">
            <Select style={{ width: 160 }} options={TTL_CHOICES} />
          </Form.Item>
          <Form.Item>
            <Button type="primary" htmlType="submit" loading={submitting}>
              签发配对码
            </Button>
          </Form.Item>
        </Form>
        <Text type="secondary">
          kinds/providers 是配对确认的能力范围——节点拿到的授权恰好此范围，绝不会更宽。
        </Text>

        <Steps
          direction="vertical"
          size="small"
          current={1}
          items={[
            {
              title: '在节点机器上配置 interactionNode 段',
              description:
                '节点的 config YAML 声明 apiOrigin（控制台地址）、credentialFile 与浏览器 launchRoot；节点进程不连数据库。'
            },
            {
              title: '消费配对码',
              description: (
                <span>
                  在节点机器上执行：
                  <CopyableText
                    code
                    value={
                      issued
                        ? `npm run cli -- interaction-node pair --code ${issued.code}`
                        : 'npm run cli -- interaction-node pair --code <本页签发的码>'
                    }
                  />
                  ——凭据写入 0600 文件（仅此文件持有秘密）。
                </span>
              )
            },
            {
              title: '常驻运行节点',
              description: (
                <span>
                  <CopyableText code value="npm run cli -- interaction-node serve" />
                  ——配对完成后回本页刷新，新节点出现在台账里。
                </span>
              )
            }
          ]}
        />

        <Table
          rowKey="nodeId"
          size="small"
          loading={loading}
          dataSource={nodes}
          pagination={false}
          locale={{ emptyText: '本账号还没有配对节点——签发配对码并在节点机器完成配对' }}
          columns={[
            {
              title: '节点',
              dataIndex: 'nodeId',
              render: (nodeId: string) => <CopyableText value={nodeId} code ellipsis />
            },
            {
              title: '能力范围',
              dataIndex: 'kinds',
              render: (kinds: string[]) => (
                <Space size={4}>
                  {kinds.map((kind) => (
                    <Tag key={kind} color="blue">
                      {KIND_LABELS[kind] ?? kind}
                    </Tag>
                  ))}
                </Space>
              )
            },
            { title: 'providers', dataIndex: 'providers', render: (p: string[]) => p.join(', ') },
            { title: '授权域', dataIndex: 'authorityDomain' },
            {
              title: '状态',
              key: 'status',
              render: (_: unknown, row: PairedNodeRow) =>
                row.revokedAt === null ? (
                  <Tag color="success">生效</Tag>
                ) : (
                  <Space direction="vertical" size={0}>
                    <Tag color="default">已撤销</Tag>
                    <Text type="secondary">{formatFullDateTime(row.revokedAt)}</Text>
                    {row.revocationReason ? (
                      <Text type="secondary">{row.revocationReason}</Text>
                    ) : null}
                  </Space>
                )
            },
            {
              title: '操作',
              key: 'actions',
              render: (_: unknown, row: PairedNodeRow) =>
                row.revokedAt === null ? (
                  <ConfirmActionButton
                    size="small"
                    loading={revokingId === row.nodeId}
                    confirmTitle={`撤销节点 ${shortId(row.nodeId)} 的凭据？`}
                    confirmContent="撤销立即生效：该节点的命令通道失效。撤销的是凭据（节点的活认证），设备行与配对账号是另一层事实。"
                    onConfirm={() => revoke(row)}
                  >
                    撤销凭据
                  </ConfirmActionButton>
                ) : (
                  <Text type="secondary">—</Text>
                )
            }
          ]}
        />
      </Space>
    </ProPageContainer>
  );
}
