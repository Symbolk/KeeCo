import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button, ContentState, Select } from '@keeco/components/basic';
import { ManagementScopeContext } from './ManagementScopeContext';
import { Link } from 'react-router-dom';
import { AuthContext, type AuthUser } from './AuthContext';
import { apiRequest } from '../api/client';
import {
  MANAGEMENT_SESSION_EXPIRED,
  beginManagementCredentialSelection
} from '../api/credentialAudience';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import type { ManagementScope } from './useManagementScopes';
import './ManagementCredentialBoundary.css';

type Scope = ManagementScope;
type Status = { scopes: Scope[]; active: Scope | null };
const endpoint = '/api/v1/auth/management-session';

/** Only rendered inside the Web product boundary. Personal pages never mount it. */
export function ManagementCredentialBoundary({
  children,
  scope
}: {
  children: ReactNode;
  scope?: 'tenant' | 'platform';
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const auth = useContext(AuthContext);
  const foreground = useDesktopWindow()?.foreground !== false;
  const [status, setStatus] = useState<Status | null>(null);
  const [selected, setSelected] = useState<string>();
  const autoEnter = useRef(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const allowed = (item: Scope) =>
    scope === 'platform' ? item.tenantId === '' : scope === 'tenant' ? item.tenantId !== '' : true;
  useEffect(() => {
    let live = true;
    let generation = 0;
    if (!foreground) return;
    const load = () => {
      const current = ++generation;
      setError('');
      setStatus(null);
      void apiRequest<Status>(endpoint)
        .then(async (result) => {
          if (!live || current !== generation) return;
          const scopes = result.scopes.filter((item) =>
            scope === 'platform'
              ? item.tenantId === ''
              : scope === 'tenant'
                ? item.tenantId !== ''
                : true
          );
          let active =
            result.active &&
            scopes.some(
              (item) =>
                item.userId === result.active?.userId && item.tenantId === result.active.tenantId
            )
              ? result.active
              : null;
          if (!active && scopes.length === 1 && autoEnter.current) {
            const issued = await apiRequest<{ active: Scope }>(endpoint, {
              method: 'POST',
              body: { tenantId: scopes[0]!.tenantId }
            });
            if (!live || current !== generation) return;
            active = issued.active;
          }
          setStatus({ scopes, active });
          setSelected(active?.tenantId ?? scopes[0]?.tenantId);
        })
        .catch(() => {
          if (live && current === generation) setError('暂时无法读取管理授权，请重试。');
        });
    };
    load();
    window.addEventListener(MANAGEMENT_SESSION_EXPIRED, load);
    return () => {
      live = false;
      window.removeEventListener(MANAGEMENT_SESSION_EXPIRED, load);
    };
  }, [auth?.user?.accountId, scope, foreground, retry]);
  const active = status?.active;
  useLayoutEffect(() => {
    if (active && foreground) return beginManagementCredentialSelection();
  }, [active, foreground]);
  async function unlock() {
    if (selected === undefined || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await apiRequest<{ active: Scope }>(endpoint, {
        method: 'POST',
        body: { tenantId: selected }
      });
      setStatus((current) => (current ? { ...current, active: result.active } : null));
    } catch {
      setError('暂时无法进入管理，请重试；若授权已变更，请联系企业管理员。');
    } finally {
      setBusy(false);
    }
  }
  async function leaveManagement() {
    setBusy(true);
    try {
      await apiRequest(endpoint, { method: 'DELETE' });
      autoEnter.current = false;
      window.dispatchEvent(new Event(MANAGEMENT_SESSION_EXPIRED));
    } catch {
      setError('暂时无法退出管理，请重试。');
    } finally {
      setBusy(false);
    }
  }
  if (active && allowed(active) && auth?.user) {
    // Projection is restricted to the management subtree; the user's account
    // and ordinary use context are unchanged outside this boundary.
    const user: AuthUser = {
      ...auth.user,
      id: active.userId,
      tenantId: active.tenantId,
      roles: active.roles as AuthUser['roles']
    };
    return (
      <AuthContext.Provider value={{ ...auth, user }}>
        <div className="management-credential-content">
          <div className="management-credential-toolbar" aria-label={interfaceCopy('当前管理范围')}>
            <span>{active.name}</span>
            <Button type="text" loading={busy} onClick={() => void leaveManagement()}>
              {interfaceCopy('退出管理 / 切换范围')}
            </Button>
            {error && <p role="alert">{error}</p>}
          </div>
          <ManagementScopeContext.Provider value={{ tenantId: active.tenantId }}>
            <div className="management-credential-body">{children}</div>
          </ManagementScopeContext.Provider>
        </div>
      </AuthContext.Provider>
    );
  }
  const scopeName = scope === 'platform' ? '平台管理' : scope === 'tenant' ? '企业管理' : '管理';
  const returnLink = <Link to="/">{interfaceCopy('返回首页')}</Link>;
  return (
    <section className="management-credential-gate" aria-label={interfaceCopy('管理授权')}>
      {error ? (
        <ContentState
          title={interfaceCopy('暂时无法进入管理')}
          description={error}
          tone="error"
          actions={
            <>
              <Button type="text" onClick={() => setRetry((value) => value + 1)}>
                {interfaceCopy('重新读取授权')}
              </Button>
              {returnLink}
            </>
          }
        />
      ) : !status ? (
        <ContentState
          title={interfaceCopy('正在读取{{v0}}授权', { v0: scopeName })}
          busy
          actions={returnLink}
        />
      ) : !status.scopes.length ? (
        <ContentState
          title={interfaceCopy('暂无{{v0}}权限', { v0: scopeName })}
          description={
            scope === 'platform'
              ? '当前账号没有平台管理授权。如需使用此功能，请联系平台管理员。'
              : '当前账号没有此范围的管理授权。如需使用此功能，请联系管理员。'
          }
          actions={
            <>
              {returnLink}
              <Button type="text" onClick={() => setRetry((value) => value + 1)}>
                {interfaceCopy('重新读取授权')}
              </Button>
            </>
          }
        />
      ) : (
        <ContentState
          title={interfaceCopy('进入{{v0}}', { v0: scopeName })}
          description={
            scope === 'platform'
              ? '使用当前账号已有的平台管理授权。'
              : '选择已获管理授权的范围，个人账号与资源保持不变。'
          }
          actions={returnLink}
        />
      )}
      {!error && status && status.scopes.length > 0 && (
        <form
          className="management-credential-form"
          onSubmit={(event) => {
            event.preventDefault();
            void unlock();
          }}
        >
          <div className="management-credential-field">
            <span>{interfaceCopy('管理范围')}</span>
            <Select
              aria-label={interfaceCopy('管理范围')}
              value={selected}
              onChange={setSelected}
              options={status.scopes.map((item) => ({ value: item.tenantId, label: item.name }))}
            />
          </div>
          <Button type="text" htmlType="submit" loading={busy} disabled={selected === undefined}>
            {interfaceCopy('进入管理')}
          </Button>
        </form>
      )}
    </section>
  );
}
