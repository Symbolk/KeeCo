import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { withHostFeature } from '@keeco/components/advanced/HostFeatureBoundary';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Check, Laptop, ShieldCheck } from 'lucide-react';
import { Alert, Button } from '@keeco/components/basic';
import { apiRequest } from '@keeco/shared/api/client';
import { ApiError, apiProblemCode } from '@keeco/shared/api/errors';
import { useAuth } from '@keeco/shared/auth';
import { useAuthChallenge } from '@keeco/shared/auth/authChallengeContext';
import { logoMarkUrl } from '@keeco/shared/branding';
import { DeviceAuthorizationCode } from './DeviceAuthorizationCode';
import './DeviceAuthorization.css';

type Preview = { deviceName: string; accountId: string; displayName: string; expiresAt: string };
function DeviceAuthorizationPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const [incoming] = useState(() => new URLSearchParams(window.location.hash.slice(1)));
  const [code, setCode] = useState(() => {
    const value = (incoming.get('code') ?? '').replace(/[\s-]/g, '').toUpperCase();
    return /^[A-Z0-9]{16}$/.test(value) ? value : '';
  });
  const [enterpriseCode] = useState(() => {
    const value = incoming.get('enterprise') ?? '';
    return /^[A-Za-z0-9-]{1,128}$/.test(value) ? value : '';
  });
  const [membership, setMembership] = useState<'invited' | 'existing' | null>(null);
  const organization = useQuery({
    queryKey: ['enterprise-invitation', enterpriseCode],
    enabled: !!enterpriseCode && status === 'authenticated',
    retry: false,
    gcTime: 0,
    queryFn: () =>
      apiRequest<{ organizationName: string }>('/api/public/v1/enterprise-codes/resolve', {
        query: { code: enterpriseCode }
      })
  });
  useEffect(() => {
    // Remove bearer invitation text from the address bar; it stays in this flow only.
    if (window.location.hash)
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + window.location.search
      );
  }, []);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const perform = async (approve: boolean) => {
    setBusy(true);
    setError('');
    try {
      const result = await apiRequest<Preview>(
        `/api/v1/account/device-authorization/${approve ? 'approve' : 'inspect'}`,
        {
          method: 'POST',
          body: { code, ...(approve ? { confirmAccountId: preview?.accountId } : {}) }
        }
      );
      setPreview(result);
      if (approve) setApproved(true);
    } catch (cause) {
      // An expired challenge or a changed Web account invalidates the inspection.
      // Keep the entered code, but require a fresh inspection before any approval.
      if (cause instanceof ApiError && [401, 409].includes(cause.status)) setPreview(null);
      setError(cause instanceof Error ? cause.message : '授权未完成，请重试。');
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="device-authorization-page">
      <header className="device-authorization-brand">
        <img src={logoMarkUrl} alt="" />
        <strong>KeeCo</strong>
      </header>
      <section className="device-authorization-panel" aria-labelledby="device-authorization-title">
        <div className="device-authorization-heading" aria-live="polite">
          <div
            className={`device-authorization-symbol${approved ? ' is-complete' : ''}`}
            aria-hidden="true"
          >
            {approved ? <Check size={30} /> : <Laptop size={30} />}
          </div>
          <h1 id="device-authorization-title">
            {approved
              ? interfaceCopy('授权已完成')
              : preview
                ? interfaceCopy('确认设备授权')
                : interfaceCopy(enterpriseCode && !membership ? '加入企业' : '设备授权')}
          </h1>
        </div>
        {error && <Alert type="error" title={error} />}
        {membership && (
          <StatusNotice as="p" tone={membership === 'invited' ? 'success' : 'info'} role="status">
            {interfaceCopy(
              membership === 'invited' ? '加入申请已提交，等待企业审核。' : '你已是该企业成员。'
            )}
          </StatusNotice>
        )}
        {status !== 'authenticated' ? (
          <div className="device-authorization-action">
            <Button type="primary" onClick={() => requestLogin('manual')}>
              {interfaceCopy('登录 KeeCo 继续')}
            </Button>
          </div>
        ) : enterpriseCode && !membership ? (
          <div className="connection-scan-form">
            {organization.isPending ? (
              <StatusNotice as="p" tone="loading" role="status">
                {interfaceCopy('正在核验企业邀请…')}
              </StatusNotice>
            ) : organization.isError ? (
              <>
                <Alert type="error" title={interfaceCopy('企业邀请无效、已过期或暂不可用')} />
                <Button type="text" onClick={() => void organization.refetch()}>
                  {interfaceCopy('重试')}
                </Button>
              </>
            ) : (
              <>
                <p>{organization.data.organizationName}</p>
                <p>{window.location.origin}</p>
                <p>{interfaceCopy('使用当前登录账号加入，个人资料和会话不会自动转入企业。')}</p>
                <Button
                  type="primary"
                  loading={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError('');
                    try {
                      await apiRequest('/api/v1/enterprise-codes/redeem', {
                        method: 'POST',
                        body: { code: enterpriseCode }
                      });
                      setMembership('invited');
                    } catch (cause) {
                      if (cause instanceof ApiError && apiProblemCode(cause) === 'already_member')
                        setMembership('existing');
                      else
                        setError(cause instanceof Error ? cause.message : '加入未完成，请重试。');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {interfaceCopy('确认加入企业')}
                </Button>
              </>
            )}
          </div>
        ) : membership && !code ? (
          <Button type="text" href="/profile/devices">
            {interfaceCopy('查看企业与设备连接')}
          </Button>
        ) : approved ? (
          <div className="device-authorization-success">
            <dl className="device-authorization-facts">
              <div>
                <dt>{interfaceCopy('已授权设备')}</dt>
                <dd>{preview?.deviceName}</dd>
              </div>
              <div>
                <dt>{interfaceCopy('使用账号')}</dt>
                <dd>{preview?.displayName}</dd>
              </div>
            </dl>
            <div className="device-authorization-completion">
              <Button type="primary" href="/profile/devices">
                {interfaceCopy('查看设备连接')}
                <ArrowUpRight size={16} aria-hidden="true" />
              </Button>
            </div>
          </div>
        ) : preview ? (
          <>
            <dl className="device-authorization-facts">
              <div>
                <dt>{interfaceCopy('连接设备')}</dt>
                <dd>{preview.deviceName}</dd>
              </div>
              <div>
                <dt>{interfaceCopy('使用账号')}</dt>
                <dd>{preview.displayName}</dd>
              </div>
            </dl>
            <ul className="device-authorization-scope">
              <li>{interfaceCopy('建立设备连接；企业资源沿用管理员已分配的权限')}</li>
              <li>{interfaceCopy('按实际使用的资源计算额度与费用')}</li>
              <li>{interfaceCopy('不授予管理权限，不自动上传本机资料')}</li>
            </ul>
            <Disclosure className="device-authorization-details">
              <Disclosure.Summary>{interfaceCopy('账号详情')}</Disclosure.Summary>
              <code>{preview.accountId}</code>
            </Disclosure>
            <div className="device-authorization-action">
              <Button type="primary" loading={busy} onClick={() => void perform(true)}>
                {interfaceCopy('确认授权此设备')}
              </Button>
              <Button
                type="text"
                disabled={busy}
                onClick={() => {
                  setPreview(null);
                  setError('');
                }}
              >
                {interfaceCopy('返回修改授权码')}
              </Button>
            </div>
          </>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void perform(false);
            }}
          >
            <DeviceAuthorizationCode
              value={code}
              disabled={busy}
              onChange={(value) => {
                setCode(value);
                setError('');
              }}
            />
            <div className="device-authorization-action">
              <Button
                type="primary"
                color="primary"
                htmlType="submit"
                loading={busy}
                disabled={!/^[A-Z0-9]{16}$/.test(code)}
              >
                {interfaceCopy('核验设备')}
              </Button>
            </div>
          </form>
        )}
        {!approved && (
          <p className="device-authorization-note">
            <ShieldCheck size={16} />
            {interfaceCopy('仅授权你正在使用的设备。不要输入他人发来的授权码。')}
          </p>
        )}
      </section>
    </main>
  );
}

export default withHostFeature(DeviceAuthorizationPage, 'enterpriseDeviceApproval');
