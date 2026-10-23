import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Form, Input } from '@keeco/components/basic';
import { useTranslation } from 'react-i18next';

/** Shared asset authoring fields. An absent translation remains absent, never machine-filled. */
export function AssetLocalizationFields({ placeholderName }: { placeholderName?: string }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const { i18n } = useTranslation();
  const en = i18n.language?.startsWith('en');
  return (
    <>
      {(['zh', 'en'] as const).map((language) => (
        <Form.Item
          key={`name${language}`}
          name={['name', language]}
          label={
            language === 'zh'
              ? en
                ? 'Name · Simplified Chinese'
                : interfaceCopy('名称 · 简体中文')
              : en
                ? 'Name · English'
                : interfaceCopy('名称 · English')
          }
          dependencies={[['name', language === 'zh' ? 'en' : 'zh']]}
          rules={[
            { max: 200 },
            ({ getFieldValue }) => ({
              validator: async (_, value) => {
                if (
                  !value?.trim() &&
                  !getFieldValue(['name', language === 'zh' ? 'en' : 'zh'])?.trim()
                )
                  throw new Error(
                    en ? 'Enter a name in at least one language.' : '请至少填写一种语言的名称。'
                  );
              }
            })
          ]}
        >
          <Input maxLength={200} placeholder={placeholderName || undefined} />
        </Form.Item>
      ))}
      {(['zh', 'en'] as const).map((language) => (
        <Form.Item
          key={`description${language}`}
          name={['description', language]}
          label={
            language === 'zh'
              ? en
                ? 'Description · Simplified Chinese'
                : interfaceCopy('描述 · 简体中文')
              : en
                ? 'Description · English'
                : interfaceCopy('描述 · English')
          }
          rules={[{ max: 8000 }]}
        >
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={8000} />
        </Form.Item>
      ))}
    </>
  );
}
