import type { ReactNode } from 'react';
import type { PluginDisplayDocument } from './display';

export interface ProductCardProps {
  document: PluginDisplayDocument;
  variant?: 'full' | 'compact';
  ariaLabel?: string;
  href?: string;
  onOpen?: () => void;
}
export interface ProductDetailProps {
  document: PluginDisplayDocument;
  viewport?: 'desktop' | 'narrow';
  backHref?: string;
  backLabel?: string;
  onBack?: () => void;
  onAction?: (code: string) => void;
  children?: ReactNode;
}
export interface ProductListProps {
  documents: PluginDisplayDocument[];
  viewport?: 'desktop' | 'narrow';
  loading?: boolean;
  error?: string | null;
  emptyTitle?: string;
  emptyDetail?: string;
  onRetry?: () => void;
  onOpen?: (document: PluginDisplayDocument) => void;
  hrefFor?: (document: PluginDisplayDocument) => string | undefined;
}
