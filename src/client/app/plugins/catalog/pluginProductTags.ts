import { bundledCatalogDisplay } from '@keeco/plugins/catalog/client';
import { dataProductIdentity } from '@keeco/plugins/data/client/productIdentity';
import type { ProductTagKind } from '@keeco/components/basic/ProductTags';
import type { PluginDisplayDocument } from './display';

export function lingjiHostProduct(hostKey: string | undefined) {
  const name = bundledCatalogDisplay(hostKey)?.featuredName;
  return name ? { name } : undefined;
}

export function pluginProductTags(official: boolean, lingji: boolean): ProductTagKind[] {
  const tags: ProductTagKind[] = [];
  if (lingji) tags.push('lingji');
  if (official) tags.push('official');
  return tags;
}

export function isLingjiDataPlugin({
  product
}: {
  product: Pick<PluginDisplayDocument['product'], 'sourceNamespace' | 'packageKey'>;
}) {
  return dataProductIdentity(product);
}

export function displayProductTags({ product }: Pick<PluginDisplayDocument, 'product'>) {
  const lingji =
    isLingjiDataPlugin({ product }) ||
    (product.sourceNamespace === 'bundled' && !!lingjiHostProduct(product.packageKey));
  return pluginProductTags(product.distributionSource === 'bundled', lingji);
}
