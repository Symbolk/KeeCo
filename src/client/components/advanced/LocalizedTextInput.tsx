import { Input, Typography } from '@keeco/components/basic';
import type { AssetText, LocalizedText } from '@keeco/contracts';
import { useTranslation } from 'react-i18next';

/** Controlled editor: a language edit preserves the other language and never translates source text. */
export function LocalizedTextInput({
  value,
  onChange,
  label,
  maxLength = 8000,
  multiline = false,
  disabled
}: {
  value?: AssetText;
  onChange?: (value: LocalizedText) => void;
  label: string;
  maxLength?: number;
  multiline?: boolean;
  disabled?: boolean;
}) {
  const { i18n } = useTranslation();
  const text = typeof value === 'object' ? value : value ? { zh: value } : {};
  const Component = multiline ? Input.TextArea : Input;
  return (
    <div>
      {(['zh', 'en'] as const).map((language) => (
        <div key={language}>
          <Typography.Text type="secondary">
            {language === 'zh' ? '简体中文' : 'English'}
          </Typography.Text>
          <Component
            aria-label={`${label} · ${language === 'zh' ? '简体中文' : 'English'}`}
            value={text[language] ?? ''}
            disabled={disabled}
            maxLength={maxLength}
            onChange={(event) => onChange?.({ ...text, [language]: event.target.value })}
          />
        </div>
      ))}
      {typeof value === 'string' && value ? (
        <Typography.Text type="secondary">
          {i18n.language.startsWith('en') ? 'Original: ' : '原文：'}
          {value}
        </Typography.Text>
      ) : null}
    </div>
  );
}
