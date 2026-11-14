import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import './ProductTags.css';

const labels = {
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
  return reservedLabels.has(label.trim().toLowerCase());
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
