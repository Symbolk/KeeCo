import { useManagementDraft } from '@keeco/shared/auth/managementDrafts';
import { copyTextToClipboard } from '@keeco/components/basic';
import { SaveButton } from '@keeco/components/basic/Controls';
import {
  Alert,
  App,
  Button,
  Col,
  Form,
  Input,
  InputNumber,
  Row,
  Space,
  Switch,
  Tag,
  Typography,
  type FormInstance
} from '@keeco/components/basic';
import {
  FooterToolbar,
  ProForm,
  ProFormSwitch,
  ProFormText
} from '@keeco/components/advanced/ProControls';
import { Brush, Save } from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ForwardedRef
} from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ApiError, loginHostsApi } from '@keeco/shared/api';
import type { HostOAuthProvider, LoginHost } from '@keeco/shared/api';
import {
  useLoginHost,
  useLoginHostOAuth,
  useUpdateLoginHost,
  useUpdateLoginHostOAuth
} from '@keeco/shared/hooks';
import { QueryState } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import {
  DataProDescriptions,
  DataProDetail,
  DataProDetailHeader,
  DataProSection
} from '@keeco/components/advanced/DataProDetail';
import { buildFeishuEventCallbackUrl, isHostOAuthCallbackUrl } from './hostOAuth';
import { FeishuHostOAuthFields } from './FeishuHostOAuthFields';
import {
  buildHostOAuthUpdateRequest,
  hostOAuthSettingsToForm,
  type HostOAuthFormValues
} from './hostOAuthForm';
import { buildLoginHostUpdateRequest, type HostFormValues } from './loginHostForm';
import './FeishuOAuthPage.css';
import { useAdminRouteQuery } from '../../routing';

const { Text } = Typography;

interface SectionSaveHandle {
  isDirty: () => boolean;
  isSaving: () => boolean;
  loginEnabled?: () => boolean | undefined;
  validate: () => Promise<void>;
  save: () => Promise<void>;
}

type DetailTabKey = 'basic' | 'oauth';

const OAUTH_PROVIDERS: HostOAuthProvider[] = ['feishu', 'dingtalk', 'wecom'];

