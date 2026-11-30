import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import {
  PluginConnectionMessage,
  PluginConnectionSection,
  PluginAccountRow,
  ConnectAccountRow
} from '@keeco/components/advanced/market/PluginAccountRow';
import { Link2, RefreshCw, ShieldCheck, UserRound } from 'lucide-react';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Input, Modal, Select } from '@keeco/components/basic';
import {
  browserAuthMethods,
  isBrowserAuthMethod
} from '@keeco/plugins/connections/client/connectionRows';
import { PluginAccountGrant } from '@keeco/plugins/connections/client/PluginServiceAccounts';
import { GenericConnectionDialog } from '@keeco/plugins/connections/client/GenericConnectionDialog';
import { apiCommand, apiGet } from '../../shared/api/client';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { AUTH_METHOD_IDS, connectionIndexViewSchema } from '@keeco/contracts';
import type { DeclaredProvider, PluginDeclaration, PluginPermissionChoice } from '@keeco/contracts';
import { localText, type PluginPackage } from './pluginLibraryPresentation';
import { PluginConnectionRow } from '@keeco/components/advanced/market/PluginConnectionRow';

type Capability = PluginDeclaration['capabilities'][number];
type Provider = { alias: string; providerId: string; manifest: DeclaredProvider };
type Access = { allowed: boolean; choices: PluginPermissionChoice[]; expiresAt: string | null };
async function indexedAccounts() {
  const { connections } = await apiGet<{ connections: unknown[] }>('/api/v1/connections');
  return {
    connections: connections.flatMap((row) => {
      const parsed = connectionIndexViewSchema.strip().safeParse(row);
      return parsed.success ? [parsed.data] : [];
    })
  };
}
type AccessProps = { pkg: PluginPackage; installationId: string; capability: Capability };
function useOperationAccess({ pkg, installationId, capability }: AccessProps, editing: boolean) {
  const { user } = useAuth();
  const base = '/api/v1/standard-plugins/installations/' + encodeURIComponent(installationId);
  const subject = user && authSubjectId(user);
  const queryKey = [
    'plugin-access',
    subject,
    user?.tenantId,
    installationId,
    pkg.digest,
    capability.id
  ];
  const access = useQuery({
    queryKey,
    queryFn: () =>
      apiGet<Access>(base + '/access', {
        query: { operation: capability.id, digest: pkg.digest }
      }),
    enabled: !!user,
    refetchInterval: editing ? 30000 : false
  });
  return { access, queryKey, base, subject, user };
}

export function DeclaredOperationGrant(props: AccessProps) {
  const [editing, setEditing] = useState(false);
  const { access } = useOperationAccess(props, false);
  const grant = access.data;
  const expired = !!grant?.expiresAt && Date.parse(grant.expiresAt) <= Date.now();
  const status = access.isError
    ? '无法读取授权状态'
    : !grant
      ? '正在读取授权状态…'
      : expired
        ? '授权已失效'
        : grant.allowed
          ? '已授权'
          : '待授权';
  return (
    <>
      <PluginConnectionRow
        icon={ShieldCheck}
        name={props.capability.title}
        description={
          props.capability.description !== props.capability.title
            ? props.capability.description
            : undefined
        }
        status={copy(status)}
      >
        {access.isError ? (
          <Button variant="outlined" onClick={() => void access.refetch()}>
            {copy('重试')}
          </Button>
        ) : (
          <Button variant="outlined" disabled={!grant} onClick={() => setEditing(true)}>
            {copy(expired ? '重新授权' : grant?.allowed ? '管理授权' : '授权')}
          </Button>
        )}
      </PluginConnectionRow>
      {editing && <DeclaredPluginAccess {...props} onClose={() => setEditing(false)} />}
    </>
  );
}

