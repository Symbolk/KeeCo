import { FeishuConnectionDialog } from '@keeco/plugins/builtin/connections/feishu/client';
import { DisconnectAccountButton } from '@keeco/components/basic/ConnectionDialogTitle';
import {
  migrateLegacyConnection,
  disconnectConnection
} from '@keeco/plugins/builtin/connections/client/connectionAttempt';
import { Blocks, Check, CircleAlert, Link2, RefreshCw, ShieldCheck, UserRound } from 'lucide-react';
import feishuMark from '@keeco/shared/assets/logos/communications/feishu.svg';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  operationScopes,
  type FeishuPermissionFeature,
  type FeishuPermissionIdentity,
  type FeishuPermissionReport
} from '@keeco/contracts';
import {
  Button,
  ContentState,
  Disclosure,
  IconButton,
  Modal,
  NameAvatar,
  Pagination,
  Select
} from '@keeco/components/basic';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { GenericConnectionDialog } from '@keeco/plugins/builtin/connections/client/GenericConnectionDialog';
import { apiCommand, apiGet } from '@keeco/shared/api/client';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

const feishuScopeTitles: Record<string, string> = {
  'calendar:calendar:read': '读取日历',
  'calendar:calendar.event:read': '读取日历事件',
  'calendar:calendar.event:update': '更新日程',
  'calendar:calendar.event:delete': '删除日程',
  offline_access: '离线访问（刷新令牌）',
  'calendar:calendar': '管理日历',
  'calendar:calendar:readonly': '读取日历（只读）',
  'contact:user.base:readonly': '读取基本信息',
  'docx:document:readonly': '读取文档',
  'docx:document': '创建及编辑新版文档',
  'drive:drive:readonly': '查看、评论和下载云空间文件',
  'drive:drive': '查看、评论、编辑和管理云空间文件',
  'docx:document:write_only': '修改文档',
  'space:document:retrieve': '读取文件夹清单',
  'space:document:move': '移动文件',
  'drive:drive.metadata:readonly': '读取文件元数据与异步任务状态',
  'sheets:spreadsheet:readonly': '读取电子表格',
  'sheets:spreadsheet': '修改电子表格',
  'base:record:retrieve': '读取多维表格记录',
  'base:record:update': '修改多维表格记录',
  'base:field:read': '读取多维表格字段',
  'task:task:read': '读取任务',
  'task:task:write': '查看、创建、更新和删除任务',
  'task:task:writeonly': '修改任务',
  'minutes:minutes.transcript:export': '读取妙记转写',
  'board:whiteboard:node:read': '读取画板',
  'approval:approval:readonly': '读取原生审批（应用身份）',
  'approval:approval': '查看、创建、更新和删除审批应用相关信息',
  'approval:task': '处理原生审批任务（应用身份）',
  'approval:instance': '操作原生审批实例（应用身份）',
  'approval:instance.comment': '操作原生审批评论（应用身份）',
  'tenant:tenant:readonly': '读取应用所属企业信息',
  'application:application:self_manage': '管理应用自身信息'
};

function scopeLabel(scope: string) {
  const title = feishuScopeTitles[scope];
  return title ? copy(title) : scope;
}

function identityLabel(row: FeishuPermissionIdentity, rows: FeishuPermissionIdentity[]) {
  const kind = copy(row.kind === 'app' ? '应用身份' : '用户身份');
  const base = `${row.label} · ${kind}`;
  const shared = rows.filter((item) => item.label === row.label && item.kind === row.kind);
  return shared.length > 1 && row.clientId ? `${base} · ${row.clientId}` : base;
}

function statusClass(status: string) {
  if (['缺少授权', '未开通', '需重新授权', '未连接账号'].includes(status))
    return 'feishu-permission-status is-attention';
  if (['未核验', '飞书未报告', '待选择账号', '使用应用身份', '已授权', '已开通'].includes(status))
    return 'feishu-permission-status is-quiet';
  return 'feishu-permission-status';
}

