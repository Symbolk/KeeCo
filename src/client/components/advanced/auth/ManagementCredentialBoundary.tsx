import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type ReactNode
} from 'react';
import { Button, ContentState, Select } from '@keeco/components/basic/index';
import {
  ManagementScopeContext,
  ManagementToolbarContext
} from '@keeco/shared/auth/ManagementScopeContext';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientContext, QueryClientProvider } from '@tanstack/react-query';
import { AuthContext, type AuthUser } from '@keeco/shared/auth/AuthContext';
import { apiRequest } from '@keeco/shared/api/client';
import {
  MANAGEMENT_SESSION_EXPIRED,
  beginManagementCredentialSelection
} from '@keeco/shared/api/credentialAudience';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import type { ManagementScope } from '@keeco/shared/auth/useManagementScopes';
import type { ManagementDraftActions } from '@keeco/shared/auth/managementDrafts';
import '@keeco/components/advanced/auth/ManagementCredentialBoundary.css';

type Scope = ManagementScope;
type Status = { scopes: Scope[]; active: Scope | null };
const endpoint = '/api/v1/auth/management-session';

type BoundaryProps = {
  children: ReactNode;
  scope?: 'tenant' | 'platform';
  toolbarInShell?: boolean;
  requestedTenant?: string;
};

function ScopedQueries({ children, tenantId }: { children: ReactNode; tenantId: string }) {
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const release = beginManagementCredentialSelection(tenantId);
    setReady(true);
    return release;
  }, [tenantId]);
  const parent = useContext(QueryClientContext);
  const [client] = useState(
    () => new QueryClient({ defaultOptions: parent?.getDefaultOptions() ?? {} })
  );
  useEffect(() => () => client.clear(), [client]);
  return <QueryClientProvider client={client}>{ready && children}</QueryClientProvider>;
}

/** Identity changes always invalidate the subtree, including pending issuance. */
export function ManagementCredentialBoundary(props: BoundaryProps) {
  const auth = useContext(AuthContext);
  return (
    <ManagementRequest
      key={JSON.stringify([auth?.user?.ownerId ?? auth?.user?.accountId, props.scope])}
      {...props}
    />
  );
}

function ManagementRequest(props: BoundaryProps) {
  const verifiedTenant = useRef<string | undefined>(undefined);
  const [binding, setBinding] = useState({ request: props.requestedTenant, generation: 0 });
  if (binding.request !== props.requestedTenant) {
    // Adding/removing the already verified tenant in an ordinary URL keeps its tabs and drafts.
    const sameGrant =
      verifiedTenant.current !== undefined &&
      (props.requestedTenant === undefined || props.requestedTenant === verifiedTenant.current);
    setBinding({
      request: props.requestedTenant,
      generation: binding.generation + (sameGrant ? 0 : 1)
    });
  }
  return <ManagementEntry key={binding.generation} verifiedTenant={verifiedTenant} {...props} />;
}

