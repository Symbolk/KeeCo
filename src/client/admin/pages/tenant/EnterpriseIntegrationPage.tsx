import {
  Alert,
  App,
  Badge,
  Button,
  Card,
  List,
  QueryState,
  Space,
  Tag,
  Tabs,
  Typography,
  copyTextToClipboard
} from '@keeco/components/basic';
import { ProFormText, ProFormTextArea } from '@keeco/components/advanced/ProControls';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type EnterpriseAuthProvider, type EnterpriseAuthSettings } from '@keeco/shared/api';
import { useCan } from '@keeco/shared/auth';
import {
  useEnterpriseAuthSettings,
  useReplaceTenantEmailDomains,
  useTenantEmailDomains,
  useUpdateEnterpriseAuthSettings
} from '@keeco/shared/hooks';
import { ProPageContainer } from '@keeco/components/advanced';
import { useAdminRouteQuery } from '../../routing';
import '../settings/SettingsPage.css';
import { ModalForm } from '@keeco/components/advanced/OverlayForms';
import EnterpriseAccessSettings from './EnterpriseAccessSettings';
import './EnterpriseIntegration.css';

const providerOrder: EnterpriseAuthProvider[] = ['feishu', 'dingtalk', 'wecom'];

/**
 * 企业集成总览：渠道绑定（飞书 / 钉钉 / 企业微信）+ 登录邮箱域，均以
 * 卡片行列表呈现，与控制台其它列表页观感一致。组织与通讯录同步在
 * 「团队与成员」页的抽屉中执行；真正的 SSO 登录配置在平台侧「域名与准入」。
 */