type Consent = {
  title: string;
  subject: string;
  requestedScopes: string[];
  connectionId?: string;
  appId?: string;
  authMethod?: 'device-code' | 'oauth-pkce' | 'client-credentials';
};

function applicationStatus(feature: FeishuPermissionFeature, report: FeishuPermissionReport) {
  if (report.platform.status !== 'verified') return '未核验';
  const selected = report.identities.find((identity) => identity.id === report.selectedId);
  const lane =
    !feature.userAuthorization || (feature.appAuthorization && selected?.kind === 'app')
      ? 'tenant'
      : 'user';
  const rows = report.platform.scopes.filter((row) => !row.scopeType || row.scopeType === lane);
  const granted = new Set(rows.filter((row) => row.grantStatus === 1).map((row) => row.scopeName));
  const refused = new Set(
    rows
      .filter((row) => row.grantStatus === 2 && !granted.has(row.scopeName))
      .map((row) => row.scopeName)
  );
  if (operationScopes(feature, [...granted]).every((scope) => granted.has(scope))) return '已开通';
  const groups = feature.requiredScopeAlternatives ?? [[]];
  return groups.every((group) =>
    [...feature.requiredScopes, ...group].some((scope) => refused.has(scope))
  )
    ? '未开通'
    : '飞书未报告';
}

