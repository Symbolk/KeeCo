import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { CapabilityRecordHeader } from '@keeco/components/advanced/market/PluginDetailLayout';
import { SpectrumIcon } from '@keeco/shared/icons/SpectrumIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Input, Modal, copyTextToClipboard } from '@keeco/components/basic';
import { Copy, ExternalLink } from 'lucide-react';
import { apiRequest } from '@keeco/shared/api/client';
import { ApiError, apiProblemCode } from '@keeco/shared/api/errors';
import { ConnectionBrowserButton } from './ConnectionBrowserButton';
import './DeviceAuthorization.css';

type Pending = { userCode: string; expiresAt: string; verificationUrl: string };

const TERMINAL_STATES = ['connected', 'expired', 'canceled', 'idle'];
const TRANSIENT_NATIVE_HOST_CODES = new Set([
  'mobile_native_unavailable',
  'mobile_native_transport_failed'
]);

/**
 * Typed transient classifier: ONLY the native transport's two 503 codes,
 * answered whenever its carrier/host is not currently usable. The external
 * authorization browser round trip (host paused) is the COMMON case, not
 * the only one — startup, carrier re-probe and transport failures answer
 * the same codes. These — and only these — are safe to recover
 * automatically, and every automatic recovery stays bounded (at most two
 * retries; one refetch per focus/reconnect event); account, credential and
 * server verdicts keep failing fast with the server's authority untouched.
 */
const isTransientNativeHostUnavailable = (error: unknown): boolean =>
  error instanceof ApiError &&
  error.status === 503 &&
  TRANSIENT_NATIVE_HOST_CODES.has(apiProblemCode(error) ?? '');

/**
 * One gate for BOTH window focus and network reconnect: those events are
 * exactly when a pending challenge may have completed, so the ACTIVE
 * challenge opts back into refetching ('always' — its state may be fresh,
 * loading or transiently errored). Terminal states keep owning the
 * challenge: no refetch, no polling, on either channel (react-query's
 * default refetchOnReconnect would otherwise bypass the focus guard).
 * A non-transient failure stays with the explicit 重新核验 action instead
 * of an automatic one.
 */
