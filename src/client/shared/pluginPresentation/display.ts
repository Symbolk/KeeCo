import { assetLocalization, type PluginCatalogDisplay } from '@keeco/contracts';
import type { ExecutionPluginCatalogItemView } from '../api/types';

export type PluginDisplayDocument = PluginCatalogDisplay & {
  lifecycle?: ExecutionPluginCatalogItemView['lifecycle'];
};

export type DisplayDelivery = PluginDisplayDocument['product']['delivery'];
export type DisplayProtocol = NonNullable<PluginDisplayDocument['release']>['protocol'];
export type DisplayDistribution = PluginDisplayDocument['product']['distributionSource'];
export type DisplayOrigin = PluginDisplayDocument['product']['publisherOrigin'];
export type DisplayContextKind = PluginDisplayDocument['context']['kind'];

export function executionItemToDisplay(
  item: ExecutionPluginCatalogItemView,
  contextKind: DisplayContextKind = 'selector'
): PluginDisplayDocument {
  if (item.cordisDocument)
    return {
      ...item.cordisDocument,
      context: { ...item.cordisDocument.context, kind: contextKind }
    };
  return {
    schemaVersion: Object.keys(assetLocalization(item)).length
      ? 'keeco.plugin.display/v4'
      : 'tlaic.plugin.display/v1',
    product: {
      ...assetLocalization(item),
      sourceNamespace: 'enterprise',
      packageKey: item.packageKey || item.id,
      name: assetLocalization(item).name ?? item.name,
      summary: assetLocalization(item).summary ?? item.summary,
      ...(item.icon ? { icon: item.icon } : {}),
      publisher: item.providerName,
      publisherOrigin: 'third-party',
      distributionSource: 'enterprise',
      delivery: 'remote',
      sceneTags: [],
      contracts: item.contract ? [item.contract] : []
    },
    release: {
      sourceNamespace: 'enterprise',
      releaseId: item.packageKey || item.id,
      releaseDigest: '',
      version: 'platform.catalog',
      protocol: 'mcp',
      delivery: 'remote',
      compatibility: {},
      permissionSummary: [],
      publishedAt: new Date(0).toISOString(),
      catalogOnly: true
    },
    context: {
      kind: contextKind,
      health: item.availability,
      selected: false,
      configuration: item.configurationRequired ? 'required' : 'optional'
    },
    actions: [
      { code: 'view', executable: true, blockers: [] },
      {
        code: 'manage',
        executable: item.selectable,
        blockers: item.selectable ? [] : [item.statusDetail || 'not-selectable']
      }
    ]
  };
}