export default function LoginHostDetailPage() {
  const { host: hostId } = useAdminRouteQuery();
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [form] = Form.useForm<HostFormValues>();
  const [dirty, setDirty] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [activeTab, setActiveTab] = useState<DetailTabKey>('basic');
  const [oauthDirtyTick, setOauthDirtyTick] = useState(0);
  const query = useLoginHost(hostId);
  const update = useUpdateLoginHost();
  const emailOtpEnabled = Form.useWatch('emailOtpEnabled', form);
  const displayName = Form.useWatch('displayName', form);
  const hostname = Form.useWatch('hostname', form);
  const oauthRefs = useRef<Partial<Record<HostOAuthProvider, SectionSaveHandle | null>>>({});

  useEffect(() => {
    if (!query.data || dirty) return;
    form.setFieldsValue(hostToForm(query.data));
  }, [dirty, form, query.data]);

  const saveHost = async () => {
    const validatedValues = await form.validateFields();
    const values = { ...form.getFieldsValue(true), ...validatedValues };
    const saved = await update.mutateAsync({
      hostId,
      body: buildLoginHostUpdateRequest(values)
    });
    form.setFieldsValue(hostToForm(saved));
    setDirty(false);
  };

  const anyOauthDirty =
    oauthDirtyTick >= 0 &&
    OAUTH_PROVIDERS.some((provider) => oauthRefs.current[provider]?.isDirty());

  const hasPendingChanges = dirty || anyOauthDirty;

  useManagementDraft(hasPendingChanges, savingAll || update.isPending);
  const saveAll = async () => {
    setSavingAll(true);
    try {
      for (const provider of OAUTH_PROVIDERS) {
        const section = oauthRefs.current[provider];
        if (section?.isDirty()) {
          try {
            await section.validate();
          } catch (reason) {
            setActiveTab('oauth');
            throw reason;
          }
        }
      }

      let hostNeedsSave = dirty;
      const requestedFeishuLogin = oauthRefs.current.feishu?.loginEnabled?.();
      let feishuLoginChanged = false;
      if (
        typeof requestedFeishuLogin === 'boolean' &&
        form.getFieldValue('feishuEnabled') !== requestedFeishuLogin
      ) {
        form.setFieldValue('feishuEnabled', requestedFeishuLogin);
        hostNeedsSave = true;
        feishuLoginChanged = true;
      }
      if (hostNeedsSave) {
        try {
          await form.validateFields();
        } catch (reason) {
          setActiveTab('basic');
          focusFirstFormError(form, reason);
          throw reason;
        }
      }

      let hostSaved = false;
      if (hostNeedsSave && feishuLoginChanged && requestedFeishuLogin === false) {
        await saveHost();
        hostSaved = true;
      }
      for (const provider of OAUTH_PROVIDERS) {
        const section = oauthRefs.current[provider];
        if (section?.isDirty()) {
          await section.save();
        }
      }
      if (hostNeedsSave && !hostSaved) {
        await saveHost();
      }
      message.success(t('loginHostDetailPage.saveSuccess'));
      setOauthDirtyTick((value) => value + 1);
    } catch (reason) {
      if (isFormValidationError(reason)) return;
      message.error(
        reason instanceof ApiError ? reason.message : t('loginHostDetailPage.saveError')
      );
    } finally {
      setSavingAll(false);
    }
  };

  const saveActions = (
    <Space wrap>
      <Link to={`/center/branding?hostId=${encodeURIComponent(hostId)}`}>
        <Button icon={<Brush size={16} />}>{t('loginHostDetailPage.openBranding')}</Button>
      </Link>
      <SaveButton
        icon={<Save size={16} />}
        loading={savingAll || update.isPending}
        disabled={!hasPendingChanges || query.isLoading}
        onClick={() => void saveAll()}
      >
        {t('loginHostDetailPage.save')}
      </SaveButton>
    </Space>
  );

  return (
    <ProPageContainer
      surface="admin"
      className="login-host-detail-page"
      onBack={() => navigate('/center/login-hosts')}
      extra={saveActions}
      tabList={[
        { key: 'basic', tab: t('loginHostDetailPage.identityTitle') },
        { key: 'oauth', tab: 'OAuth' }
      ]}
      tabActiveKey={activeTab}
      onTabChange={(key) => setActiveTab(key as DetailTabKey)}
    >
      <DataProDetail
        isLoading={query.isLoading}
        error={query.error}
        data={query.data}
        isEmpty={() => false}
        onRetry={() => void query.refetch()}
        errorMessage={t('loginHostDetailPage.loadError')}
        emptyDescription={t('loginHostDetailPage.loadErrorDescription')}
      >
        {(host) => (
          <>
            <DataProSection>
              <DataProDetailHeader
                title={displayName || host.displayName}
                meta={
                  <Space wrap size={8}>
                    {host.isDefault ? (
                      <Tag color="blue">{t('loginHostsPage.defaultHost')}</Tag>
                    ) : null}
                    <Text type="secondary" code>
                      {hostname || host.hostname}
                    </Text>
                  </Space>
                }
              />
              <DataProDescriptions>
                <DataProDescriptions.Item label={t('loginHostDetailPage.methodsTitle')}>
                  <Space wrap size={[8, 8]}>
                    {hostMethods(host, t).map((method) => (
                      <Tag key={method}>{method}</Tag>
                    ))}
                  </Space>
                </DataProDescriptions.Item>
                <DataProDescriptions.Item label={t('auth.feishu')}>
                  {oauthReadyLabel(host.feishuEnabled, host.feishuOAuthReady, t)}
                </DataProDescriptions.Item>
                <DataProDescriptions.Item label={t('auth.dingtalk')}>
                  {oauthReadyLabel(host.dingtalkEnabled, host.dingtalkOAuthReady, t)}
                </DataProDescriptions.Item>
                <DataProDescriptions.Item label={t('auth.wecom')}>
                  {oauthReadyLabel(host.wecomEnabled, host.wecomOAuthReady, t)}
                </DataProDescriptions.Item>
              </DataProDescriptions>
            </DataProSection>

            <div hidden={activeTab !== 'basic'}>
              <ProForm<HostFormValues>
                form={form}
                submitter={false}
                layout="vertical"
                requiredMark="optional"
                className="feishu-oauth-form"
                onValuesChange={() => setDirty(true)}
              >
                <DataProSection title={t('loginHostDetailPage.identityTitle')}>
                  <Row gutter={[16, 0]}>
                    <Col xs={24} md={12}>
                      <ProFormText
                        name="hostname"
                        label={t('loginHostsPage.hostname')}
                        rules={[{ required: true, message: t('loginHostsPage.hostnameRequired') }]}
                        fieldProps={{ autoComplete: 'off' }}
                      />
                    </Col>
                    <Col xs={24} md={12}>
                      <ProFormText
                        name="displayName"
                        label={t('loginHostsPage.displayName')}
                        rules={[
                          { required: true, message: t('loginHostsPage.displayNameRequired') }
                        ]}
                      />
                    </Col>
                    <Col span={24}>
                      <ProFormSwitch
                        name="isDefault"
                        label={t('loginHostDetailPage.defaultHost')}
                        fieldProps={{
                          checkedChildren: t('common.enabled'),
                          unCheckedChildren: t('common.disabled')
                        }}
                      />
                    </Col>
                  </Row>
                </DataProSection>

                <DataProSection title={t('loginHostDetailPage.methodsTitle')}>
                  <Row gutter={[16, 0]}>
                    <Col xs={24} md={12}>
                      <ProFormSwitch
                        name="passwordEnabled"
                        label={t('loginHostDetailPage.passwordLogin')}
                        fieldProps={{
                          checkedChildren: t('common.enabled'),
                          unCheckedChildren: t('common.disabled')
                        }}
                      />
                    </Col>
                    <Col xs={24} md={12}>
                      <ProFormSwitch
                        name="emailOtpEnabled"
                        label={t('loginHostDetailPage.emailOtpLogin')}
                        fieldProps={{
                          checkedChildren: t('common.enabled'),
                          unCheckedChildren: t('common.disabled')
                        }}
                      />
                    </Col>
                    <Col xs={24} md={12}>
                      <Form.Item label={t('auth.feishu')}>
                        <Space wrap>
                          <Tag color={host.feishuEnabled ? 'success' : 'default'}>
                            {host.feishuEnabled ? t('common.enabled') : t('common.disabled')}
                          </Tag>
                          <Button type="link" onClick={() => setActiveTab('oauth')}>
                            {t('loginHostDetailPage.configureFeishuLogin')}
                          </Button>
                        </Space>
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={12}>
                      <ProFormSwitch
                        name="dingtalkEnabled"
                        label={t('auth.dingtalk')}
                        fieldProps={{
                          checkedChildren: t('common.enabled'),
                          unCheckedChildren: t('common.disabled')
                        }}
                      />
                    </Col>
                    <Col xs={24} md={12}>
                      <ProFormSwitch
                        name="wecomEnabled"
                        label={t('auth.wecom')}
                        fieldProps={{
                          checkedChildren: t('common.enabled'),
                          unCheckedChildren: t('common.disabled')
                        }}
                      />
                    </Col>
                  </Row>
                </DataProSection>

                {emailOtpEnabled ? (
                  <DataProSection title={t('loginHostDetailPage.smtpTitle')}>
                    <Row gutter={[16, 0]}>
                      <Col xs={24} md={12}>
                        <Form.Item name="smtpHost" label={t('loginHostDetailPage.smtpHost')}>
                          <Input autoComplete="off" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item name="smtpPort" label={t('loginHostDetailPage.smtpPort')}>
                          <InputNumber min={1} max={65535} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item
                          name="smtpUsername"
                          label={t('loginHostDetailPage.smtpUsername')}
                          extra={t('loginHostDetailPage.smtpUsernameHelp')}
                        >
                          <Input autoComplete="off" placeholder="platform@example.com" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item
                          name="smtpPassword"
                          label={t('loginHostDetailPage.smtpPassword')}
                          extra={
                            host.hasSmtpPassword
                              ? t('loginHostDetailPage.smtpPasswordSaved', {
                                  preview:
                                    host.smtpPasswordPreview || t('settings.common.configured')
                                })
                              : t('loginHostDetailPage.smtpPasswordMissing')
                          }
                        >
                          <Input.Password autoComplete="new-password" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item
                          name="smtpFromAddress"
                          label={t('loginHostDetailPage.smtpFromAddress')}
                        >
                          <Input autoComplete="off" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item
                          name="smtpFromName"
                          label={t('loginHostDetailPage.smtpFromName')}
                        >
                          <Input />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item
                          name="smtpUseTls"
                          label={t('loginHostDetailPage.smtpUseTls')}
                          valuePropName="checked"
                        >
                          <Switch
                            checkedChildren={t('common.enabled')}
                            unCheckedChildren={t('common.disabled')}
                          />
                        </Form.Item>
                      </Col>
                    </Row>
                  </DataProSection>
                ) : null}
              </ProForm>
            </div>

            <div hidden={activeTab !== 'oauth'}>
              <Space orientation="vertical" size={16} style={{ width: '100%' }}>
                {OAUTH_PROVIDERS.map((provider) => (
                  <HostOAuthSection
                    host={host}
                    hostId={hostId}
                    key={provider}
                    provider={provider}
                    sectionRef={(handle) => {
                      oauthRefs.current[provider] = handle;
                    }}
                    onDirtyChange={() => setOauthDirtyTick((value) => value + 1)}
                  />
                ))}
              </Space>
            </div>

            {hasPendingChanges ? <FooterToolbar>{saveActions}</FooterToolbar> : null}
          </>
        )}
      </DataProDetail>
    </ProPageContainer>
  );
}