export function FeishuPluginPermissions({
  installationId,
  management = true
}: {
  installationId: string;
  management?: boolean;
}) {
  const { user } = useAuth();
  const [identity, setIdentity] = useState<string>();
  const subject = [authSubjectId(user), user?.tenantId, installationId, identity].join(':');
  const current = useRef(subject);
  current.current = subject;
  useEffect(() => {
    current.current = subject;
    return () => {
      current.current = '';
    };
  }, [subject]);
  const [renewLocal, setRenewLocal] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [failure, setFailure] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [consent, setConsent] = useState<Consent>();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [
      'feishu-plugin-permissions',
      authSubjectId(user),
      user?.tenantId,
      user?.id,
      installationId,
      identity ?? ''
    ],
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      apiGet<FeishuPermissionReport>(
        `/api/v1/standard-plugins/installations/${installationId}/feishu-permissions`,
        { signal, query: { identity } }
      )
  });
  if (query.isError)
    return (
      <ContentState
        title={copy('无法读取飞书权限')}
        tone="error"
        actions={
          <Button
            onClick={() => {
              setIdentity(undefined);
              void query.refetch();
            }}
          >
            {copy('重试')}
          </Button>
        }
      />
    );
  if (!query.data) return <ContentState busy title={copy('正在读取飞书权限')} />;
  const data = query.data;
  const account = data.account;
  const selected = data.identities.find((row) => row.id === data.selectedId);
  const bindingId =
    selected?.kind === 'user' ? data.userBinding?.connectionId : data.appBinding?.connectionId;
  const legacyId = selected?.kind === 'user' ? data.legacyConnectionId : undefined;
  const disconnect = selected && (selected.id === bindingId || selected.id === legacyId) && (
    <DisconnectAccountButton
      name={selected.label}
      onConfirm={async () => {
        if (current.current !== subject) throw Error(copy('当前身份已变化，请重新打开插件。'));
        if (selected.id === bindingId) await disconnectConnection(selected.id);
        else
          await apiCommand('/api/v1/connectors/feishu', {
            action: 'disconnect',
            connectionId: selected.id
          });
        setIdentity(undefined);
        await Promise.all(
          ['feishu-plugin-permissions', 'connections-view', 'agent-connector-accounts'].map((key) =>
            client.invalidateQueries({ queryKey: [key] })
          )
        );
      }}
    />
  );
  const selectRequired = !selected && data.identities.length > 0;
  const platform = data.platform;
  const scopes =
    platform.status === 'verified'
      ? platform.scopes.filter((row) =>
          row.scopeName.toLowerCase().includes(search.trim().toLowerCase())
        )
      : [];
  const visiblePage = Math.min(page, Math.max(1, Math.ceil(scopes.length / 20)));
  const openConsent = (kind: 'app' | 'user', required: string[], title: string, report = data) => {
    const binding = kind === 'user' ? report.userBinding : report.appBinding;
    setConsent({
      title,
      subject:
        kind === 'user'
          ? (account?.label ?? copy('个人账号'))
          : selected?.kind === 'app'
            ? selected.label
            : copy('应用身份'),
      requestedScopes: [
        ...new Set([
          ...required,
          ...(kind === 'user' ? ['offline_access'] : []),
          ...(binding?.grantedScopes ?? [])
        ])
      ],
      ...(binding
        ? {
            connectionId: binding.connectionId,
            appId: binding.appId,
            authMethod: binding.authMethod
          }
        : {
            ...(report.providerAppId ? { appId: report.providerAppId } : {}),
            ...(kind === 'app'
              ? { authMethod: 'client-credentials' as const }
              : { authMethod: 'device-code' as const })
          })
    });
  };
  const rows = data.features.map((feature) => {
    const required = operationScopes(feature, account?.scopes ?? []);
    const missing = required.filter((scope) => !account?.scopes.includes(scope));
    const status = !feature.userAuthorization
      ? '使用应用身份'
      : account?.status !== 'active'
        ? undefined
        : missing.length
          ? '缺少授权'
          : '已授权';
    return {
      feature,
      required,
      missing,
      status,
      appGrant: applicationStatus(feature, data),
      needsConsent:
        feature.userAuthorization &&
        !selectRequired &&
        (missing.length > 0 || account?.status !== 'active')
    };
  });
  const appGrants = new Set(rows.map((row) => row.appGrant));
  const sharedAppGrant = appGrants.size === 1 ? [...appGrants][0] : undefined;
  const showAppOnRow = platform.status === 'verified' && sharedAppGrant === undefined;

  const expired = account?.status === 'expired';
  const accountAction = expired ? '重新授权' : '开始授权';
  const accountStatus = expired ? '授权已失效' : account ? '已连接' : '未连接';
  const StatusIcon = expired ? CircleAlert : account ? Check : Link2;
  const platformStatus =
    platform.status === 'verified'
      ? '已核验'
      : platform.status === 'unavailable'
        ? '未核验'
        : '未连接';
  const appAction = platform.status === 'unavailable' ? '检查应用授权' : '连接应用身份';
  const identityPicker = data.identities.length > 1 && (
    <Select
      className="feishu-permission-select"
      aria-label={copy('飞书身份')}
      placeholder={copy('选择账号或应用')}
      value={data.selectedId ?? undefined}
      options={data.identities.map((row) => ({
        value: row.id,
        label: identityLabel(row, data.identities)
      }))}
      onChange={(id: string) => {
        setIdentity(id);
        setPage(1);
      }}
    />
  );
  const authorizeUser = async (scopes: string[], title: string) => {
    if (!data.legacyConnectionId) return openConsent('user', scopes, title);
    if (user?.kind === 'local-owner' && !scopes.length) {
      setRenewLocal(true);
      return;
    }
    if (user?.kind === 'local-owner') return openConsent('user', scopes, title);
    if (recovering) return;
    setRecovering(true);
    setFailure('');
    try {
      await migrateLegacyConnection(data.legacyConnectionId);
      const result = await query.refetch({ throwOnError: true });
      if (current.current !== subject) return;
      if (
        !result.data?.userBinding ||
        result.data.userBinding.connectionId !== data.legacyConnectionId
      )
        throw new Error(copy('无法确认原账号，请刷新后重试。'));
      openConsent('user', scopes, title, result.data);
    } catch (error) {
      if (current.current === subject)
        setFailure(error instanceof Error ? error.message : copy('授权失败，请重试。'));
    } finally {
      if (current.current === subject) setRecovering(false);
    }
  };
  return (
    <>
      <div className="feishu-connection-heading">
        <h2>{copy('连接')}</h2>
        <IconButton
          label={copy('刷新权限')}
          icon={<RefreshCw size={15} aria-hidden />}
          loading={query.isFetching}
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        />
      </div>
      <div className="feishu-connection">
        {selectRequired ? (
          <div className="feishu-connection-choose">
            <span>{copy('飞书身份')}</span>
            {identityPicker}
          </div>
        ) : (
          <>
            <div className="feishu-connection-account">
              <span className="feishu-connection-avatar" aria-hidden="true">
                {account && !/^用户\d+$/.test(account.label) ? (
                  <NameAvatar fullText={account.label} size={48} aria-hidden />
                ) : (
                  <UserRound size={24} strokeWidth={1.65} />
                )}
                <span className="feishu-connection-provider">
                  <img src={feishuMark} alt="" />
                </span>
              </span>
              <div className="feishu-connection-identity">
                <span className="feishu-connection-label">{copy('个人账号')}</span>
                <div className="feishu-connection-name">
                  {selected?.kind === 'user' && identityPicker ? (
                    identityPicker
                  ) : (
                    <strong>{account?.label ?? copy('飞书账号')}</strong>
                  )}
                  <span
                    className="feishu-connection-status"
                    data-state={account?.status ?? 'empty'}
                    role="status"
                  >
                    <StatusIcon size={13} aria-hidden />
                    {copy(accountStatus)}
                  </span>
                </div>
              </div>
              {selected?.kind === 'user' && disconnect}
              {(!account || expired) && (
                <Button
                  type="primary"
                  loading={recovering}
                  onClick={() => void authorizeUser([], accountAction)}
                >
                  {copy(accountAction)}
                </Button>
              )}
            </div>
            <div className="feishu-connection-app">
              <Blocks size={16} aria-hidden />
              <span>{copy('应用身份')}</span>
              {selected?.kind === 'app' && (identityPicker || <strong>{selected.label}</strong>)}
              <span className="feishu-connection-app-status">{copy(platformStatus)}</span>
              {selected?.kind === 'app' && disconnect}
              {management &&
                (platform.status === 'unconnected' || platform.status === 'unavailable') && (
                  <Button
                    type="link"
                    onClick={() => openConsent('app', ['tenant:tenant:readonly'], appAction)}
                  >
                    {copy(appAction)}
                  </Button>
                )}
            </div>
          </>
        )}
      </div>
      <Disclosure className="feishu-permission-details" key={data.selectedId ?? ''}>
        <Disclosure.Summary>
          <ShieldCheck size={16} aria-hidden />
          {copy('按功能查看权限')}
        </Disclosure.Summary>
        <div className="feishu-plugin-permissions">
          {platform.status === 'unavailable' && (
            <p className="feishu-permission-checked">
              {copy('应用权限未核验。请检查应用授权后刷新。')}
            </p>
          )}
          {platform.status === 'verified' && (
            <p className="feishu-permission-checked">
              {sharedAppGrant ? (
                <span className={statusClass(sharedAppGrant)}>{copy(sharedAppGrant)}</span>
              ) : null}
              <time dateTime={platform.checkedAt}>
                {copy('核验时间')} {new Date(platform.checkedAt).toLocaleString()}
              </time>
            </p>
          )}
          {selectRequired && <p>{copy('选择飞书账号或应用以查看对应授权。')}</p>}
          {expired && (
            <p className="feishu-permission-checked">{copy('使用个人账号的功能需要重新授权。')}</p>
          )}
          {!account && !selectRequired && (
            <p className="feishu-permission-checked">
              {copy('连接个人账号后可查看已授予的权限。')}
            </p>
          )}
          <ul className="feishu-permission-list">
            {rows.map((row) => (
              <li key={row.feature.id}>
                <span className="feishu-permission-feature">{copy(row.feature.title)}</span>
                <span className="feishu-permission-aside">
                  {showAppOnRow && (
                    <span className={statusClass(row.appGrant)}>{copy(row.appGrant)}</span>
                  )}
                  {row.status && (
                    <span className={statusClass(row.status)}>{copy(row.status)}</span>
                  )}
                  {account?.status === 'active' &&
                    row.feature.userAuthorization &&
                    row.missing.length > 0 && (
                      <span className="feishu-permission-scopes">
                        {row.missing.map(scopeLabel).join('、')}
                      </span>
                    )}
                  {account?.status === 'active' && row.needsConsent && (
                    <Button
                      type="text"
                      disabled={recovering}
                      onClick={() => void authorizeUser(row.required, '补充授权')}
                    >
                      {copy('补充授权')}
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {platform.status === 'verified' && (
            <section className="feishu-permission-catalog" aria-label={copy('应用权限明细')}>
              <div className="feishu-permission-catalog-head">
                <p className="feishu-permission-group">{copy('应用权限明细')}</p>
                <a
                  href="https://open.feishu.cn/document/ukTMukTMukTM/uYTM5UjL2ETO14iNxkTN/scope-list"
                  target="_blank"
                  rel="noreferrer"
                >
                  {copy('飞书开放平台完整权限目录')}
                </a>
              </div>
              <UnifiedSearchInput
                aria-label={copy('搜索应用权限')}
                placeholder={copy('搜索应用权限')}
                value={search}
                onChange={(value) => {
                  setSearch(value);
                  setPage(1);
                }}
              />
              {!scopes.length && <p>{copy(search ? '没有匹配的权限' : '飞书未返回权限记录')}</p>}
              <ul className="feishu-permission-catalog-list">
                {scopes.slice((visiblePage - 1) * 20, visiblePage * 20).map((row) => {
                  const grant = row.grantStatus === 1 ? '已开通' : '未开通';
                  return (
                    <li key={`${row.scopeType ?? ''}:${row.scopeName}`}>
                      <span>{row.scopeName}</span>
                      <span className={statusClass(grant)}>
                        {row.scopeType &&
                          copy(row.scopeType === 'tenant' ? '应用身份 · ' : '用户身份 · ')}
                        {copy(grant)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {scopes.length > 20 && (
                <Pagination
                  current={visiblePage}
                  pageSize={20}
                  total={scopes.length}
                  onChange={setPage}
                  showSizeChanger={false}
                />
              )}
            </section>
          )}
        </div>
      </Disclosure>
      {failure && <p role="alert">{failure}</p>}
      {renewLocal && data.legacyConnectionId && account && (
        <FeishuConnectionDialog
          open
          returnAfterAuthorization
          renewAccount={{ id: data.legacyConnectionId, label: account.label }}
          assertActive={() => {
            if (current.current !== subject)
              throw new Error(copy('当前身份已变化，请重新打开插件。'));
          }}
          onConnected={async () => {
            await query.refetch();
          }}
          onClose={() => setRenewLocal(false)}
          onSelectCalendar={async () => {}}
        />
      )}
      {consent && (
        <Modal
          open
          className="feishu-authorization-dialog"
          footer={null}
          onCancel={() => setConsent(undefined)}
          title={
            <span className="feishu-authorization-title">
              <img src={feishuMark} alt="" />
              <span>
                <strong>{copy(consent.title)}</strong>
                <small>
                  {copy('飞书')} · {consent.subject}
                </small>
              </span>
            </span>
          }
        >
          <GenericConnectionDialog
            contentOnly
            open
            allowAppSetup={management}
            providerId="feishu"
            requestedScopes={consent.requestedScopes}
            connectionId={consent.connectionId}
            appId={consent.appId}
            authMethod={consent.authMethod}
            scopeTitles={Object.fromEntries(
              Object.entries(feishuScopeTitles).map(([scope, title]) => [scope, copy(title)])
            )}
            returnToKind="plugin-detail"
            onClose={() => setConsent(undefined)}
            onConnected={(row) => {
              setConsent(undefined);
              if (identity === row.connectionId) void query.refetch();
              else setIdentity(row.connectionId);
            }}
          />
        </Modal>
      )}
    </>
  );
}
