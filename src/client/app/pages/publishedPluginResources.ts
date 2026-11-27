import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import type { AppStoreInstallation } from '@keeco/contracts';
import { pluginResourcesApi, type PluginResourceDetail } from '@keeco/shared/api/pluginResources';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import type { PluginPackage } from './pluginLibraryPresentation';

export type PublishedPluginKind = 'agent' | 'skill';

async function publishedResources(kind: PublishedPluginKind, signal: AbortSignal) {
  const items = new Map<string, PluginResourceDetail>();
  let after: string | undefined;
  for (;;) {
    const page = await pluginResourcesApi.browse('', undefined, signal, { kind, after });
    for (const detail of page) {
      if (detail.item.kind === kind) items.set(detail.item.id, detail);
    }
    if (page.length < 100) break;
    const tail = page.at(-1)!.item.id;
    if (after && tail <= after) throw Error(copy('插件资源目录分页失败。'));
    after = tail;
  }
  return items;
}

export async function loadPublishedPluginResources(
  kinds: PublishedPluginKind[],
  signal: AbortSignal,
  includeInstallations = true
) {
  const groups = await Promise.all(
    kinds.map(async (kind) => {
      const [items, all] = await Promise.all([
        publishedResources(kind, signal),
        includeInstallations ? pluginResourcesApi.installations(signal, kind) : []
      ]);
      const listedIds = [...items.keys()];
      const installations = all.filter((row) => row.realizationState !== 'uninstalled');
      // A withdrawn publication still has an owner-scoped installation with its pinned version.
      const missing = [
        ...new Map(
          installations.filter((row) => !items.has(row.itemId)).map((row) => [row.itemId, row])
        ).values()
      ];
      await Promise.all(
        missing.map(async (row) => {
          const detail = await pluginResourcesApi.installation(row.id, signal);
          const resource = detail.resource;
          if (resource?.item.kind === kind && resource.item.id === row.itemId)
            items.set(row.itemId, { ...resource, installAvailable: false });
        })
      );
      return { items: [...items.values()], installations, listedIds };
    })
  );
  const installations = groups.flatMap((group) => group.installations);
  const packages = groups
    .flatMap((group) => group.items)
    .map((resource): PluginPackage => ({
      // This key is only used in client navigation. All reads, plans and grants use server UUIDs.
      packageKey: 'resource:' + resource.item.id,
      packageId: resource.item.id,
      name: resource.item.name,
      summary: resource.item.summary,
      publisher: resource.item.publisherName,
      originalVersion: resource.version.label,
      digest: resource.version.artifactDigest,
      // The catalog lists what the host classified; an unclassified entry stays the user's.
      origin: resource.origin ?? 'user',
      resource,
      components: [
        {
          id: resource.item.id,
          kind: resource.item.kind === 'skill' ? 'agent-skill' : 'agent',
          name: resource.item.name
        }
      ]
    }));
  return {
    packages,
    installations,
    listedIds: new Set(groups.flatMap((group) => group.listedIds))
  };
}

export function publishedResourceEnabled(row: AppStoreInstallation) {
  return row.desiredState === 'enabled';
}

export function canTogglePublishedResource(row: AppStoreInstallation) {
  return (
    ['ready', 'disabled', 'failed'].includes(row.realizationState) &&
    (row.desiredState === 'enabled' || row.desiredState === 'disabled')
  );
}

export async function setPublishedResourceEnabled(row: AppStoreInstallation, enabled: boolean) {
  await pluginResourcesApi.control(row.id, {
    action: enabled ? 'enable' : 'disable',
    expectedRevision: row.controlRevision,
    idempotencyKey: createClientIdempotencyKey('plugin-resource-control')
  });
}

export function resourceStatus(row: AppStoreInstallation) {
  if (row.realizationState === 'ready')
    return row.admissionOpen && row.desiredState === 'enabled' ? 'active' : 'unavailable';
  if (row.realizationState === 'pending') return 'installing';
  if (row.realizationState === 'uninstalling') return 'releasing';
  return row.realizationState;
}
