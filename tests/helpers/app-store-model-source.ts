import { testHost, testScope, testReceipt } from './app-store-preparation.js';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { Principal } from '@keeco/contracts';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import {
  ModelCatalogService,
  ModelDescriptorRevisionService,
  modelDescriptorDigest,
  ProviderCredentialResolver,
  ProviderProbe,
  TenantScopeModelAccessPolicy,
  type ModelCatalogStore,
  type ModelCatalogSourceStore,
  type ModelSourceAuthor
} from '@keeco/model-gateway';
import {
  AppStoreManagementService,
  type AppStoreCatalog,
  type AppStoreInstallations
} from '@keeco/plugin-platform/resources';
import { ModelPublicationSource } from '../../packages/plugins/dist/modules/model-routing/publication.js';
export function modelSourceContract(
  open: () => Promise<{
    store: ModelCatalogStore & ModelCatalogSourceStore;
    catalog: AppStoreCatalog;
    installations: AppStoreInstallations;
    failWrite(on: boolean): Promise<void>;
    failPublication(on: boolean): Promise<void>;
    immutable(): Promise<void>;
    close(): Promise<void>;
  }>
) {
  async function setup() {
    const w = await open();
    const scope = { tenantId: newEntityId(), userId: newEntityId() },
      owner = { kind: 'account' as const, id: newEntityId() };
    const author: ModelSourceAuthor = { owner, author: owner, scope };
    const principal: Principal = {
      kind: 'account',
      accountId: owner.id,
      scope,
      proof: { kind: 'session', sessionId: newEntityId() }
    };
    const actor = { ...scope, admin: false, managementScope: 'own' as const, sourceAuthor: author };
    const credentials = new ProviderCredentialResolver(
      new SecretsBox({ masterKey: generateMasterKey() })
    );
    const service = new ModelCatalogService(
      w.store,
      credentials,
      new ProviderProbe({ store: w.store, credentials }),
      new TenantScopeModelAccessPolicy(w.store)
    );
    const descriptors = new ModelDescriptorRevisionService(w.store);
    let allowed = true;
    const source = new ModelPublicationSource(w.catalog, descriptors, {
      authorize: async () => allowed,
      ownerAvailable: async () => true
    });
    const management = new AppStoreManagementService(w.catalog, w.installations, {
      source
    });
    const provider = await service.createProvider(actor, {
      providerKey: 'main',
      name: 'Private provider',
      baseUrl: 'https://private-route.example.test/v1',
      apiKey: null
    });
    const model = await service.createModel(actor, {
      providerId: provider.id,
      modelId: 'example',
      upstreamModelId: 'vendor-example',
      name: 'Example',
      protocolCapabilities: {
        'openai.chat': {
          tools: true,
          reasoning: true,
          parameterProfile: { revision: 'v1', controls: [], assistantReasoning: 'replay' }
        },
        'openai.embeddings': { inputModalities: ['text'], nonStreaming: true }
      },
      modelTypes: ['language', 'embeddings']
    });
    const capture = () => descriptors.capture(author, model.id);
    const publish = (revisionId: string, key: string, visibility: 'owner' | 'public' = 'owner') =>
      source.publish({
        principal,
        owner,
        tenantId: scope.tenantId,
        modelId: model.id,
        descriptorRevisionId: revisionId,
        idempotencyKey: key,
        visibility
      });
    return {
      ...w,
      scope,
      owner,
      author,
      principal,
      actor,
      service,
      descriptors,
      source,
      management,
      provider,
      model,
      capture,
      publish,
      removeRights() {
        allowed = false;
      }
    };
  }
  it('binds all routes, independent provider revisions, exact profile and model edits without credential readiness', async () => {
    const w = await setup();
    try {
      const first = await w.capture();
      const sibling = await w.service.createModel(w.actor, {
        providerId: w.provider.id,
        modelId: 'sibling',
        upstreamModelId: 'other',
        name: 'Sibling'
      });
      const oldSibling = await w.descriptors.capture(w.author, sibling.id);
      const priorProvider = await w.store.getSourceEvidence(
        w.scope.tenantId,
        'provider',
        w.provider.id
      );
      await w.service.updateProvider(w.actor, w.provider.id, { tpmLimit: 25000 });
      expect(
        (await w.store.getSourceEvidence(w.scope.tenantId, 'provider', w.provider.id))
          ?.predecessorId
      ).toBe(priorProvider?.id);
      await w.capture();
      const newSibling = await w.descriptors.capture(w.author, sibling.id);
      expect(newSibling.digest).not.toBe(oldSibling.digest);
      expect(
        (await w.store.getSourceEvidence(w.scope.tenantId, 'model', sibling.id))?.predecessorId
      ).toBeNull();
      expect(first.publicDescriptor.protocols.map((p) => p.protocol)).toEqual([
        'openai.chat',
        'openai.embeddings'
      ]);
      expect(first.publicDescriptor.protocols[0]?.declaration).toEqual({
        tools: true,
        reasoning: true
      });
      const second = await w.service.createProvider(w.actor, {
        providerKey: 'second',
        name: 'Second private',
        baseUrl: 'https://second-private.example.test/v1',
        apiKey: null
      });
      const manual = await w.service.createManualRoute(w.actor, {
        modelCatalogId: w.model.id,
        providerId: second.id,
        upstreamModelId: 'embedding-v2',
        protocol: 'openai.embeddings',
        priority: 17,
        weight: 3,
        status: 'disabled',
        complianceTags: ['private-zone']
      });
      const multi = await w.capture();
      expect(multi.closure.routes).toHaveLength(2);
      expect(multi.closure.providers).toHaveLength(2);
      expect(multi.closure.routes).toContainEqual(
        expect.objectContaining({
          priority: 17,
          weight: 3,
          status: 'disabled',
          routeKind: 'manual',
          complianceTags: ['private-zone']
        })
      );
      const proof = await w.store.getSourceEvidence(w.scope.tenantId, 'provider', second.id);
      await w.service.updateProvider(w.actor, second.id, { rpmLimit: 42 });
      const changed = await w.capture();
      expect(changed.digest).not.toBe(multi.digest);
      expect(
        (await w.store.getSourceEvidence(w.scope.tenantId, 'provider', second.id))?.predecessorId
      ).toBe(proof?.id);
      await expect(w.descriptors.resolve(w.scope.tenantId, multi.id, w.owner)).rejects.toThrow();
      await w.service.updateRoute(w.actor, manual.id, { status: 'enabled', weight: 9 });
      await w.service.updateModel(w.actor, w.model.id, {
        contextLength: 12000,
        upstreamModelId: 'vendor-v3',
        protocolCapabilities: {
          'openai.chat': { tools: true, parameterProfile: { revision: 'v2', controls: [] } },
          'openai.embeddings': { nonStreaming: true }
        }
      });
      const updated = await w.capture();
      expect(updated.publicDescriptor.contextLength).toBe(12000);
      expect(updated.closure.routes).toContainEqual(
        expect.objectContaining({ routeKind: 'catalog_default', upstreamModelId: 'vendor-v3' })
      );
      await w.service.deleteRoute(w.actor, manual.id);
      const deleted = await w.capture();
      expect(deleted.closure.routes).toHaveLength(1);
      expect(deleted.closure.evidence).toContainEqual(
        expect.objectContaining({ kind: 'route', resourceId: manual.id, deleted: true })
      );
      expect(JSON.stringify(deleted)).not.toContain('private-route.example.test');
      expect(JSON.stringify(deleted)).not.toContain('credentialRef');
      await w.publish(deleted.id, 'latest');
    } finally {
      await w.close();
    }
  });
  it('credential rotation preserves descriptor semantics and immutable evidence contains no cipher', async () => {
    const w = await setup();
    try {
      const r = await w.capture();
      const proof = await w.store.getSourceEvidence(w.scope.tenantId, 'provider', w.provider.id);
      await w.service.updateProvider(w.actor, w.provider.id, {
        apiKey: 'test-secret-never-in-descriptor'
      });
      expect(
        (await w.store.getSourceEvidence(w.scope.tenantId, 'provider', w.provider.id))?.id
      ).toBe(proof?.id);
      expect(await w.descriptors.resolve(w.scope.tenantId, r.id, w.owner)).toEqual(r);
      expect(JSON.stringify(r)).not.toContain('test-secret-never-in-descriptor');
      await w.immutable();
    } finally {
      await w.close();
    }
  });
  it('compound model/default changes roll back with provenance and stale mutations cannot overwrite current state', async () => {
    const w = await setup();
    try {
      const before = await w.capture();
      await w.failWrite(true);
      await expect(
        w.service.updateModel(w.actor, w.model.id, { upstreamModelId: 'must-rollback' })
      ).rejects.toThrow();
      await expect(
        w.service.createModel(w.actor, {
          providerId: w.provider.id,
          modelId: 'must-not-exist',
          upstreamModelId: 'x',
          name: 'Fail'
        })
      ).rejects.toThrow();
      await w.failWrite(false);
      expect(await w.descriptors.resolve(w.scope.tenantId, before.id, w.owner)).toEqual(before);
      expect(await w.store.findModelsByIdentifier(w.scope.tenantId, 'must-not-exist')).toEqual([]);
      const old = (await w.store.getModel(w.scope.tenantId, w.model.id))!;
      await w.service.updateModel(w.actor, w.model.id, { contextLength: 77 });
      await expect(
        w.store.commitAuthoredDescriptorChange(w.author, [
          { kind: 'model', before: old, after: { ...old, contextLength: 88 } }
        ])
      ).rejects.toThrow();
      expect((await w.store.getModel(w.scope.tenantId, w.model.id))?.contextLength).toBe(77);
    } finally {
      await w.failWrite(false);
      await w.close();
    }
  });
  it('atomic candidate persistence rejects a stale full selection and does not create an unusable revision', async () => {
    const w = await setup();
    try {
      const r = await w.capture();
      const selection = {
        model: (await w.store.getModel(w.scope.tenantId, w.model.id))!,
        routes: await w.store.listRoutes(w.scope.tenantId, w.model.id),
        providers: [(await w.store.getProvider(w.scope.tenantId, w.provider.id))!],
        evidence: r.closure.evidence
      };
      await w.service.createManualRoute(w.actor, {
        modelCatalogId: w.model.id,
        providerId: w.provider.id,
        upstreamModelId: 'new-route'
      });
      const { digest: _old, ...body } = r;
      const next = { ...body, id: newEntityId() };
      await expect(
        w.store.saveDescriptor({ ...next, digest: modelDescriptorDigest(next) }, selection)
      ).rejects.toThrow();
      expect(await w.store.getDescriptor(w.scope.tenantId, next.id)).toBeNull();
      await w.capture();
    } finally {
      await w.close();
    }
  });
  it('raw drift and imported history cannot be blessed by save, rename or new capture', async () => {
    const w = await setup();
    try {
      const r = await w.capture(),
        receipt = await w.publish(r.id, 'accepted');
      await w.store.updateModel(w.scope.tenantId, w.model.id, {
        modelSource: 'imported-upstream',
        contextLength: 99
      });
      await expect(w.capture()).rejects.toThrow();
      await expect(
        w.service.updateModel(w.actor, w.model.id, { name: 'Renamed' })
      ).rejects.toThrow();
      expect(await w.publish(r.id, 'accepted')).toEqual(receipt);
      await expect(w.publish(r.id, 'fresh')).rejects.toThrow();
      const { sourceAuthor: _proof, ...legacyActor } = w.actor;
      const imported = await w.service.createModel(legacyActor, {
        providerId: w.provider.id,
        modelId: 'historical',
        upstreamModelId: 'imported',
        name: 'Historical'
      });
      await w.service.updateModel(w.actor, imported.id, { name: 'Saved again' });
      await expect(w.descriptors.capture(w.author, imported.id)).rejects.toThrow();
    } finally {
      await w.close();
    }
  });
  it('unknown declarations and unsafe addresses deny only publication eligibility while preserving catalog values', async () => {
    const w = await setup();
    try {
      const unknown = {
        'openai.chat': { tools: true, unknownCapability: { secret: 'private-configuration' } }
      };
      await w.service.updateModel(w.actor, w.model.id, { protocolCapabilities: unknown });
      await expect(w.capture()).rejects.toThrow();
      expect((await w.store.getModel(w.scope.tenantId, w.model.id))?.protocolCapabilities).toEqual(
        unknown
      );
      await w.service.updateModel(w.actor, w.model.id, {
        protocolCapabilities: {
          parameterProfile: { revision: 'flat', controls: [], assistantReasoning: 'replay' }
        }
      });
      await w.capture();
      await w.service.createManualRoute(w.actor, {
        modelCatalogId: w.model.id,
        providerId: w.provider.id,
        upstreamModelId: 'responses',
        protocol: 'openai.responses'
      });
      await expect(w.capture()).rejects.toThrow();
      await w.service.updateModel(w.actor, w.model.id, {
        protocolCapabilities: {
          'openai.chat': { tools: true },
          'openai.responses': { tools: true }
        }
      });
      const unsafeUrl = 'https://user:secret@private-route.example.test/v1?token=hidden';
      await expect(
        w.service.updateProvider(w.actor, w.provider.id, { baseUrl: unsafeUrl })
      ).rejects.toMatchObject({ code: 'modelhub_invalid_request' });
      // Imported legacy catalog rows still need the independent publication check.
      await w.store.updateProvider(w.scope.tenantId, w.provider.id, { baseUrl: unsafeUrl });
      await expect(w.capture()).rejects.toThrow();
      expect(
        JSON.stringify(await w.store.getSourceEvidence(w.scope.tenantId, 'provider', w.provider.id))
      ).not.toContain('secret');
    } finally {
      await w.close();
    }
  });
  it('raw route deletion and addition cannot be silently removed from the complete inventory', async () => {
    const w = await setup();
    try {
      const manual = await w.service.createManualRoute(w.actor, {
        modelCatalogId: w.model.id,
        providerId: w.provider.id,
        upstreamModelId: 'extra'
      });
      await w.capture();
      await w.store.deleteRoute(w.scope.tenantId, manual.id);
      await expect(w.capture()).rejects.toThrow();
    } finally {
      await w.close();
    }
  });
  it('retains accepted receipts, rejects stale candidates, protects private history and checks current rights', async () => {
    const w = await setup();
    try {
      const r = await w.capture(),
        receipt = await w.publish(r.id, 'private');
      await expect(w.publish(r.id, 'private', 'public')).rejects.toMatchObject({
        code: 'app_store_idempotency_conflict'
      });
      await w.failPublication(true);
      await expect(w.publish(r.id, 'pending', 'public')).rejects.toThrow();
      await w.failPublication(false);
      const pub = await w.publish(r.id, 'public', 'public');
      await expect(w.publish(r.id, 'pending', 'public')).rejects.toThrow();
      expect(
        await w.catalog.getVersion(
          { kind: 'account', id: newEntityId() },
          receipt.item.id,
          receipt.version.id
        )
      ).toBeNull();
      await w.management.withdraw(w.owner, pub.item.id, pub.item.head.revision);
      expect(await w.publish(r.id, 'private')).toEqual(receipt);
      const recovered = await w.publish(r.id, 'recovery');
      await w.management.revoke(
        w.owner,
        recovered.item.id,
        recovered.version.id,
        recovered.item.head.revision
      );
      await w.publish(r.id, 'recover-revoked');
      await w.service.updateProvider(w.actor, w.provider.id, { status: 'disabled' });
      expect(await w.publish(r.id, 'private')).toEqual(receipt);
      await expect(w.publish(r.id, 'disabled')).rejects.toThrow();
      w.removeRights();
      await expect(w.publish(r.id, 'private')).rejects.toMatchObject({
        code: 'app_store_forbidden'
      });
    } finally {
      await w.failPublication(false);
      await w.close();
    }
  });
  it('source invalidation blocks fresh planning and commits but preserves accepted operations', async () => {
    const w = await setup();
    try {
      const r = await w.capture(),
        receipt = await w.publish(r.id, 'public', 'public'),
        consumer = { kind: 'account' as const, id: newEntityId() };
      const input = {
        itemId: receipt.item.id,
        versionId: receipt.version.id,
        host: 'desktop' as const,
        versionPolicy: 'fixed' as const,
        configuration: [
          { itemId: receipt.item.id, values: { modelBinding: 'pending-authorization' } }
        ]
      };
      const plan = await w.management.createPlan(consumer, input, testHost),
        committed = await w.management.commit(consumer, plan.id, 'accepted');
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
      // Only the persistence state protocol is exercised; this is not host/model readiness acceptance.
      expect(
        await w.installations.completePreparation(
          claim.id,
          claim.attempt,
          testReceipt(claim, {
            kind: 'content',
            reference: receipt.version.artifactDigest
          }),
          await testScope(w.installations, consumer)
        )
      ).toBe(true);
      const disabled = await w.management.control(consumer, committed.installation.id, {
        action: 'disable',
        expectedRevision: committed.installation.controlRevision,
        idempotencyKey: 'disable'
      });
      const other = { kind: 'account' as const, id: newEntityId() },
        otherPlan = await w.management.createPlan(other, input, testHost),
        otherCommit = await w.management.commit(other, otherPlan.id, 'second');
      const failed = (await w.installations.claimPreparation(
        30000,
        await testScope(w.installations, other)
      ))!;
      expect(failed.id).toBe(otherCommit.operation.id);
      await w.installations.failPreparation(
        failed.id,
        failed.attempt,
        'isolated_failure',
        await testScope(w.installations, other)
      );
      await w.service.updateModel(w.actor, w.model.id, { status: 'disabled' });
      await expect(w.management.retry(other, otherCommit.operation.id)).rejects.toThrow();
      await expect(
        w.management.control(consumer, committed.installation.id, {
          action: 'enable',
          expectedRevision: disabled.installation.controlRevision,
          idempotencyKey: 'enable'
        })
      ).rejects.toThrow();
      await expect(w.management.createPlan(consumer, input, testHost)).rejects.toThrow();
      await expect(w.management.commit(consumer, plan.id, 'new')).rejects.toThrow();
      expect(await w.management.commit(consumer, plan.id, 'accepted')).toEqual(committed);
      w.source.dispose();
      await expect(w.publish(r.id, 'public', 'public')).rejects.toMatchObject({
        code: 'app_store_unavailable'
      });
    } finally {
      await w.close();
    }
  });
}
