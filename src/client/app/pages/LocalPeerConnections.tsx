import { useEffect, useState } from 'react';
import { useQuery, useInfiniteQuery, type InfiniteData } from '@tanstack/react-query';
import type { HostNetworkAddress, PeerConnectionsStatus } from '@keeco/contracts';
import {
  Alert,
  Button,
  Checkbox,
  Input,
  InputNumber,
  Modal,
  QRCode,
  Select,
  copyTextToClipboard
} from '@keeco/components/basic';
import { apiRequest } from '@keeco/shared/api/client';
import { ApiError } from '@keeco/shared/api/errors';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './LocalPeerConnections.css';
import { PeerContentGrant, type PeerContentGrantTarget } from './PeerContentGrant';

const handoffKindLabels = { document: '文档', artifact: '制品', memory: '记忆', session: '会话' };

const endpoint = '/api/v1/connectors/devices/lan/';
const command = <T,>(action: string, body: unknown = {}) =>
  apiRequest<T>(endpoint + action, { method: 'POST', body });
type SyncResourcePage = {
  resources: { id: string; name: string }[];
  hasMore: boolean;
  nextCursor: string | null;
};
type Preview = { label: string; endpoint: string; fingerprint: string; expiresAt: string };
const stateLabels = {
  pending: '待确认',
  paired: '已配对',
  rejected: '已拒绝',
  revoked: '已撤销',
  expired: '已过期'
};

