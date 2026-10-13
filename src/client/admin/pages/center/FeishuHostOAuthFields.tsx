import {
  Button,
  Col,
  Form,
  FieldActions,
  Input,
  Row,
  Space,
  Switch,
  Tag,
  Typography,
  type FormInstance
} from '@keeco/components/basic';
import { Bot, CheckCircle2, Copy, ExternalLink, MessageCircle, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { HostOAuthSettings } from '@keeco/shared/api';
import { getFeishuSetupReadiness, type HostOAuthFormValues } from './hostOAuthForm';
import { isHostOAuthCallbackUrl } from './hostOAuth';

const { Text } = Typography;

interface FeishuHostOAuthFieldsProps {
  botLink: string;
  botLinkLoading: boolean;
  eventCallbackUrl: string;
  form: FormInstance<HostOAuthFormValues>;
  onCopyBotLink: () => void;
  onCopyEventCallback: () => void;
  onLoadBotLink: () => void;
  settings: HostOAuthSettings;
}

export function FeishuHostOAuthFields({
  botLink,
  botLinkLoading,
  eventCallbackUrl,
  form,
  onCopyBotLink,
  onCopyEventCallback,
  onLoadBotLink,
  settings
}: FeishuHostOAuthFieldsProps) {
  const { t } = useTranslation();
  const enabled = Form.useWatch('enabled', form) ?? false;
  const messagingEnabled = Form.useWatch('messagingEnabled', form) ?? false;
  const webhookFallbackEnabled = Form.useWatch('webhookFallbackEnabled', form) ?? false;
  const clientId = Form.useWatch('clientId', form) ?? '';
  const clientSecret = Form.useWatch('clientSecret', form);
  const redirectUri = Form.useWatch('redirectUri', form) ?? '';
  const eventVerificationToken = Form.useWatch('eventVerificationToken', form);
  const eventEncryptKey = Form.useWatch('eventEncryptKey', form);
  const values: HostOAuthFormValues = {
    enabled,
    messagingEnabled,
    webhookFallbackEnabled,
    clientId,
    clientSecret,
    redirectUri,
    eventVerificationToken,
    eventEncryptKey
  };
  const readiness = getFeishuSetupReadiness(values, settings);
  const appInUse = enabled || messagingEnabled;
  const developerBaseUrl = clientId.trim()
    ? `https://open.feishu.cn/app/${encodeURIComponent(clientId.trim())}`
    : '';

  return (
    <div className="feishu-setup-flow">
      <SetupSection
        title={t('loginHostDetailPage.feishuCredentialsTitle')}
        description={t('loginHostDetailPage.feishuCredentialsDescription')}
        extra={
          readiness.credentialsReady ? (
            <Tag color="success" icon={<CheckCircle2 size={13} />}>
              {t('loginHostDetailPage.feishuStepReady')}
            </Tag>
          ) : null
        }
      >
        <Row gutter={[16, 0]}>
          <Col xs={24} md={12}>
            <Form.Item
              name="clientId"
              label={t('feishuOAuthPage.clientId')}
              required={appInUse}
              rules={[
                ({ getFieldValue }) => ({
                  validator: async (_, value) => {
                    if (
                      (getFieldValue('enabled') || getFieldValue('messagingEnabled')) &&
                      !String(value ?? '').trim()
                    ) {
                      throw new Error(t('feishuOAuthPage.clientIdRequired'));
                    }
                  }
                })
              ]}
            >
              <Input autoComplete="off" placeholder={t('feishuOAuthPage.clientIdPlaceholder')} />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item
              name="clientSecret"
              label={t('feishuOAuthPage.clientSecret')}
              required={appInUse && !settings.hasClientSecret}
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
                      (getFieldValue('enabled') || getFieldValue('messagingEnabled')) &&
                      !settings.hasClientSecret &&
                      !String(value ?? '').trim()
                    ) {
                      throw new Error(t('feishuOAuthPage.clientSecretRequired'));
                    }
                  }
                })
              ]}
            >
              <Input.Password
                autoComplete="new-password"
                placeholder={
                  settings.hasClientSecret
                    ? t('feishuOAuthPage.keepSecretPlaceholder')
                    : t('feishuOAuthPage.secretPlaceholder')
                }
              />
            </Form.Item>
          </Col>
        </Row>
      </SetupSection>

      <SetupSection
        title={t('loginHostDetailPage.feishuLoginTitle')}
        extra={
          <Form.Item name="enabled" valuePropName="checked" noStyle>
            <Switch
              aria-label={t('loginHostDetailPage.oauthEnable')}
              checkedChildren={t('common.enabled')}
              unCheckedChildren={t('common.disabled')}
            />
          </Form.Item>
        }
      >
        {enabled ? (
          <>
            <Form.Item
              name="redirectUri"
              label={t('feishuOAuthPage.redirectUri')}
              required
              extra={t('loginHostDetailPage.feishuRedirectExactMatch')}
              rules={[
                { required: true, message: t('feishuOAuthPage.redirectUriRequired') },
                {
                  validator: async (_, value) => {
                    if (!String(value ?? '').trim()) return;
                    if (!isHostOAuthCallbackUrl('feishu', String(value))) {
                      throw new Error(
                        t('loginHostDetailPage.oauthCallbackInvalid', { provider: 'feishu' })
                      );
                    }
                  }
                }
              ]}
            >
              <Input placeholder="https://your-domain/auth/callback?provider=feishu" />
            </Form.Item>
            <ExternalSetupLink
              disabled={!developerBaseUrl}
              href={developerBaseUrl ? `${developerBaseUrl}/safe` : ''}
              label={t('loginHostDetailPage.openFeishuRedirectSettings')}
            />
          </>
        ) : (
          <Text type="secondary">{t('loginHostDetailPage.feishuLoginDisabledHelp')}</Text>
        )}
      </SetupSection>

      <SetupSection
        title={t('loginHostDetailPage.messageChannelTitle')}
        extra={
          <Form.Item name="messagingEnabled" valuePropName="checked" noStyle>
            <Switch
              aria-label={t('loginHostDetailPage.messageChannelEnable')}
              checkedChildren={t('common.enabled')}
              unCheckedChildren={t('common.disabled')}
            />
          </Form.Item>
        }
      >
        {messagingEnabled ? (
          <Space orientation="vertical" size={16} style={{ width: '100%' }}>
            <div className="feishu-connection-help">
              <Text strong>{t('loginHostDetailPage.feishuLongConnectionTitle')}</Text>
              <Text type="secondary">
                {t('loginHostDetailPage.feishuLongConnectionDescription')}
              </Text>
            </div>
            <div className="feishu-backend-checklist">
              <div>
                <Bot size={18} />
                <span>{t('loginHostDetailPage.feishuBotChecklist')}</span>
              </div>
              <div>
                <MessageCircle size={18} />
                <span>{t('loginHostDetailPage.feishuEventChecklist')}</span>
              </div>
              <Space wrap>
                <ExternalSetupLink
                  disabled={!developerBaseUrl}
                  href={developerBaseUrl ? `${developerBaseUrl}/auth` : ''}
                  label={t('loginHostDetailPage.openFeishuPermissions')}
                />
                <ExternalSetupLink
                  disabled={!developerBaseUrl}
                  href={developerBaseUrl ? `${developerBaseUrl}/event` : ''}
                  label={t('loginHostDetailPage.openFeishuEvents')}
                />
              </Space>
            </div>

            <div className="feishu-webhook-fallback">
              <Form.Item
                name="webhookFallbackEnabled"
                label={t('loginHostDetailPage.webhookFallbackEnable')}
                valuePropName="checked"
                extra={t('loginHostDetailPage.webhookFallbackDescription')}
              >
                <Switch
                  checkedChildren={t('common.enabled')}
                  unCheckedChildren={t('common.disabled')}
                />
              </Form.Item>

              {webhookFallbackEnabled ? (
                <Row gutter={[16, 0]}>
                  <Col span={24}>
                    <Form.Item label={t('loginHostDetailPage.channelCallbackUrl')}>
                      <FieldActions
                        field={
                          <Input
                            aria-label={t('loginHostDetailPage.channelCallbackUrl')}
                            value={eventCallbackUrl}
                            readOnly
                          />
                        }
                        actions={
                          <Button
                            icon={<Copy size={16} />}
                            disabled={!eventCallbackUrl}
                            onClick={onCopyEventCallback}
                          >
                            {t('loginHostDetailPage.copyChannelCallback')}
                          </Button>
                        }
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item
                      name="eventVerificationToken"
                      label={t('loginHostDetailPage.eventVerificationToken')}
                      required={!settings.hasEventVerificationToken}
                      extra={
                        settings.hasEventVerificationToken
                          ? t('loginHostDetailPage.channelSecretSaved', {
                              preview:
                                settings.eventVerificationTokenPreview ||
                                t('settings.common.configured')
                            })
                          : t('loginHostDetailPage.eventVerificationTokenMissing')
                      }
                      rules={[
                        ({ getFieldValue }) => ({
                          validator: async (_, value) => {
                            if (
                              getFieldValue('messagingEnabled') &&
                              getFieldValue('webhookFallbackEnabled') &&
                              !settings.hasEventVerificationToken &&
                              !String(value ?? '').trim()
                            ) {
                              throw new Error(
                                t('loginHostDetailPage.eventVerificationTokenRequired')
                              );
                            }
                          }
                        })
                      ]}
                    >
                      <Input.Password
                        aria-label={t('loginHostDetailPage.eventVerificationToken')}
                        autoComplete="new-password"
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item
                      name="eventEncryptKey"
                      label={t('loginHostDetailPage.eventEncryptKey')}
                      extra={
                        settings.hasEventEncryptKey
                          ? t('loginHostDetailPage.channelSecretSaved', {
                              preview:
                                settings.eventEncryptKeyPreview || t('settings.common.configured')
                            })
                          : t('loginHostDetailPage.eventEncryptKeyRecommended')
                      }
                    >
                      <Input.Password
                        aria-label={t('loginHostDetailPage.eventEncryptKey')}
                        autoComplete="new-password"
                      />
                    </Form.Item>
                  </Col>
                </Row>
              ) : null}
            </div>

            <Form.Item
              label={t('loginHostDetailPage.botShareLink')}
              extra={
                settings.messagingReady
                  ? t('loginHostDetailPage.botShareLinkHint')
                  : t('loginHostDetailPage.saveBeforeBotLink')
              }
            >
              <FieldActions
                field={
                  <Input
                    aria-label={t('loginHostDetailPage.botShareLink')}
                    value={botLink}
                    readOnly
                    placeholder={t('loginHostDetailPage.botShareLinkPlaceholder')}
                  />
                }
                actions={
                  <>
                    <Button
                      loading={botLinkLoading}
                      disabled={!settings.messagingReady}
                      onClick={onLoadBotLink}
                    >
                      {t('loginHostDetailPage.botShareLinkGenerate')}
                    </Button>
                    <Button icon={<Copy size={16} />} disabled={!botLink} onClick={onCopyBotLink}>
                      {t('loginHostDetailPage.copyChannelCallback')}
                    </Button>
                  </>
                }
              />
            </Form.Item>

            <div className="channel-capability-summary">
              <ShieldCheck size={17} />
              <div>
                <Space wrap size={[6, 6]}>
                  <Tag>{t('loginHostDetailPage.channelCapabilityP2P')}</Tag>
                  <Tag>{t('loginHostDetailPage.channelCapabilityGroup')}</Tag>
                  <Tag>{t('loginHostDetailPage.channelCapabilityText')}</Tag>
                  <Tag>{t('loginHostDetailPage.channelCapabilityReply')}</Tag>
                  <Tag>{t('loginHostDetailPage.channelCapabilityBoundUser')}</Tag>
                </Space>
              </div>
            </div>
          </Space>
        ) : (
          <Text type="secondary">{t('loginHostDetailPage.feishuMessagingDisabledHelp')}</Text>
        )}
      </SetupSection>
    </div>
  );
}

function SetupSection({
  title,
  description,
  extra,
  children
}: {
  title: string;
  description?: string;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="feishu-setup-section" aria-label={title}>
      <header className="feishu-setup-section-header">
        <h3>{title}</h3>
        {extra}
      </header>
      {description && <p className="feishu-setup-description">{description}</p>}
      {children}
    </section>
  );
}

function ExternalSetupLink({
  disabled,
  href,
  label
}: {
  disabled: boolean;
  href: string;
  label: string;
}) {
  return (
    <Button
      type="link"
      icon={<ExternalLink size={15} />}
      disabled={disabled}
      href={disabled ? undefined : href}
      target="_blank"
      rel="noreferrer"
    >
      {label}
    </Button>
  );
}
