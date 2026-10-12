import { Space, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';

const { Text } = Typography;

export function ModelTags({
  models,
  defaultModelId,
  emptyKey = 'common.disabled'
}: {
  models: string[];
  /** 标记某个模型为"默认"（带 ★ 视觉提示）；通常对应 binding.defaultForAllUsers=true 的首个模型。 */
  defaultModelId?: string;
  emptyKey?: string;
}) {
  const { t } = useTranslation();
  if (models.length === 0) {
    return <Text type="secondary">{t(emptyKey)}</Text>;
  }
  return (
    <Space wrap size={[0, 6]}>
      {models.map((model, index) => {
        const isDefault = model === defaultModelId;
        return (
          <Tag key={`${model}-${index}`} color={isDefault ? 'gold' : 'purple'}>
            {isDefault ? '★ ' : ''}
            {model}
          </Tag>
        );
      })}
    </Space>
  );
}
