import type { ProductTagKind } from '@keeco/components/basic/ProductTags';
import type { PluginDisplayDocument } from './display';

const lingjiShowcase = [
  { key: 'lingji-community', name: '灵玑社区' },
  { key: 'memory', name: 'LinKeeMem' },
  { key: 'appweave', name: '织语' },
  { key: 'klein', name: 'Klein' }
] as const;

export type LingjiEntry = (typeof lingjiShowcase)[number];

export function lingjiEntries<T>(items: T[], hostKey: (item: T) => string | undefined) {
  return lingjiShowcase.flatMap((entry) => {
    const item = items.find((item) => hostKey(item) === entry.key);
    return entry.key === 'lingji-community' && !item ? [] : [{ entry, item }];
  });
}

export function lingjiHostProduct(hostKey: string | undefined) {
  return lingjiShowcase.find((entry) => entry.key === hostKey);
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
  return product.sourceNamespace === 'keeco-data' && product.packageKey === 'keeco-data';
}

export function displayProductTags({ product }: Pick<PluginDisplayDocument, 'product'>) {
  const lingji =
    isLingjiDataPlugin({ product }) ||
    (product.sourceNamespace === 'bundled' && !!lingjiHostProduct(product.packageKey));
  return pluginProductTags(product.distributionSource === 'bundled', lingji);
}
