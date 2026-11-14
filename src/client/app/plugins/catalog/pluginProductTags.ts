import type { ProductTagKind } from '@keeco/components/basic/ProductTags';
import type { PluginDisplayDocument } from './display';

const lingjiShowcase = [
  { key: 'memory-engine', name: 'LinKeeMem' },
  { key: 'appweave', name: '织语' },
  { key: 'klein', name: 'Klein' }
] as const;

export type LingjiEntry = (typeof lingjiShowcase)[number];

export function lingjiEntries<T>(items: T[], hostKey: (item: T) => string | undefined) {
  return lingjiShowcase.map((entry) => ({
    entry,
    item:
      entry.key === 'memory-engine' ? undefined : items.find((item) => hostKey(item) === entry.key)
  }));
}

export function lingjiHostProduct(hostKey: string | undefined) {
  return lingjiShowcase.find((entry) => entry.key !== 'memory-engine' && entry.key === hostKey);
}

export function pluginProductTags(official: boolean, lingji: boolean): ProductTagKind[] {
  const tags: ProductTagKind[] = [];
  if (lingji) tags.push('lingji');
  if (official) tags.push('official');
  return tags;
}

export function isLingjiDataPlugin({ product }: Pick<PluginDisplayDocument, 'product'>) {
  return product.sourceNamespace === 'keeco-data' && product.packageKey === 'keeco-data';
}

export function displayProductTags({ product }: Pick<PluginDisplayDocument, 'product'>) {
  const lingji =
    isLingjiDataPlugin({ product }) ||
    (product.sourceNamespace === 'bundled' && !!lingjiHostProduct(product.packageKey));
  return pluginProductTags(product.distributionSource === 'bundled', lingji);
}