export function LocalPeerConnections() {
  useInterfaceLanguage();
  const query = useQuery({
    queryKey: ['local-peer-connections'],
    queryFn: () => command<PeerConnectionsStatus>('status'),
    retry: false,
    refetchInterval: (q) => (q.state.data?.available ? 5000 : false)
  });
  const [dialog, setDialog] = useState<'settings' | 'invite' | 'join' | 'grant' | 'revoke' | null>(
    null
  );
  const [fileTarget, setFileTarget] = useState<PeerContentGrantTarget | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [label, setLabel] = useState('KeeCo');
  const [addressKey, setAddressKey] = useState('');
  const [port, setPort] = useState(0);
  const [code, setCode] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (dialog !== 'invite') return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [dialog]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pairingId, setPairingId] = useState('');
  const [grantAction, setGrantAction] = useState<
    | 'device.status.read'
    | 'task.execute'
    | 'resource.sync'
    | 'resource.handoff'
    | 'session.access'
    | 'connection.relay'
    | 'connection.webrtc'
  >('device.status.read');
  const [sessionActions, setSessionActions] = useState<
    ('read' | 'input.submit' | 'control.stop' | 'approval.respond')[]
  >(['read']);
  const [relayConnectionId, setRelayConnectionId] = useState('');
  const [relayDeviceId, setRelayDeviceId] = useState('');
  const relayConnections = useQuery({
    queryKey: ['account-relay-connections'],
    enabled: dialog === 'grant' && grantAction === 'connection.relay',
    queryFn: () =>
      apiRequest<{
        connections: {
          id: string;
          instanceId?: string;
          deviceId: string;
          baseUrl: string;
          state: string;
          availability: string;
        }[];
      }>('/api/v1/account/connection'),
    retry: false
  });
  const [syncImport, setSyncImport] = useState(false);
  const [syncKind, setSyncKind] = useState<
    'session' | 'artifact' | 'model-config' | 'document' | 'memory'
  >('session');
  const [syncResources, setSyncResources] = useState<string[]>([]);
  const syncCatalog = useInfiniteQuery<
    SyncResourcePage,
    Error,
    InfiniteData<SyncResourcePage>,
    string[],
    string | null
  >({
    queryKey: ['peer-sync-resources', syncKind],
    enabled:
      dialog === 'grant' &&
      ['resource.sync', 'resource.handoff', 'session.access'].includes(grantAction),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    queryFn: ({ pageParam }) =>
      command<{
        resources: { id: string; name: string }[];
        hasMore: boolean;
        nextCursor: string | null;
      }>('sync-resources', {
        resourceKind: syncKind,
        cursor: pageParam
      }),
    retry: false
  });
  const [taskCalls, setTaskCalls] = useState(4);
  const [taskSeconds, setTaskSeconds] = useState(60);
  const [taskBudget, setTaskBudget] = useState(100);
  const [taskTools, setTaskTools] = useState<string[]>([]);
  const [taskRespond, setTaskRespond] = useState(false);
  const [taskApproval, setTaskApproval] = useState<'on_demand' | 'always_ask'>('on_demand');
  const taskCapabilities = useQuery({
    queryKey: ['peer-task-capabilities'],
    enabled:
      (dialog === 'grant' && grantAction === 'task.execute') ||
      Boolean(query.data?.pairs.some((p) => p.grants.some((g) => g.action === 'task.execute'))),
    queryFn: () =>
      apiRequest<{
        capabilities: { id: string; capability: string; title: string; enabled: boolean }[];
      }>('/api/v1/account/capability-authorizations'),
    retry: false
  });
  const [ttl, setTtl] = useState(3600);
  const interfaces = useQuery({
    queryKey: ['local-peer-interfaces'],
    enabled: dialog === 'settings',
    retry: false,
    queryFn: () =>
      apiRequest<{ addresses: HostNetworkAddress[] }>(
        '/api/v1/connectors/devices/discovery/interfaces',
        { method: 'POST', body: {} }
      )
  });
  const addresses =
    interfaces.data?.addresses.filter((a) => a.family === 'IPv4' && !a.internal && !!a.cidr) ?? [];
  const close = () => {
    if (!busy) {
      setDialog(null);
      setCode('');
      setPreview(null);
      setError('');
    }
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成');
    } finally {
      setBusy(false);
      await query.refetch();
    }
  };
  const open = (next: typeof dialog, id = '') => {
    setDialog(next);
    setPairingId(id);
    setError('');
    setNotice('');
    setCode('');
    setPreview(null);
  };
  const data = query.data;
  // Unsupported hosts contribute no route; a transient initial failure remains recoverable.
  if (!data) {
    if (!query.isError || (query.error instanceof ApiError && query.error.status === 404))
      return null;
    return (
      <section className="local-peer" aria-label={interfaceCopy('局域网设备')}>
        <header className="local-peer-heading">
          <h2>{interfaceCopy('局域网')}</h2>
        </header>
        <p role="status">{interfaceCopy('连接状态读取失败')}</p>
        <Button type="text" loading={query.isFetching} onClick={() => void query.refetch()}>
          {interfaceCopy('重试')}
        </Button>
      </section>
    );
  }
  const listening = data.listener === 'listening';
  const stamp = (value: string) => new Date(value).toLocaleString();
  const save = async () => {
    const selected = addresses.find((a) => `${a.interfaceName}/${a.address}` === addressKey);
    if (!selected) throw new Error('请选择可用网卡');
    await command('configure', {
      label,
      interfaceName: selected.interfaceName,
      address: selected.address,
      port,
      enabled: true
    });
    setDialog(null);
  };
  const change = (action: string, body: unknown) =>
    void run(async () => {
      await command(action, body);
    });
  return (
    <section className="local-peer" aria-label={interfaceCopy('局域网设备')}>
      <header className="local-peer-heading">
        <h2>{interfaceCopy('局域网')}</h2>
        <span>
          {interfaceCopy(
            listening ? '已开启' : data.listener === 'unavailable' ? '不可用' : '已关闭'
          )}
        </span>
        {data.available && (
          <Button
            type="text"
            onClick={() => {
              setLabel(data.device?.label ?? 'KeeCo');
              setAddressKey(
                data.settings ? `${data.settings.interfaceName}/${data.settings.address}` : ''
              );
              setPort(data.settings?.port ?? 0);
              open('settings');
            }}
          >
            {interfaceCopy('设置')}
          </Button>
        )}
      </header>
      {!data.available && <p role="status">{interfaceCopy('本机密钥库不可用')}</p>}
      {data.error && (
        <p role="status">
          {interfaceCopy(
            data.error === 'peer_discovery_unavailable'
              ? '附近设备发现不可用'
              : data.error === 'peer_interface_unavailable'
                ? '所选网卡不可用'
                : '安全连接不可用'
          )}
        </p>
      )}
      {query.isError && <p role="status">{interfaceCopy('连接状态读取失败')}</p>}
      {error && !dialog && <Alert type="error" title={error} />}
      {notice && <p role="status">{notice}</p>}
      {listening && (
        <>
          <div className="local-peer-actions">
            <span>{data.endpoint}</span>
            <Button
              type="text"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const invitation = await command<{ code: string; expiresAt: string }>('invite');
                  open('invite');
                  setCode(invitation.code);
                  setExpiresAt(invitation.expiresAt);
                })
              }
            >
              {interfaceCopy('配对码')}
            </Button>
            <Button type="text" onClick={() => open('join')}>
              {interfaceCopy('连接设备')}
            </Button>
            <Button
              type="text"
              disabled={busy}
              onClick={() =>
                change('configure', { ...data.settings, label: data.device!.label, enabled: false })
              }
            >
              {interfaceCopy('关闭')}
            </Button>
          </div>
        </>
      )}
      {data.pairs.map((pair) => (
        <article className="local-peer-device" key={pair.id} aria-label={pair.label}>
          <div className="local-peer-heading">
            <strong>{pair.label}</strong>
            <span>{interfaceCopy(stateLabels[pair.state])}</span>
            {pair.revocationPending && <span>{interfaceCopy('撤销待送达')}</span>}
            {pair.state === 'paired' && !pair.acknowledged && (
              <span>{interfaceCopy('等待对端回执')}</span>
            )}
          </div>
          <dl>
            <dt>{interfaceCopy('证书指纹')}</dt>
            <dd className="local-peer-fingerprint">{pair.fingerprint}</dd>
          </dl>
          <div className="local-peer-actions">
            {pair.state === 'pending' && pair.direction === 'incoming' && (
              <>
                <Button
                  type="text"
                  disabled={busy}
                  onClick={() => change('decide', { pairingId: pair.id, approve: true })}
                >
                  {interfaceCopy('确认配对')}
                </Button>
                <Button
                  type="text"
                  disabled={busy}
                  onClick={() => change('decide', { pairingId: pair.id, approve: false })}
                >
                  {interfaceCopy('拒绝')}
                </Button>
              </>
            )}
            {((pair.direction === 'outgoing' && ['pending', 'paired'].includes(pair.state)) ||
              pair.revocationPending) && (
              <Button
                type="text"
                disabled={busy}
                onClick={() => change('sync', { pairingId: pair.id })}
              >
                {interfaceCopy('刷新')}
              </Button>
            )}
            {pair.state === 'paired' && (
              <>
                <Button
                  type="text"
                  onClick={() =>
                    setFileTarget({
                      pairingId: pair.id,
                      deviceId: data.device!.deviceId,
                      label: pair.label
                    })
                  }
                >
                  {interfaceCopy('内容授权')}
                </Button>
                <Button
                  type="text"
                  onClick={() => {
                    setTtl(3600);
                    open('grant', pair.id);
                  }}
                >
                  {interfaceCopy('授权')}
                </Button>
                <Button
                  type="text"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const result = await command<{ label: string; transport: string }>(
                        'inspect',
                        { pairingId: pair.id }
                      );
                      setNotice(
                        `${result.label} · ${result.transport} · ${interfaceCopy('已连接')}`
                      );
                    })
                  }
                >
                  {interfaceCopy('检查连接')}
                </Button>
              </>
            )}
            {['paired', 'pending'].includes(pair.state) && (
              <Button type="text" onClick={() => open('revoke', pair.id)}>
                {interfaceCopy('撤销配对')}
              </Button>
            )}
          </div>
          {(pair.relayRoutes ?? []).map((route) => (
            <div className="local-peer-grant" key={route.connectionId}>
              <span>
                {interfaceCopy('云中继')} · {route.remoteDeviceId}
              </span>
              <span>
                {Date.parse(route.expiresAt) <= Date.now()
                  ? interfaceCopy('已过期')
                  : `${interfaceCopy('到期')} ${stamp(route.expiresAt)}`}
              </span>
              {pair.state === 'paired' && (
                <Button
                  type="text"
                  disabled={busy}
                  onClick={() =>
                    change('relay', {
                      pairingId: pair.id,
                      routes: (pair.relayRoutes ?? []).filter(
                        (r) =>
                          r.connectionId !== route.connectionId &&
                          Date.parse(r.expiresAt) > Date.now()
                      )
                    })
                  }
                >
                  {interfaceCopy('撤销')}
                </Button>
              )}
            </div>
          ))}
          {pair.webRtcExpiresAt && (
            <div className="local-peer-grant">
              <span>WebRTC</span>
              <span>
                {Date.parse(pair.webRtcExpiresAt) <= Date.now()
                  ? interfaceCopy('已过期')
                  : `${interfaceCopy('到期')} ${stamp(pair.webRtcExpiresAt)}`}
              </span>
              {pair.state === 'paired' && (
                <Button
                  type="text"
                  disabled={busy}
                  onClick={() => change('webrtc', { pairingId: pair.id, expiresAt: null })}
                >
                  {interfaceCopy('撤销')}
                </Button>
              )}
            </div>
          )}
          {pair.grants.map((grant) => (
            <div className="local-peer-grant" key={grant.id}>
              <span>
                {grant.action === 'project.files.read'
                  ? `${grant.purpose} / ${grant.scope?.pathPrefix || interfaceCopy('根目录')} · ${interfaceCopy('只读')}`
                  : grant.action === 'task.execute'
                    ? `${interfaceCopy('任务执行')} · ${grant.execution?.maxCalls ?? 0} ${interfaceCopy('次调用')} · ${Math.floor((grant.execution?.runDeadlineMs ?? 0) / 1000)} ${interfaceCopy('秒')}`
                    : grant.action === 'resource.sync'
                      ? `${interfaceCopy('内容同步')} · ${grant.sync?.resourceIds.length ?? 0} ${interfaceCopy('项')}`
                      : grant.action === 'session.access'
                        ? `${interfaceCopy('会话访问')} · ${grant.session?.sessionIds.length ?? 0} ${interfaceCopy('项')}`
                        : grant.action === 'resource.handoff'
                          ? `${interfaceCopy('资源迁移')} · ${interfaceCopy(grant.handoff ? handoffKindLabels[grant.handoff.resourceKind] : '未知')} · ${grant.handoff?.resourceIds.length ?? 0} ${interfaceCopy('项')}`
                          : interfaceCopy('设备状态读取')}
              </span>
              {grant.execution && (
                <span>
                  {grant.execution.capabilities?.length
                    ? grant.execution.capabilities
                        .map((id) =>
                          interfaceCopy(
                            taskCapabilities.data?.capabilities.find((c) => c.capability === id)
                              ?.title ?? id
                          )
                        )
                        .join('、')
                    : interfaceCopy('无工具授权')}
                  {' · '}
                  {interfaceCopy(
                    grant.execution.approvalMode === 'always_ask' ? '逐次批准' : '遵循本机策略'
                  )}
                  {' · '}
                  {interfaceCopy(grant.execution.respond ? '允许此设备响应' : '仅本机')}
                </span>
              )}
              <span>
                {grant.revoked || pair.state === 'revoked'
                  ? interfaceCopy('已撤销')
                  : Date.parse(grant.expiresAt) <= Date.now()
                    ? interfaceCopy('已过期')
                    : `${interfaceCopy('到期')} ${stamp(grant.expiresAt)}`}
              </span>
              {!grant.revoked &&
                Date.parse(grant.expiresAt) > Date.now() &&
                pair.state === 'paired' && (
                  <Button
                    type="text"
                    disabled={busy}
                    onClick={() =>
                      change('revoke-grant', { pairingId: pair.id, grantId: grant.id })
                    }
                  >
                    {interfaceCopy('撤销授权')}
                  </Button>
                )}
            </div>
          ))}
        </article>
      ))}
      {fileTarget && (
        <PeerContentGrant
          target={fileTarget}
          onClose={() => setFileTarget(null)}
          onShared={() => void query.refetch()}
        />
      )}
      <Modal
        title={interfaceCopy(
          dialog === 'settings'
            ? '局域网设置'
            : dialog === 'invite'
              ? '配对码'
              : dialog === 'join'
                ? '连接设备'
                : dialog === 'grant'
                  ? '授权'
                  : '撤销配对'
        )}
        open={dialog !== null}
        overlaySize="compact"
        footer={null}
        onCancel={close}
      >
        <div className="local-peer-form">
          {error && <Alert type="error" title={error} />}
          {dialog === 'settings' && (
            <>
              <label>
                {interfaceCopy('设备名称')}
                <Input value={label} maxLength={64} onChange={(e) => setLabel(e.target.value)} />
              </label>
              <label>
                {interfaceCopy('网卡')}
                <Select
                  aria-label={interfaceCopy('网卡')}
                  value={addressKey || undefined}
                  onChange={setAddressKey}
                  loading={interfaces.isPending}
                  options={addresses.map((a) => ({
                    value: `${a.interfaceName}/${a.address}`,
                    label: `${a.interfaceName} · ${a.address}`
                  }))}
                />
              </label>
              {interfaces.isError && <p role="alert">{interfaceCopy('网卡读取失败')}</p>}
              <label>
                {interfaceCopy('端口（0 为自动）')}
                <InputNumber
                  min={0}
                  max={65535}
                  precision={0}
                  value={port}
                  onChange={(n) => setPort(n ?? 0)}
                />
              </label>
              {data.device && (
                <dl>
                  <dt>{interfaceCopy('证书指纹')}</dt>
                  <dd className="local-peer-fingerprint">{data.device.fingerprint}</dd>
                </dl>
              )}
              <Button type="text" loading={busy} onClick={() => void run(save)}>
                {interfaceCopy('保存并开启')}
              </Button>
            </>
          )}
          {dialog === 'invite' && (
            <>
              {Date.parse(expiresAt) > now ? (
                <QRCode value={`keeco-peer:${code}`} errorLevel="L" />
              ) : (
                <p role="status">{interfaceCopy('配对码已过期，请重新生成。')}</p>
              )}
              <p>{data.device?.label}</p>
              <span>
                {interfaceCopy('到期')} {stamp(expiresAt)}
              </span>
              <details>
                <summary>{interfaceCopy('核对设备')}</summary>
                <dl>
                  <dt>{interfaceCopy('证书指纹')}</dt>
                  <dd className="local-peer-fingerprint">{data.device?.fingerprint}</dd>
                </dl>
              </details>
              <Button
                type="text"
                onClick={() =>
                  void run(async () => {
                    if (!(await copyTextToClipboard(code))) throw new Error('复制失败');
                    setNotice('配对码已复制');
                  })
                }
              >
                {interfaceCopy('复制连接码')}
              </Button>
              <Button
                type="text"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await command('cancel-invite');
                    setDialog(null);
                    setCode('');
                  })
                }
              >
                {interfaceCopy('撤销配对码')}
              </Button>
            </>
          )}
          {dialog === 'join' && (
            <>
              <label>
                {interfaceCopy('配对码')}
                <Input.TextArea
                  aria-label={interfaceCopy('配对码')}
                  value={code}
                  maxLength={16000}
                  rows={4}
                  onChange={(e) => {
                    setCode(e.target.value);
                    setPreview(null);
                  }}
                />
              </label>
              {preview && (
                <dl>
                  <dt>{interfaceCopy('设备')}</dt>
                  <dd>{preview.label}</dd>
                  <dt>{interfaceCopy('地址')}</dt>
                  <dd>{preview.endpoint}</dd>
                  <dt>{interfaceCopy('证书指纹')}</dt>
                  <dd className="local-peer-fingerprint">{preview.fingerprint}</dd>
                  <dt>{interfaceCopy('到期')}</dt>
                  <dd>{stamp(preview.expiresAt)}</dd>
                </dl>
              )}
              <Button
                type="text"
                disabled={!code.trim()}
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    if (!preview) {
                      setPreview(await command<Preview>('preview', { code: code.trim() }));
                      return;
                    }
                    await command('join', { code: code.trim() });
                    setDialog(null);
                    setCode('');
                    setPreview(null);
                  })
                }
              >
                {interfaceCopy(preview ? '确认连接' : '核对设备')}
              </Button>
            </>
          )}
          {dialog === 'grant' && (
            <>
              <strong>{data.pairs.find((p) => p.id === pairingId)?.label}</strong>
              <label>
                {interfaceCopy('授权范围')}
                <Select
                  aria-label={interfaceCopy('授权范围')}
                  value={grantAction}
                  onChange={(value) => {
                    setGrantAction(value);
                    if (value === 'session.access') {
                      setSyncKind('session');
                      setSyncResources([]);
                    }
                    if (value === 'resource.handoff') {
                      setSyncKind('document');
                      setSyncResources([]);
                    }
                  }}
                  options={[
                    { value: 'device.status.read', label: interfaceCopy('设备状态读取') },
                    { value: 'task.execute', label: interfaceCopy('任务执行') },
                    { value: 'resource.sync', label: interfaceCopy('内容同步') },
                    { value: 'session.access', label: interfaceCopy('会话访问') },
                    { value: 'connection.relay', label: interfaceCopy('云中继') },
                    { value: 'connection.webrtc', label: 'WebRTC' },
                    { value: 'resource.handoff', label: interfaceCopy('资源迁移') }
                  ]}
                />
              </label>
              {grantAction === 'connection.relay' && (
                <>
                  <p>{interfaceCopy('仅允许此设备经所选云中继连接；任务和内容须另行授权。')}</p>
                  <label>
                    {interfaceCopy('云连接')}
                    <Select
                      aria-label={interfaceCopy('云连接')}
                      value={relayConnectionId || undefined}
                      onChange={setRelayConnectionId}
                      loading={relayConnections.isLoading}
                      options={(relayConnections.data?.connections ?? [])
                        .filter(
                          (c) =>
                            c.state === 'connected' &&
                            c.availability === 'available' &&
                            c.instanceId
                        )
                        .map((c) => ({ value: c.id, label: c.baseUrl }))}
                    />
                  </label>
                  {relayConnectionId && (
                    <label>
                      {interfaceCopy('本端云设备 ID')}
                      <Input
                        readOnly
                        aria-label={interfaceCopy('本端云设备 ID')}
                        value={
                          relayConnections.data?.connections.find(
                            (connection) => connection.id === relayConnectionId
                          )?.deviceId ?? ''
                        }
                      />
                    </label>
                  )}
                  {relayConnections.isError && (
                    <Alert type="error" message={interfaceCopy('连接读取失败')} />
                  )}
                  <label>
                    {interfaceCopy('对端云设备 ID')}
                    <Input
                      aria-label={interfaceCopy('对端云设备 ID')}
                      value={relayDeviceId}
                      onChange={(event) => setRelayDeviceId(event.target.value.trim())}
                    />
                  </label>
                </>
              )}
              {grantAction === 'session.access' && (
                <label>
                  {interfaceCopy('会话权限')}
                  <Select
                    mode="multiple"
                    aria-label={interfaceCopy('会话权限')}
                    value={sessionActions}
                    onChange={(value) =>
                      setSessionActions([...new Set(['read' as const, ...value])])
                    }
                    options={[
                      { value: 'read', label: interfaceCopy('读取'), disabled: true },
                      { value: 'input.submit', label: interfaceCopy('继续对话') },
                      { value: 'control.stop', label: interfaceCopy('停止运行') },
                      { value: 'approval.respond', label: interfaceCopy('响应审批') }
                    ]}
                  />
                </label>
              )}
              {grantAction === 'connection.webrtc' && (
                <p>{interfaceCopy('允许与此设备建立 WebRTC 直连；任务和内容须另行授权。')}</p>
              )}
              {['resource.sync', 'resource.handoff', 'session.access'].includes(grantAction) && (
                <>
                  <p>
                    {interfaceCopy(
                      grantAction === 'session.access'
                        ? '仅允许访问所选会话；附件和其他资源须另行授权。'
                        : grantAction === 'resource.handoff'
                          ? '迁移后本机资源停止写入，对端保留原 ID；撤销授权不会恢复本机写入。'
                          : ['document', 'artifact', 'memory'].includes(syncKind)
                            ? '允许智能体读取所选内容及正文。'
                            : '仅同步元数据，不包含正文及附件。'
                    )}
                  </p>
                  <label>
                    {interfaceCopy('内容类型')}
                    <Select
                      aria-label={interfaceCopy('内容类型')}
                      value={syncKind}
                      disabled={grantAction === 'session.access'}
                      onChange={(value) => {
                        setSyncKind(value);
                        setSyncResources([]);
                        setSyncImport(false);
                      }}
                      options={[
                        { value: 'session', label: interfaceCopy('会话') },
                        { value: 'artifact', label: interfaceCopy('制品') },
                        ...(grantAction === 'resource.handoff'
                          ? []
                          : [{ value: 'model-config' as const, label: interfaceCopy('模型配置') }]),
                        { value: 'document', label: interfaceCopy('文档') },
                        { value: 'memory', label: interfaceCopy('记忆') }
                      ]}
                    />
                  </label>
                  <label>
                    {interfaceCopy('允许的内容')}
                    <Select
                      mode="multiple"
                      aria-label={interfaceCopy('允许的内容')}
                      value={syncResources}
                      onChange={(value) => setSyncResources(value.slice(0, 32))}
                      loading={syncCatalog.isLoading || syncCatalog.isFetchingNextPage}
                      onPopupScroll={(event) => {
                        const node = event.currentTarget;
                        if (
                          node.scrollHeight - node.scrollTop - node.clientHeight < 80 &&
                          syncCatalog.hasNextPage &&
                          !syncCatalog.isFetchingNextPage
                        )
                          void syncCatalog.fetchNextPage();
                      }}
                      options={(
                        syncCatalog.data?.pages.flatMap((page) => page.resources) ?? []
                      ).map((resource) => ({
                        value: resource.id,
                        label: resource.name
                      }))}
                    />
                  </label>
                  {grantAction === 'resource.sync' &&
                    ['document', 'artifact', 'memory', 'session'].includes(syncKind) && (
                      <Checkbox
                        checked={syncImport}
                        onChange={(event) => setSyncImport(event.target.checked)}
                      >
                        {interfaceCopy('允许保存独立副本（撤销授权后仍保留）')}
                      </Checkbox>
                    )}
                  {syncCatalog.isError && (
                    <Alert type="error" message={interfaceCopy('内容读取失败')} />
                  )}
                </>
              )}
              {grantAction === 'task.execute' && (
                <>
                  <p>
                    {interfaceCopy(
                      '工具仍受本机资源权限限制；文件须单独授权。使用本机模型额度，按用量结算。'
                    )}
                  </p>
                  <label>
                    {interfaceCopy('允许的工具')}
                    <Select
                      mode="multiple"
                      aria-label={interfaceCopy('允许的工具')}
                      value={taskTools}
                      loading={taskCapabilities.isLoading}
                      onChange={(value) => setTaskTools(value.slice(0, 32))}
                      options={[
                        ...new Map(
                          (taskCapabilities.data?.capabilities ?? [])
                            .filter(
                              (c) =>
                                c.enabled &&
                                !['session.delegate', 'session.delegation.respond'].includes(
                                  c.capability
                                )
                            )
                            .map((c) => [c.capability, { value: c.capability, label: c.title }])
                        ).values()
                      ]}
                    />
                  </label>
                  {taskCapabilities.isError && (
                    <Alert type="error" message={interfaceCopy('工具权限读取失败')} />
                  )}
                  <label>
                    {interfaceCopy('工具审批')}
                    <Select
                      aria-label={interfaceCopy('工具审批')}
                      value={taskApproval}
                      onChange={setTaskApproval}
                      options={[
                        { value: 'on_demand', label: interfaceCopy('遵循本机策略') },
                        { value: 'always_ask', label: interfaceCopy('逐次批准') }
                      ]}
                    />
                  </label>
                  <label>
                    {interfaceCopy('审批响应方')}
                    <Select
                      aria-label={interfaceCopy('审批响应方')}
                      value={taskRespond ? 'peer' : 'local'}
                      onChange={(v) => setTaskRespond(v === 'peer')}
                      options={[
                        { value: 'local', label: interfaceCopy('仅本机') },
                        { value: 'peer', label: interfaceCopy('允许此设备响应') }
                      ]}
                    />
                  </label>
                  {taskRespond && (
                    <p>
                      {interfaceCopy(
                        '此设备可回应已授权任务的具体操作审批，不能扩大工具或资源范围。'
                      )}
                    </p>
                  )}
                  <label>
                    {interfaceCopy('每任务调用上限')}
                    <InputNumber
                      aria-label={interfaceCopy('每任务调用上限')}
                      min={1}
                      max={100}
                      value={taskCalls}
                      onChange={(v) => setTaskCalls(Number(v) || 1)}
                    />
                  </label>
                  <label>
                    {interfaceCopy('每任务时限（秒）')}
                    <InputNumber
                      aria-label={interfaceCopy('每任务时限（秒）')}
                      min={2}
                      max={3600}
                      value={taskSeconds}
                      onChange={(v) => setTaskSeconds(Number(v) || 2)}
                    />
                  </label>
                  <label>
                    {interfaceCopy('预算预留（分）')}
                    <InputNumber
                      aria-label={interfaceCopy('预算预留（分）')}
                      min={1}
                      max={100000}
                      value={taskBudget}
                      onChange={(v) => setTaskBudget(Number(v) || 1)}
                    />
                  </label>
                </>
              )}
              <label>
                {interfaceCopy('有效期')}
                <Select
                  aria-label={interfaceCopy('有效期')}
                  value={ttl}
                  onChange={setTtl}
                  options={[
                    { value: 900, label: interfaceCopy('15 分钟') },
                    { value: 3600, label: interfaceCopy('1 小时') },
                    { value: 86400, label: interfaceCopy('24 小时') }
                  ]}
                />
              </label>
              <Button
                type="text"
                loading={busy}
                disabled={
                  ['resource.sync', 'resource.handoff', 'session.access'].includes(grantAction) &&
                  (!syncResources.length || syncCatalog.isError)
                }
                onClick={() =>
                  void run(async () => {
                    if (grantAction === 'connection.webrtc') {
                      await command('webrtc', {
                        pairingId,
                        expiresAt: new Date(Date.now() + ttl * 1000).toISOString()
                      });
                      setDialog(null);
                      return;
                    }
                    if (grantAction === 'connection.relay') {
                      const connection = relayConnections.data?.connections.find(
                        (c) =>
                          c.id === relayConnectionId &&
                          c.state === 'connected' &&
                          c.availability === 'available' &&
                          c.instanceId
                      );
                      if (!connection) throw new Error(interfaceCopy('请选择可用云连接'));
                      const routes = (
                        data.pairs.find((p) => p.id === pairingId)?.relayRoutes ?? []
                      ).filter(
                        (r) =>
                          r.connectionId !== connection.id && Date.parse(r.expiresAt) > Date.now()
                      );
                      await command('relay', {
                        pairingId,
                        routes: [
                          ...routes,
                          {
                            connectionId: connection.id,
                            instanceId: connection.instanceId,
                            remoteDeviceId: relayDeviceId,
                            expiresAt: new Date(Date.now() + ttl * 1000).toISOString()
                          }
                        ]
                      });
                      setDialog(null);
                      return;
                    }
                    if (grantAction === 'resource.handoff' && syncKind === 'model-config') return;
                    await command('grant', {
                      pairingId,
                      resourceId: data.device!.deviceId,
                      action: grantAction,
                      purpose:
                        grantAction === 'session.access'
                          ? '会话访问'
                          : grantAction === 'resource.handoff'
                            ? '资源迁移'
                            : grantAction === 'resource.sync'
                              ? '内容同步'
                              : grantAction === 'task.execute'
                                ? '任务执行'
                                : '设备状态',
                      ...(grantAction === 'session.access'
                        ? { session: { sessionIds: syncResources, actions: sessionActions } }
                        : {}),
                      ...(grantAction === 'resource.handoff'
                        ? { handoff: { resourceKind: syncKind, resourceIds: syncResources } }
                        : {}),
                      ...(grantAction === 'resource.sync'
                        ? {
                            sync: {
                              resourceKind: syncKind,
                              resourceIds: syncResources,
                              includeContent: [
                                'document',
                                'artifact',
                                'memory',
                                'session'
                              ].includes(syncKind),
                              allowImport:
                                syncImport &&
                                ['document', 'artifact', 'memory', 'session'].includes(syncKind),
                              retentionSeconds: ttl
                            }
                          }
                        : {}),
                      ...(grantAction === 'task.execute'
                        ? {
                            execution: {
                              maxCalls: taskCalls,
                              runDeadlineMs: taskSeconds * 1000,
                              budgetCents: taskBudget,
                              ...(taskTools.length ? { capabilities: taskTools } : {}),
                              ...(taskRespond ? { respond: true } : {}),
                              ...(taskApproval === 'always_ask'
                                ? { approvalMode: taskApproval }
                                : {})
                            }
                          }
                        : {}),
                      ttlSeconds: ttl
                    });
                    setDialog(null);
                  })
                }
              >
                {interfaceCopy('确认授权')}
              </Button>
            </>
          )}
          {dialog === 'revoke' && (
            <>
              <p>{interfaceCopy('停止此设备访问本机已授权资源。')}</p>
              <Button
                type="text"
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    await command('revoke', { pairingId });
                    setDialog(null);
                  })
                }
              >
                {interfaceCopy('确认撤销')}
              </Button>
            </>
          )}
        </div>
      </Modal>
    </section>
  );
}
