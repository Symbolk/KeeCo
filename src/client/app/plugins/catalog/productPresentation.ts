import { localizedAssetField } from '@keeco/contracts';
import { useTranslation } from 'react-i18next';
import { assetDisplayView } from '../../../shared/assetLocalization';
import type { PluginDisplayDocument } from './display';
import { lingjiHostProduct } from './pluginProductTags';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

/** Lists and details consume the same localized product fields without changing its identity. */
export function usePluginProductDisplay(source: PluginDisplayDocument['product']) {
  const { i18n } = useTranslation();
  const product = assetDisplayView(source, i18n.language);
  const showcase =
    source.sourceNamespace === 'bundled' ? lingjiHostProduct(source.packageKey) : undefined;
  return {
    ...product,
    name: showcase ? interfaceCopy(showcase.name, {}, i18n.language) : product.name,
    sceneTags: product.sceneTags.map((tag, index) =>
      localizedAssetField(source, `sceneTags.${index}`, i18n.language, tag)
    )
  };
}