export default function EnterpriseIntegrationPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { tid: tenantId } = useAdminRouteQuery();
  const tenantEnabled = Boolean(tenantId);
  const canManage = useCan('user.create');
  const canGrant = useCan('model.grant');
  const query = useEnterpriseAuthSettings({ enabled: tenantEnabled });
  const update = useUpdateEnterpriseAuthSettings();
  const [editingProvider, setEditingProvider] = useState<EnterpriseAuthProvider | null>(null);

  const editingSetting = editingProvider
    ? ((query.data ?? []).find((item) => item.provider === editingProvider) ??
      createEmptyProviderSetting(editingProvider))
    : null;
  const editingMeta = editingSetting ? providerMeta(t, editingSetting.provider) : null;

  return (
    <ProPageContainer surface="admin" className="tenant-enterprise-integration-page">
      <div className="enterprise-integration-page">
        <header className="enterprise-integration-page-header">
          <h1>企业集成</h1>
          <p>在企业内分配资源权限，管理成员的登录与连接方式。</p>
        </header>
        {!tenantEnabled && <Alert type="info" showIcon title={t('settings.tenantScopeRequired')} />}
        <Tabs
          defaultActiveKey="access"
          items={[
            {
              key: 'access',
              label: '成员与权限',
              children: tenantId ? (
                <EnterpriseAccessSettings key={tenantId} tenantId={tenantId} canManage={canGrant} />
              ) : null
            },
            {
              key: 'identity',
              label: '登录与连接',
              children: (
                <QueryState
                  isLoading={query.isLoading}
                  error={query.error}
                  data={query.data}
                  isEmpty={() => false}
                  onRetry={() => query.refetch()}
                  emptyDescription={t('settings.enterprise.noConfig')}
                >
                  {(settings) => {
                    const byProvider = Object.fromEntries(
                      settings.map((setting) => [setting.provider, setting])
                    ) as Partial<Record<EnterpriseAuthProvider, EnterpriseAuthSettings>>;

                    return (
                      <div className="settings-stack">
                        <Card title="企业连接地址">
                          <p>
                            成员在浏览器中登录此地址；桌面端使用同一地址生成设备码，再回到 Web
                            确认连接。
                          </p>
                          <div className="enterprise-integration-actions">
                            <code>{window.location.origin}</code>
                            <Button
                              type="text"
                              onClick={() =>
                                void copyTextToClipboard(window.location.origin).then((copied) => {
                                  if (copied) void message.success('连接地址已复制');
                                  else void message.error('复制失败，请手动复制地址');
                                })
                              }
                            >
                              复制地址
                            </Button>
                          </div>
                          <p className="enterprise-integration-footnote">
                            私有部署须使用成员可访问的企业地址，并满足企业网络或 VPN
                            要求。登录与连接不会自动授予资源权限。
                          </p>
                        </Card>
                        <Card title={t('settings.enterprise.channelsTitle')}>
                          <List
                            dataSource={providerOrder}
                            renderItem={(provider) => (
                              <ProviderBindingRow
                                key={provider}
                                provider={provider}
                                setting={
                                  byProvider[provider] ?? createEmptyProviderSetting(provider)
                                }
                                canManage={canManage}
                                onEdit={() => setEditingProvider(provider)}
                              />
                            )}
                          />
                        </Card>
                        <EmailDomainsCard canManage={canManage} />
                      </div>
                    );
                  }}
                </QueryState>
              )
            }
          ]}
        />
      </div>

      {editingSetting && editingMeta ? (
        <ModalForm<{ corpId?: string }>
          title={t(
            editingSetting.corpId?.trim()
              ? 'settings.enterprise.providerEditTitle'
              : 'settings.enterprise.providerBindTitle',
            { provider: editingMeta.shortName }
          )}
          open
          overlaySize="compact"
          modalProps={{ destroyOnHidden: true }}
          initialValues={{ corpId: editingSetting.corpId ?? '' }}
          loading={update.isPending}
          submitter={{
            searchConfig: {
              submitText: t('settings.enterprise.saveProvider', {
                provider: editingMeta.shortName
              })
            }
          }}
          submitTimeout={5000}
          onOpenChange={(open) => {
            if (!open) setEditingProvider(null);
          }}
          onFinish={async (values) => {
            const corpId = values.corpId?.trim() || undefined;
            await update.mutateAsync({
              provider: editingSetting.provider,
              body: { enabled: Boolean(corpId), corpId }
            });
            message.success(
              t('settings.enterprise.providerSaved', { provider: editingMeta.shortName })
            );
            setEditingProvider(null);
            return true;
          }}
        >
          <ProFormText
            name="corpId"
            label={editingMeta.corpLabel}
            extra={t('settings.enterprise.orgCorpHint', {
              provider: editingMeta.shortName
            })}
            fieldProps={{
              placeholder: t('settings.enterprise.providerPlaceholders.tenantKey')
            }}
          />
        </ModalForm>
      ) : null}
    </ProPageContainer>
  );
}

function providerMeta(
  t: (key: string, options?: Record<string, unknown>) => string,
  provider: EnterpriseAuthProvider
) {
  const prefix = `settings.enterprise.providers.${provider}`;
  return {
    shortName: t(`${prefix}.short`),
    corpLabel: t(`${prefix}.corpLabel`),
    intro: t(`${prefix}.intro`)
  };
}

