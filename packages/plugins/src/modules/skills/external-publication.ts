import type { AppStoreOwner } from '@keeco/contracts';
import {
  AppStoreError,
  sameOwner,
  type AppStoreCatalog,
  type ExternalPublicationService
} from '@keeco/plugin-platform/resources';
import {
  readSkillExternalSource,
  externalSkillManifest,
  skillPublicationDigest,
  type SkillExternalPackageAccess
} from '@keeco/skills';

/** Trusted root bridge to the original encrypted publication container. No copied plaintext artifacts. */
export function externalSkillPackageAccess(
  catalog: AppStoreCatalog,
  publications: ExternalPublicationService['source'],
  current: () => Promise<{
    owner: AppStoreOwner;
    scope: { tenantId: string; userId: string };
  } | null>
): SkillExternalPackageAccess {
  return {
    async authorize(principal) {
      const actor = await current();
      return (
        !!actor &&
        (principal.kind === 'account' || principal.kind === 'local-owner') &&
        principal.kind === actor.owner.kind &&
        (principal.kind === 'account' ? principal.accountId : principal.ownerId) ===
          actor.owner.id &&
        principal.scope.tenantId === actor.scope.tenantId &&
        principal.scope.userId === actor.scope.userId
      );
    },
    async read(tenantId, original, signal) {
      signal?.throwIfAborted();
      const source = readSkillExternalSource(original)!;
      const actor = await current();
      if (!actor || actor.scope.tenantId !== tenantId)
        throw new AppStoreError('app_store_forbidden');
      const owner = await catalog.getSourceOwner(source.itemId);
      if (!owner || !sameOwner(owner, source.owner))
        throw new AppStoreError('app_store_admission_denied');
      const read = await publications.readInstalledPackage(
        source.owner,
        source.itemId,
        source.versionId,
        signal
      );
      try {
        signal?.throwIfAborted();
        if (
          read.intakeId !== source.intakeId ||
          read.entryPath !== source.entryPath ||
          read.inventoryDigest !== source.inventoryDigest ||
          read.sourceEvidenceDigest !== source.sourceEvidenceDigest ||
          read.artifactDigest !== source.artifactDigest
        )
          throw new AppStoreError('app_store_source_drift');
        const latest = await current();
        if (
          !latest ||
          !sameOwner(actor.owner, latest.owner) ||
          latest.scope.tenantId !== tenantId ||
          latest.scope.userId !== actor.scope.userId
        )
          throw new AppStoreError('app_store_forbidden');
        signal?.throwIfAborted();
        return read.files;
      } catch (error) {
        for (const file of read.files) file.content.fill(0);
        throw error;
      }
    }
  };
}

/** Resolves existing external publication facts into the original Skills consumer. */
export class ExternalSkillPublicationSource {
  constructor(
    private readonly catalog: AppStoreCatalog,
    private readonly publications: ExternalPublicationService['source'],
    private readonly service: import('@keeco/skills').SkillService,
    private readonly principal: () => Promise<import('@keeco/contracts').Principal | null>
  ) {}
  private async inspect(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    service: import('@keeco/skills').SkillService,
    installed = false
  ) {
    const principal = await this.principal();
    if (
      service !== this.service ||
      !principal ||
      (principal.kind !== 'local-owner' && principal.kind !== 'account') ||
      principal.kind !== owner.kind ||
      (principal.kind === 'local-owner' ? principal.ownerId : principal.accountId) !== owner.id
    )
      throw new AppStoreError('app_store_forbidden');
    const sourceOwner = await this.catalog.getSourceOwner(itemId);
    const item = !installed && sourceOwner && (await this.catalog.getItem(owner, itemId));
    if (
      !sourceOwner ||
      (!installed && (!item || item.kind !== 'skill')) ||
      (!installed && !(await this.catalog.isVersionPublished(owner, itemId, versionId)))
    )
      throw new AppStoreError('app_store_unpublished');
    const input = installed
      ? await this.publications.readInstalledPackage(sourceOwner, itemId, versionId)
      : await this.publications.readPublishedPackage(sourceOwner, itemId, versionId);
    try {
      const source = readSkillExternalSource({
        schemaVersion: 1,
        owner: sourceOwner,
        itemId,
        versionId,
        intakeId: input.intakeId,
        entryPath: input.entryPath,
        inventoryDigest: input.inventoryDigest,
        sourceEvidenceDigest: input.sourceEvidenceDigest,
        artifactDigest: input.artifactDigest
      })!;
      externalSkillManifest(source, input.files);
      return { source, principal };
    } finally {
      for (const file of input.files) file.content.fill(0);
    }
  }
  async inspectPublished(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    service: import('@keeco/skills').SkillService
  ) {
    await this.inspect(owner, itemId, versionId, service);
  }
  async preparePublished(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    service: import('@keeco/skills').SkillService
  ) {
    const { source, principal } = await this.inspect(owner, itemId, versionId, service);
    await service.importExternalRevision(principal, source);
    return this.resolvePublished(owner, itemId, versionId, service);
  }
  async resolveInstalled(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    service: import('@keeco/skills').SkillService
  ) {
    return this.resolvePublished(owner, itemId, versionId, service, true);
  }
  async resolvePublished(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    service: import('@keeco/skills').SkillService,
    installed = false
  ) {
    const { source, principal } = await this.inspect(owner, itemId, versionId, service, installed);
    const tenantId = principal.scope.tenantId;
    const skill = await service.readOnly().getSkill(tenantId, { key: `external.${itemId}` });
    if (skill.status !== 'active') throw new AppStoreError('app_store_admission_denied');
    const revision = (await service.readOnly().listRevisions(tenantId, skill.id)).find(
      (row) => row.externalSource?.versionId === versionId
    );
    if (
      !revision ||
      revision.revoked ||
      JSON.stringify(readSkillExternalSource(revision.externalSource)) !== JSON.stringify(source)
    )
      throw new AppStoreError('app_store_source_drift');
    const document = await service.readOnly().readInstruction(tenantId, revision.id);
    const pin = {
      tenantId,
      skillId: skill.id,
      revisionId: revision.id,
      sourceDigest: revision.sourceDigest,
      manifestDigest: document.manifestDigest,
      entryContentDigest: document.entry.contentDigest
    };
    return {
      tenantId,
      skillId: skill.id,
      revisionId: revision.id,
      revisionSourceDigest: revision.sourceDigest,
      manifestDigest: document.manifestDigest,
      entryContentDigest: document.entry.contentDigest,
      publicationDigest: skillPublicationDigest(pin),
      artifactDigest: source.artifactDigest
    };
  }
}
