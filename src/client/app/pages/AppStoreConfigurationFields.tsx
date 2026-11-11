import { Form, FormSection, Input, InputNumber, Select, TextArea } from '@keeco/components/basic';
import {
  appStoreSettingsSchema,
  type AppStoreManifest,
  type AppStoreSettings
} from '@keeco/contracts';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { AppStoreCredentialReferenceField } from '@keeco/plugins/builtin/connections/client/AppStoreCredentialReferenceField';
import { appStoreConfigurationLabel } from './appStoreLabels';
export { appStoreConfigurationLabel } from './appStoreLabels';

export type AppStoreConfigurationDraft = Record<string, string | number | boolean | null>;
const copy = (value: string) => interfaceCopy(value);
export function readAppStoreConfiguration(
  fields: NonNullable<AppStoreManifest['configuration']>,
  draft: AppStoreConfigurationDraft
): AppStoreSettings {
  const values: AppStoreSettings = {};
  for (const field of fields) {
    const value = draft[field.key];
    if (value === undefined || value === null || value === '') {
      if (field.required)
        throw new Error(`${appStoreConfigurationLabel(field)}：${copy('必填项。')}`);
      continue;
    }
    if (field.kind === 'secret-reference') {
      const result = appStoreSettingsSchema.safeParse({ [field.key]: { secretRef: value } });
      if (!result.success)
        throw new Error(`${appStoreConfigurationLabel(field)}：${copy('请选择有效的凭据引用。')}`);
      values[field.key] = result.data[field.key]!;
    } else if (field.kind === 'string-list') {
      const list =
        typeof value === 'string'
          ? value
              .split(/\r?\n/)
              .map((entry) => entry.trim())
              .filter(Boolean)
          : [];
      const parsed = appStoreSettingsSchema.safeParse({ [field.key]: list });
      if (!parsed.success || new Set(list).size !== list.length || (field.required && !list.length))
        throw new Error(
          `${appStoreConfigurationLabel(field)}：${copy('请每行填写一个不同的值。')}`
        );
      values[field.key] = parsed.data[field.key]!;
    } else {
      if (typeof value !== field.kind || (typeof value === 'number' && !Number.isFinite(value)))
        throw new Error(`${field.key}：${copy('配置值格式无效。')}`);
      values[field.key] = value;
    }
  }
  return values;
}

export function AppStoreConfigurationFields({
  fields,
  value,
  disabled,
  itemId,
  authorizationProvider,
  queryScope,
  onCredentialBusy,
  onChange
}: {
  fields: NonNullable<AppStoreManifest['configuration']>;
  value: AppStoreConfigurationDraft;
  disabled: boolean;
  itemId: string;
  authorizationProvider?: 'feishu';
  queryScope: string[];
  onCredentialBusy: (field: string, busy: boolean) => void;
  onChange: (value: AppStoreConfigurationDraft) => void;
}) {
  return (
    <Form layout="vertical">
      <FormSection columns={1}>
        {fields.map((field) => {
          const current = value[field.key];
          const change = (next: string | number | boolean | null) =>
            onChange({ ...value, [field.key]: next });
          return (
            <Form.Item
              key={field.key}
              label={
                authorizationProvider === 'feishu' && field.key === 'credential'
                  ? copy('飞书账号')
                  : appStoreConfigurationLabel(field)
              }
              required={field.required}
            >
              {field.kind === 'secret-reference' ? (
                <AppStoreCredentialReferenceField
                  allowRevoke={false}
                  authorizationProvider={authorizationProvider}
                  itemId={itemId}
                  configurationKey={field.key}
                  label={appStoreConfigurationLabel(field)}
                  queryScope={queryScope}
                  value={typeof current === 'string' ? current : null}
                  required={field.required}
                  disabled={disabled}
                  onChange={change}
                  onBusyChange={(busy) => onCredentialBusy(field.key, busy)}
                />
              ) : field.kind === 'string-list' ? (
                <TextArea
                  aria-label={appStoreConfigurationLabel(field)}
                  disabled={disabled}
                  value={typeof current === 'string' ? current : ''}
                  placeholder={copy('每行一个，留空则不选择')}
                  onChange={(event) => change(event.target.value)}
                />
              ) : field.kind === 'boolean' ? (
                <Select
                  aria-label={field.key}
                  value={typeof current === 'boolean' ? String(current) : undefined}
                  disabled={disabled}
                  placeholder={copy('请选择')}
                  allowClear={!field.required}
                  onChange={(next?: string) => change(next === undefined ? null : next === 'true')}
                  options={[
                    { value: 'true', label: copy('开启') },
                    { value: 'false', label: copy('关闭') }
                  ]}
                />
              ) : field.kind === 'number' ? (
                <InputNumber
                  aria-label={field.key}
                  disabled={disabled}
                  value={typeof current === 'number' ? current : null}
                  onChange={change}
                />
              ) : (
                <Input
                  aria-label={field.key}
                  disabled={disabled}
                  value={typeof current === 'string' ? current : ''}
                  maxLength={8000}
                  autoComplete="off"
                  onChange={(event) => change(event.target.value)}
                />
              )}
            </Form.Item>
          );
        })}
      </FormSection>
    </Form>
  );
}
