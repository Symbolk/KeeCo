import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { assetLocalization, type AssetLocalization } from '@keeco/contracts';
import type { PluginDisplayDocument as ProtocolPluginDisplayDocument } from '@linkeedeck/plugin-contracts';
import type { ExecutionPluginCatalogItemView } from '../api/types';
import type {
  InstalledPluginPackage,
  PluginCatalogItem,
  PluginOfferDetail,
  PluginOfferSource,
  PluginRemoteDeployment
} from '../api/pluginMarket';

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

export function catalogItemToDisplay(
  item: PluginCatalogItem,
  contextKind: DisplayContextKind = 'enterprise'
): PluginDisplayDocument {
  const labels = item.display.labels ?? {};
  const delivery = deliveryFromSource(item.source);
  const origin =
    labels['manifest.origin'] === 'third-party' ? 'third-party' : originFromSource(item.source);
  const packageKey = labels['plugin.key'] || item.latestKnown.offerId;
  const labeledDigest = labels['plugin.release_digest'];
  const hasRelease = isDigest(labeledDigest);
  const releaseDigest = hasRelease ? labeledDigest : item.latestKnown.digest;
  return {
    schemaVersion: Object.keys(assetLocalization(item.display)).length
      ? 'keeco.plugin.display/v4'
      : 'tlaic.plugin.display/v1',
    product: {
      sourceNamespace: namespaceFromSource(item.source),
      packageKey,
      ...assetLocalization(item.display),
      name: assetLocalization(item.display).name ?? item.display.name,
      summary: assetLocalization(item.display).summary ?? item.display.summary,
      ...(item.display.icon ? { icon: item.display.icon } : {}),
      publisher: item.display.providerName || 'KeeCo',
      publisherOrigin: origin,
      distributionSource:
        item.enterpriseProvided === true
          ? 'enterprise'
          : item.enterpriseProvided === false && item.source !== 'system'
            ? 'community'
            : distributionFromSource(item.source, origin),
      delivery,
      sceneTags: item.display.abilities ?? [],
      contracts: [item.contract]
    },
    release: {
      sourceNamespace: namespaceFromSource(item.source),
      releaseId: labels['plugin.release'] || item.latestKnown.revisionId,
      releaseDigest,
      version: displayVersion(labels['plugin.release'], item.latestKnown.revisionId),
      protocol: protocolFromSource(item.source),
      delivery,
      compatibility: {},
      permissionSummary: [],
      publishedAt: item.createdAt,
      catalogOnly: !hasRelease
    },
    context: {
      kind: contextKind,
      installation: 'installed',
      ...(item.availability ? { health: item.availability.status } : {})
    },
    actions: [
      { code: 'view', executable: true, blockers: [] },
      {
        code: 'manage',
        executable: item.availability?.status === 'available',
        blockers: item.availability?.status === 'available' ? [] : ['not-implemented']
      }
    ]
  };
}

export function offerDetailToDisplay(
  detail: PluginOfferDetail,
  contextKind: DisplayContextKind = 'enterprise'
): PluginDisplayDocument {
  const document = catalogItemToDisplay(
    {
      display: detail.offer.display,
      ...(detail.enterpriseProvided !== undefined
        ? { enterpriseProvided: detail.enterpriseProvided }
        : {}),
      latestKnown: detail.offer.ref,
      source: detail.offer.source,
      contract: detail.offer.contract,
      assemblyClass: detail.offer.assemblyClass,
      ...(detail.availability ? { availability: detail.availability } : {}),
      createdAt: detail.createdAt
    },
    contextKind
  );
  if (document.release) {
    document.release.protocol = detail.offer.interface.protocol;
    document.release.permissionSummary = detail.offer.interface.allowedOperations.slice(0, 8);
  }
  return document;
}

