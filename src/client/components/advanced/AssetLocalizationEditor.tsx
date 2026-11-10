import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { localizedAsset, assetLocalization, type AssetLocalization } from '@keeco/contracts';
import { Button, Form, Modal } from '@keeco/components/basic';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AssetLocalizationFields } from './AssetLocalizationFields';

/** Apply to the owning draft; its existing save/publish transaction remains authoritative. */
export function AssetLocalizationEditor({
  value,
  onApply,
  triggerLabel
}: {
  value: import('@keeco/contracts').AssetPresentation & {
    name: import('@keeco/contracts').AssetText;
  };
  onApply: (value: AssetLocalization) => void;
  triggerLabel?: string;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm<AssetLocalization>();
  const { i18n } = useTranslation();
  const en = i18n.language?.startsWith('en');
  return (
    <>
      <Button
        type="text"
        onClick={() => {
          form.resetFields();
          form.setFieldsValue(assetLocalization(value));
          setOpen(true);
        }}
      >
        {triggerLabel ?? (en ? 'Names and descriptions' : interfaceCopy('名称与描述'))}
      </Button>
      <Modal
        open={open}
        overlaySize="standard"
        title={en ? 'Names and descriptions' : interfaceCopy('名称与描述')}
        okText={en ? 'Apply to draft' : interfaceCopy('应用到草稿')}
        onCancel={() => setOpen(false)}
        onOk={async () => {
          let fields: AssetLocalization;
          try {
            await form.validateFields();
            fields = form.getFieldsValue(true);
          } catch {
            return;
          }
          onApply(assetLocalization(fields));
          setOpen(false);
        }}
      >
        <Form form={form} layout="vertical">
          <AssetLocalizationFields placeholderName={localizedAsset(value, i18n.language).name} />
        </Form>
      </Modal>
    </>
  );
}
