import { nodePairingQrValue, type NodePairingQrPayload } from '@keeco/contracts';
import { useManagementFormDraft } from '@keeco/shared/auth/managementDrafts';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Form,
  FormActions,
  Grid,
  Input,
  QRCode,
  Select,
  Space,
  Table,
  Typography
} from '@keeco/components/basic';
import { DeviceConsolePage } from './DeviceConsolePage';
import { PageHeader } from '@keeco/components/advanced/PageSkeletons';
import { ApiError } from '../../../shared/api/errors';
import { ConfirmActionButton, CopyableText } from '@keeco/components/basic';
import './GovernanceForms.css';
import { nodePairingApi, type PairedNodeRow } from '../../../shared/api/interactions';
import { ManagementToolbarContext } from '../../../shared/auth/ManagementScopeContext';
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
const PROVIDER_LABELS: Record<string, string> = { playwright: 'Playwright' };
const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const TTL_CHOICES = [
  { value: 10 * 60_000, label: '10 分钟' },
  { value: 30 * 60_000, label: '30 分钟' },
  { value: 60 * 60_000, label: '60 分钟' }
];

interface IssueFormValues {
  kinds: NodePairingQrPayload['kinds'][number];
  providers: string;
  deviceId?: string;
  ttlMs: number;
}

const selected = <T extends string>(value: T | T[] | undefined, fallback: T[]): T[] =>
  Array.isArray(value) ? (value.length ? value : fallback) : value ? [value] : fallback;

/** 撤销原因落审计事实：属主从控制台撤销（服务端要求 1–200 字符）。 */
const REVOKE_REASON = 'owner-revoked-from-console';

const shortId = (id: string): string => (id.length > 12 ? `${id.slice(0, 12)}…` : id);
const displayId = (id: string): string =>
  id.length > 16 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
const providerLabel = (provider: string): string => PROVIDER_LABELS[provider] ?? provider;
const compactTime = (value: string): string =>
  formatFullDateTime(value)
    .replace(/^\d{4}-/, '')
    .replace(/:\d{2}$/, '');

