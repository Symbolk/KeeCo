import { Form, Input, Select } from '@keeco/components/basic';
import { useTranslation } from 'react-i18next';

/** Standard fields remain usable without translations; one i18n object owns all localized text. */
export function AssetLocalizationFields({ placeholderName }: { placeholderName?: string }) {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  return (
    <>
      <Form.Item
        name="name"
        label={en ? 'Name' : '名称'}
        rules={[{ required: true, whitespace: true }, { max: 200 }]}
      >
        <Input maxLength={200} placeholder={placeholderName} />
      </Form.Item>
      <Form.Item name="description" label={en ? 'Description' : '描述'}>
        <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={8000} />
      </Form.Item>
      <Form.Item
        name={['i18n', 'defaultLocale']}
        initialValue="zh-CN"
        label={en ? 'Fallback language' : '回退语言'}
      >
        <Select
          options={[
            { value: 'zh-CN', label: '简体中文' },
            { value: 'en', label: 'English' }
          ]}
        />
      </Form.Item>
      {(['zh-CN', 'en'] as const).flatMap((locale) =>
        (['name', 'description'] as const).map((field) => (
          <Form.Item
            key={`${locale}-${field}`}
            name={['i18n', 'translations', locale, field]}
            label={`${field === 'name' ? (en ? 'Display name' : '显示名称') : en ? 'Description' : '描述'} · ${locale === 'en' ? 'English' : '简体中文'}`}
          >
            {field === 'name' ? (
              <Input maxLength={200} />
            ) : (
              <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={8000} />
            )}
          </Form.Item>
        ))
      )}
    </>
  );
}
