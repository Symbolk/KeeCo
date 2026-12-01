import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  App,
  ListItemButton,
  Button,
  Input,
  Modal,
  QueryState,
  TextArea,
  copyTextToClipboard
} from '@keeco/components/basic';
import { ProPageContainer, SettingsSection } from '@keeco/components/advanced';
import type { EnterpriseAuthSettings } from '@keeco/shared/api';
import { useCan } from '@keeco/shared/auth';
import {
  useEnterpriseAuthSettings,
  useReplaceTenantEmailDomains,
  useTenantEmailDomains,
  useUpdateEnterpriseAuthSettings
} from '@keeco/shared/hooks';
import { useAdminRouteQuery } from '../../routing';
import EnterpriseAccessSettings from './EnterpriseAccessSettings';
import { IntegrationView, useIntegrationNavigation } from './EnterpriseIntegrationLayout';
import './EnterpriseIntegration.css';

const providers = ['feishu', 'dingtalk', 'wecom'] as const;
type Provider = (typeof providers)[number];
const providerNames = { feishu: '飞书', dingtalk: '钉钉', wecom: '企业微信' };
const isBound = (setting?: EnterpriseAuthSettings) =>
  Boolean(setting?.enabled && setting.corpId?.trim());
function syncStatus(setting?: EnterpriseAuthSettings) {
  if (!isBound(setting)) return '不可用';
  return setting?.orgSyncProvider ? '可发起同步' : '当前不支持';
}

export default function EnterpriseIntegrationPage() {
  const { t } = useTranslation();
  const { tid: tenantId, section } = useAdminRouteQuery();
  const canManage = useCan('user.create');
  const canGrant = useCan('model.grant');
  return (
    <ProPageContainer surface="admin">
      {!tenantId ? (
        <IntegrationView title="企业集成">
          <Alert type="info" title={t('settings.tenantScopeRequired')} />
        </IntegrationView>
      ) : section === 'identity' ? (
        <IdentitySettings key={tenantId} tenantId={tenantId} canManage={canManage} />
      ) : (
        <EnterpriseAccessSettings key={tenantId} tenantId={tenantId} canManage={canGrant} />
      )}
    </ProPageContainer>
  );
}

