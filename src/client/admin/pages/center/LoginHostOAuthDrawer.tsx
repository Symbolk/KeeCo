import { useManagementDraft } from '@keeco/shared/auth/managementDrafts';
import { copyTextToClipboard } from '@keeco/components/basic';
import { SaveButton } from '@keeco/components/basic/Controls';
import {
  App,
  Button,
  Drawer,
  Form,
  FormFull,
  FormSection,
  Input,
  QueryState,
  Space,
  Switch,
  Typography
} from '@keeco/components/basic';
import { Save } from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ForwardedRef
} from 'react';
import { useTranslation } from 'react-i18next';
import type { HostOAuthProvider, LoginHost } from '@keeco/shared/api';
import { ApiError, loginHostsApi } from '@keeco/shared/api';
import { useLoginHostOAuth, useUpdateLoginHostOAuth } from '@keeco/shared/hooks';
import { SettingsTabs } from '@keeco/components/advanced/SettingsTabs';
import { buildFeishuEventCallbackUrl, isHostOAuthCallbackUrl, providerLabel } from './hostOAuth';
import { FeishuHostOAuthFields } from './FeishuHostOAuthFields';
import {
  buildHostOAuthUpdateRequest,
  hostOAuthSettingsToForm,
  type HostOAuthFormValues
} from './hostOAuthForm';
import './FeishuOAuthPage.css';

const { Text } = Typography;

interface SectionSaveHandle {
  isDirty: () => boolean;
  isSaving: () => boolean;
  save: () => Promise<void>;
}

const OAUTH_PROVIDERS: HostOAuthProvider[] = ['feishu', 'dingtalk', 'wecom'];

/**
 * Third-party login configuration for one login host: a provider selector plus
 * that provider's credentials form. Opened from the host list row; `host`
 * doubles as the open flag (null = closed).
 */
