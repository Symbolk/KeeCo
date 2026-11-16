import type { AppStoreCategory } from '@keeco/contracts';
import { appStoreCategoryForKind } from '@keeco/contracts';
import type { PluginResourceDetail } from '@keeco/shared/api/pluginResources';

/** Product placement comes from the verified version; legacy kind is only a v1 fallback. */
export function appStoreBrowseCategory(detail: PluginResourceDetail): AppStoreCategory | 'all' {
  if (!detail.application) return appStoreCategoryForKind(detail.item.kind);
  return {
    builtin: 'builtin-app',
    os: 'os-app',
    external: 'external-app',
    standalone: 'all'
  }[detail.application.position] as AppStoreCategory | 'all';
}

/** Presentation never grants product-managed lifecycle or application permissions. */
export function isProductManagedApplication(detail: PluginResourceDetail): boolean {
  return (
    detail.productManaged ??
    (detail.item.kind === 'system-app' && appStoreBrowseCategory(detail) === 'builtin-app')
  );
}
