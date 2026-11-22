import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ChevronRight, Copy, ArrowUpRight, Monitor, ScanLine, ShieldCheck } from 'lucide-react';
import {
  deviceConnectionCard,
  serviceConnectionCard,
  type PeerConnectionsStatus
} from '@keeco/contracts';
import { Alert, Button, NameAvatar, copyTextToClipboard } from '@keeco/components/basic';
import { useAuth, useCan } from '@keeco/shared/auth';
import { ConnectionQRCode } from '@keeco/plugins/connections/client/ConnectionQRCode';
import { EnterpriseInviteDialog } from '@keeco/plugins/connections/client/EnterpriseInviteDialog';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  useAccountConnection,
  type AccountConnectionView
} from '../../shared/hooks/useAccountConnection';
import {
  peerCommand,
  preparePeerConnection
} from '@keeco/plugins/connections/client/peerConnectionFlow';
import { SystemScanDialog } from '@keeco/plugins/connections/client/SystemScanDialog';
import { nativeCodeScanner } from '../../shared/scan/codeScanner';
import { ProfileUnifiedConnection } from './ProfileUnifiedConnection';
import { AccountWorkContexts } from '@keeco/components/advanced/auth/AccountWorkContexts';
import { AccountLoginMethods } from '@keeco/components/advanced/auth/AccountLoginMethods';
import { nativeLinkSettings } from './ProfileDeviceConnections';
import './ConnectionCardPage.css';
import { ConnectionVerification } from '@keeco/plugins/connections/client/ConnectionVerification';

export default function ConnectionCardPage() {
  useInterfaceLanguage();
  const { user, refreshUser } = useAuth();
  const canInvite = useCan('user.create');
  const [invite, setInvite] = useState(false);
  const account = useAccountConnection();
  const [scan, setScan] = useState(false);
  const [notice, setNotice] = useState('');
  const cloud = account.data?.mode === 'cloud';
  return (
    <div className="connection-card-page">
      <div className="profile-overview-grid">
        {cloud && (
          <div className="profile-overview-person">
            <header className="profile-card-person">
              <NameAvatar fullText={user?.name || 'KeeCo'} size={64} />
              <div className="profile-card-person-text">
                <strong>{user?.name || 'KeeCo'}</strong>
                <span>{user?.email || interfaceCopy('未绑定邮箱')}</span>
              </div>
            </header>
            <Disclosure className="profile-card-account">
              <Disclosure.Summary>
                <ShieldCheck size={20} aria-hidden />
                <span>{interfaceCopy('账号与安全')}</span>
                <ChevronRight className="profile-card-chevron" size={18} aria-hidden />
              </Disclosure.Summary>
              <div className="profile-card-account-content">
                <div className="profile-card-account-id">
                  <span>{interfaceCopy('账号 ID')}</span>
                  <div>
                    <code>{user?.accountId || interfaceCopy('账号 ID 暂不可用')}</code>
                    {user?.accountId ? (
                      <Button
                        type="text"
                        aria-label={interfaceCopy('复制账号 ID')}
                        icon={<Copy size={16} />}
                        onClick={async () =>
                          setNotice(
                            (await copyTextToClipboard(user.accountId!))
                              ? '账号 ID 已复制'
                              : '复制失败，请重试。'
                          )
                        }
                      />
                    ) : (
                      <Button
                        type="text"
                        onClick={async () => {
                          try {
                            await refreshUser();
                          } catch {
                            setNotice('账号读取失败，请重试。');
                          }
                        }}
                      >
                        {interfaceCopy('重试')}
                      </Button>
                    )}
                  </div>
                </div>
                {notice && (
                  <StatusNotice as="p" tone="info" role="status">
                    {interfaceCopy(notice)}
                  </StatusNotice>
                )}
                <AccountLoginMethods />
              </div>
            </Disclosure>
          </div>
        )}
        <div className="profile-overview-resources">
          <section className="profile-current-device">
            <h2>{interfaceCopy(cloud ? '设备' : '当前设备')}</h2>
            <div className="profile-current-device-row">
              <Monitor size={26} aria-hidden />
              <strong>
                {cloud ? (
                  interfaceCopy('已授权设备')
                ) : account.data?.mode === 'local' ? (
                  <CurrentDeviceName />
                ) : (
                  interfaceCopy('正在读取…')
                )}
              </strong>
              <Link to={nativeLinkSettings('device-link')}>
                {interfaceCopy('管理设备')}
                <ArrowUpRight size={17} aria-hidden />
              </Link>
            </div>
          </section>
          {account.data?.mode === 'local' && (
            <section className="profile-card-enterprises" aria-label={interfaceCopy('企业')}>
              <header>
                <h2>{interfaceCopy('企业')}</h2>
                <Link to={nativeLinkSettings('enterprise-link')}>{interfaceCopy('连接企业')}</Link>
              </header>
              <ProfileUnifiedConnection summary />
            </section>
          )}
          {cloud && (
            <AccountWorkContexts
              action={
                canInvite && (
                  <Button type="text" onClick={() => setInvite(true)}>
                    {interfaceCopy('邀请加入企业')}
                  </Button>
                )
              }
            />
          )}

          {cloud && (
            <Link className="profile-usage-link" to="/profile/token">
              {interfaceCopy('用量与账单')}
              <ArrowUpRight size={17} aria-hidden />
            </Link>
          )}
        </div>
        <aside className="profile-card-code" aria-label={interfaceCopy('名片二维码')}>
          {account.isPending ? (
            <StatusNotice as="p" tone="loading" role="status">
              {interfaceCopy('正在读取名片…')}
            </StatusNotice>
          ) : account.isError ? (
            <>
              <Alert type="error" title={interfaceCopy('名片暂不可用')} />
              <Button type="text" onClick={() => void account.refetch()}>
                {interfaceCopy('重试')}
              </Button>
            </>
          ) : cloud ? (
            <div className="connection-card-body">
              <h2>{interfaceCopy('连接 KeeCo')}</h2>
              {window.location.protocol === 'https:' ? (
                <ConnectionQRCode value={serviceConnectionCard(window.location.origin)} />
              ) : (
                <p>{interfaceCopy('请使用 HTTPS 地址打开名片。')}</p>
              )}
              <p>{window.location.host}</p>
              <p>{interfaceCopy('扫码后使用自己的账号登录。')}</p>
            </div>
          ) : (
            <LocalConnectionCard account={account.data} />
          )}
          <div className="profile-card-scan-action">
            <Button type="text" icon={<ScanLine size={20} />} onClick={() => setScan(true)}>
              {interfaceCopy(nativeCodeScanner() ? '扫一扫' : '输入连接码')}
            </Button>
          </div>
        </aside>
      </div>
      {invite && <EnterpriseInviteDialog open onCancel={() => setInvite(false)} />}
      {scan && <SystemScanDialog open onClose={() => setScan(false)} />}
    </div>
  );
}

