import type { AppStoreCategory } from '@keeco/contracts';
import { appStoreCategoryForKind } from '@keeco/contracts';
import type { AppStoreDetail } from '@keeco/shared/api/appStore';

/** Product placement comes from the verified version; legacy kind is only a v1 fallback. */
export function appStoreBrowseCategory(detail: AppStoreDetail): AppStoreCategory | 'all' {
  if (!detail.application) return appStoreCategoryForKind(detail.item.kind);
  return {
    builtin: 'builtin-app',
    os: 'os-app',
    external: 'external-app',
    standalone: 'all'
  }[detail.application.position] as AppStoreCategory | 'all';
}

/** Presentation never grants product-managed lifecycle or application permissions. */
export function isProductManagedApplication(detail: AppStoreDetail): boolean {
  return (
    detail.productManaged ??
    (detail.item.kind === 'system-app' && appStoreBrowseCategory(detail) === 'builtin-app')
  );
}
