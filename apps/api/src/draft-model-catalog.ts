import type { ModelPublicationRevisionStore } from '@keeco/model-gateway';

export type DraftModelCatalog = Pick<ModelPublicationRevisionStore, 'read'>;

/** Older drafts name model dependencies locally. Only their immutable pin
 * identifies the original catalog row across provider and display-name changes. */
export async function draftModelCatalogIds(
  pins: DraftModelCatalog | undefined,
  tenantId: string,
  requirements: readonly { kind: string; revisionDigest: string }[]
) {
  if (!pins) return {};
  const digests = new Set(
    requirements.filter((r) => r.kind === 'model').map((r) => r.revisionDigest)
  );
  const rows = await Promise.all(
    [...digests].map(async (digest) => {
      const revision = await pins.read(tenantId, digest);
      return revision ? [[digest, revision.catalogId] as const] : [];
    })
  );
  return rows.some((row) => row.length)
    ? { modelCatalogIdsByRevision: Object.fromEntries(rows.flat()) }
    : {};
}