function HostOAuthSection({
  hostId,
  host,
  provider,
  sectionRef,
  onDirtyChange
}: {
  hostId: string;
  host: LoginHost;
  provider: HostOAuthProvider;
  sectionRef: (handle: SectionSaveHandle | null) => void;
  onDirtyChange: () => void;
}) {
  const { t } = useTranslation();
  const providerEnabled =
    provider === 'feishu'
      ? host.feishuEnabled
      : provider === 'dingtalk'
        ? host.dingtalkEnabled
        : host.wecomEnabled;
  const providerReady =
    provider === 'feishu'
      ? host.feishuOAuthReady
      : provider === 'dingtalk'
        ? host.dingtalkOAuthReady
        : host.wecomOAuthReady;

  useEffect(() => {
    if (!providerEnabled && provider !== 'feishu') sectionRef(null);
  }, [provider, providerEnabled, sectionRef]);

  if (!providerEnabled && provider !== 'feishu') {
    return (
      <DataProSection title={t(`loginHostDetailPage.oauth.${provider}.title`)}>
        <Text type="secondary">{t('common.disabled')}</Text>
      </DataProSection>
    );
  }

  return (
    <HostOAuthSectionForm
      hostId={hostId}
      hostname={host.hostname}
      provider={provider}
      providerReady={providerReady}
      loginMethodEnabled={providerEnabled}
      ref={(handle) => sectionRef(handle)}
      onDirtyChange={onDirtyChange}
    />
  );
}