function ProviderBindingRow({
  provider,
  setting,
  canManage,
  onEdit
}: {
  provider: EnterpriseAuthProvider;
  setting: EnterpriseAuthSettings;
  canManage: boolean;
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const { modal, message } = App.useApp();
  const update = useUpdateEnterpriseAuthSettings();
  const meta = providerMeta(t, provider);
  const bound = Boolean(setting.corpId?.trim());

  const handleUnbind = () => {
    modal.confirm({
      title: t('settings.enterprise.unbindConfirmTitle', { provider: meta.shortName }),
      content: t('settings.enterprise.unbindConfirmDesc'),
      okText: t('settings.enterprise.unbind'),
      okButtonProps: { danger: true },
      onOk: async () => {
        await update.mutateAsync({ provider, body: { enabled: false, corpId: undefined } });
        message.success(t('settings.enterprise.unbindSaved', { provider: meta.shortName }));
      }
    });
  };

  return (
    <List.Item
      actions={
        canManage
          ? bound
            ? [
                <Button key="edit" size="small" type="text" onClick={onEdit}>
                  {t('settings.enterprise.providerEdit')}
                </Button>,
                <Button key="unbind" size="small" type="text" danger onClick={handleUnbind}>
                  {t('settings.enterprise.unbind')}
                </Button>
              ]
            : [
                <Button key="bind" size="small" type="text" onClick={onEdit}>
                  {t('settings.enterprise.providerBindNow')}
                </Button>
              ]
          : undefined
      }
    >
      <List.Item.Meta
        avatar={<Badge status={bound ? 'success' : 'default'} />}
        title={
          <Space size={8} wrap>
            <span>{meta.shortName}</span>
            {bound ? (
              <Typography.Text code copyable>
                {setting.corpId}
              </Typography.Text>
            ) : null}
          </Space>
        }
        description={meta.intro}
      />
    </List.Item>
  );
}

function EmailDomainsCard({ canManage }: { canManage: boolean }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const query = useTenantEmailDomains();
  const replace = useReplaceTenantEmailDomains();
  const [editing, setEditing] = useState(false);
  const domains = query.data ?? [];

  return (
    <Card title={t('settings.enterprise.emailDomainsTitle')}>
      <QueryState
        isLoading={query.isLoading}
        error={query.error}
        data={query.data ?? []}
        isEmpty={() => false}
        onRetry={() => query.refetch()}
        emptyDescription={t('settings.enterprise.emailDomainsEmpty')}
      >
        {() => (
          <List>
            <List.Item
              actions={
                canManage
                  ? [
                      <Button key="edit" size="small" type="text" onClick={() => setEditing(true)}>
                        {t('settings.enterprise.emailDomainsEdit')}
                      </Button>
                    ]
                  : undefined
              }
            >
              <List.Item.Meta
                title={
                  domains.length > 0 ? (
                    <Space size={[8, 8]} wrap>
                      {domains.map((domain) => (
                        <Tag key={domain}>{domain}</Tag>
                      ))}
                    </Space>
                  ) : (
                    <span className="settings-hint">
                      {t('settings.enterprise.emailDomainsEmpty')}
                    </span>
                  )
                }
                description={t('settings.enterprise.emailDomainsIntro')}
              />
            </List.Item>
          </List>
        )}
      </QueryState>

      <ModalForm<{ domainsText: string }>
        title={t('settings.enterprise.emailDomainsTitle')}
        open={editing}
        overlaySize="compact"
        modalProps={{ destroyOnHidden: true }}
        initialValues={{ domainsText: domains.join('\n') }}
        loading={replace.isPending}
        submitter={{
          searchConfig: { submitText: t('settings.enterprise.emailDomainsSave') }
        }}
        submitTimeout={5000}
        onOpenChange={(open) => {
          if (!open) setEditing(false);
        }}
        onFinish={async (values) => {
          const next = String(values.domainsText ?? '')
            .split(/[\n,;\s]+/)
            .map((item) => item.trim().replace(/^@/, ''))
            .filter(Boolean);
          try {
            await replace.mutateAsync(next);
            message.success(t('settings.enterprise.emailDomainsSaved'));
            setEditing(false);
            return true;
          } catch {
            message.error(t('settings.enterprise.emailDomainsSaveFailed'));
            return false;
          }
        }}
      >
        <ProFormTextArea
          name="domainsText"
          label={t('settings.enterprise.emailDomainsLabel')}
          fieldProps={{
            rows: 4,
            placeholder: t('settings.enterprise.emailDomainsPlaceholder')
          }}
        />
      </ModalForm>
    </Card>
  );
}

function createEmptyProviderSetting(provider: EnterpriseAuthProvider): EnterpriseAuthSettings {
  return {
    tenantId: '',
    provider,
    enabled: false,
    corpId: '',
    clientId: '',
    redirectUri: '',
    scope: '',
    authUrl: '',
    tokenUrl: '',
    userInfoUrl: '',
    extraConfig: {},
    hasClientSecret: false
  };
}
