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
  const expired = ['expired', 'canceled', 'idle'].includes(status.data?.state ?? '');
  return (
    <Modal
      title="连接 KeeCo 账号"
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
          <span>设备连接</span>
        </div>
        {error && <Alert type="error" title={error} />}
        {!pending ? (
          <>
            <p>打开企业提供的 KeeCo Web，在浏览器中确认授权。本机的数据和个人配置保留不变。</p>
            <label htmlFor="device-authorization-origin">KeeCo Web 地址</label>
            <Input
              id="device-authorization-origin"
              aria-label="KeeCo Web 地址"
              placeholder="https://企业提供的 KeeCo 地址"
              value={origin}
              disabled={busy}
              onChange={(event) => setOrigin(event.target.value)}
            />
            <div className="local-device-actions">
              <Button
                type="primary"
                loading={busy}
                disabled={!origin.trim()}
                onClick={() =>
                  void run(async () => {
                    setPending(await request<Pending>('start', { origin: origin.trim() }));
                    setCopied(false);
                  })
                }
              >
                生成设备授权码
              </Button>
            </div>
          </>
        ) : (
          <>
            <p>在 KeeCo Web 输入下方授权码，登录并确认后，这台应用会自动完成连接。</p>
            <div className="local-device-code" aria-label="设备授权码">
              {pending.userCode.split('-').map((group, index) => (
                <span key={index}>{group}</span>
              ))}
            </div>
            <p>
              有效至{' '}
              {new Date(pending.expiresAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit'
              })}{' '}
              · 仅限本次连接
            </p>
            <div className="local-device-actions">
              <Button
                type="primary"
                href={pending.verificationUrl}
                target="_blank"
                rel="noopener noreferrer"
                icon={<ExternalLink size={16} />}
              >
                打开 KeeCo Web 授权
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
                {copied ? '已复制' : '复制授权码'}
              </Button>
            </div>
            {status.isError ? (
              <Alert
                type="warning"
                title={status.error.message}
                action={
                  <Button type="text" onClick={() => void status.refetch()}>
                    重新核验
                  </Button>
                }
              />
            ) : (
              <p role="status">
                {expired ? '这次授权已结束，请重新生成授权码。' : '等待你在 Web 确认授权…'}
              </p>
            )}
            <Button
              type="text"
              loading={busy}
              onClick={() =>
                void run(async () => {
                  await request('cancel');
                  setPending(null);
                })
              }
            >
              {expired ? '重新生成授权码' : '取消本次授权'}
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}
