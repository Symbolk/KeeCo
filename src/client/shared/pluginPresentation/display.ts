import { assetLocalization, type AssetLocalization } from '@keeco/contracts';
import type { PluginDisplayDocument as ProtocolPluginDisplayDocument } from '@linkeedeck/plugin-contracts';
import type { ExecutionPluginCatalogItemView } from '../api/types';

export type PluginDisplayDocument = Omit<
  ProtocolPluginDisplayDocument,
  'product' | 'schemaVersion'
> & {
  lifecycle?: ExecutionPluginCatalogItemView['lifecycle'];
  schemaVersion:
    | 'tlaic.plugin.display/v1'
    | 'keeco.plugin.display/v2'
    | 'keeco.plugin.display/v3'
    | 'keeco.plugin.display/v4';
  product: Omit<ProtocolPluginDisplayDocument['product'], 'name' | 'summary'> &
    AssetLocalization & {
      name: import('@keeco/contracts').AssetText;
      summary: import('@keeco/contracts').AssetText;
    };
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

export { VISUAL_BASELINE } from '@linkeedeck/plugin-ui';