const activeChallengeRefetchGate = (query: {
  // Error | null exactly as query.state carries it: `unknown` here would be
  // inferred as the query's TError and widen status.error for the component.
  state: { error: Error | null; data?: { state: string } };
}) => {
  if (TERMINAL_STATES.includes(query.state.data?.state ?? '')) return false;
  if (!query.state.error) return 'always';
  return isTransientNativeHostUnavailable(query.state.error) ? 'always' : false;
};
export function LocalDeviceAuthorization({
  open,
  initialOrigin,
  enterpriseCode,
  guided = false,
  autoStart = false,
  onClose,
  onConnected
}: {
  open: boolean;
  initialOrigin: string;
  enterpriseCode?: string;
  guided?: boolean;
  autoStart?: boolean;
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
  const started = useRef(false);
  const working = useRef(false);
  const request = <T,>(action: string, body?: unknown) =>
    apiRequest<T>(`/api/v1/account/connection/authorization/${action}`, {
      method: 'POST',
      ...(body ? { body } : {})
    });
  const status = useQuery({
    queryKey: ['device-authorization-status', pending?.userCode],
    queryFn: () => request<{ state: string }>('status'),
    enabled: open && !!pending,
    // Bounded, TYPED recovery for transient native-host unavailability only
    // (the browser round trip is the common case, not the only one): at
    // most two retries, and the bound holds regardless of how often the
    // transient codes repeat. Everything else fails fast on first response.
    retry: (attempt, error) => attempt < 2 && isTransientNativeHostUnavailable(error),
    refetchOnWindowFocus: activeChallengeRefetchGate,
    refetchOnReconnect: activeChallengeRefetchGate,
    refetchInterval: (query) =>
      query.state.error || TERMINAL_STATES.includes(query.state.data?.state ?? '') ? false : 3000
  });
  const completedChallenge = useRef<string | null>(null);
  useEffect(() => {
    if (
      open &&
      pending &&
      status.data?.state === 'connected' &&
      completedChallenge.current !== pending.userCode
    ) {
      // Complete each challenge at most once: the effect re-runs on every
      // parent re-render (inline onConnected identity) and the focus refetch
      // can re-observe an already-connected state — neither may re-notify
      // (or re-consume anything on) a challenge that already completed.
      completedChallenge.current = pending.userCode;
      setPending(null);
      onConnected();
    }
  }, [open, pending, status.data?.state, onConnected]);
  const run = async (work: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。');
    } finally {
      working.current = false;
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
  const verificationUrl = pending
    ? `${pending.verificationUrl}#${new URLSearchParams({ code: pending.userCode, ...(enterpriseCode ? { enterprise: enterpriseCode } : {}) })}`
    : '';
  const start = () =>
    void run(async () => {
      // The existing host start action cancels any previous challenge before
      // issuing a new one. Keep the old state visible if the request fails.
      setPending(await request<Pending>('start', { origin: origin.trim() }));
      setCopied(false);
    });
  useEffect(() => {
    if (open && autoStart && initialOrigin && !started.current) {
      started.current = true;
      start();
    }
  }, [open, autoStart, initialOrigin]);
  const expired = ['expired', 'canceled', 'idle'].includes(status.data?.state ?? '');
  return (
    <Modal
      title={
        <CapabilityRecordHeader
          compact
          name={interfaceCopy(enterpriseCode ? '加入企业' : '连接 KeeCo 账号')}
          icon={<SpectrumIcon name="directory" size={32} />}
        />
      }
      open={open}
      overlaySize="standard"
      footer={
        pending ? (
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
        ) : (
          <Button type="primary" loading={busy} disabled={!origin.trim()} onClick={start}>
            {interfaceCopy(enterpriseCode ? '登录并加入企业' : guided ? '继续' : '生成设备授权码')}
          </Button>
        )
      }
      onCancel={() => {
        if (!busy) close();
      }}
      destroyOnHidden
    >
      <div className="local-device-authorization">
        {error && <Alert type="error" title={error} />}
        {!pending ? (
          <>
            {enterpriseCode || (guided && initialOrigin) ? (
              <p>{origin}</p>
            ) : (
              <>
                <label htmlFor="device-authorization-origin">
                  {interfaceCopy(guided ? '企业地址' : 'KeeCo Web 地址')}
                </label>
                <Input
                  id="device-authorization-origin"
                  aria-label={interfaceCopy(guided ? '企业地址' : 'KeeCo Web 地址')}
                  placeholder={interfaceCopy('https://企业提供的 KeeCo 地址')}
                  value={origin}
                  disabled={busy}
                  onChange={(event) => setOrigin(event.target.value)}
                />
              </>
            )}
          </>
        ) : (
          <>
            {guided && <p>{origin}</p>}
            {!expired && (
              <>
                {!enterpriseCode && !guided && (
                  <div className="local-device-code" aria-label={interfaceCopy('设备授权码')}>
                    {pending.userCode.split('-').map((group, index) => (
                      <span key={index}>{group}</span>
                    ))}
                  </div>
                )}
                {!enterpriseCode && !guided && (
                  <p>
                    {interfaceCopy('有效至')}{' '}
                    {new Date(pending.expiresAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit'
                    })}{' '}
                    {interfaceCopy('· 仅限本次连接')}
                  </p>
                )}
                <div className="local-device-actions">
                  {!enterpriseCode && !guided && (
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
                  )}
                  <ConnectionBrowserButton url={verificationUrl} icon={<ExternalLink size={16} />}>
                    {interfaceCopy(enterpriseCode || guided ? '登录并确认' : '打开 KeeCo Web 授权')}
                  </ConnectionBrowserButton>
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
                description={status.error.message}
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
              <StatusNotice as="p" tone="loading" role="status">
                {interfaceCopy('等待授权确认…')}
              </StatusNotice>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