interface IssuedPairing {
  code: string;
  expiresMs: number;
  kinds: string[];
  providers: string[];
  deviceId?: string;
  qr: string | null;
}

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
  const [issued, setIssued] = useState<IssuedPairing | null>(null);
  const enterpriseName = useContext(ManagementToolbarContext)?.name ?? '';
  const [loading, setLoading] = useState(true);
  const issuingRequest = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [form] = Form.useForm<IssueFormValues>();
  const watchedKinds = Form.useWatch('kinds', form);
  const watchedProviders = Form.useWatch('providers', form);
  const watchedTtl = Form.useWatch('ttlMs', form);
  const watchedDevice = Form.useWatch('deviceId', form);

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
      const deviceId = values.deviceId?.trim() ?? '';
      const scope = {
        kinds: selected(values.kinds, ['browser']),
        providers: selected(values.providers, KNOWN_PROVIDERS),
        ttlMs: values.ttlMs,
        ...(deviceId === '' ? {} : { deviceId })
      };
      const body = await nodePairingApi.issue(scope);
      let qr: string | null = null;
      try {
        qr = nodePairingQrValue({
          version: 1,
          code: body.code,
          expiresMs: body.expiresMs,
          kinds: scope.kinds,
          providers: scope.providers,
          ...(scope.deviceId ? { deviceId: scope.deviceId } : {})
        });
      } catch {
        qr = null;
      }
      // 码只在此刻展示一次；刷新或离开后不可再取。二维码携带同一码、能力、驱动和有效期。
      setIssued({
        code: body.code,
        expiresMs: body.expiresMs,
        kinds: scope.kinds,
        providers: scope.providers,
        ...(scope.deviceId ? { deviceId: scope.deviceId } : {}),
        qr
      });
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

  const pageDraft = useManagementFormDraft(issuing, submitting);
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
          <CopyableText value={row.nodeId}>{displayId(row.nodeId)}</CopyableText>
          <CopyableText value={row.deviceId}>{displayId(row.deviceId)}</CopyableText>
        </Space>
      )
    },
    {
      title: '能力 / 驱动',
      key: 'scope',
      value: (row: PairedNodeRow) => (
        <Space orientation="vertical" size={0}>
          <span>{row.kinds.map((kind) => KIND_LABELS[kind] ?? kind).join('、')}</span>
          <span>{row.providers.map(providerLabel).join('、')}</span>
        </Space>
      )
    },
    { title: '授权域', key: 'authorityDomain', value: (row: PairedNodeRow) => row.authorityDomain },
    {
      title: '凭据状态',
      key: 'status',
      value: (row: PairedNodeRow) =>
        row.revokedAt === null ? (
          <span>生效</span>
        ) : (
          <Space orientation="vertical" size={0}>
            <span>已撤销</span>
            <Text type="secondary" title={formatFullDateTime(row.revokedAt)}>
              {compactTime(row.revokedAt)}
            </Text>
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
        <section className="keeco-pairing-issued" aria-label="配对码">
          {issued.qr ? <QRCode value={issued.qr} /> : null}
          <CopyableText value={issued.code} className="keeco-pairing-code">
            {issued.code}
          </CopyableText>
          <p>
            有效期至 {formatFullDateTime(new Date(issued.expiresMs).toISOString())}
            。单次使用，过期后需重新签发。
          </p>
          <p>
            {issued.kinds.map((kind) => KIND_LABELS[kind] ?? kind).join('、')}
            {' · '}
            {issued.providers.map(providerLabel).join('、')}
          </p>
          <CopyableText code value={`npm run cli -- interaction-node pair --code ${issued.code}`} />
        </section>
      ) : null}

      {issuing && (
        <Form
          form={form}
          layout="vertical"
          onValuesChange={pageDraft.changed}
          className="keeco-pairing-form"
          disabled={submitting}
          onFinish={(values) => void issue(values)}
          initialValues={{ kinds: 'browser', providers: 'playwright', ttlMs: 10 * 60_000 }}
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
              options={Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }))}
            />
          </Form.Item>
          <Form.Item
            label="驱动"
            name="providers"
            rules={[{ required: true, message: '至少选择一个驱动' }]}
          >
            <Select options={KNOWN_PROVIDERS.map((value) => ({ value, label: 'Playwright' }))} />
          </Form.Item>
          <Form.Item label="配对码有效期" name="ttlMs">
            <Select options={TTL_CHOICES} />
          </Form.Item>
          <Form.Item
            label="复用设备 ID（可选）"
            name="deviceId"
            rules={[
              {
                validator: async (_, value: string | undefined) => {
                  const trimmed = value?.trim() ?? '';
                  if (trimmed !== '' && !DEVICE_ID.test(trimmed))
                    throw new Error('请从节点台账复制完整的设备 ID');
                }
              }
            ]}
          >
            <Input aria-label="复用设备 ID（可选）" placeholder="未填写 · 新设备配对" />
          </Form.Item>
          <p className="keeco-pairing-lifetime">单次使用；有效期可选 10、30 或 60 分钟。</p>
          <section className="keeco-pairing-confirm">
            <h2>确认配对范围</h2>
            <p>
              {`将为当前账号签发${selected(watchedKinds, ['browser'])
                .map((kind) => KIND_LABELS[kind] ?? kind)
                .join(
                  '、'
                )}、${selected(watchedProviders, KNOWN_PROVIDERS).map(providerLabel).join('、')}，有效期 ${
                TTL_CHOICES.find((choice) => choice.value === (watchedTtl ?? 10 * 60_000))?.label ??
                '10 分钟'
              }。${
                watchedDevice?.trim()
                  ? `复用设备 ${watchedDevice.trim()}。`
                  : '未填写设备 ID，按新设备配对。'
              }`}
            </p>
            <p>配对后节点凭据仅包含所选能力和驱动。实际可执行能力仍受驱动支持范围限制。</p>
            <p>配对码仅展示一次，离开后不可再次查看。</p>
            <p>撤销凭据后，设备和配对记录保留；不代表远端所有活动已经停止。</p>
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
      <div className="keeco-pairing-issue">
        <div className="keeco-pairing-context">
          <Button type="link" disabled={submitting} onClick={cancelIssuer}>
            返回节点台账
          </Button>
          {enterpriseName ? <span>{enterpriseName}</span> : null}
        </div>
        <PageHeader title="签发配对码" />
        {content}
      </div>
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
      <p className="keeco-pairing-lifetime">节点归属 · 当前账号</p>
      {content}
      {!error && !loading && (
        <Text type="secondary">凭据生效不代表节点在线。设备和配对记录会保留。</Text>
      )}
    </DeviceConsolePage>
  );
}
