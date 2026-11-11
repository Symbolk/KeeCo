import type { ReactNode } from 'react';
import type { AppStoreDetail } from '@keeco/shared/api/appStore';

/** The same product grid is used for all application sources. */
export function AppStoreCatalogSections({
  items,
  renderItem,
  children
}: {
  items: AppStoreDetail[];
  renderItem: (entry: AppStoreDetail) => ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="app-store-product-grid">
      {items.map(renderItem)}
      {children}
    </div>
  );
}
