import { useManagementDraft } from '@keeco/shared/auth/managementDrafts';
import { SaveButton } from '@keeco/components/basic/Controls';
import { Alert, App, Form, Input, Tag } from '@keeco/components/basic';
import { useTranslation } from 'react-i18next';
import { useDefaultInitialPasswordStatus, useSetDefaultInitialPassword } from '@keeco/shared/hooks';
import { FormActions, FormSection, QueryState } from '@keeco/components/basic';

export function DefaultPasswordPanel({
  tenantEnabled,
  canManage
}: {
  tenantEnabled: boolean;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [form] = Form.useForm<{ password: string; confirm: string }>();
  const query = useDefaultInitialPasswordStatus({ enabled: tenantEnabled && canManage });
  const save = useSetDefaultInitialPassword();

  const password = Form.useWatch('password', form);
  const confirmation = Form.useWatch('confirm', form);
  useManagementDraft(Boolean(password || confirmation), save.isPending);

  if (!canManage) {
    return <Alert type="warning" showIcon title={t('settings.readOnlyWarning')} />;
  }

  return (
    <QueryState
      isLoading={query.isLoading}
      error={query.error}
      data={query.data}
      isEmpty={() => false}
      onRetry={() => query.refetch()}
      emptyDescription={t('settings.defaultInitialPassword.statusMissing')}
    >
      {(status) => (
        <FormSection
          title={t('settings.defaultInitialPassword.title')}
          extra={
            <Tag color={status.configured ? 'success' : 'warning'}>
              {status.configured
                ? t('settings.defaultInitialPassword.statusConfigured')
                : t('settings.defaultInitialPassword.statusMissing')}
            </Tag>
          }
        >
          <Form
            form={form}
            layout="vertical"
            className="settings-form"
            onFinish={async (values) => {
              try {
                await save.mutateAsync({ password: values.password });
                form.resetFields();
                message.success(t('settings.defaultInitialPassword.saved'));
              } catch {
                message.error(t('settings.defaultInitialPassword.saveFailed'));
              }
            }}
          >
            <Form.Item
              label={t('settings.defaultInitialPassword.passwordLabel')}
              name="password"
              rules={[
                {
                  validator: async (_, value: string) => {
                    if (!value || [...value].length < 12) {
                      return Promise.reject(
                        new Error(t('settings.defaultInitialPassword.tooShort'))
                      );
                    }
                  }
                }
              ]}
            >
              <Input.Password
                autoComplete="new-password"
                placeholder={t('settings.defaultInitialPassword.passwordPlaceholder')}
              />
            </Form.Item>
            <Form.Item
              label={t('settings.defaultInitialPassword.confirmLabel')}
              name="confirm"
              dependencies={['password']}
              rules={[
                {
                  validator: async (_, value: string) => {
                    if (value !== form.getFieldValue('password')) {
                      return Promise.reject(
                        new Error(t('settings.defaultInitialPassword.mismatch'))
                      );
                    }
                  }
                }
              ]}
            >
              <Input.Password
                autoComplete="new-password"
                placeholder={t('settings.defaultInitialPassword.confirmPlaceholder')}
              />
            </Form.Item>
            <FormActions>
              <SaveButton htmlType="submit" loading={save.isPending}>
                {status.configured
                  ? t('settings.defaultInitialPassword.update')
                  : t('settings.defaultInitialPassword.save')}
              </SaveButton>
            </FormActions>
          </Form>
        </FormSection>
      )}
    </QueryState>
  );
}
