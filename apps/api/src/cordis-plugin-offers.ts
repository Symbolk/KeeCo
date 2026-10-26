import { assetLocalization } from '@keeco/contracts';
import type { CordisPluginDocument } from './cordis-plugin-catalog.js';
import { digestOf, sha256Hex } from './plugin-market-shared.js';

/** Compatibility view over the same Cordis inventory, not a tool catalog.
 * No runtimeProvider/operation grant is created by displaying a plugin. */
export function cordisPluginOffer(document: CordisPluginDocument) {
  const offerId = `cordis.${sha256Hex(JSON.stringify([document.product.sourceNamespace, document.product.packageKey, ...(document.native ? [document.native.installationId] : [])])).slice(0, 40)}`;
  const display = {
    ...assetLocalization(document.product),
    name:
      assetLocalization(document.product).name ??
      assetLocalization({ name: document.product.name }).name ??
      '',
    summary:
      assetLocalization(document.product).summary ??
      assetLocalization({ summary: document.product.summary }).summary ??
      {},
    providerName: document.product.publisher,
    icon: '',
    abilities: document.product.sceneTags,
    labels: {
      'market.projection': 'cordis-catalog/v1',
      'plugin.key': document.product.packageKey,
      'plugin.release': document.release?.version ?? '',
      'manifest.origin': document.product.publisherOrigin
    }
  };
  const source = document.product.distributionSource === 'bundled' ? 'system' : 'plugin';
  const digest = digestOf({ product: document.product, release: document.release });
  const ref = { offerId, revisionId: `cordis-revision.${digest.slice(7, 47)}`, digest };
  const body = {
    schemaVersion: 'v1',
    ref,
    offerId,
    revisionId: ref.revisionId,
    source,
    contract: 'cordis.service',
    assemblyClass: 'structural',
    display,
    interface: { protocol: 'builtin', allowedOperations: [] },
    contributions: [],
    dependencies: []
  };
  const availability = {
    offer: ref,
    status: document.context.health === 'available' ? 'available' : 'unavailable',
    sourceRevisionId: ref.revisionId,
    sourceRevisionDigest: ref.digest,
    observedAt: new Date().toISOString(),
    reasonCode:
      document.context.health === 'available' ? 'cordis_fiber_active' : 'cordis_plugin_not_loaded',
    observationDigest: digestOf({ ref, context: document.context })
  };
  return {
    item: {
      enterpriseProvided: document.product.distributionSource === 'enterprise',
      display,
      latestKnown: ref,
      source,
      contract: body.contract,
      assemblyClass: body.assemblyClass,
      availability,
      createdAt: document.release?.publishedAt ?? '1970-01-01T00:00:00.000Z'
    },
    detail: {
      enterpriseProvided: document.product.distributionSource === 'enterprise',
      offer: body,
      availability,
      createdAt: document.release?.publishedAt ?? '1970-01-01T00:00:00.000Z'
    }
  };
}
