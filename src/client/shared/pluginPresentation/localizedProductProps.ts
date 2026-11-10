import type {
  ProductCardProps as BaseCard,
  ProductDetailProps as BaseDetail,
  ProductListProps as BaseList
} from '@linkeedeck/plugin-ui';
import type { PluginDisplayDocument } from './display';

/** KeeCo v2 adds bilingual product metadata; upstream v1 documents remain readable. */
export type ProductCardProps = Omit<BaseCard, 'document'> & { document: PluginDisplayDocument };
export type ProductDetailProps = Omit<BaseDetail, 'document'> & { document: PluginDisplayDocument };
export type ProductListProps = Omit<BaseList, 'documents' | 'onOpen' | 'hrefFor'> & {
  documents: PluginDisplayDocument[];
  onOpen?: (document: PluginDisplayDocument) => void;
  hrefFor?: (document: PluginDisplayDocument) => string | undefined;
};
