import { Typography } from '@keeco/components/basic';
import { useTranslation } from 'react-i18next';

/**
 * Copyable platform model id used as the `model` field in the
 * OpenAI-compatible gateway and coding tools.
 */
export function ModelApiName({ modelId, className }: { modelId: string; className?: string }) {
  const { t } = useTranslation();
  return (
    <Typography.Text
      className={`model-api-name${className ? ` ${className}` : ''}`}
      copyable={{
        text: modelId,
        tooltips: [t('pages.modelApiName.copyTooltip'), t('pages.modelApiName.copiedTooltip')]
      }}
    >
      <span className="model-api-name-label">{t('pages.modelApiName.callNameLabel')}</span>
      <code>{modelId}</code>
    </Typography.Text>
  );
}
