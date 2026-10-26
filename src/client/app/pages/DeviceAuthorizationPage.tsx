import { withHostFeature } from '@keeco/shared/host/HostFeatureBoundary';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { ArrowUpRight, Check, Laptop, ShieldCheck } from 'lucide-react';
import { Alert, Button } from '@keeco/components/basic';
import { apiRequest } from '@keeco/shared/api/client';
import { ApiError } from '@keeco/shared/api/errors';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { logoMarkUrl } from '@keeco/shared/branding';
import { DeviceAuthorizationCode } from './DeviceAuthorizationCode';
import './DeviceAuthorization.css';

type Preview = { deviceName: string; accountId: string; displayName: string; expiresAt: string };
function DeviceAuthorizationPage() {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const [code, setCode] = useState('');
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
        <span>{interfaceCopy('设备授权')}</span>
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
                ? interfaceCopy('让这台设备与你连接')
                : interfaceCopy('连接你的 KeeCo 应用')}
          </h1>
          <p className="device-authorization-description">
            {approved
              ? interfaceCopy('回到应用，即可查看企业授权的资源和额度。')
              : preview
                ? interfaceCopy('确认账号和设备后，应用将使用你已获授权的企业资源。')
                : interfaceCopy(
                    '输入应用中显示的 16 位授权码。你也可以一次粘贴整段，横线会自动处理。'
                  )}
          </p>
        </div>
        {error && <Alert type="error" title={error} />}
        {status !== 'authenticated' ? (
          <div className="device-authorization-action">
            <Button type="primary" onClick={() => requestLogin('manual')}>
              {interfaceCopy('登录 KeeCo 继续')}
            </Button>
            <p>{interfaceCopy('使用你已有的统一账号，无需另建企业账号。')}</p>
          </div>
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
            <p className="device-authorization-privacy">
              <ShieldCheck size={16} aria-hidden="true" />
              {interfaceCopy('本机的资料、会话与记忆仍保留在本机。')}
            </p>
            <div className="device-authorization-completion">
              <Button type="primary" href="/profile/connections">
                {interfaceCopy('查看设备连接')}
                <ArrowUpRight size={16} aria-hidden="true" />
              </Button>
              <p>
                {interfaceCopy('你可以关闭此页面。')}
                <br />
                {interfaceCopy('如果应用尚未连接，请保持应用打开并检查网络。')}
              </p>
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
            <details className="device-authorization-details">
              <summary>{interfaceCopy('账号详情')}</summary>
              <code>{preview.accountId}</code>
            </details>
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
      <footer className="device-authorization-footer">
        {interfaceCopy('一个账号，连接你的应用与企业资源。')}
      </footer>
    </main>
  );
}

export default withHostFeature(DeviceAuthorizationPage, 'enterpriseDeviceApproval');