function DeclaredPluginAccess(props: AccessProps & { onClose: () => void }) {
  const { pkg, installationId, capability } = props;
  const { access, queryKey, base, subject, user } = useOperationAccess(props, true);
  const client = useQueryClient(),
    [draft, setDraft] = useState<PluginPermissionChoice[] | null>(null);
  const [connecting, setConnecting] = useState<number | null>(null),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false),
    [expiry, setExpiry] = useState<string | null>(null);
  const needsAccount = capability.permissions.some((p) => p.connection);
  const providers = useQuery({
    queryKey: ['plugin-providers', subject, user?.tenantId, installationId, pkg.digest],
    queryFn: () => apiGet<{ providers: Provider[] }>(base + '/providers'),
    enabled: !!user && needsAccount
  });
  const accounts = useQuery({
    queryKey: ['plugin-access-accounts', subject, user?.tenantId],
    queryFn: () => indexedAccounts(),
    enabled: !!user && needsAccount
  });
  const needsArtifact = capability.permissions.some(
    (p) => 'target' in p && !!p.target && !p.connection && p.resourceType === 'artifact'
  );
  const artifacts = useQuery({
    queryKey: ['plugin-artifacts', subject, user?.tenantId],
    enabled: !!user && needsArtifact,
    queryFn: () =>
      apiGet<{ data: { artifactId: string; name: string; createdBy: string }[] }>(
        '/api/v1/artifacts',
        { query: { status: 'available', limit: 200 } }
      )
  });
  const choices: PluginPermissionChoice[] =
    draft ?? (access.data?.allowed ? access.data.choices : capability.permissions.map(() => ({})));
  const change = (i: number, v: PluginPermissionChoice) =>
    setDraft(choices.map((c, j) => (j === i ? { ...c, ...v } : c)));
  const provider = (i: number) =>
    providers.data?.providers.find((p) => p.alias === capability.permissions[i]?.connection);
  const selection = (i: number) =>
    accounts.data?.connections.find(
      (a) => a.providerId === provider(i)?.providerId && a.connectionId === choices[i]?.connectionId
    );
  function methodFor(i: number) {
    const bound = selection(i);
    if (bound) return AUTH_METHOD_IDS.find((id) => id === bound.authMethod);
    const methods = provider(i)?.manifest.authMethods;
    const identities = capability.permissions[i]?.identities;
    if (identities?.includes('app') && !identities.includes('user'))
      return methods?.find((method) => method === 'client-credentials');
    return methods?.find(isBrowserAuthMethod) ?? methods?.[0];
  }
  const scopes = (i: number) => capability.permissions[i]?.scopeAlternatives ?? [];
  const readyAccount = (i: number) => {
    const a = selection(i);
    return (
      !!a &&
      a.status === 'active' &&
      (!a.expiresAt || Date.parse(a.expiresAt) > Date.now()) &&
      (!scopes(i).length ||
        scopes(i).some((group) => group.every((s) => a.grantedScopes.includes(s))))
    );
  };
  const valid = capability.permissions.every(
    (p, i) =>
      (!('target' in p) || !p.target || choices[i]?.resourceId?.trim()) &&
      (!p.connection || readyAccount(i))
  );
  async function save(allowed: boolean) {
    setBusy(true);
    setFailed(false);
    try {
      const data = await apiCommand<Access>(base + '/access', {
        capability: capability.id,
        digest: pkg.digest,
        choices: allowed ? choices : [],
        allowed,
        ...(allowed && expiry
          ? { expiresAt: new Date(expiry).toISOString() }
          : allowed && expiry === null && access.data?.expiresAt
            ? { expiresAt: access.data.expiresAt }
            : {})
      });
      client.setQueryData(queryKey, data);
      setDraft(null);
      setExpiry(null);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const chosen = connecting === null ? undefined : provider(connecting);
  const method = connecting === null ? undefined : methodFor(connecting);
  return (
    <Modal
      open
      title={capability.title}
      overlaySize="standard"
      onCancel={props.onClose}
      closable={!busy}
      mask={{ closable: !busy }}
      keyboard={!busy}
      footer={
        <>
          {access.data?.allowed && (
            <Button variant="outlined" danger disabled={busy} onClick={() => void save(false)}>
              {copy('撤销授权')}
            </Button>
          )}
          <Button
            type="primary"
            disabled={!valid || busy || !access.data}
            onClick={() => void save(true)}
          >
            {copy('保存授权')}
          </Button>
        </>
      }
    >
      <div className="declared-grant-fields">
        {capability.permissions.map((p, i) => (
          <div key={i} className="declared-grant-permission">
            <p>
              {p.resourceType} · {p.action}
            </p>
            {p.connection && (
              <div className="declared-grant-account">
                <label>
                  {copy('账号')}{' '}
                  <Select
                    value={choices[i]?.connectionId ?? ''}
                    onChange={(value) => change(i, { connectionId: value })}
                    aria-label={copy('账号')}
                    options={[
                      { value: '', label: copy('选择账号') },
                      ...(accounts.data?.connections ?? [])
                        .filter((c) => c.providerId === provider(i)?.providerId)
                        .map((c) => ({
                          value: c.connectionId,
                          label: c.displayLabel ?? c.connectionId
                        }))
                    ]}
                  />
                </label>
                <Button
                  variant="outlined"
                  icon={<Link2 size={16} />}
                  disabled={!methodFor(i)}
                  onClick={() => setConnecting(i)}
                >
                  {copy(
                    methodFor(i) === 'secret-input'
                      ? choices[i]?.connectionId
                        ? '更新服务凭据'
                        : '配置服务凭据'
                      : choices[i]?.connectionId
                        ? '重新授权'
                        : '连接账号'
                  )}
                </Button>
              </div>
            )}
            {'target' in p && p.target && (
              <label>
                {copy('资源标识')}{' '}
                {!p.connection && p.resourceType === 'artifact' ? (
                  <Select
                    aria-label={copy('选择文件')}
                    value={choices[i]?.resourceId ?? ''}
                    onChange={(value) => change(i, { resourceId: value })}
                    options={[
                      { value: '', label: copy('选择文件') },
                      ...(artifacts.data?.data ?? [])
                        .filter((row) => row.createdBy === user?.id)
                        .map((row) => ({ value: row.artifactId, label: row.name }))
                    ]}
                  />
                ) : (
                  <Input
                    value={choices[i]?.resourceId ?? ''}
                    onChange={(e) => change(i, { resourceId: e.target.value })}
                  />
                )}
              </label>
            )}
          </div>
        ))}
        {(failed ||
          access.isError ||
          providers.isError ||
          accounts.isError ||
          artifacts.isError) && (
          <Alert showIcon type="error" title={copy('无法读取或保存授权，请重试。')} />
        )}
        <label>
          {copy('授权到期时间')}{' '}
          <Input
            type="datetime-local"
            value={
              expiry ??
              (access.data?.expiresAt
                ? new Date(
                    Date.parse(access.data.expiresAt) -
                      new Date(access.data.expiresAt).getTimezoneOffset() * 60000
                  )
                    .toISOString()
                    .slice(0, 16)
                : '')
            }
            onChange={(e) => setExpiry(e.target.value)}
          />
        </label>
        <StatusNotice
          as="p"
          tone={
            draft || expiry !== null
              ? 'info'
              : access.data?.allowed
                ? valid
                  ? 'info'
                  : 'warning'
                : 'info'
          }
          role="status"
        >
          {copy(
            draft || expiry !== null
              ? '更改待保存'
              : access.data?.allowed
                ? valid
                  ? '已授权'
                  : '需补充授权'
                : '待授权'
          )}
        </StatusNotice>
      </div>
      {connecting !== null && chosen && method && (
        <GenericConnectionDialog
          open
          onClose={() => setConnecting(null)}
          allowAppSetup={false}
          authMethod={method}
          allowedAuthMethods={isBrowserAuthMethod(method) ? browserAuthMethods : [method]}
          autoOpenAuthorization={isBrowserAuthMethod(method)}
          providerId={chosen.providerId}
          providerTitle={chosen.manifest.title}
          connectionId={choices[connecting]?.connectionId ?? null}
          requestedScopes={[
            ...new Set([
              ...(selection(connecting)?.grantedScopes ?? []),
              ...(scopes(connecting)[0] ?? [])
            ])
          ]}
          scopeTitles={Object.fromEntries(
            Object.entries(chosen.manifest.scopes).map(([s, v]) => [s, v.title])
          )}
          returnToKind="plugin-detail"
          onConnected={(account) => {
            change(connecting, { connectionId: account.connectionId });
            setConnecting(null);
            void accounts.refetch();
          }}
        />
      )}
    </Modal>
  );
}

export function DeclaredPluginConnections({
  pkg,
  installationId,
  management = true
}: {
  pkg: PluginPackage;
  installationId?: string | undefined;
  management?: boolean;
}) {
  const { user } = useAuth();
  const [alias, setAlias] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string>();
  const language = useInterfaceLanguage();
  const subject = user && authSubjectId(user);
  const providers = useQuery({
    queryKey: ['plugin-providers', subject, user?.tenantId, installationId, pkg.digest],
    enabled: !!user && !!installationId,
    queryFn: () =>
      apiGet<{ providers: Provider[] }>(
        '/api/v1/standard-plugins/installations/' +
          encodeURIComponent(installationId!) +
          '/providers'
      )
  });
  const accounts = useQuery({
    queryKey: ['plugin-access-accounts', subject, user?.tenantId],
    queryFn: () => indexedAccounts(),
    enabled: !!user && !!installationId
  });
  const chosen = providers.data?.providers.find((p) => p.alias === alias);
  const browserMethod = chosen?.manifest.authMethods.find(isBrowserAuthMethod);
  const failed = providers.isError || accounts.isError;
  const statuses = {
    active: '已连接',
    reauth_required: '需要重新授权',
    revoked: '已断开',
    revoke_pending: '正在断开'
  } as const;
  const retry = (
    <Button
      variant="outlined"
      icon={<RefreshCw size={15} />}
      onClick={() => {
        void providers.refetch();
        void accounts.refetch();
      }}
    >
      {copy('重试')}
    </Button>
  );
  return (
    <div className="plugin-declared-accounts">
      {pkg.declaredConnections?.map((d) => {
        const live = providers.data?.providers.find((p) => p.alias === d.id);
        const manifest = live?.manifest ?? ('title' in d ? d : undefined);
        const credentialsOnly =
          manifest?.authMethods.length === 1 && manifest.authMethods[0] === 'secret-input';
        const supportsWebAuth = manifest?.authMethods.some(isBrowserAuthMethod);
        const connectLabel = credentialsOnly
          ? '配置服务凭据'
          : supportsWebAuth
            ? '去认证'
            : '连接账号';
        const rows =
          accounts.data?.connections.filter((c) => c.providerId === live?.providerId) ?? [];
        if (!management) {
          if (!installationId) return null;
          const pending = providers.isPending || accounts.isPending;
          const visible = rows.filter((row) => row.status !== 'revoked');
          return (
            <div className="plugin-account-row" key={d.id}>
              <UserRound size={18} aria-hidden />
              <div className="plugin-account-description">
                <strong>
                  {manifest?.title ?? localText(pkg.name, language)} · {copy('账号')}
                </strong>
                {!failed &&
                  (pending || !visible.length ? (
                    <StatusNotice as="small" tone={pending ? 'loading' : 'warning'}>
                      {copy(pending ? '正在读取账号状态' : live ? '未连接' : '连接服务不可用')}
                    </StatusNotice>
                  ) : (
                    visible.map((row) => (
                      <small key={row.connectionId}>
                        {row.displayLabel && row.displayLabel + ' · '}
                        {copy(
                          row.status === 'active' &&
                            row.expiresAt &&
                            Date.parse(row.expiresAt) <= Date.now()
                            ? '需要重新授权'
                            : statuses[row.status]
                        )}
                      </small>
                    ))
                  ))}
              </div>
              {live && !failed && !pending && !visible.length && (
                <Button
                  variant="outlined"
                  icon={<Link2 size={16} />}
                  onClick={() => setAlias(d.id)}
                >
                  {copy(connectLabel)}
                </Button>
              )}
            </div>
          );
        }
        const visible = rows.filter((row) => row.status !== 'revoked');
        const details = visible.find((row) => row.connectionId === detailsId);
        const title = manifest?.title ?? localText(pkg.name, language);
        const pending = providers.isPending || accounts.isPending;
        return (
          <PluginConnectionSection
            key={d.id}
            label={title}
            title={
              pkg.declaredConnections!.length > 1
                ? title
                : copy(supportsWebAuth ? '账号认证' : '服务连接')
            }
          >
            {!installationId ? (
              <PluginConnectionMessage>{copy('启用插件后可连接账号。')}</PluginConnectionMessage>
            ) : failed ? (
              <PluginConnectionMessage error action={retry}>
                {copy('无法读取账号状态')}
              </PluginConnectionMessage>
            ) : pending || !live ? (
              <PluginConnectionMessage>
                {copy(pending ? '正在读取账号状态' : '连接服务不可用')}
              </PluginConnectionMessage>
            ) : (
              <>
                {visible.map((row) => (
                  <PluginAccountRow
                    key={row.connectionId}
                    name={row.displayLabel || copy('账号') + ' · ' + row.connectionId.slice(-8)}
                    status={copy(
                      row.status !== 'active'
                        ? statuses[row.status]
                        : row.expiresAt && Date.parse(row.expiresAt) <= Date.now()
                          ? '需要重新授权'
                          : isBrowserAuthMethod(row.authMethod ?? '')
                            ? '已认证'
                            : '已连接'
                    )}
                    onManage={() => setDetailsId(row.connectionId)}
                  />
                ))}
                <ConnectAccountRow
                  centered={!visible.length}
                  label={copy(visible.length && !credentialsOnly ? '连接另一个账号' : connectLabel)}
                  onConnect={() => setAlias(d.id)}
                />
              </>
            )}
            {details && (
              <Modal
                open
                title={
                  details.displayLabel || copy('账号') + ' · ' + details.connectionId.slice(-8)
                }
                footer={null}
                onCancel={() => setDetailsId(undefined)}
              >
                <ul className="plugin-service-list">
                  <PluginAccountGrant
                    row={details}
                    readOnly={false}
                    refresh={async () => {
                      await accounts.refetch();
                    }}
                  />
                </ul>
              </Modal>
            )}
          </PluginConnectionSection>
        );
      })}
      {!management && !installationId && <p>{copy('启用插件后可连接账号。')}</p>}
      {!management && failed && installationId && (
        <StatusNotice as="div" tone="warning" role="alert" className="plugin-account-row">
          <span>{copy('无法读取账号状态')}</span>
          {retry}
        </StatusNotice>
      )}
      {chosen && (
        <GenericConnectionDialog
          open
          onClose={() => setAlias(null)}
          allowAppSetup={false}
          {...(browserMethod && {
            authMethod: browserMethod,
            allowedAuthMethods: browserAuthMethods,
            autoOpenAuthorization: true
          })}
          providerId={chosen.providerId}
          providerTitle={chosen.manifest.title}
          connectionId={null}
          requestedScopes={[]}
          returnToKind="plugin-detail"
          onConnected={() => {
            setAlias(null);
            void accounts.refetch();
          }}
        />
      )}
    </div>
  );
}