const HostOAuthSectionForm = forwardRef(function HostOAuthSectionForm(
  {
    hostId,
    hostname,
    provider,
    providerReady,
    loginMethodEnabled,
    onDirtyChange
  }: {
    hostId: string;
    hostname: string;
    provider: HostOAuthProvider;
    providerReady: boolean;
    loginMethodEnabled: boolean;
    onDirtyChange: () => void;
  },
  ref: ForwardedRef<SectionSaveHandle>
) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [form] = Form.useForm<HostOAuthFormValues>();
  const [dirty, setDirty] = useState(false);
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
      loginEnabled:
        provider === 'feishu'
          ? () => (query.data ? Boolean(form.getFieldValue('enabled')) : undefined)
          : undefined,
      validate: async () => {
        try {
          await form.validateFields();
        } catch (reason) {
          focusFirstFormError(form, reason);
          throw reason;
        }
      },
      save: async () => {
        let values: HostOAuthFormValues;
        try {
          values = await form.validateFields();
        } catch (reason) {
          focusFirstFormError(form, reason);
          throw reason;
        }
        if (!query.data) return;
        const body = buildHostOAuthUpdateRequest(provider, values, query.data);
        const saved = await update.mutateAsync(body);
        form.setFieldsValue(hostOAuthSettingsToForm(saved));
        setDirty(false);
        onDirtyChange();
      }
    }),
    [dirty, form, onDirtyChange, provider, query.data, update]
  );

  const eventCallbackUrl = buildFeishuEventCallbackUrl(hostname);

  const copyEventCallback = async () => {
    try {
      if (!(await copyTextToClipboard(eventCallbackUrl))) throw new Error('复制失败');
      message.success(t('loginHostDetailPage.channelCallbackCopied'));
    } catch {
      message.error(t('loginHostDetailPage.channelCallbackCopyFailed'));
    }
  };

  const [botLink, setBotLink] = useState<string>('');
  const [botLinkLoading, setBotLinkLoading] = useState(false);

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

  const copyBotLink = async () => {
    try {
      if (!(await copyTextToClipboard(botLink))) throw new Error('复制失败');
      message.success(t('loginHostDetailPage.botShareLinkCopied'));
    } catch {
      message.error(t('loginHostDetailPage.channelCallbackCopyFailed'));
    }
  };

  return (
    <DataProSection
      title={t(`loginHostDetailPage.oauth.${provider}.title`)}
      extra={
        <Space wrap size={6}>
          <Tag
            color={
              dirty ? 'processing' : loginMethodEnabled && providerReady ? 'success' : 'default'
            }
          >
            {dirty
              ? t('loginHostDetailPage.pendingSave')
              : t('loginHostDetailPage.oauthStatus', {
                  status:
                    loginMethodEnabled && providerReady ? t('common.enabled') : t('common.disabled')
                })}
          </Tag>
        </Space>
      }
    >
      {provider === 'feishu' ? null : (
        <Alert
          showIcon
          type={providerReady ? 'success' : 'warning'}
          title={t(`loginHostDetailPage.oauth.${provider}.credentialsTitle`)}
          style={{ marginBottom: 16 }}
        />
      )}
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
            requiredMark={provider === 'feishu' ? true : 'optional'}
            onValuesChange={() => {
              setDirty(true);
              onDirtyChange();
            }}
          >
            {provider === 'feishu' ? (
              <FeishuHostOAuthFields
                botLink={botLink}
                botLinkLoading={botLinkLoading}
                eventCallbackUrl={eventCallbackUrl}
                form={form}
                onCopyBotLink={() => void copyBotLink()}
                onCopyEventCallback={() => void copyEventCallback()}
                onLoadBotLink={() => void loadBotLink()}
                settings={settings}
              />
            ) : (
              <Row gutter={[16, 0]}>
                <Col span={24}>
                  <Form.Item
                    name="enabled"
                    label={t('loginHostDetailPage.oauthEnable')}
                    valuePropName="checked"
                  >
                    <Switch
                      checkedChildren={t('common.enabled')}
                      unCheckedChildren={t('common.disabled')}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item
                    name="clientId"
                    label={t('feishuOAuthPage.clientId')}
                    rules={[
                      ({ getFieldValue }) => ({
                        validator: async (_, value) => {
                          if (getFieldValue('enabled') && !String(value ?? '').trim()) {
                            throw new Error(t('feishuOAuthPage.clientIdRequired'));
                          }
                        }
                      })
                    ]}
                  >
                    <Input autoComplete="off" />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item
                    name="clientSecret"
                    label={t('feishuOAuthPage.clientSecret')}
                    extra={
                      settings.hasClientSecret
                        ? t('feishuOAuthPage.secretSaved', {
                            preview: settings.clientSecretPreview || t('settings.common.configured')
                          })
                        : t('feishuOAuthPage.secretMissing')
                    }
                    rules={[
                      ({ getFieldValue }) => ({
                        validator: async (_, value) => {
                          if (
                            getFieldValue('enabled') &&
                            !settings.hasClientSecret &&
                            !String(value ?? '').trim()
                          ) {
                            throw new Error(t('feishuOAuthPage.clientSecretRequired'));
                          }
                        }
                      })
                    ]}
                  >
                    <Input.Password autoComplete="new-password" />
                  </Form.Item>
                </Col>
                <Col span={24}>
                  <Form.Item
                    name="redirectUri"
                    label={t('feishuOAuthPage.redirectUri')}
                    rules={[
                      ({ getFieldValue }) => ({
                        validator: async (_, value) => {
                          if (!getFieldValue('enabled')) return;
                          if (!String(value ?? '').trim()) {
                            throw new Error(t('feishuOAuthPage.redirectUriRequired'));
                          }
                          if (!isHostOAuthCallbackUrl(provider, String(value ?? ''))) {
                            throw new Error(
                              t('loginHostDetailPage.oauthCallbackInvalid', { provider })
                            );
                          }
                        }
                      })
                    ]}
                  >
                    <Input placeholder={`https://your-domain/auth/callback?provider=${provider}`} />
                  </Form.Item>
                </Col>
                {provider === 'wecom' ? (
                  <>
                    <Col xs={24} md={12}>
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
                    </Col>
                    <Col xs={24} md={12}>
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
                    </Col>
                    <Col span={24}>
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
                    </Col>
                  </>
                ) : null}
              </Row>
            )}
            {dirty ? (
              <Text type="secondary">{t('loginHostDetailPage.sectionUnsavedHint')}</Text>
            ) : null}
          </Form>
        )}
      </QueryState>
    </DataProSection>
  );
});

