import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Select } from '@keeco/components/basic';
import { AuthContext, type AuthUser } from './AuthContext';
import { apiRequest } from '../api/client';
import {
  MANAGEMENT_SESSION_EXPIRED,
  beginManagementCredentialSelection
} from '../api/credentialAudience';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';

type Scope = { tenantId: string; userId: string; name: string; roles: string[] };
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
            result.active && scopes.some((item) => item.userId === result.active?.userId)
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
          if (live) setError('暂时无法读取管理授权，请刷新重试。');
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
        <div aria-label="当前管理范围">
          <span>{active.name}</span>
          <Button type="text" loading={busy} onClick={() => void leaveManagement()}>
            退出管理 / 切换范围
          </Button>
          {error && <p role="alert">{error}</p>}
        </div>
        {children}
      </AuthContext.Provider>
    );
  }
  return (
    <section aria-label="管理授权">
      <h2>进入管理</h2>
      <p>使用当前登录账号的管理授权，选择要管理的企业。</p>
      {error && (
        <div>
          <p role="alert">{error}</p>
          <Button type="text" onClick={() => setRetry((value) => value + 1)}>
            重新读取授权
          </Button>
        </div>
      )}
      {!status ? (
        <p role="status">正在读取授权…</p>
      ) : !status.scopes.length ? (
        <p>当前账号没有此范围的管理授权。</p>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void unlock();
          }}
        >
          <label>
            管理范围
            <Select
              aria-label="管理范围"
              value={selected}
              onChange={setSelected}
              options={status.scopes.map((item) => ({ value: item.tenantId, label: item.name }))}
            />
          </label>
          <Button htmlType="submit" loading={busy} disabled={selected === undefined}>
            进入管理
          </Button>
        </form>
      )}
    </section>
  );
}
