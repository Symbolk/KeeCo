import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './ProductTags.css';

export const pluginCategoryLabels = {
  'lingji-zone': '灵玑专区',
  builtin: 'KeeCo内置',
  'app-plugin': '应用插件',
  'klein-app': 'Klein应用插件'
} as const;

const labels = {
  ...pluginCategoryLabels,
  official: '官方',
  lingji: '灵玑',
  beta: 'Beta',
  experimental: '实验性'
} as const;

export type ProductTagKind = keyof typeof labels;

const reservedLabels = new Set<string>(
  [...Object.keys(labels), ...Object.values(labels)].map((label) => label.toLowerCase())
);

/** Keep author-supplied keywords distinct from the product's own marks in either locale. */
export function isProductTagLabel(label: string) {
  const normalized = label.trim().toLowerCase();
  return (
    reservedLabels.has(normalized) ||
    Object.values(pluginCategoryLabels).some(
      (source) => interfaceCopy(source, {}, 'en-US').toLowerCase() === normalized
    )
  );
}

export function productTagLabel(kind: ProductTagKind) {
  return interfaceCopy(labels[kind]);
}

export function ProductTags({ tags }: { tags: readonly ProductTagKind[] }) {
  useInterfaceLanguage();
  if (!tags.length) return null;
  return (
    <span className="product-tags">
      {tags.map((kind) => (
        <span key={kind} className="product-tag" data-kind={kind}>
          {productTagLabel(kind)}
        </span>
      ))}
    </span>
  );
}
