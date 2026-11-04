import { testHost, testScope, testReceipt } from './app-store-preparation.js';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { Principal } from '@keeco/contracts';
import {
  SkillService,
  SkillPublicationService,
  sha256Digest,
  type SkillStore,
  type SkillPublicationStore
} from '@keeco/skills';
import {
  AppStoreManagementService,
  type AppStoreCatalog,
  type AppStoreInstallations
} from '@keeco/app-store';
import { SkillAppStoreSource } from '../../packages/plugins/dist/composition/app-store-skill.js';
export function skillStoreSourceContract(
  open: () => Promise<{
    store: SkillStore;
    pins: SkillPublicationStore;
    catalog: AppStoreCatalog;
    installations: AppStoreInstallations;
    failRevision(enabled: boolean): Promise<void>;
    tamper(tenantId: string, revisionId: string, author?: string): Promise<void>;
    seedTenant?(tenantId: string): Promise<void>;
    failPublication(enabled: boolean): Promise<void>;
    close(): Promise<void>;
  }>
) {
  async function setup() {
    const world = await open();
    const owner = { kind: 'account' as const, id: newEntityId() },
      scope = { tenantId: newEntityId(), userId: newEntityId() };
    await world.seedTenant?.(scope.tenantId);
    const principal: Principal = {
      kind: 'account',
      accountId: owner.id,
      scope,
      proof: { kind: 'session', sessionId: newEntityId() }
    };
    const skills = new SkillService(world.store),
      pins = new SkillPublicationService(skills, world.pins);
    const source = new SkillAppStoreSource(world.catalog, skills, pins, {
      authorize: async (p) => p.kind === 'account' && p.accountId === owner.id,
      owner: async (creation) => creation.creator
    });
    const create = (name = 'Review') =>
      skills.createNativeFromInstruction(principal, {
        tenantId: scope.tenantId,
        actor: scope.userId,
        name,
        instruction: 'Review supplied text.'
      });
    const publish = (revisionId: string, key: string, visibility: 'owner' | 'public' = 'owner') =>
      source.publish({
        principal,
        owner,
        tenantId: scope.tenantId,
        revisionId,
        idempotencyKey: key,
        visibility
      });
    const management = new AppStoreManagementService(world.catalog, world.installations, {
      source,
      publication: source
    });
    return { ...world, owner, scope, principal, skills, pins, source, create, publish, management };
  }
  it('publishes composed native skills with the same item and recovers the original publication intent', async () => {
    const w = await setup();
    try {
      const primary = await w.create(),
        child = await w.create('Included');
      const original = await w.publish(primary.latestRevisionId!, 'original');
      const included = await w.publish(child.latestRevisionId!, 'included');
      const input = {
        principal: w.principal,
        owner: w.owner,
        tenantId: w.scope.tenantId,
        revisionId: primary.latestRevisionId!,
        idempotencyKey: 'composed',
        visibility: 'owner' as const,
        composition: {
          contains: [{ key: 'included', itemId: included.item.id, versionId: included.version.id }]
        }
      };
      await w.failPublication(true);
      await expect(w.source.publish(input)).rejects.toThrow();
      expect((await w.catalog.getItem(w.owner, original.item.id))?.head.versionId).toBe(
        original.version.id
      );
      await w.failPublication(false);
      const result = await w.source.publish(input);
      expect(result.item.id).toBe(original.item.id);
      expect(result.version.manifest.schemaVersion).toBe(2);
      expect(await w.source.publish(input)).toEqual(result);
      expect(await w.catalog.getVersion(w.owner, original.item.id, original.version.id)).toEqual(
        original.version
      );
    } finally {
      await w.failPublication(false);
      await w.close();
    }
  });
  it('refuses unverified, revoked or colliding composition references without advancing the publication head', async () => {
    const w = await setup();
    try {
      const primary = await w.create(),
        child = await w.create('Included');
      const original = await w.publish(primary.latestRevisionId!, 'original');
      const included = await w.publish(child.latestRevisionId!, 'included');
      const raw = await w.catalog.createItem(w.owner, {
        kind: 'skill',
        name: 'Unverified',
        summary: '',
        publisherName: 'No proof',
        visibility: 'owner'
      });
      const rawVersion = await w.catalog.appendVersion(w.owner, raw.id, {
        label: '1',
        artifactDigest: `sha256:${'a'.repeat(64)}`,
        manifest: { schemaVersion: 1, hosts: ['desktop'], capabilities: [], permissions: [] }
      });
      await w.catalog.publish(w.owner, raw.id, rawVersion.id, 0);
      for (const ref of [
        { key: 'primary', itemId: included.item.id, versionId: included.version.id },
        { key: 'unverified', itemId: raw.id, versionId: rawVersion.id },
        { key: 'unknown', itemId: newEntityId(), versionId: newEntityId() }
      ]) {
        await expect(
          w.source.publish({
            principal: w.principal,
            owner: w.owner,
            tenantId: w.scope.tenantId,
            revisionId: primary.latestRevisionId!,
            idempotencyKey: ref.key,
            visibility: 'owner',
            composition: { contains: [ref] }
          })
        ).rejects.toThrow();
        expect((await w.catalog.getItem(w.owner, original.item.id))?.head.versionId).toBe(
          original.version.id
        );
      }
      await w.catalog.revokeVersion(w.owner, included.item.id, included.version.id, 1);
      await expect(
        w.source.publish({
          principal: w.principal,
          owner: w.owner,
          tenantId: w.scope.tenantId,
          revisionId: primary.latestRevisionId!,
          idempotencyKey: 'revoked',
          visibility: 'owner',
          composition: {
            contains: [
              { key: 'included', itemId: included.item.id, versionId: included.version.id }
            ]
          }
        })
      ).rejects.toThrow();
      expect((await w.catalog.getItem(w.owner, original.item.id))?.head.versionId).toBe(
        original.version.id
      );
    } finally {
      await w.failPublication(false);
      await w.close();
    }
  });
  it('rejects ambiguous inline entry declarations instead of silently losing the second edit', async () => {
    const w = await setup();
    try {
      const skill = await w.create();
      const original = await w.skills.getRevision(w.scope.tenantId, skill.latestRevisionId!);
      for (const entry of ['', '  \t'])
        for (const instructionTemplate of ['First edit.', 'Second edit.']) {
          await expect(
            w.skills.publishNativeRevision(w.principal, {
              tenantId: w.scope.tenantId,
              skillId: skill.id,
              actor: w.scope.userId,
              manifest: { ...(original.manifest as object), entry, instructionTemplate } as never
            })
          ).rejects.toMatchObject({ code: 'invalid_manifest' });
          expect(
            (await w.skills.getSkill(w.scope.tenantId, { id: skill.id })).latestRevisionId
          ).toBe(original.id);
        }
      expect((await w.skills.getRevision(w.scope.tenantId, original.id)).manifest).toEqual(
        original.manifest
      );
    } finally {
      await w.failPublication(false);
      await w.close();
    }
  });
  it('records original principal and every exact native revision, preserves ordinary authoring and immutable pin', async () => {
    const w = await setup();
    try {
      const skill = await w.create();
      expect((await w.create()).id).toBe(skill.id);
      expect(skill.creation?.creator).toEqual(w.owner);
      expect(skill.creation?.scope).toEqual(w.scope);
      expect(await w.catalog.listItems(w.owner, 'skill')).toEqual([]);
      const first = await w.skills.getRevision(w.scope.tenantId, skill.latestRevisionId!);
      expect(first.nativeBuild?.predecessorRevisionId).toBeNull();
      const edited = await w.skills.publishNativeRevision(w.principal, {
        tenantId: w.scope.tenantId,
        skillId: skill.id,
        actor: w.scope.userId,
        manifest: {
          ...(first.manifest as object),
          instructionTemplate: 'Review thoroughly.'
        } as never
      });
      expect(edited.revision.nativeBuild?.predecessorRevisionId).toBe(first.id);
      const pin = await w.pins.capture(w.scope.tenantId, edited.revision.id);
      expect(pin.entryContentDigest).toBe(
        'sha256:1b285f92751a978ad8681160a632d77e31fbf723e468b607852ffadf90a22d8a'
      );
      const receipt = await w.publish(edited.revision.id, 'publish');
      expect(receipt.item.visibility).toBe('owner');
      expect(receipt.item.head.versionId).toBe(receipt.version.id);
      expect(await w.catalog.hasNativeProvenance(w.owner, receipt.item.id)).toBe(false);
      const source = await w.catalog.getSource(w.owner, receipt.item.id, receipt.version.id);
      expect(source?.artifact).not.toContain('Review thoroughly.');
      expect(source?.artifact).toContain(pin.revisionDigest);
      expect((await w.catalog.getAdmission(w.owner, receipt.item.id, 1))?.evidence.source).toBe(
        'developer-tool'
      );
    } finally {
      await w.failPublication(false);
      await w.close();
    }
  });
  it('recovers only a genuinely new partial creation and rereads exact bytes before new evidence', async () => {
    const w = await setup();
    try {
      await w.failRevision(true);
      await expect(w.create()).rejects.toThrow();
      await w.failRevision(false);
      const existing = await w.skills.listSkills(w.scope.tenantId);
      expect(existing).toHaveLength(1);
      expect(existing[0]!.latestRevisionId).toBeNull();
      const skill = await w.create();
      expect(skill.id).toBe(existing[0]!.id);
      const receipt = await w.publish(skill.latestRevisionId!, 'first');
      await w.skills.updateProfile({
        tenantId: w.scope.tenantId,
        skillId: skill.id,
        name: 'Changed mutable profile'
      });
      expect(await w.publish(skill.latestRevisionId!, 'first')).toEqual(receipt);
      await w.publish(skill.latestRevisionId!, 'profile-change');
      await w.tamper(w.scope.tenantId, skill.latestRevisionId!);
      await expect(w.publish(skill.latestRevisionId!, 'tampered')).rejects.toThrow();
      expect(await w.publish(skill.latestRevisionId!, 'first')).toEqual(receipt);
    } finally {
      await w.failRevision(false);
      await w.failPublication(false);
      await w.close();
    }
  });
  it('rejects a rewritten original native author even when the manifest bytes are unchanged', async () => {
    const w = await setup();
    try {
      const skill = await w.create();
      await w.tamper(w.scope.tenantId, skill.latestRevisionId!, newEntityId());
      await expect(w.publish(skill.latestRevisionId!, 'forged-author')).rejects.toThrow();
    } finally {
      await w.failPublication(false);
      await w.close();
    }
  });
  it('never retrofits old same-key creation or launders an unverified revision through native editing', async () => {
    const w = await setup();
    try {
      const input = {
        tenantId: w.scope.tenantId,
        actor: w.scope.userId,
        key: 'old.same',
        name: 'Old',
        instruction: 'Review supplied text.'
      };
      const old = await w.skills.createFromInstruction(input);
      await expect(w.skills.createNativeFromInstruction(w.principal, input)).rejects.toThrow();
      expect((await w.skills.getSkill(w.scope.tenantId, { id: old.id })).creation).toBeFalsy();
      await expect(w.publish(old.latestRevisionId!, 'old')).rejects.toThrow();
      const skill = await w.create();
      const first = await w.skills.getRevision(w.scope.tenantId, skill.latestRevisionId!);
      const foreign = await w.skills.publishRevision({
        tenantId: w.scope.tenantId,
        skillId: skill.id,
        actor: w.scope.userId,
        manifest: {
          ...(first.manifest as object),
          instructionTemplate: 'Imported content.'
        } as never,
        sourceDigest: sha256Digest('forged')
      });
      const edited = await w.skills.publishNativeRevision(w.principal, {
        tenantId: w.scope.tenantId,
        skillId: skill.id,
        actor: w.scope.userId,
        manifest: {
          ...(first.manifest as object),
          instructionTemplate: 'Renamed native content.'
        } as never
      });
      expect(edited.revision.nativeBuild?.predecessorRevisionId).toBe(foreign.revision.id);
      await expect(w.publish(edited.revision.id, 'washed')).rejects.toThrow();
      await expect(w.publish(foreign.revision.id, 'import')).rejects.toThrow();
    } finally {
      await w.failPublication(false);
      await w.close();
    }
  });
  it('retains accepted receipts, fences pending intents, supports fresh recovery, and keeps old private versions private', async () => {
    const w = await setup();
    try {
      const skill = await w.create(),
        revision = skill.latestRevisionId!;
      const receipt = await w.publish(revision, 'private');
      await expect(w.publish(revision, 'private', 'public')).rejects.toMatchObject({
        code: 'app_store_idempotency_conflict'
      });
      await w.failPublication(true);
      await expect(w.publish(revision, 'pending', 'public')).rejects.toThrow();
      await w.failPublication(false);
      const published = await w.publish(revision, 'public', 'public');
      const stranger = { kind: 'account' as const, id: newEntityId() };
      expect(await w.catalog.getVersion(stranger, receipt.item.id, receipt.version.id)).toBeNull();
      await expect(w.publish(revision, 'pending', 'public')).rejects.toThrow();
      await w.management.withdraw(w.owner, published.item.id, published.item.head.revision);
      expect(await w.publish(revision, 'private')).toEqual(receipt);
      const recovered = await w.publish(revision, 'recover');
      expect(recovered.item.head.revision).toBeGreaterThan(published.item.head.revision);
      await w.management.revoke(
        w.owner,
        recovered.item.id,
        recovered.version.id,
        recovered.item.head.revision
      );
      const again = await w.publish(revision, 'recover-revoked');
      expect(again.version.id).not.toBe(recovered.version.id);
      await w.skills.revokeRevision({
        tenantId: w.scope.tenantId,
        revisionId: revision,
        actor: w.scope.userId,
        reasonCode: 'withdrawn'
      });
      expect(await w.publish(revision, 'private')).toEqual(receipt);
      await expect(w.publish(revision, 'new-revoked')).rejects.toThrow();
      await expect(
        w.management.createPlan(
          w.owner,
          {
            itemId: again.item.id,
            versionId: again.version.id,
            host: 'desktop',
            versionPolicy: 'fixed',
            configuration: []
          },
          testHost
        )
      ).rejects.toThrow();
    } finally {
      await w.failPublication(false);
      await w.failPublication(false);
      await w.close();
    }
  });
  it('rejects archived sources, unsupported complete closures, wrong personal owner, and concurrent conflicting heads', async () => {
    const w = await setup();
    try {
      const skill = await w.create(),
        revision = await w.skills.getRevision(w.scope.tenantId, skill.latestRevisionId!);
      await expect(
        w.skills.publishNativeRevision(w.principal, {
          tenantId: w.scope.tenantId,
          skillId: skill.id,
          actor: w.scope.userId,
          manifest: {
            ...(revision.manifest as object),
            inputSchemaDigest: sha256Digest('{"type":"string"}')
          } as never
        })
      ).rejects.toThrow();
      await expect(
        w.skills.publishNativeRevision(w.principal, {
          tenantId: w.scope.tenantId,
          skillId: skill.id,
          actor: w.scope.userId,
          manifest: {
            ...(revision.manifest as object),
            dependencies: [{ id: 'external-private-reference' }]
          } as never
        })
      ).rejects.toThrow();
      const assets = [
        {
          path: 'SKILL.md',
          kind: 'instruction',
          mediaType: 'text/markdown',
          contentDigest: sha256Digest('Missing entry bytes.'),
          sizeBytes: 20
        },
        {
          path: 'references/data.json',
          kind: 'reference',
          mediaType: 'application/json',
          contentDigest: sha256Digest('{}'),
          sizeBytes: 2
        }
      ];
      const assetRevision = await w.skills.publishRevision({
        tenantId: w.scope.tenantId,
        skillId: skill.id,
        actor: w.scope.userId,
        manifest: {
          name: 'Asset Skill',
          entry: 'SKILL.md',
          assets,
          inputSchemaDigest: sha256Digest('{}'),
          outputSchemaDigest: sha256Digest('{}'),
          operations: ['execute']
        } as never
      });
      expect((assetRevision.revision.manifest as { assets: unknown[] }).assets).toHaveLength(2);
      expect((assetRevision.revision.manifest as { assets: unknown[] }).assets).toEqual(
        expect.arrayContaining(assets)
      );
      await expect(w.publish(assetRevision.revision.id, 'missing-assets')).rejects.toThrow();
      const unsupported = await w.skills.publishRevision({
        tenantId: w.scope.tenantId,
        skillId: skill.id,
        actor: w.scope.userId,
        manifest: { ...(revision.manifest as object), pluginKeys: ['external.plugin'] } as never
      });
      await expect(w.publish(unsupported.revision.id, 'unsupported')).rejects.toThrow();
      await expect(
        w.source.publish({
          principal: w.principal,
          owner: { kind: 'account', id: newEntityId() },
          tenantId: w.scope.tenantId,
          revisionId: revision.id,
          idempotencyKey: 'wrong',
          visibility: 'owner'
        })
      ).rejects.toThrow();
      const results = await Promise.allSettled([
        w.publish(revision.id, 'race1'),
        w.publish(revision.id, 'race2')
      ]);
      expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
      const items = await w.catalog.listItems(w.owner, 'skill');
      expect(items).toHaveLength(1);
      await w.skills.archiveSkill(w.scope.tenantId, skill.id);
      await expect(w.publish(revision.id, 'archived')).rejects.toThrow();
    } finally {
      await w.failPublication(false);
      await w.close();
    }
  });
  it('revalidates live Skill proof at plan, fresh commit, retry and enable while retaining accepted facts', async () => {
    const w = await setup();
    try {
      const skill = await w.create(),
        receipt = await w.publish(skill.latestRevisionId!, 'public', 'public');
      const consumer = { kind: 'account' as const, id: newEntityId() };
      const input = {
        itemId: receipt.item.id,
        versionId: receipt.version.id,
        host: 'desktop' as const,
        versionPolicy: 'fixed' as const,
        configuration: []
      };
      const plan = await w.management.createPlan(consumer, input, testHost);
      const committed = await w.management.commit(consumer, plan.id, 'accepted');
      let claim = (await w.installations.claimPreparation(
        30000,
        await testScope(w.installations, consumer)
      ))!;
      while (claim.id !== committed.operation.id) {
        await w.installations.failPreparation(
          claim.id,
          claim.attempt,
          'isolated_prior',
          await testScope(w.installations, consumer)
        );
        claim = (await w.installations.claimPreparation(
          30000,
          await testScope(w.installations, consumer)
        ))!;
      }
      await w.installations.failPreparation(
        claim.id,
        claim.attempt,
        'isolated_state_check',
        await testScope(w.installations, consumer)
      );
      await w.skills.revokeRevision({
        tenantId: w.scope.tenantId,
        revisionId: skill.latestRevisionId!,
        actor: w.scope.userId,
        reasonCode: 'revoked'
      });
      await expect(w.management.retry(consumer, committed.operation.id)).rejects.toThrow();
      await expect(w.management.commit(consumer, plan.id, 'fresh')).rejects.toThrow();
      await expect(w.management.createPlan(consumer, input, testHost)).rejects.toMatchObject({
        code: 'app_store_admission_denied'
      });
      expect(await w.management.commit(consumer, plan.id, 'accepted')).toEqual(committed);
      expect(await w.publish(skill.latestRevisionId!, 'public', 'public')).toEqual(receipt);
      const second = await w.skills.createNativeFromInstruction(w.principal, {
        tenantId: w.scope.tenantId,
        actor: w.scope.userId,
        key: 'enable.check',
        name: 'Enable check',
        instruction: 'Review supplied text.'
      });
      const next = await w.publish(second.latestRevisionId!, 'second', 'public');
      const nextPlan = await w.management.createPlan(
        consumer,
        {
          ...input,
          itemId: next.item.id,
          versionId: next.version.id
        },
        testHost
      );
      const nextCommit = await w.management.commit(consumer, nextPlan.id, 'next');
      const nextClaim = (await w.installations.claimPreparation(
        30000,
        await testScope(w.installations, consumer)
      ))!;
      expect(nextClaim.id).toBe(nextCommit.operation.id);
      // Persistence protocol state only; no actual host preparation or model behavior claim.
      expect(
        await w.installations.completePreparation(
          nextClaim.id,
          nextClaim.attempt,
          testReceipt(nextClaim, {
            kind: 'content',
            reference: next.version.artifactDigest
          }),
          await testScope(w.installations, consumer)
        )
      ).toBe(true);
      const disabled = await w.management.control(consumer, nextCommit.installation.id, {
        action: 'disable',
        expectedRevision: nextCommit.installation.controlRevision,
        idempotencyKey: 'disable'
      });
      await w.skills.revokeRevision({
        tenantId: w.scope.tenantId,
        revisionId: second.latestRevisionId!,
        actor: w.scope.userId,
        reasonCode: 'revoked'
      });
      await expect(
        w.management.control(consumer, nextCommit.installation.id, {
          action: 'enable',
          expectedRevision: disabled.installation.controlRevision,
          idempotencyKey: 'enable'
        })
      ).rejects.toThrow();
    } finally {
      await w.failPublication(false);
      await w.close();
    }
  });
}
