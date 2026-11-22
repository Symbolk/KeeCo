import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useManagementDraft } from '@keeco/shared/auth/managementDrafts';
import {
  Alert,
  App,
  Button,
  Drawer,
  Form,
  InlineTabs,
  Input,
  InputNumber,
  SaveButton,
  Switch
} from '@keeco/components/basic';
import { ApiError, type LoginHost } from '@keeco/shared/api';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { useUpdateLoginHost } from '@keeco/shared/hooks';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildLoginHostUpdateRequest, type HostFormValues } from './loginHostForm';
import './LoginHostsPage.css';

type HostSwitch =
  | 'isDefault'
  | 'passwordEnabled'
  | 'emailOtpEnabled'
  | 'feishuEnabled'
  | 'dingtalkEnabled'
  | 'wecomEnabled'
  | 'smtpUseTls';

export function LoginHostBasicDrawer({
  host,
  currentDefaultHostname,
  onClose
}: {
  host: LoginHost | null;
  /** Hostname of the current default, used by the default-change confirmation. */
  currentDefaultHostname?: string;
  onClose: () => void;
}) {
  return host ? (
    <HostSettings
      key={host.id}
      host={host}
      currentDefaultHostname={currentDefaultHostname}
      onClose={onClose}
    />
  ) : null;
}