function IdentitySettings({ tenantId, canManage }: { tenantId: string; canManage: boolean }) {
  const { params, navigate } = useIntegrationNavigation();
  const { message } = App.useApp();
  const settings = useEnterpriseAuthSettings();
  const domains = useTenantEmailDomains({ retry: false });
  const editingProvider = providers.find((provider) => provider === params.get('provider'));
  const editingDomains = params.get('view') === 'domains';
  const byProvider = (provider: Provider) =>
    settings.data?.find((item) => item.tenantId === tenantId && item.provider === provider);
  const back = () => navigate({ view: null, provider: null }, true);
  const refresh = (
    <Button
      color="primary"
      variant="text"
      loading={settings.isFetching || domains.isFetching}
      onClick={() => void Promise.all([settings.refetch(), domains.refetch()])}
    >
      刷新
    </Button>
  );
  if (editingProvider && canManage && settings.data)
    return (
      <BindingEditor
        key={editingProvider}
        provider={editingProvider}
        setting={byProvider(editingProvider)}
        tenantId={tenantId}
        readFailed={Boolean(settings.error)}
        onBack={back}
        refresh={refresh}
      />
    );
  if (editingDomains && canManage && domains.data)
    return (
      <DomainEditor
        initial={domains.data}
        readFailed={Boolean(domains.error)}
        onBack={back}
        refresh={refresh}
      />
    );
  const openProvider = (provider: Provider) => navigate({ provider });
  return (
    <IntegrationView title="企业集成" tab="identity" actions={refresh}>
      <div className="enterprise-integration-stack">
        <SettingsSection title="企业登录地址">
          <div className="enterprise-integration-actions">
            <span>{window.location.origin}</span>
            <Button
              color="primary"
              variant="text"
              onClick={async () => {
                if (await copyTextToClipboard(window.location.origin))
                  void message.success('登录地址已复制');
                else void message.error('复制失败，请手动复制地址');
              }}
            >
              复制地址
            </Button>
          </div>
        </SettingsSection>
        <SettingsSection title="企业绑定">
          <QueryState
            isLoading={settings.isLoading}
            error={settings.error}
            data={settings.data}
            isEmpty={() => false}
            onRetry={() => void settings.refetch()}
          >
            {() => (
              <div
                className="enterprise-permissions-table-wrap"
                role="region"
                aria-label="企业绑定表格"
                tabIndex={0}
              >
                <table className="enterprise-permissions-table enterprise-binding-table">
                  <thead>
                    <tr>
                      {['平台', '企业标识', '状态', '在线组织同步'].map((item) => (
                        <th scope="col" key={item}>
                          {item}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {providers.map((provider) => {
                      const setting = byProvider(provider);
                      const bound = isBound(setting);
                      return (
                        <tr
                          key={provider}
                          onClick={canManage ? () => openProvider(provider) : undefined}
                        >
                          <td>
                            {canManage ? (
                              <ListItemButton
                                variant="cell"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  openProvider(provider);
                                }}
                              >
                                {providerNames[provider]}
                              </ListItemButton>
                            ) : (
                              providerNames[provider]
                            )}
                          </td>
                          <td>{bound ? setting?.corpId : '未绑定'}</td>
                          <td>{bound ? '已绑定' : '未绑定'}</td>
                          <td>{syncStatus(setting)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </QueryState>
        </SettingsSection>
        <SettingsSection title="允许登录邮箱域">
          {domains.error?.status === 501 ? (
            <StatusNotice
              as="p"
              tone="warning"
              className="enterprise-integration-footnote"
              role="status"
            >
              当前服务尚不支持企业邮箱域规则。
            </StatusNotice>
          ) : (
            <QueryState
              retainDataOnError={false}
              isLoading={domains.isLoading}
              data={domains.data}
              error={domains.error}
              errorMessage={
                domains.error?.status === 503 ? '邮箱域规则暂不可用' : '邮箱域规则读取失败'
              }
              onRetry={() => void domains.refetch()}
              isEmpty={() => false}
            >
              {(values) => (
                <>
                  <div className="enterprise-integration-actions">
                    <span>{values.join('、') || '暂无邮箱域限制'}</span>
                    {canManage && (
                      <Button
                        color="primary"
                        variant="text"
                        onClick={() => navigate({ view: 'domains' })}
                      >
                        编辑
                      </Button>
                    )}
                  </div>
                  <p className="enterprise-integration-footnote">
                    仅限制当前企业的加入与登录；不改变个人账号及其他企业关系。
                  </p>
                </>
              )}
            </QueryState>
          )}
        </SettingsSection>
      </div>
    </IntegrationView>
  );
}

type EditorActions = { onBack: () => void; refresh: React.ReactNode; readFailed: boolean };
function BindingEditor({
  provider,
  setting,
  tenantId,
  readFailed,
  onBack,
  refresh
}: { provider: Provider; setting?: EnterpriseAuthSettings; tenantId: string } & EditorActions) {
  const { message } = App.useApp();
  const update = useUpdateEnterpriseAuthSettings();
  const bound = isBound(setting);
  const [draft, setDraft] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const corpId = draft ?? (bound ? (setting?.corpId ?? '') : '');
  const name = providerNames[provider];
  async function save(enabled: boolean) {
    if (update.isPending || readFailed || (enabled && !corpId.trim())) return;
    setError('');
    try {
      await update.mutateAsync({
        provider,
        body: enabled ? { enabled: true, corpId: corpId.trim() } : { enabled: false }
      });
      void message.success(enabled ? '企业绑定已保存' : '企业绑定已解除');
      onBack();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存失败，请重试。');
    }
  }
  return (
    <IntegrationView
      title={name + '企业绑定'}
      actions={
        <>
          {refresh}
          <Button disabled={update.isPending} onClick={onBack}>
            取消
          </Button>
          <Button
            type="primary"
            disabled={readFailed || !corpId.trim()}
            loading={update.isPending && !confirm}
            onClick={() => void save(true)}
          >
            保存绑定
          </Button>
        </>
      }
    >
      <div className="enterprise-integration-editor">
        {readFailed && <Alert type="error" title="企业绑定读取失败，请刷新后再保存。" />}
        {error && !confirm && <Alert type="error" title={error} />}
        <label className="enterprise-integration-field">
          <span>企业标识</span>
          <Input
            value={corpId}
            disabled={update.isPending}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <p>用于识别本企业的{name}组织；不授予外部应用数据权限。</p>
        <SettingsSection title="组织同步">
          <dl className="enterprise-integration-details">
            <dt>同步入口</dt>
            <dd>
              {setting?.orgSyncProvider && bound ? (
                <Link to={'../teams?' + new URLSearchParams({ tid: tenantId, section: 'sync' })}>
                  团队与成员
                </Link>
              ) : (
                syncStatus(setting)
              )}
            </dd>
          </dl>
        </SettingsSection>
        {bound && (
          <div>
            <Button
              color="primary"
              variant="text"
              disabled={update.isPending || readFailed}
              onClick={() => {
                setError('');
                setConfirm(true);
              }}
            >
              解除企业绑定
            </Button>
          </div>
        )}
      </div>
      <Modal
        title={'解除' + name + '企业绑定？'}
        open={confirm}
        overlaySize="compact"
        okText="解除绑定"
        cancelText="取消"
        okButtonProps={{ danger: true, disabled: readFailed }}
        confirmLoading={update.isPending}
        onCancel={() => {
          if (!update.isPending) setConfirm(false);
        }}
        onOk={() => void save(false)}
      >
        <StatusNotice as="p" tone="warning">
          解除后停用该企业绑定，在线组织同步不可用。已有团队、成员和同步记录保留。
        </StatusNotice>
        <p>不会解除个人账号自己的{name}登录方式。</p>
        {error && <Alert type="error" title={error} />}
      </Modal>
    </IntegrationView>
  );
}

function DomainEditor({
  initial,
  onBack,
  refresh,
  readFailed
}: { initial: string[] } & EditorActions) {
  const replace = useReplaceTenantEmailDomains();
  const { message } = App.useApp();
  const [draft, setDraft] = useState(initial.join('\n'));
  const [error, setError] = useState('');
  const next = [
    ...new Set(
      draft
        .toLowerCase()
        .split(/[\n,;\s]+/)
        .filter(Boolean)
    )
  ];
  const changes = [
    { label: '保留', items: next.filter((domain) => initial.includes(domain)) },
    { label: '新增', items: next.filter((domain) => !initial.includes(domain)) },
    { label: '移除', items: initial.filter((domain) => !next.includes(domain)) }
  ];
  async function save() {
    if (replace.isPending || readFailed) return;
    try {
      await replace.mutateAsync(next);
      void message.success('允许登录邮箱域已保存');
      onBack();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存失败，请重试。');
    }
  }
  return (
    <IntegrationView
      title="允许登录邮箱域"
      actions={
        <>
          {refresh}
          <Button disabled={replace.isPending} onClick={onBack}>
            取消
          </Button>
          <Button
            type="primary"
            disabled={readFailed}
            loading={replace.isPending}
            onClick={() => void save()}
          >
            保存邮箱域
          </Button>
        </>
      }
    >
      <div className="enterprise-integration-editor">
        {readFailed && <Alert type="error" title="邮箱域规则读取失败，请刷新后再保存。" />}
        {error && <Alert type="error" title={error} />}
        <label className="enterprise-integration-field">
          <span>邮箱域名列表</span>
          <TextArea
            rows={4}
            disabled={replace.isPending}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <p>每行一个域名，不含 @。清空表示不限制邮箱域；身份验证和成员权限仍需校验。</p>
        <SettingsSection title="变更">
          <dl className="enterprise-integration-details">
            {changes.map(({ label, items }) => (
              <Fragment key={label}>
                <dt>{label}</dt>
                <dd>{items.join('、') || '无'}</dd>
              </Fragment>
            ))}
          </dl>
        </SettingsSection>
      </div>
    </IntegrationView>
  );
}
