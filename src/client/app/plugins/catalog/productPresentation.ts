import { localizedAssetField } from '@keeco/contracts';
import { useTranslation } from 'react-i18next';
import { assetDisplayView } from '../../../shared/assetLocalization';
import type { PluginDisplayDocument } from './display';

/** Lists and details consume the same localized product fields without changing its identity. */
export function usePluginProductDisplay(source: PluginDisplayDocument['product']) {
  const { i18n } = useTranslation();
  const product = assetDisplayView(source, i18n.language);
  return {
    ...product,
    sceneTags: product.sceneTags.map((tag, index) =>
      localizedAssetField(source, `sceneTags.${index}`, i18n.language, tag)
    )
  };
}