function ManagementEntry({
  children,
  scope,
  requestedTenant,
  verifiedTenant,
  toolbarInShell = false
}: BoundaryProps & { verifiedTenant: RefObject<string | undefined> }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const auth = useContext(AuthContext);
  const foreground = useDesktopWindow()?.foreground !== false;
  const [status, setStatus] = useState<
    (Status & { hasPlatform: boolean; hasEnterprise: boolean }) | null
  >(null);
  const [selected, setSelected] = useState<string>();
  const location = useLocation();
  const navigate = useNavigate();
  const autoEnter = useRef(location.state?.chooseManagementScope !== true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const allowed = useCallback(
    (item: Scope) => {
      if (scope === 'platform') return !item.tenantId;
      if (scope !== 'tenant') return true;
      return (
        Boolean(item.tenantId) &&
        (requestedTenant === undefined || item.tenantId === requestedTenant)
      );
    },
    [scope, requestedTenant]
  );
  const previousRequest = useRef(requestedTenant);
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
          const scopes = result.scopes.filter(allowed);
          let active =
            autoEnter.current &&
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
            if (
              issued.active.tenantId !== scopes[0]!.tenantId ||
              issued.active.userId !== scopes[0]!.userId
            )
              throw new Error('Issued scope differs from requested grant');
            active = issued.active;
          }
          setStatus({
            scopes,
            active,
            hasPlatform: result.scopes.some((item) => !item.tenantId),
            hasEnterprise: result.scopes.some((item) => !!item.tenantId)
          });
          setSelected(active?.tenantId ?? scopes[0]?.tenantId);
        })
        .catch(() => {
          if (live && current === generation) setError('暂时无法读取管理授权，请重试。');
        });
    };
    const sameActiveRequest =
      previousRequest.current !== requestedTenant &&
      verifiedTenant.current !== undefined &&
      (requestedTenant === undefined || requestedTenant === verifiedTenant.current);
    previousRequest.current = requestedTenant;
    if (!sameActiveRequest) load();
    window.addEventListener(MANAGEMENT_SESSION_EXPIRED, load);
    return () => {
      live = false;
      window.removeEventListener(MANAGEMENT_SESSION_EXPIRED, load);
    };
  }, [
    auth?.user?.ownerId,
    auth?.user?.accountId,
    allowed,
    foreground,
    retry,
    requestedTenant,
    verifiedTenant
  ]);
  const active = status?.active;
  useLayoutEffect(() => {
    verifiedTenant.current = active?.tenantId;
    return () => {
      verifiedTenant.current = undefined;
    };
  }, [active?.tenantId, verifiedTenant]);

  async function unlock() {
    if (selected === undefined || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await apiRequest<{ active: Scope }>(endpoint, {
        method: 'POST',
        body: { tenantId: selected }
      });
      if (
        result.active.tenantId !== selected ||
        !status?.scopes.some(
          (item) => item.tenantId === selected && item.userId === result.active.userId
        )
      )
        throw new Error('Issued scope differs from selected grant');
      setStatus((current) => (current ? { ...current, active: result.active } : null));
    } catch {
      setError('暂时无法进入管理，请重试；若授权已变更，请联系企业管理员。');
    } finally {
      setBusy(false);
    }
  }
  const draftGuard = useRef<ManagementDraftActions | null>(null);
  const leaving = useRef(false);
  async function leaveManagement() {
    if (leaving.current) return;
    leaving.current = true;
    const guard = draftGuard.current;
    try {
      if (guard && !(await guard.confirm('scope'))) return;
      setBusy(true);
      await apiRequest(endpoint, { method: 'DELETE' });
      autoEnter.current = false;
      if (toolbarInShell) {
        const choose = () =>
          navigate('/admin', { replace: true, state: { chooseManagementScope: true } });
        if (guard) guard.navigate(choose);
        else choose();
      }
      window.dispatchEvent(new Event(MANAGEMENT_SESSION_EXPIRED));
    } catch {
      setError('暂时无法退出管理，请重试。');
    } finally {
      leaving.current = false;
      setBusy(false);
    }
  }
  if (!foreground) return null;
  if (active && allowed(active) && auth?.user) {
    // Projection is restricted to the management subtree; the user's account
    // and ordinary use context are unchanged outside this boundary.
    const user: AuthUser = {
      ...auth.user,
      id: active.userId,
      tenantId: active.tenantId,
      roles: active.roles as AuthUser['roles']
    };
    const toolbar = (
      <div className="management-credential-toolbar" aria-label={interfaceCopy('当前管理范围')}>
        <span>{active.name}</span>
        <Button type="text" loading={busy} onClick={() => void leaveManagement()}>
          {interfaceCopy('退出管理 / 切换范围')}
        </Button>
        {error && (
          <StatusNotice as="p" tone="error" role="alert">
            {error}
          </StatusNotice>
        )}
      </div>
    );
    return (
      <AuthContext.Provider value={{ ...auth, user }}>
        <ManagementToolbarContext.Provider
          value={
            toolbarInShell
              ? {
                  name: active.name,
                  tenantId: active.tenantId,
                  draftGuard,
                  busy,
                  error,
                  leave: leaveManagement
                }
              : null
          }
        >
          <div className="management-credential-content">
            {!toolbarInShell && toolbar}
            <ManagementScopeContext.Provider
              value={{
                tenantId: active.tenantId,
                hasPlatform: status.hasPlatform,
                hasEnterprise: status.hasEnterprise
              }}
            >
              <ScopedQueries
                tenantId={active.tenantId}
                key={JSON.stringify([active.userId, active.tenantId])}
              >
                <div className="management-credential-body">{children}</div>
              </ScopedQueries>
            </ManagementScopeContext.Provider>
          </div>
        </ManagementToolbarContext.Provider>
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
              <Button type="primary" onClick={() => setRetry((value) => value + 1)}>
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
              {scope === 'tenant' && requestedTenant !== undefined && status.hasEnterprise && (
                <Link to="/console" state={{ chooseManagementScope: true }}>
                  {interfaceCopy('选择其他企业')}
                </Link>
              )}
              {scope === 'tenant' && status.hasPlatform && (
                <Link to="/platform">{interfaceCopy('返回平台管理')}</Link>
              )}
              {returnLink}
              <Button type="primary" onClick={() => setRetry((value) => value + 1)}>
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
          <Button type="primary" htmlType="submit" loading={busy} disabled={selected === undefined}>
            {interfaceCopy('进入管理')}
          </Button>
        </form>
      )}
    </section>
  );
}
