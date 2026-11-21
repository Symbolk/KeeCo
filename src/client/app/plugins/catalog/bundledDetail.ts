import { connectionCatalogDetail } from '@keeco/plugins/connections/client/catalogDetail';
import { feishuCatalogDetail } from '@keeco/plugins/feishu/client/catalogDetail';
import { knowledgeSubscriptionCatalogDetail } from '@keeco/plugins/knowledge-subscription/client';
import { communityCatalogDetail } from '@keeco/plugins/lingji-community/client/catalogDetail';
import { memoryCatalogDetail } from '@keeco/plugins/memory/client/catalogDetail';
import { officeCatalogDetail } from '@keeco/plugins/office/client/catalogDetail';
import type {
  CatalogDetailContext,
  CatalogDetailContribution
} from '@keeco/shared/pluginUI/catalogDetail';

// Catalog views can be shown before installation. Only shipped browser modules register here.
const providers = [
  connectionCatalogDetail,
  feishuCatalogDetail,
  knowledgeSubscriptionCatalogDetail,
  communityCatalogDetail,
  memoryCatalogDetail,
  officeCatalogDetail
];
export function bundledCatalogDetail(context: CatalogDetailContext): CatalogDetailContribution {
  for (const provide of providers) {
    const detail = provide(context);
    if (detail) return detail;
  }
  return {};
}