function HostSettings({
  host,
  currentDefaultHostname,
  onClose
}: {
  host: LoginHost;
  currentDefaultHostname?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const formId = useId();
  const [form] = Form.useForm<HostFormValues>();
  const [savedHost, setSavedHost] = useState(host);
  const [tab, setTab] = useState('basic');
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [invalidField, setInvalidField] = useState<keyof HostFormValues | undefined>();
  const update = useUpdateLoginHost();
  const saving = useRef(false);
  useManagementDraft(dirty, update.isPending);
  const emailEnabled = Form.useWatch('emailOtpEnabled', form) ?? host.emailOtpEnabled;

  useEffect(() => {
    if (!invalidField) return;
    const frame = requestAnimationFrame(() => {
      form.scrollToField(invalidField, { focus: true });
      setInvalidField(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [form, invalidField, tab]);

  const requestClose = () => {
    if (saving.current) return;
    if (!dirty) {
      onClose();
      return;
    }
    modal.confirm({
      title: t('loginHostDetailPage.unsavedTitle'),
      content: t('loginHostDetailPage.unsavedDescription'),
      okText: t('loginHostDetailPage.unsavedDiscard'),
      okButtonProps: { danger: true },
      cancelText: t('loginHostDetailPage.unsavedStay'),
      onOk: onClose
    });
  };

  const performSave = async (values: HostFormValues) => {
    if (saving.current) return;
    saving.current = true;
    setError('');
    try {
      const body = buildLoginHostUpdateRequest({ ...values, hostname: host.hostname });
      if (values.smtpPassword?.trim()) body.smtpPassword = values.smtpPassword;
      const saved = await update.mutateAsync({ hostId: host.id, body });
      setSavedHost(saved);
      form.setFieldsValue(hostToForm(saved));
      setDirty(false);
      message.success(t('loginHostsPage.saved'));
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : t('loginHostDetailPage.saveError'));
    } finally {
      saving.current = false;
    }
  };

  const save = (values: HostFormValues) => {
    if (saving.current || !dirty) return;
    const noMethodLeft =
      !values.passwordEnabled &&
      !values.emailOtpEnabled &&
      !values.feishuEnabled &&
      !values.dingtalkEnabled &&
      !values.wecomEnabled;
    if (noMethodLeft) {
      modal.info({
        title: t('loginHostsPage.lastMethodTitle'),
        content: t('loginHostsPage.lastMethodDescription'),
        okText: t('loginHostsPage.lastMethodBack')
      });
      return;
    }
    if (values.isDefault && !savedHost.isDefault) {
      modal.confirm({
        title: t('loginHostsPage.defaultChangeTitle'),
        content: (
          <div>
            <p>{t('loginHostsPage.defaultChangeCurrent', { hostname: host.hostname })}</p>
            {currentDefaultHostname &&
              currentDefaultHostname !== host.hostname &&
              t('loginHostsPage.defaultChangePrevious', { hostname: currentDefaultHostname })}
          </div>
        ),
        okText: t('loginHostsPage.defaultChangeConfirm'),
        onOk: () => performSave(values)
      });
      return;
    }
    void performSave(values);
  };

  function switchRow(name: HostSwitch, label: string) {
    return (
      <div key={name} className="login-hosts-switch-row">
        <label htmlFor={`login-host-${name}`}>{label}</label>
        <Form.Item name={name} valuePropName="checked" noStyle>
          <Switch
            id={`login-host-${name}`}
            aria-label={label}
            disabled={name === 'isDefault' && savedHost.isDefault}
            aria-describedby={
              name === 'isDefault' && savedHost.isDefault ? 'login-host-current-default' : undefined
            }
          />
        </Form.Item>
      </div>
    );
  }

  return (
    <Drawer
      open
      onClose={requestClose}
      overlaySize="standard"
      closable={false}
      extra={
        <Button color="primary" disabled={update.isPending} onClick={requestClose}>
          {interfaceCopy('关闭')}
        </Button>
      }
      title={`${savedHost.displayName} · ${host.hostname}`}
      footer={
        <>
          {error && <Alert type="error" showIcon title={error} />}
          <div className="login-hosts-footer">
            <StatusNotice as="span" tone="info" role="status" className="login-hosts-hint">
              {dirty && t('loginHostsPage.pendingChanges')}
            </StatusNotice>
            <Button color="primary" disabled={update.isPending} onClick={requestClose}>
              {t('loginHostDetailPage.cancel')}
            </Button>
            <SaveButton
              variant="solid"
              icon={null}
              loading={update.isPending}
              disabled={!dirty}
              form={formId}
              htmlType="submit"
            >
              {t('loginHostDetailPage.save')}
            </SaveButton>
          </div>
        </>
      }
    >
      <Form<HostFormValues>
        id={formId}
        form={form}
        initialValues={hostToForm(host)}
        layout="vertical"
        disabled={update.isPending}
        onValuesChange={() => setDirty(true)}
        onFinish={save}
        onFinishFailed={({ errorFields }) => {
          const field = errorFields[0]?.name[0] as keyof HostFormValues | undefined;
          if (!field) return;
          setTab(field.startsWith('smtp') ? 'mail' : 'basic');
          setInvalidField(field);
        }}
      >
        <InlineTabs
          activeKey={tab}
          onChange={setTab}
          items={[
            {
              key: 'basic',
              label: t('loginHostsPage.basicTab'),
              forceRender: true,
              children: (
                <>
                  <Form.Item name="hostname" label={t('loginHostsPage.hostname')}>
                    <Input readOnly />
                  </Form.Item>
                  <Form.Item
                    name="displayName"
                    label={t('loginHostsPage.displayName')}
                    rules={[
                      {
                        required: true,
                        whitespace: true,
                        message: t('loginHostsPage.displayNameRequired')
                      }
                    ]}
                  >
                    <Input />
                  </Form.Item>
                  {switchRow('isDefault', t('loginHostsPage.setDefault'))}
                  {savedHost.isDefault && (
                    <small id="login-host-current-default" className="login-hosts-hint">
                      {t('loginHostsPage.changeDefault')}
                    </small>
                  )}
                  <h3 className="login-hosts-method-title">
                    {t('loginHostDetailPage.methodsTitle')}
                  </h3>
                  {switchRow('passwordEnabled', t('loginHostsPage.methodPassword'))}
                  {switchRow('emailOtpEnabled', t('loginHostsPage.methodEmailOtp'))}
                  {switchRow('feishuEnabled', t('loginHostsPage.methodFeishu'))}
                  {switchRow('dingtalkEnabled', t('loginHostsPage.methodDingtalk'))}
                  {switchRow('wecomEnabled', t('loginHostsPage.methodWecom'))}
                  <StatusNotice as="p" tone="info" className="login-hosts-notice">
                    {t('loginHostsPage.methodAvailability')}
                  </StatusNotice>
                </>
              )
            },
            {
              key: 'mail',
              label: t('loginHostsPage.mailTab'),
              forceRender: true,
              children: (
                <>
                  {emailEnabled && (
                    <StatusNotice as="p" tone="info" className="login-hosts-notice">
                      {t('loginHostsPage.mailNotice')}
                    </StatusNotice>
                  )}
                  <Form.Item
                    name="smtpHost"
                    required={emailEnabled}
                    label={t('loginHostDetailPage.smtpHost')}
                    rules={[
                      ({ getFieldValue }) => ({
                        required: Boolean(getFieldValue('emailOtpEnabled')),
                        whitespace: true,
                        message: t('loginHostsPage.smtpHostRequired')
                      })
                    ]}
                  >
                    <Input autoComplete="off" placeholder="smtp.example.org" />
                  </Form.Item>
                  <Form.Item
                    name="smtpPort"
                    label={t('loginHostDetailPage.smtpPort')}
                    rules={[
                      {
                        required: true,
                        type: 'integer',
                        min: 1,
                        max: 65535,
                        message: t('loginHostsPage.smtpPortInvalid')
                      }
                    ]}
                  >
                    <InputNumber className="login-hosts-port" min={1} max={65535} />
                  </Form.Item>
                  <Form.Item
                    name="smtpUsername"
                    label={t('loginHostDetailPage.smtpUsername')}
                    extra={t('loginHostDetailPage.smtpUsernameHelp')}
                  >
                    <Input autoComplete="off" />
                  </Form.Item>
                  <Form.Item
                    name="smtpPassword"
                    label={
                      savedHost.hasSmtpPassword
                        ? `${t('loginHostDetailPage.smtpPassword')} · ${t('loginHostsPage.smtpPasswordSavedSuffix')}`
                        : t('loginHostDetailPage.smtpPassword')
                    }
                    extra={
                      savedHost.hasSmtpPassword
                        ? undefined
                        : t('loginHostDetailPage.smtpPasswordMissing')
                    }
                  >
                    <Input.Password
                      autoComplete="new-password"
                      placeholder={
                        savedHost.hasSmtpPassword
                          ? t('loginHostsPage.smtpPasswordPlaceholder')
                          : undefined
                      }
                    />
                  </Form.Item>
                  <Form.Item
                    name="smtpFromAddress"
                    required={emailEnabled}
                    label={t('loginHostDetailPage.smtpFromAddress')}
                    rules={[
                      ({ getFieldValue }) => ({
                        required: Boolean(getFieldValue('emailOtpEnabled')),
                        whitespace: true,
                        message: t('loginHostsPage.smtpFromRequired')
                      }),
                      {
                        type: 'email',
                        transform: (value: string) => value?.trim(),
                        message: t('loginHostsPage.smtpFromInvalid')
                      }
                    ]}
                  >
                    <Input autoComplete="off" type="email" />
                  </Form.Item>
                  <Form.Item name="smtpFromName" label={t('loginHostDetailPage.smtpFromName')}>
                    <Input />
                  </Form.Item>
                  {switchRow('smtpUseTls', t('loginHostDetailPage.smtpUseTls'))}
                </>
              )
            }
          ]}
        />
      </Form>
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