export function installedPackageToDisplay(
  plugin: InstalledPluginPackage,
  contextKind: DisplayContextKind = 'enterprise'
): PluginDisplayDocument {
  if (
    (plugin.managedBy === 'composition' || plugin.managedBy === 'cordis-native') &&
    plugin.cordisDocument
  )
    return {
      ...plugin.cordisDocument,
      context: { ...plugin.cordisDocument.context, kind: contextKind }
    };
  const digest = plugin.manifestDigest;
  return {
    schemaVersion: Object.keys(assetLocalization(plugin)).length
      ? 'keeco.plugin.display/v4'
      : 'tlaic.plugin.display/v1',
    product: {
      ...assetLocalization(plugin),
      sourceNamespace: 'enterprise',
      packageKey: plugin.pluginKey,
      name: assetLocalization(plugin).name ?? plugin.name ?? plugin.displayName,
      summary: assetLocalization(plugin).summary ?? (plugin.description || plugin.name),
      publisher: plugin.developer.name || 'KeeCo',
      publisherOrigin: 'first-party',
      distributionSource: 'enterprise',
      delivery: 'remote',
      sceneTags: [],
      contracts: plugin.activation.plugins.map((item) => item.contract)
    },
    release: {
      sourceNamespace: 'enterprise',
      releaseId: plugin.pluginVersion || plugin.installationHandle,
      releaseDigest: digest,
      version: plugin.pluginVersion || 'platform.catalog',
      protocol: 'mcp',
      delivery: 'remote',
      compatibility: {},
      permissionSummary: [],
      publishedAt: plugin.createdAt,
      catalogOnly: !isDigest(digest)
    },
    context: {
      kind: contextKind,
      installation: plugin.installationState,
      health: plugin.activation.status === 'active' ? 'available' : plugin.activation.status
    },
    actions: [
      { code: 'manage', executable: true, blockers: [] },
      {
        code: 'enable',
        executable:
          plugin.activation.status !== 'active' &&
          plugin.activation.status !== 'unavailable' &&
          plugin.activation.recordedState !== 'active',
        blockers:
          plugin.activation.status === 'active' ||
          plugin.activation.status === 'unavailable' ||
          plugin.activation.recordedState === 'active'
            ? [
                plugin.activation.status === 'unavailable'
                  ? 'plugin-dependency-unavailable'
                  : 'already-active'
              ]
            : []
      }
    ]
  };
}

export function remoteDeploymentToDisplay(
  item: PluginRemoteDeployment,
  contextKind: DisplayContextKind = 'enterprise'
): PluginDisplayDocument {
  return {
    schemaVersion: 'tlaic.plugin.display/v1',
    product: {
      sourceNamespace: 'enterprise',
      packageKey: item.bindingHandle,
      name: item.endpointHost || item.bindingHandle,
      summary: interfaceCopy('远程 {{v0}} 绑定', { v0: item.protocol.toUpperCase() }),
      publisher: 'Enterprise',
      publisherOrigin: 'third-party',
      distributionSource: 'enterprise',
      delivery: 'remote',
      sceneTags: [],
      contracts: []
    },
    release: {
      sourceNamespace: 'enterprise',
      releaseId: item.operationHandle,
      releaseDigest: item.releaseDigest,
      version: item.releaseDigest.slice(-12),
      protocol: item.protocol,
      delivery: 'remote',
      compatibility: {},
      permissionSummary: [],
      publishedAt: item.updatedAt || new Date(0).toISOString(),
      catalogOnly: false
    },
    context: {
      kind: contextKind,
      installation: item.observedState,
      health: item.health
    },
    actions: [
      { code: 'manage', executable: item.observedState !== 'drained', blockers: [] },
      {
        code: 'update',
        executable: Boolean(item.previousReleaseDigest),
        blockers: item.previousReleaseDigest ? [] : ['no-previous-release']
      }
    ]
  };
}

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

function deliveryFromSource(source: PluginOfferSource): DisplayDelivery {
  switch (source) {
    case 'system':
      return 'builtin-static';
    case 'managed':
      return 'container-managed';
    case 'remote':
      return 'remote';
    default:
      return 'remote';
  }
}

function distributionFromSource(
  source: PluginOfferSource,
  origin: DisplayOrigin
): DisplayDistribution {
  if (source === 'system') return 'bundled';
  return origin === 'third-party' ? 'community' : 'enterprise';
}

function originFromSource(source: PluginOfferSource): DisplayOrigin {
  return source === 'system' ? 'first-party' : 'third-party';
}

function namespaceFromSource(source: PluginOfferSource): string {
  return source === 'system' ? 'platform' : source === 'plugin' ? 'enterprise' : source;
}

function protocolFromSource(source: PluginOfferSource): DisplayProtocol {
  if (source === 'system') return 'builtin';
  if (source === 'remote') return 'http';
  return 'mcp';
}

function displayVersion(release: string | undefined, revisionId: string): string {
  if (release && /^\d+\.\d+\.\d+/.test(release)) return release;
  const token = revisionId.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 48);
  return token ? `platform.${token}` : 'platform.catalog';
}

function isDigest(value: string | undefined): value is string {
  return (
    typeof value === 'string' &&
    /^sha256:[0-9a-f]{64}$/.test(value) &&
    value !== `sha256:${'0'.repeat(64)}`
  );
}

export { VISUAL_BASELINE } from '@linkeedeck/plugin-ui';