function hostMethods(host: LoginHost, t: ReturnType<typeof useTranslation>['t']): string[] {
  return [
    host.passwordEnabled ? t('loginHostsPage.methodPassword') : null,
    host.emailOtpEnabled ? t('loginHostsPage.methodEmailOtp') : null,
    host.feishuEnabled ? t('loginHostsPage.methodFeishu') : null,
    host.dingtalkEnabled ? t('loginHostsPage.methodDingtalk') : null,
    host.wecomEnabled ? t('loginHostsPage.methodWecom') : null
  ].filter((value): value is string => Boolean(value));
}

function oauthReadyLabel(
  enabled: boolean,
  ready: boolean,
  t: ReturnType<typeof useTranslation>['t']
): string {
  if (!enabled) return t('common.disabled');
  return ready ? t('common.enabled') : t('settings.common.configured');
}

function hostToForm(host: LoginHost): HostFormValues {
  return {
    hostname: host.hostname,
    displayName: host.displayName,
    isDefault: host.isDefault,
    passwordEnabled: host.passwordEnabled,
    emailOtpEnabled: host.emailOtpEnabled,
    feishuEnabled: host.feishuEnabled,
    dingtalkEnabled: host.dingtalkEnabled,
    wecomEnabled: host.wecomEnabled,
    smtpHost: host.smtpHost,
    smtpPort: host.smtpPort,
    smtpUsername: host.smtpUsername,
    smtpPassword: undefined,
    smtpFromAddress: host.smtpFromAddress,
    smtpFromName: host.smtpFromName,
    smtpUseTls: host.smtpUseTls
  };
}

function isFormValidationError(reason: unknown): boolean {
  return typeof reason === 'object' && reason !== null && 'errorFields' in reason;
}

function focusFirstFormError(form: FormInstance, reason: unknown): void {
  if (!isFormValidationError(reason)) return;
  const errorFields = (
    reason as {
      errorFields?: Array<{ name?: Parameters<FormInstance['scrollToField']>[0] }>;
    }
  ).errorFields;
  const firstField = errorFields?.[0]?.name;
  if (firstField) form.scrollToField(firstField, { focus: true });
}
