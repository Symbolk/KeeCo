import { App, Button, Drawer, Form, Input, InputNumber, Space, Switch } from 'antd';
import { Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@tlaic/shared/api';
import type { LoginHost } from '@tlaic/shared/api';
import { useUpdateLoginHost } from '@tlaic/shared/hooks';
import { FormSection, useResponsiveDrawerWidth } from '@tlaic/shared/ui';
import { providerLabel } from './hostOAuth';
import { buildLoginHostUpdateRequest, type HostFormValues } from './loginHostForm';

/**
 * Basic settings for one login host: identity, login-method switches and the
 * conditional SMTP block. Opened from the host list row; `host` doubles as the
 * open flag (null = closed).
 */
export function LoginHostBasicDrawer({
  host,
  onClose
}: {
  host: LoginHost | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const [form] = Form.useForm<HostFormValues>();
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const update = useUpdateLoginHost();
  const emailOtpEnabled = Form.useWatch('emailOtpEnabled', form);
  const width = useResponsiveDrawerWidth('56vw');
  const open = Boolean(host);

  // The parent captures the row object when opening, so `host` is stable while
  // the drawer is open — refill (and clear dirty) whenever it changes.
  useEffect(() => {
    if (!host) return;
    form.setFieldsValue(hostToForm(host));
    setDirty(false);
  }, [form, host]);

  const requestClose = () => {
    if (!dirty) {
      onClose();
      return;
    }
    modal.confirm({
      title: t('loginHostDetailPage.unsavedTitle'),
      content: t('loginHostDetailPage.unsavedDescription'),
      okText: t('loginHostDetailPage.unsavedDiscard'),
      cancelText: t('loginHostDetailPage.unsavedStay'),
      onOk: () => onClose()
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      const validatedValues = await form.validateFields();
      const values = { ...form.getFieldsValue(true), ...validatedValues };
      const saved = await update.mutateAsync({
        hostId: host!.id,
        body: buildLoginHostUpdateRequest(values)
      });
      form.setFieldsValue(hostToForm(saved));
      setDirty(false);
      message.success(t('loginHostDetailPage.saveSuccess'));
    } catch (reason) {
      if (isFormValidationError(reason)) return;
      message.error(
        reason instanceof ApiError ? reason.message : t('loginHostDetailPage.saveError')
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={requestClose}
      width={width}
      title={host ? `${host.displayName} · ${t('loginHostsPage.basicInfoTitle')}` : ''}
      footer={
        <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button onClick={requestClose}>{t('loginHostDetailPage.cancel')}</Button>
          <Button
            type="primary"
            icon={<Save size={16} />}
            loading={saving}
            disabled={!dirty}
            onClick={() => void save()}
          >
            {t('loginHostDetailPage.save')}
          </Button>
        </Space>
      }
    >
      {host ? (
        <Form<HostFormValues>
          form={form}
          layout="vertical"
          requiredMark="optional"
          onValuesChange={() => setDirty(true)}
        >
          <FormSection columns={3}>
            <Form.Item
              name="hostname"
              label={t('loginHostsPage.hostname')}
              rules={[{ required: true, message: t('loginHostsPage.hostnameRequired') }]}
            >
              <Input autoComplete="off" />
            </Form.Item>
            <Form.Item
              name="displayName"
              label={t('loginHostsPage.displayName')}
              rules={[{ required: true, message: t('loginHostsPage.displayNameRequired') }]}
            >
              <Input />
            </Form.Item>
            <Form.Item
              name="isDefault"
              label={t('loginHostDetailPage.defaultHost')}
              valuePropName="checked"
            >
              <Switch
                checkedChildren={t('settings.common.enabled')}
                unCheckedChildren={t('settings.common.disabled')}
              />
            </Form.Item>
          </FormSection>

          <FormSection columns={3}>
            {(
              [
                ['passwordEnabled', t('loginHostDetailPage.passwordLogin')],
                ['emailOtpEnabled', t('loginHostDetailPage.emailOtpLogin')],
                ['feishuEnabled', providerLabel(t, 'feishu')],
                ['dingtalkEnabled', providerLabel(t, 'dingtalk')],
                ['wecomEnabled', providerLabel(t, 'wecom')]
              ] as const
            ).map(([name, label]) => (
              <Form.Item key={name} name={name} label={label} valuePropName="checked">
                <Switch
                  checkedChildren={t('settings.common.enabled')}
                  unCheckedChildren={t('settings.common.disabled')}
                />
              </Form.Item>
            ))}
          </FormSection>

          {emailOtpEnabled ? (
            <FormSection columns={3}>
              <Form.Item name="smtpHost" label={t('loginHostDetailPage.smtpHost')}>
                <Input autoComplete="off" />
              </Form.Item>
              <Form.Item name="smtpPort" label={t('loginHostDetailPage.smtpPort')}>
                <InputNumber min={1} max={65535} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item
                name="smtpUsername"
                label={t('loginHostDetailPage.smtpUsername')}
                extra={t('loginHostDetailPage.smtpUsernameHelp')}
              >
                <Input autoComplete="off" placeholder="platform@example.com" />
              </Form.Item>
              <Form.Item
                name="smtpPassword"
                label={t('loginHostDetailPage.smtpPassword')}
                extra={
                  host.hasSmtpPassword
                    ? t('loginHostDetailPage.smtpPasswordSaved', {
                        preview: host.smtpPasswordPreview || t('settings.common.configured')
                      })
                    : t('loginHostDetailPage.smtpPasswordMissing')
                }
              >
                <Input.Password autoComplete="new-password" />
              </Form.Item>
              <Form.Item name="smtpFromAddress" label={t('loginHostDetailPage.smtpFromAddress')}>
                <Input autoComplete="off" />
              </Form.Item>
              <Form.Item name="smtpFromName" label={t('loginHostDetailPage.smtpFromName')}>
                <Input />
              </Form.Item>
              <Form.Item
                name="smtpUseTls"
                label={t('loginHostDetailPage.smtpUseTls')}
                valuePropName="checked"
              >
                <Switch
                  checkedChildren={t('settings.common.enabled')}
                  unCheckedChildren={t('settings.common.disabled')}
                />
              </Form.Item>
            </FormSection>
          ) : null}
        </Form>
      ) : null}
    </Drawer>
  );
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