export function LoginHostOAuthDrawer({
  host,
  onClose
}: {
  host: LoginHost | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const [activeProvider, setActiveProvider] = useState<HostOAuthProvider>('feishu');
  const [dirtyProviders, setDirtyProviders] = useState<Partial<Record<HostOAuthProvider, boolean>>>(
    {}
  );
  const [savingAll, setSavingAll] = useState(false);
  const oauthRefs = useRef<Partial<Record<HostOAuthProvider, SectionSaveHandle | null>>>({});

  const open = Boolean(host);

  useEffect(() => {
    setDirtyProviders({});
    if (!host) return;
    for (const provider of OAUTH_PROVIDERS) {
      if (!isLoginMethodEnabled(host, provider)) oauthRefs.current[provider] = null;
    }
  }, [host]);

  const anyOauthDirty = OAUTH_PROVIDERS.some((provider) => dirtyProviders[provider]);

  useManagementDraft(open && anyOauthDirty, savingAll);
  const saveAll = async () => {
    setSavingAll(true);
    try {
      for (const provider of OAUTH_PROVIDERS) {
        const section = oauthRefs.current[provider];
        if (section?.isDirty()) {
          await section.save();
        }
      }
      message.success(t('loginHostDetailPage.saveSuccess'));
    } catch (reason) {
      if (isFormValidationError(reason)) return;
      message.error(
        reason instanceof ApiError ? reason.message : t('loginHostDetailPage.saveError')
      );
    } finally {
      setSavingAll(false);
    }
  };

  const requestClose = () => {
    if (!anyOauthDirty) {
      onClose();
      return;
    }
    modal.confirm({
      title: t('loginHostDetailPage.unsavedTitle'),
      content: t('loginHostDetailPage.unsavedDescription'),
      okText: t('loginHostDetailPage.unsavedDiscard'),
      okButtonProps: { danger: true },
      cancelText: t('loginHostDetailPage.unsavedStay'),
      onOk: () => onClose()
    });
  };

  return (
    <Drawer
      open={open}
      onClose={requestClose}
      overlaySize="wide"
      title={host ? `${host.displayName} · ${t('loginHostsPage.oauthTitle')}` : ''}
      footer={
        <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button onClick={requestClose}>{t('loginHostDetailPage.cancel')}</Button>
          <SaveButton
            variant="solid"
            icon={<Save size={16} />}
            loading={savingAll}
            disabled={!anyOauthDirty}
            onClick={() => void saveAll()}
          >
            {t('loginHostDetailPage.save')}
          </SaveButton>
        </Space>
      }
    >
      {host ? (
        <SettingsTabs
          activeKey={activeProvider}
          onChange={(key) => setActiveProvider(key as HostOAuthProvider)}
          items={OAUTH_PROVIDERS.map((provider) => {
            const loginMethodEnabled = isLoginMethodEnabled(host, provider);
            return {
              key: provider,
              label: providerLabel(t, provider),
              children:
                loginMethodEnabled || provider === 'feishu' ? (
                  <HostOAuthSectionForm
                    key={`${host.id}:${provider}`}
                    hostId={host.id}
                    hostname={host.hostname}
                    provider={provider}
                    ref={(handle) => {
                      oauthRefs.current[provider] = handle;
                    }}
                    onDirtyChange={(dirty) =>
                      setDirtyProviders((previous) => ({ ...previous, [provider]: dirty }))
                    }
                  />
                ) : (
                  <Text type="secondary">
                    {t('loginHostDetailPage.oauthDisabledHint', {
                      provider: providerLabel(t, provider)
                    })}
                  </Text>
                )
            };
          })}
        />
      ) : null}
    </Drawer>
  );
}

const HostOAuthSectionForm = forwardRef(function HostOAuthSectionForm(
  {
    hostId,
    hostname,
    provider,
    onDirtyChange
  }: {
    hostId: string;
    hostname: string;
    provider: HostOAuthProvider;
    onDirtyChange: (dirty: boolean) => void;
  },
  ref: ForwardedRef<SectionSaveHandle>
) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [form] = Form.useForm<HostOAuthFormValues>();
  const [dirty, setDirty] = useState(false);
  const enabled = Form.useWatch('enabled', form);
  const query = useLoginHostOAuth(hostId, provider);
  const update = useUpdateLoginHostOAuth(hostId, provider);

  useEffect(() => {
    if (!query.data || dirty) return;
    form.setFieldsValue(hostOAuthSettingsToForm(query.data));
  }, [dirty, form, query.data]);

  useImperativeHandle(
    ref,
    () => ({
      isDirty: () => dirty,
      isSaving: () => update.isPending,
      save: async () => {
        if (!query.data) return;
        // Config fields unmount while the provider is disabled; merge the
        // preserved store so their saved values pass through untouched.
        const values = { ...form.getFieldsValue(true), ...(await form.validateFields()) };
        const saved = await update.mutateAsync(
          buildHostOAuthUpdateRequest(provider, values, query.data)
        );
        form.setFieldsValue(hostOAuthSettingsToForm(saved));
        setDirty(false);
        onDirtyChange(false);
      }
    }),
    [dirty, form, onDirtyChange, provider, query.data, update]
  );

  const eventCallbackUrl = buildFeishuEventCallbackUrl(hostname);
  const [botLink, setBotLink] = useState<string>('');
  const [botLinkLoading, setBotLinkLoading] = useState(false);

  const copyText = async (text: string, successKey: string) => {
    try {
      if (!(await copyTextToClipboard(text))) throw new Error('复制失败');
      message.success(t(successKey));
    } catch {
      message.error(t('loginHostDetailPage.channelCallbackCopyFailed'));
    }
  };

  const loadBotLink = async () => {
    setBotLinkLoading(true);
    try {
      const result = await loginHostsApi.feishuBotLink();
      setBotLink(result.link);
    } catch {
      message.error(t('loginHostDetailPage.botShareLinkFailed'));
    } finally {
      setBotLinkLoading(false);
    }
  };

  return (
    <QueryState
      isLoading={query.isLoading}
      error={query.error}
      data={query.data}
      isEmpty={() => false}
      onRetry={() => void query.refetch()}
      errorMessage={t('loginHostDetailPage.oauthLoadError')}
    >
      {(settings) => (
        <Form<HostOAuthFormValues>
          form={form}
          layout="vertical"
          onValuesChange={() => {
            setDirty(true);
            onDirtyChange(true);
          }}
        >
          {provider === 'feishu' ? (
            <FeishuHostOAuthFields
              botLink={botLink}
              botLinkLoading={botLinkLoading}
              eventCallbackUrl={eventCallbackUrl}
              form={form}
              onCopyBotLink={() => void copyText(botLink, 'loginHostDetailPage.botShareLinkCopied')}
              onCopyEventCallback={() =>
                void copyText(eventCallbackUrl, 'loginHostDetailPage.channelCallbackCopied')
              }
              onLoadBotLink={() => void loadBotLink()}
              settings={settings}
            />
          ) : (
            <>
              <FormSection columns={3}>
                <Form.Item
                  name="enabled"
                  label={t('loginHostDetailPage.oauthEnable')}
                  valuePropName="checked"
                >
                  <Switch
                    checkedChildren={t('settings.common.enabled')}
                    unCheckedChildren={t('settings.common.disabled')}
                  />
                </Form.Item>
              </FormSection>

              {enabled ? (
                <>
                  <FormSection columns={3}>
                    <Form.Item
                      name="clientId"
                      label={t('feishuOAuthPage.clientId')}
                      rules={[
                        {
                          required: true,
                          message: t('feishuOAuthPage.clientIdRequired')
                        }
                      ]}
                    >
                      <Input autoComplete="off" />
                    </Form.Item>
                    <Form.Item
                      name="clientSecret"
                      label={t('feishuOAuthPage.clientSecret')}
                      extra={
                        settings.hasClientSecret
                          ? t('feishuOAuthPage.secretSaved', {
                              preview:
                                settings.clientSecretPreview || t('settings.common.configured')
                            })
                          : t('feishuOAuthPage.secretMissing')
                      }
                      rules={[
                        {
                          required: !settings.hasClientSecret,
                          message: t('feishuOAuthPage.clientSecretRequired')
                        }
                      ]}
                    >
                      <Input.Password autoComplete="new-password" />
                    </Form.Item>
                    <FormFull>
                      <Form.Item
                        name="redirectUri"
                        label={t('feishuOAuthPage.redirectUri')}
                        rules={[
                          { required: true, message: t('feishuOAuthPage.redirectUriRequired') },
                          {
                            validator: async (_, value) => {
                              if (!String(value ?? '').trim()) return;
                              if (!isHostOAuthCallbackUrl(provider, String(value))) {
                                throw new Error(
                                  t('loginHostDetailPage.oauthCallbackInvalid', { provider })
                                );
                              }
                            }
                          }
                        ]}
                      >
                        <Input
                          placeholder={`https://your-domain/auth/callback?provider=${provider}`}
                        />
                      </Form.Item>
                    </FormFull>
                  </FormSection>

                  {provider === 'wecom' ? (
                    <FormSection columns={3}>
                      <Form.Item
                        name="authUrl"
                        label={t('settings.enterprise.authUrl')}
                        rules={[
                          {
                            required: true,
                            message: t('loginHostDetailPage.wecomEndpointRequired')
                          }
                        ]}
                      >
                        <Input placeholder="https://open.weixin.qq.com/connect/oauth2/authorize" />
                      </Form.Item>
                      <Form.Item
                        name="tokenUrl"
                        label={t('settings.enterprise.tokenUrl')}
                        rules={[
                          {
                            required: true,
                            message: t('loginHostDetailPage.wecomEndpointRequired')
                          }
                        ]}
                      >
                        <Input placeholder="https://qyapi.weixin.qq.com/cgi-bin/gettoken" />
                      </Form.Item>
                      <Form.Item
                        name="userInfoUrl"
                        label={t('settings.enterprise.userInfoUrl')}
                        rules={[
                          {
                            required: true,
                            message: t('loginHostDetailPage.wecomEndpointRequired')
                          }
                        ]}
                      >
                        <Input placeholder="https://qyapi.weixin.qq.com/cgi-bin/user/get" />
                      </Form.Item>
                    </FormSection>
                  ) : null}
                </>
              ) : null}
            </>
          )}
        </Form>
      )}
    </QueryState>
  );
});

function isLoginMethodEnabled(host: LoginHost, provider: HostOAuthProvider): boolean {
  if (provider === 'feishu') return host.feishuEnabled;
  if (provider === 'dingtalk') return host.dingtalkEnabled;
  return host.wecomEnabled;
}

function isFormValidationError(reason: unknown): boolean {
  return typeof reason === 'object' && reason !== null && 'errorFields' in reason;
}
