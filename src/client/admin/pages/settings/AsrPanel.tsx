import { SaveButton } from '@keeco/components/basic/Controls';
import { Alert, App, Form, Input, Select, Switch, Tag, Typography } from '@keeco/components/basic';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  asrProviderFields,
  asrProviderKeys,
  type AsrProviderKey,
  type AsrSettings,
  type UpdateAsrSettingsRequest
} from '@keeco/shared/api';
import { useAsrSettings, useUpdateAsrSettings } from '@keeco/shared/hooks';
import { FormActions, FormSection, QueryState } from '@keeco/components/basic';

const { Text } = Typography;

export function AsrPanel({
  tenantEnabled,
  canManage
}: {
  tenantEnabled: boolean;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const query = useAsrSettings({ enabled: tenantEnabled });
  const update = useUpdateAsrSettings();

  return (
    <QueryState
      isLoading={query.isLoading}
      error={query.error}
      data={query.data}
      isEmpty={() => false}
      onRetry={() => query.refetch()}
      emptyDescription={t('settings.asr.title')}
    >
      {(settings) => (
        <div className="settings-stack">
          {!canManage && <Alert type="warning" showIcon title={t('settings.readOnlyWarning')} />}
          <AsrSettingsForm
            settings={settings}
            canManage={canManage}
            pending={update.isPending}
            onSave={async (body) => {
              try {
                await update.mutateAsync(body);
                message.success(t('settings.asr.saved'));
              } catch {
                message.error(t('settings.asr.saveFailed'));
              }
            }}
          />
        </div>
      )}
    </QueryState>
  );
}

function AsrSettingsForm({
  settings,
  canManage,
  pending,
  onSave
}: {
  settings: AsrSettings;
  canManage: boolean;
  pending: boolean;
  onSave: (body: UpdateAsrSettingsRequest) => Promise<void>;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [provider, setProvider] = useState<AsrSettings['provider']>(settings.provider);
  const [enabled, setEnabled] = useState(settings.enabled);
  const [config, setConfig] = useState<Record<string, string>>({});

  useEffect(() => {
    setProvider(settings.provider);
    setEnabled(settings.enabled);
    setConfig({});
  }, [settings]);

  const fields = provider ? (asrProviderFields[provider] ?? []) : [];
  const savedValue = (name: string) => {
    if (provider !== settings.provider) return '';
    const value = settings.providerConfig?.[name];
    if (typeof value === 'string') return value;
    return value?.configured ? `••••${value.last4 ?? ''}` : '';
  };
  const providerValue = (name: string) => config[name] ?? '';

  const handleSave = () => {
    if (!provider || !asrProviderKeys.includes(provider)) return;
    if (enabled) {
      const missing = fields
        .filter(
          (field) => field.required && !savedValue(field.name) && !providerValue(field.name).trim()
        )
        .map((field) => t(`settings.asr.providers.${provider}.fields.${field.name}`));
      if (missing.length > 0) {
        message.warning(`${t('settings.asr.fieldRequired')}：${missing.join('、')}`);
        return;
      }
    }
    const providerConfig = Object.fromEntries(
      Object.entries(config)
        .map(([key, value]) => [key, value.trim()])
        .filter(([, value]) => Boolean(value))
    );
    void onSave({ enabled, provider, providerConfig });
  };

  return (
    <FormSection
      title={t('settings.asr.title')}
      extra={
        <Switch
          aria-label={t('settings.asr.title')}
          checked={enabled}
          disabled={!canManage}
          checkedChildren={t('settings.common.enabled')}
          unCheckedChildren={t('settings.common.disabled')}
          onChange={setEnabled}
        />
      }
    >
      <Form layout="vertical" disabled={!canManage} className="settings-form">
        <Form.Item label={t('settings.asr.providerLabel')}>
          <Select<AsrProviderKey>
            aria-label={t('settings.asr.providerLabel')}
            value={provider || undefined}
            placeholder={t('settings.asr.providerLabel')}
            style={{ maxWidth: 360 }}
            onChange={(value) => {
              setProvider(value);
              setConfig({});
            }}
            options={asrProviderKeys.map((key) => ({
              value: key,
              label: t(`settings.asr.providers.${key}.name`)
            }))}
          />
        </Form.Item>
        <Text type="secondary" className="settings-hint">
          {t('settings.asr.providerConfigDesc')}
        </Text>
        <div className="settings-field-grid">
          {fields.map((field) => {
            const label = t(`settings.asr.providers.${provider}.fields.${field.name}`);
            const saved = savedValue(field.name);
            return (
              <Form.Item
                key={field.name}
                label={
                  <span>
                    {label}
                    {field.secret ? (
                      <Tag style={{ marginInlineStart: 8 }} color={saved ? 'success' : 'default'}>
                        {saved
                          ? t('settings.asr.secretConfigured')
                          : t('settings.asr.secretMissing')}
                      </Tag>
                    ) : null}
                  </span>
                }
              >
                {field.secret ? (
                  <Input.Password
                    aria-label={label}
                    autoComplete="new-password"
                    value={providerValue(field.name)}
                    placeholder={saved || field.placeholder || label}
                    onChange={(event) =>
                      setConfig((current) => ({
                        ...current,
                        [field.name]: event.target.value
                      }))
                    }
                  />
                ) : (
                  <Input
                    aria-label={label}
                    value={providerValue(field.name) || saved}
                    placeholder={field.placeholder}
                    onChange={(event) =>
                      setConfig((current) => ({
                        ...current,
                        [field.name]: event.target.value
                      }))
                    }
                  />
                )}
              </Form.Item>
            );
          })}
        </div>
        <FormActions>
          <SaveButton loading={pending} disabled={!provider || !canManage} onClick={handleSave}>
            {t('settings.asr.save')}
          </SaveButton>
        </FormActions>
      </Form>
    </FormSection>
  );
}
