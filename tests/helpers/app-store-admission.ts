import { newEntityId } from '@keeco/ids';
import { publicationBinding, type AppStoreCatalog } from '@keeco/plugin-platform/resources';
import type { AppStoreOwner } from '@keeco/contracts';
import type {
  AppStorePublicationBinding,
  AppStorePublicationEvidence
} from '@keeco/plugin-platform/resources';
/** Deterministic policy evidence only: not scanner, builder or runtime integration. */
export function policyEvidence(binding: AppStorePublicationBinding): AppStorePublicationEvidence {
  const now = Date.now();
  return {
    reference: 'policy-test:receipt',
    subject: binding.owner,
    sourceIdentity: 'policy-test:publisher',
    source: 'developer-tool',
    binding,
    policyVersion: 'policy-test-v1',
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 60000).toISOString(),
    revoked: false,
    containsThirdPartyExecutable: false,
    scan: null
  };
}

export async function publishFixtureVersion(
  catalog: AppStoreCatalog,
  owner: AppStoreOwner,
  itemId: string,
  versionId: string,
  expectedRevision: number,
  verify: (
    binding: AppStorePublicationBinding
  ) => AppStorePublicationEvidence | Promise<AppStorePublicationEvidence> = policyEvidence
) {
  const evidence = await verify(await publicationBinding(catalog, owner, itemId, versionId));
  return catalog.publishAdmitted(
    owner,
    itemId,
    versionId,
    expectedRevision,
    {
      id: newEntityId(),
      acceptedAt: new Date().toISOString(),
      evidence
    },
    true
  );
}
