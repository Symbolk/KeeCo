import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Form,
  FormActions,
  Grid,
  Input,
  Select,
  Space,
  Steps,
  Table,
  Tag,
  Typography
} from '@keeco/components/basic';
import { DeviceConsolePage } from './DeviceConsolePage';
import { PageHeader } from '@keeco/components/advanced/PageSkeletons';
import { ApiError } from '../../../shared/api/errors';
import { ConfirmActionButton, CopyableText } from '@keeco/components/basic';
import './GovernanceForms.css';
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
  const { md: wideLedger } = Grid.useBreakpoint();
  const [issuing, setIssuing] = useState(false);
  const [nodes, setNodes] = useState<PairedNodeRow[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [issued, setIssued] = useState<{ code: string; expiresMs: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const issuingRequest = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [form] = Form.useForm<IssueFormValues>();

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const body = await nodePairingApi.listNodes();
      setNodes(body.nodes);
      setUnavailable(false);
    } catch (cause) {
      const absent = cause instanceof ApiError && cause.isNotFound;
      if (absent || (cause instanceof ApiError && (cause.status === 401 || cause.status === 403))) {
        setNodes([]);
        setIssued(null);
        setNotice(null);
        setIssuing(false);
      }
      setUnavailable(absent);
      setError(
        absent ? '当前服务未提供节点配对。' : cause instanceof Error ? cause.message : String(cause)
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!issued) return;
    const expiry = window.setTimeout(
      () => {
        setIssued(null);
        setNotice({ type: 'warning', text: '配对码已过期，请重新签发。' });
      },
      Math.max(0, issued.expiresMs - Date.now())
    );
    return () => window.clearTimeout(expiry);
  }, [issued]);

  const issue = useCallback(async (values: IssueFormValues) => {
    if (issuingRequest.current) return;
    issuingRequest.current = true;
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
      setIssuing(false);
      setNotice({ type: 'success', text: '配对码已签发——请立即在节点机器上执行配对。' });
    } catch (cause) {
      setNotice({
        type: 'error',
        text: cause instanceof Error ? cause.message : String(cause)
      });
    } finally {
      issuingRequest.current = false;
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
        throw cause;
      } finally {
        setRevokingId(null);
      }
    },
    [refresh]
  );

  const openIssuer = () => {
    setIssuing(true);
    setIssued(null);
    setNotice(null);
    form.resetFields();
  };
  const cancelIssuer = () => {
    setIssuing(false);
    setNotice(null);
  };
  const ledgerFields = [
    {
      title: '节点 ID / 设备 ID',
      key: 'node',
      value: (row: PairedNodeRow) => (
        <Space orientation="vertical" size={0}>
          <CopyableText value={row.nodeId} code />
          <CopyableText value={row.deviceId} code />
        </Space>
      )
    },
    {
      title: '能力 / 驱动',
      key: 'scope',
      value: (row: PairedNodeRow) => (
        <Space orientation="vertical" size={0}>
          {row.kinds.map((kind) => (
            <Tag key={kind} color="blue">
              {KIND_LABELS[kind] ?? kind}
            </Tag>
          ))}
          <Text>{row.providers.join('、')}</Text>
        </Space>
      )
    },
    { title: '授权域', key: 'authorityDomain', value: (row: PairedNodeRow) => row.authorityDomain },
    {
      title: '凭据状态',
      key: 'status',
      value: (row: PairedNodeRow) =>
        row.revokedAt === null ? (
          <Tag color="success">生效</Tag>
        ) : (
          <Space orientation="vertical" size={0}>
            <Tag color="default">已撤销</Tag>
            <Text type="secondary">{formatFullDateTime(row.revokedAt)}</Text>
            {row.revocationReason ? (
              <Text type="secondary">
                {row.revocationReason === REVOKE_REASON
                  ? '所有者在控制台撤销'
                  : row.revocationReason}
              </Text>
            ) : null}
          </Space>
        )
    },
    {
      title: '操作',
      key: 'actions',
      value: (row: PairedNodeRow) =>
        row.revokedAt === null ? (
          <ConfirmActionButton
            size="small"
            loading={revokingId === row.nodeId}
            confirmTitle={`撤销节点 ${shortId(row.nodeId)} 的凭据？`}
            confirmContent="撤销后无法再向该节点发送命令，设备和配对记录保留。远端已有活动可能仍在运行。"
            onConfirm={() => revoke(row)}
          >
            撤销凭据
          </ConfirmActionButton>
        ) : (
          <Text type="secondary">—</Text>
        )
    }
  ];

  const content = (
    <div className="keeco-pairing-page">
      {!issuing && error ? (
        <Alert
          type="error"
          showIcon
          title={unavailable ? '节点配对不可用' : '无法加载节点台账'}
          description={error}
        />
      ) : null}
      {notice ? <Alert type={notice.type} showIcon title={notice.text} /> : null}

      {issued ? (
        <Alert
          type="warning"
          showIcon
          title="配对码（仅此一次展示）"
          description={
            <Space orientation="vertical" size={4}>
              <Text copyable={{ text: issued.code }} className="keeco-pairing-code">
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

      {issuing && (
        <Form
          form={form}
          layout="vertical"
          className="keeco-pairing-form"
          disabled={submitting}
          onFinish={(values) => void issue(values)}
          initialValues={{ kinds: ['browser'], providers: KNOWN_PROVIDERS, ttlMs: 10 * 60_000 }}
          requiredMark={false}
        >
          <Form.Item label="所有者">
            <Text>当前账号</Text>
          </Form.Item>
          <Form.Item
            label="能力范围"
            name="kinds"
            rules={[{ required: true, message: '至少选择一种能力范围' }]}
          >
            <Select
              mode="multiple"
              options={Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }))}
            />
          </Form.Item>
          <Form.Item
            label="驱动"
            name="providers"
            rules={[{ required: true, message: '至少选择一个驱动' }]}
          >
            <Select
              mode="multiple"
              options={KNOWN_PROVIDERS.map((value) => ({ value, label: 'Playwright' }))}
            />
          </Form.Item>
          <Form.Item label="配对码有效期" name="ttlMs">
            <Select options={TTL_CHOICES} />
          </Form.Item>
          <Form.Item label="复用设备 ID（可选）" name="deviceId">
            <Input placeholder="未填写 · 新设备配对" />
          </Form.Item>
          <p className="keeco-pairing-lifetime">单次使用，有效期可选 10、30 或 60 分钟。</p>
          <section className="keeco-pairing-confirm">
            <h2>确认配对范围</h2>
            <p>节点凭据仅包含所选能力和驱动，实际可用能力取决于驱动支持范围。</p>
            <p>配对码只展示一次，在有效期内可使用一次。</p>
            <p>撤销凭据后，设备和配对记录保留。远端已有活动可能仍在运行。</p>
          </section>
          <FormActions>
            <Button type="text" onClick={cancelIssuer}>
              取消
            </Button>
            <Button type="primary" htmlType="submit" loading={submitting}>
              签发配对码
            </Button>
          </FormActions>
        </Form>
      )}
      {!issuing && issued && (
        <Steps
          orientation="vertical"
          size="small"
          current={1}
          items={[
            {
              title: '在节点机器上配置 interactionNode 段',
              content:
                '节点的 config YAML 声明 apiOrigin（控制台地址）、credentialFile 与浏览器 launchRoot。'
            },
            {
              title: '消费配对码',
              content: (
                <span>
                  在节点机器上执行：
                  <CopyableText
                    code
                    value={`npm run cli -- interaction-node pair --code ${issued.code}`}
                  />
                  ——凭据写入 0600 文件（仅此文件持有秘密）。
                </span>
              )
            },
            {
              title: '常驻运行节点',
              content: (
                <span>
                  <CopyableText code value="npm run cli -- interaction-node serve" />
                  ——配对完成后回本页刷新，新节点出现在台账里。
                </span>
              )
            }
          ]}
        />
      )}

      {!issuing && (!error || nodes.length > 0) && (
        <Table
          rowKey="nodeId"
          size="small"
          loading={loading}
          dataSource={nodes}
          pagination={false}
          scroll={wideLedger ? { x: 'max-content' } : undefined}
          locale={{ emptyText: '本账号还没有配对节点——签发配对码并在节点机器完成配对' }}
          showHeader={Boolean(wideLedger)}
          columns={
            wideLedger
              ? ledgerFields.map(({ key, title, value }) => ({
                  key,
                  title,
                  render: (_, row: PairedNodeRow) => value(row)
                }))
              : [
                  {
                    key: 'node',
                    title: '配对节点',
                    render: (_, row: PairedNodeRow) => (
                      <dl className="keeco-pairing-record">
                        {ledgerFields
                          .filter((field) => field.key !== 'actions' || row.revokedAt === null)
                          .map((field) => (
                            <div key={field.key}>
                              <dt>{field.title}</dt>
                              <dd>{field.value(row)}</dd>
                            </div>
                          ))}
                      </dl>
                    )
                  }
                ]
          }
        />
      )}
    </div>
  );
  if (issuing)
    return (
      <>
        <PageHeader
          title="签发配对码"
          actions={
            <Button type="link" disabled={submitting} onClick={cancelIssuer}>
              返回节点台账
            </Button>
          }
        />
        {content}
      </>
    );
  return (
    <DeviceConsolePage
      active="pairing"
      title="节点配对"
      onRefresh={() => void refresh()}
      loading={loading}
      actions={
        <Button type="primary" disabled={loading || !!error} onClick={openIssuer}>
          签发配对码
        </Button>
      }
    >
      <Text type="secondary">配对的节点归当前账号所有。</Text>
      {content}
      {!error && !loading && (
        <Text type="secondary">凭据生效不代表节点在线。设备和配对记录会保留。</Text>
      )}
    </DeviceConsolePage>
  );
}
