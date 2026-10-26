import { Form, Input, Select, Typography } from '@keeco/components/basic';
import type { AssetI18n } from '@keeco/contracts';

/** Standard text and its owner's translations are edited independently. */
export function LocalizedTextInput({
  value,
  onChange,
  label,
  field = 'name',
  translationPath = ['i18n'],
  i18n,
  onI18nChange,
  maxLength = 8000,
  multiline = false,
  disabled
}: {
  value?: string;
  onChange?: (value: string) => void;
  label: string;
  field?: string;
  translationPath?: (string | number)[];
  i18n?: AssetI18n | undefined;
  onI18nChange?: (value: AssetI18n) => void;
  maxLength?: number;
  multiline?: boolean;
  disabled?: boolean;
}) {
  const Component = multiline ? Input.TextArea : Input;
  const languages = [
    { label: '简体中文', value: 'zh-CN' },
    { label: 'English', value: 'en' }
  ];
  return (
    <div>
      <Component
        aria-label={`${label} · 标准字段`}
        value={value ?? ''}
        disabled={disabled}
        maxLength={maxLength}
        onChange={(event) => onChange?.(event.target.value)}
      />
      {onI18nChange ? (
        <Select
          aria-label={`${label} · 回退语言`}
          options={languages}
          disabled={disabled}
          value={i18n?.defaultLocale ?? 'zh-CN'}
          onChange={(defaultLocale) =>
            onI18nChange({ ...i18n, defaultLocale, translations: i18n?.translations ?? {} })
          }
        />
      ) : (
        <Form.Item
          name={[...translationPath, 'defaultLocale']}
          label="回退语言"
          initialValue="zh-CN"
        >
          <Select options={languages} disabled={disabled} />
        </Form.Item>
      )}
      {languages.map(({ label: language, value: locale }) => (
        <div key={locale}>
          <Typography.Text type="secondary">{language}</Typography.Text>
          {onI18nChange ? (
            <Component
              aria-label={`${label} · ${language}`}
              disabled={disabled}
              maxLength={maxLength}
              value={i18n?.translations[locale]?.[field] ?? ''}
              onChange={(event) =>
                onI18nChange({
                  defaultLocale: i18n?.defaultLocale ?? 'zh-CN',
                  translations: {
                    ...i18n?.translations,
                    [locale]: { ...i18n?.translations[locale], [field]: event.target.value }
                  }
                })
              }
            />
          ) : (
            <Form.Item name={[...translationPath, 'translations', locale, field]} noStyle>
              <Component
                aria-label={`${label} · ${language}`}
                disabled={disabled}
                maxLength={maxLength}
              />
            </Form.Item>
          )}
        </div>
      ))}
    </div>
  );
}
