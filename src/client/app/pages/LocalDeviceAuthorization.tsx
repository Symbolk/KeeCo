import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Input, Modal, copyTextToClipboard } from '@keeco/components/basic';
import { Copy, ExternalLink } from 'lucide-react';
import { apiRequest } from '@keeco/shared/api/client';
import { logoMarkUrl } from '@keeco/shared/branding';
import './DeviceAuthorization.css';

type Pending = { userCode: string; expiresAt: string; verificationUrl: string };
export function LocalDeviceAuthorization({
  open,
  initialOrigin,
  onClose,
  onConnected
}: {
  open: boolean;
  initialOrigin: string;
  onClose(): void;
  onConnected(): void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [origin, setOrigin] = useState(initialOrigin);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const request = <T,>(action: string, body?: unknown) =>
    apiRequest<T>(`/api/v1/account/connection/authorization/${action}`, {
      method: 'POST',
      ...(body ? { body } : {})
    });
  const status = useQuery({
    queryKey: ['device-authorization-status', pending?.userCode],
    queryFn: () => request<{ state: string }>('status'),
    enabled: open && !!pending,
    retry: false,
    refetchInterval: (query) =>
      query.state.error ||
      ['connected', 'expired', 'canceled', 'idle'].includes(query.state.data?.state ?? '')
        ? false
        : 3000
  });
  useEffect(() => {
    if (open && status.data?.state === 'connected') {
      setPending(null);
      onConnected();
    }
  }, [open, status.data?.state, onConnected]);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。');
    } finally {
      setBusy(false);
    }
  };
  const close = () =>
    void run(async () => {
      if (pending && status.data?.state !== 'connected') await request('cancel');
      setPending(null);
      setError('');
      onClose();
    });
  const start = () =>
    void run(async () => {
      // The existing host start action cancels any previous challenge before
      // issuing a new one. Keep the old state visible if the request fails.
      setPending(await request<Pending>('start', { origin: origin.trim() }));
      setCopied(false);
    });
  const expired = ['expired', 'canceled', 'idle'].includes(status.data?.state ?? '');
  return (
    <Modal
      title={interfaceCopy('连接 KeeCo 账号')}
      open={open}
      overlaySize="standard"
      footer={null}
      onCancel={() => {
        if (!busy) close();
      }}
      destroyOnHidden
    >
      <div className="local-device-authorization">
        <div className="device-authorization-brand">
          <img src={logoMarkUrl} alt="" />
          <strong>KeeCo</strong>
          <span>{interfaceCopy('设备连接')}</span>
        </div>
        {error && (
          <Alert
            type="error"
            title={error}
            description={
              !pending ? '请核对企业提供的地址，并确认已连接企业网络或 VPN，再重试。' : undefined
            }
          />
        )}
        {!pending ? (
          <>
            <p>
              {interfaceCopy(
                '输入企业提供的 KeeCo 地址，在浏览器中核对账号并确认设备连接。资源权限由企业管理员分配，本机资料不会自动上传。'
              )}
            </p>
            <p className="device-authorization-note">
              {interfaceCopy('企业私有部署请使用管理员提供的地址，并先连接企业网络或 VPN。')}
            </p>
            <label htmlFor="device-authorization-origin">{interfaceCopy('KeeCo Web 地址')}</label>
            <Input
              id="device-authorization-origin"
              aria-label={interfaceCopy('KeeCo Web 地址')}
              placeholder={interfaceCopy('https://企业提供的 KeeCo 地址')}
              value={origin}
              disabled={busy}
              onChange={(event) => setOrigin(event.target.value)}
            />
            <div className="local-device-actions">
              <Button type="primary" loading={busy} disabled={!origin.trim()} onClick={start}>
                {interfaceCopy('生成设备授权码')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p>
              {expired
                ? interfaceCopy('这次设备连接已结束。重新生成授权码后，再到 Web 核对账号和设备。')
                : interfaceCopy(
                    '在 KeeCo Web 输入下方授权码，登录并确认后，这台应用会自动完成连接。'
                  )}
            </p>
            {!expired && (
              <>
                <div className="local-device-code" aria-label={interfaceCopy('设备授权码')}>
                  {pending.userCode.split('-').map((group, index) => (
                    <span key={index}>{group}</span>
                  ))}
                </div>
                <p>
                  {interfaceCopy('有效至')}{' '}
                  {new Date(pending.expiresAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit'
                  })}{' '}
                  {interfaceCopy('· 仅限本次连接')}
                </p>
                <div className="local-device-actions">
                  <Button
                    type="primary"
                    href={pending.verificationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    icon={<ExternalLink size={16} />}
                  >
                    {interfaceCopy('打开 KeeCo Web 授权')}
                  </Button>
                  <Button
                    type="text"
                    icon={<Copy size={16} />}
                    onClick={() =>
                      void run(async () => {
                        if (!(await copyTextToClipboard(pending.userCode)))
                          throw Error('复制失败，请手动选择授权码。');
                        setCopied(true);
                      })
                    }
                  >
                    {copied ? interfaceCopy('已复制') : interfaceCopy('复制授权码')}
                  </Button>
                </div>
              </>
            )}
            {expired ? (
              <Alert
                type="warning"
                title={
                  status.data?.state === 'expired'
                    ? interfaceCopy('设备授权码已过期')
                    : interfaceCopy('本次设备连接已结束')
                }
              />
            ) : status.isError ? (
              <Alert
                type="warning"
                title={interfaceCopy('暂时无法确认连接状态')}
                description={
                  <>
                    <p>{status.error.message}</p>
                    <p>
                      {interfaceCopy('请检查企业网络或 VPN，恢复后重新核验。无需重复生成授权码。')}
                    </p>
                  </>
                }
                action={
                  <Button
                    type="text"
                    loading={status.isFetching}
                    onClick={() => void status.refetch()}
                  >
                    {interfaceCopy('重新核验')}
                  </Button>
                }
              />
            ) : (
              <p role="status">{interfaceCopy('等待你在 Web 确认授权…')}</p>
            )}
            <Button
              type={expired ? 'primary' : 'text'}
              loading={busy}
              onClick={() =>
                expired
                  ? start()
                  : void run(async () => {
                      await request('cancel');
                      setPending(null);
                    })
              }
            >
              {expired ? interfaceCopy('重新生成授权码') : interfaceCopy('取消本次授权')}
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}