function CurrentDeviceName() {
  const status = useQuery({
    queryKey: ['local-peer-connections'],
    queryFn: () => peerCommand<PeerConnectionsStatus>('status'),
    retry: false
  });
  return <>{status.data?.device?.label || interfaceCopy('本机')}</>;
}

function LocalConnectionCard({ account }: { account: AccountConnectionView }) {
  const client = useQueryClient();
  const [pairing, setPairing] = useState(false);
  const status = useQuery({
    queryKey: ['local-peer-connections'],
    queryFn: () => peerCommand<PeerConnectionsStatus>('status'),
    retry: false,
    refetchInterval: pairing ? 2000 : false
  });
  const [issued, setIssued] = useState<{ code: string; qrCode?: string; expiresAt: string } | null>(
    null
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(Date.now());
  const lock = useRef(false);
  const renewed = useRef<string | undefined>(undefined);
  const baseline = useRef<Set<string>>(new Set());
  const services = [
    ...new Map(
      account.connections
        .filter((item) => item.state === 'connected' && item.availability !== 'stopped')
        .flatMap((item) => {
          try {
            const url = new URL(item.baseUrl);
            if (url.protocol !== 'https:' || url.username || url.password) return [];
            return [
              [
                url.origin,
                {
                  origin: url.origin,
                  name: item.enterprises?.map((value) => value.name).join('、') || url.host
                }
              ] as const
            ];
          } catch {
            return [];
          }
        })
    ).values()
  ];
  const origin = services.length === 1 ? services[0]!.origin : '';
  const run = async (work: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const issue = () =>
    run(async () => {
      const ready = await preparePeerConnection();
      client.setQueryData(['local-peer-connections'], ready);
      baseline.current = new Set(ready.pairs.map((pair) => pair.id));
      setIssued(await peerCommand<{ code: string; qrCode?: string; expiresAt: string }>('invite'));
      await status.refetch();
    });
  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pairing]);
  useEffect(() => {
    if (!issued || busy || error || renewed.current === issued.code) return;
    const used = status.data?.pairs.some(
      (pair) => pair.direction === 'incoming' && !baseline.current.has(pair.id)
    );
    if (Date.parse(issued.expiresAt) <= now || used) {
      renewed.current = issued.code;
      void issue();
    }
  }, [issued, busy, error, now, status.data?.pairs]);
  if (status.isPending)
    return (
      <StatusNotice as="p" tone="loading" role="status">
        {interfaceCopy('正在准备设备名片…')}
      </StatusNotice>
    );
  if (status.isError || !status.data)
    return (
      <>
        <Alert type="error" title={interfaceCopy('设备连接暂不可用')} />
        <Button type="text" onClick={() => void status.refetch()}>
          {interfaceCopy('重试')}
        </Button>
      </>
    );
  const data = status.data;
  if (!data.available)
    return (
      <StatusNotice as="p" tone="warning" role="status">
        {interfaceCopy('当前设备暂不支持安全配对。')}
      </StatusNotice>
    );
  const requests = data.pairs.filter(
    (pair) => pair.direction === 'incoming' && pair.state === 'pending'
  );
  const latestRequest = data.pairs.find(
    (pair) => !baseline.current.has(pair.id) && pair.direction === 'incoming'
  );
  const expires = !!issued && Date.parse(issued.expiresAt) <= now;
  const value = issued
    ? deviceConnectionCard(issued.qrCode ?? issued.code, origin || undefined)
    : '';
  return (
    <>
      {error && <Alert type="error" title={error} />}
      {notice && (
        <StatusNotice as="p" tone="info" role="status">
          {notice}
        </StatusNotice>
      )}
      <div className="connection-card-body">
        <h2>{interfaceCopy('连接设备')}</h2>
        {!pairing && (
          <Button
            type="text"
            onClick={() => {
              setPairing(true);
              void issue();
            }}
          >
            {interfaceCopy('添加设备')}
          </Button>
        )}
        {latestRequest && busy ? (
          <StatusNotice as="p" tone="info" role="status">
            {interfaceCopy(
              latestRequest.state === 'paired'
                ? latestRequest.acknowledged
                  ? '设备已连接'
                  : '已允许连接，等待对方确认'
                : latestRequest.state === 'pending'
                  ? '有设备请求连接'
                  : '本次连接已结束'
            )}
          </StatusNotice>
        ) : expires ? (
          <StatusNotice as="p" tone="warning" role="status">
            {interfaceCopy('二维码已过期')}
          </StatusNotice>
        ) : data.listener === 'listening' && value && value.length <= 2900 ? (
          <ConnectionQRCode value={value} size={280} />
        ) : data.listener === 'listening' && value ? (
          <p>{interfaceCopy('请复制连接码，在另一台设备中粘贴。')}</p>
        ) : busy ? (
          <StatusNotice as="p" tone="loading" role="status">
            {interfaceCopy('正在生成二维码…')}
          </StatusNotice>
        ) : null}
        {data.listener === 'listening' && !latestRequest && issued && !expires && (
          <>
            <p>{interfaceCopy('连接同一个 Wi-Fi，扫码后在本机确认。')}</p>
          </>
        )}
        {issued && !expires && (
          <Button
            type="text"
            aria-label={interfaceCopy('复制连接码')}
            title={interfaceCopy('复制连接码')}
            icon={<Copy size={15} />}
            disabled={busy}
            onClick={() =>
              void run(async () => {
                if (!(await copyTextToClipboard(value))) throw new Error('复制失败，请重试。');
                setNotice('连接码已复制');
              })
            }
          >
            {interfaceCopy('复制连接码')}
          </Button>
        )}
        {error && !busy && (
          <Button
            type="text"
            onClick={() => {
              renewed.current = undefined;
              void issue();
            }}
          >
            {interfaceCopy('重试')}
          </Button>
        )}
      </div>
      {requests.map((pair) => (
        <div className="connection-card-request" key={pair.id}>
          <strong>{pair.label}</strong>
          <p>{interfaceCopy('请求连接此设备，文件和会话需另行授权。')}</p>
          <ConnectionVerification code={pair.verificationCode} />
          <div className="connection-card-tools">
            <Button
              type="primary"
              loading={busy}
              disabled={!pair.verificationCode}
              onClick={() =>
                void run(async () => {
                  await peerCommand('decide', { pairingId: pair.id, approve: true });
                  await status.refetch();
                  setNotice('已允许连接');
                  await client.invalidateQueries({ queryKey: ['connections-view'] });
                })
              }
            >
              {interfaceCopy('一致，允许连接')}
            </Button>
            <Button
              type="text"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await peerCommand('decide', { pairingId: pair.id, approve: false });
                  await status.refetch();
                  setNotice('已拒绝连接');
                })
              }
            >
              {interfaceCopy('拒绝')}
            </Button>
          </div>
        </div>
      ))}
    </>
  );
}
