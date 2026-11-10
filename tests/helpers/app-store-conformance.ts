import { testHost, testScope, testReceipt } from './app-store-preparation.js';
import { appStoreKinds, type AppStoreVersionInput } from '@keeco/contracts';
import { expect, it } from 'vitest';
import { isEntityId, newEntityId } from '@keeco/ids';
import type { AppStoreManifest, AppStoreOwner, AppStorePlanInput } from '@keeco/contracts';
import type {
  AppStoreCatalog,
  AppStoreInstallations
} from '../../packages/app-store/dist/index.js';
export interface AppStoreFixture {
  catalog: AppStoreCatalog;
  store: AppStoreInstallations;
  setNow(value: Date): void;
}
/** Shared behavior assertions; fixtures always use real isolated domain stores. */
export function appStoreConformance(fixture: () => AppStoreFixture): void {
  const publisher: AppStoreOwner = { kind: 'account', id: newEntityId() };
  const owner: AppStoreOwner = { kind: 'local-owner', id: newEntityId() };
  const other: AppStoreOwner = { kind: 'local-owner', id: newEntityId() };
  const manifest: AppStoreManifest = {
    schemaVersion: 1,
    hosts: ['desktop'],
    capabilities: [],
    permissions: ['calendar.read']
  };
  const evidence = { kind: 'content' as const, reference: `sha256:${'a'.repeat(64)}` };

  async function published(custom: AppStoreManifest = manifest) {
    const { catalog } = fixture();
    const item = await catalog.createItem(publisher, {
      kind: 'skill',
      name: '读取安排',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'public'
    });
    const version = await catalog.appendVersion(publisher, item.id, {
      label: '1',
      artifactDigest: evidence.reference,
      manifest: custom
    });
    await catalog.publish(publisher, item.id, version.id, 0);
    return { item, version };
  }
  function input(itemId: string, versionId: string): AppStorePlanInput {
    return { itemId, versionId, host: 'desktop', versionPolicy: 'fixed', configuration: [] };
  }

  async function ready(custom: AppStoreManifest = manifest) {
    const { store } = fixture();
    const resource = await published(custom);
    const plan = await store.createPlan(
      owner,
      input(resource.item.id, resource.version.id),
      testHost
    );
    const accepted = await store.commit(owner, plan.id, 'install');
    const claim = (await store.claimPreparation(30000, await testScope(store, owner)))!;
    await store.completePreparation(
      claim.id,
      claim.attempt,
      testReceipt(claim, evidence),
      await testScope(store, owner)
    );
    return { ...resource, plan, installation: (await store.get(owner, accepted.installation.id))! };
  }

  it('validates a retained execution revision independently of the new effective version and publication head', async () => {
    const { catalog, store } = fixture();
    const { item, version, plan, installation } = await ready();
    const originalId = installation.effectiveRevisionId!;
    const originalScope = {
      owner,
      target: testHost,
      supported: plan.graph.map(({ itemId, versionId }) => ({ itemId, versionId }))
    };
    const next = await catalog.appendVersion(publisher, item.id, {
      label: 'next',
      artifactDigest: evidence.reference,
      manifest
    });
    await catalog.publish(publisher, item.id, next.id, 1);
    const candidate = await store.createPlan(owner, input(item.id, next.id), testHost);
    await store.commit(owner, candidate.id, 'activate-update');
    const scope = await testScope(store, owner);
    const claim = (await store.claimPreparation(30000, scope))!;
    await store.completePreparation(claim.id, claim.attempt, testReceipt(claim, evidence), scope);
    expect((await store.getAdmittedRevision(owner, installation.id, scope))?.id).not.toBe(
      originalId
    );
    await catalog.withdraw(publisher, item.id, 2);
    expect(
      (await store.getAdmittedRevision(owner, installation.id, originalScope, originalId))?.id
    ).toBe(originalId);
    await catalog.revokeVersion(publisher, item.id, next.id, 3);
    expect(await store.getAdmittedRevision(owner, installation.id, scope)).toBeNull();
    expect(
      (await store.getAdmittedRevision(owner, installation.id, originalScope, originalId))?.id
    ).toBe(originalId);
    expect(
      await store.getAdmittedRevision(
        other,
        installation.id,
        { ...originalScope, owner: other },
        originalId
      )
    ).toBeNull();
    expect(
      await store.getAdmittedRevision(owner, installation.id, originalScope, newEntityId())
    ).toBeNull();
    expect(
      await store.getAdmittedRevision(
        owner,
        installation.id,
        { ...originalScope, target: { ...testHost, hostId: newEntityId() } },
        originalId
      )
    ).toBeNull();
    await catalog.revokeVersion(publisher, item.id, version.id, 4);
    expect(
      await store.getAdmittedRevision(owner, installation.id, originalScope, originalId)
    ).toBeNull();
  });

  it('locks the exact dependency graph and rechecks revocation before committing', async () => {
    const { catalog, store } = fixture();
    const dep = await published();
    const root = await published({
      ...manifest,
      dependencies: [{ itemId: dep.item.id, versionId: dep.version.id }]
    });
    const plan = await store.createPlan(owner, input(root.item.id, root.version.id), testHost);
    expect(plan.graph).toHaveLength(2);
    expect(plan.graph.map((n) => n.versionId)).toContain(dep.version.id);
    expect(isEntityId(plan.id)).toBe(true);
    expect(await store.list(owner)).toEqual([]);
    await catalog.revokeVersion(publisher, dep.item.id, dep.version.id, 1);
    await expect(store.commit(owner, plan.id, 'install')).rejects.toMatchObject({
      code: 'app_store_version_revoked'
    });
    expect(await store.list(owner)).toEqual([]);
  });

  it('rejects idempotency-key reuse for another plan and stale concurrent plans', async () => {
    const { store } = fixture();
    const { item, version } = await published();
    const first = await store.createPlan(owner, input(item.id, version.id), testHost);
    const stale = await store.createPlan(owner, input(item.id, version.id), testHost);
    await store.commit(owner, first.id, 'command');
    await expect(store.commit(owner, stale.id, 'command')).rejects.toMatchObject({
      code: 'app_store_idempotency_conflict'
    });
    await expect(store.commit(owner, stale.id, 'new-command')).rejects.toMatchObject({
      code: 'app_store_revision_conflict'
    });
    expect(await store.list(owner)).toHaveLength(1);
  });

  it('rejects expired plans, unpublished versions and unsupported hosts', async () => {
    const { catalog, store } = fixture();
    const { item, version } = await published();
    await expect(
      store.createPlan(owner, { ...input(item.id, version.id), host: 'web' }, testHost)
    ).rejects.toMatchObject({ code: 'app_store_host_unsupported' });
    const draft = await catalog.appendVersion(publisher, item.id, {
      label: '2',
      artifactDigest: evidence.reference,
      manifest
    });
    await expect(
      store.createPlan(publisher, input(item.id, draft.id), testHost)
    ).rejects.toMatchObject({
      code: 'app_store_unpublished'
    });
    const plan = await store.createPlan(owner, input(item.id, version.id), testHost);
    fixture().setNow(new Date(Date.parse(plan.expiresAt) + 1));
    await expect(store.commit(owner, plan.id, 'expired')).rejects.toMatchObject({
      code: 'app_store_plan_expired'
    });
    expect(await store.list(owner)).toEqual([]);
  });

  it('validates configuration and stores secret references instead of secret values', async () => {
    const { store } = fixture();
    const { item, version } = await published({
      ...manifest,
      configuration: [
        { key: 'credential', kind: 'secret-reference', required: true },
        { key: 'notify', kind: 'boolean', required: false }
      ]
    });
    const base = input(item.id, version.id);
    await expect(store.createPlan(owner, base, testHost)).rejects.toMatchObject({
      code: 'app_store_configuration_invalid'
    });
    await expect(
      store.createPlan(
        owner,
        {
          ...base,
          configuration: [{ itemId: item.id, values: { credential: 'plaintext' } }]
        },
        testHost
      )
    ).rejects.toMatchObject({ code: 'app_store_configuration_invalid' });
    const secretRef = newEntityId();
    const plan = await store.createPlan(
      owner,
      {
        ...base,
        configuration: [{ itemId: item.id, values: { credential: { secretRef }, notify: false } }]
      },
      testHost
    );
    expect(plan.graph[0]?.settings).toEqual({ credential: { secretRef }, notify: false });
    await expect(
      store.createPlan(
        owner,
        {
          ...base,
          configuration: [{ itemId: item.id, values: { credential: { secretRef }, unknown: 1 } }]
        },
        testHost
      )
    ).rejects.toMatchObject({ code: 'app_store_configuration_invalid' });
  });

  it('denies cross-owner plan, installation, operation and revision access', async () => {
    const { store } = fixture();
    const { item, version } = await published();
    const plan = await store.createPlan(owner, input(item.id, version.id), testHost);
    expect(await store.getPlan(other, plan.id)).toBeNull();
    await expect(store.commit(other, plan.id, 'steal')).rejects.toMatchObject({
      code: 'app_store_not_found'
    });
    const result = await store.commit(owner, plan.id, 'own');
    expect(await store.get(other, result.installation.id)).toBeNull();
    expect(await store.getOperation(other, result.operation.id)).toBeNull();
    expect(await store.list({ ...owner, kind: 'account' })).toEqual([]);
    const claim = await store.claimPreparation(30000, await testScope(store, owner));
    expect(
      await store.completePreparation(
        claim!.id,
        claim!.attempt,
        testReceipt(claim!, evidence),
        await testScope(store, owner)
      )
    ).toBe(true);
    const installed = await store.get(owner, result.installation.id);
    expect(await store.getRevision(other, installed!.effectiveRevisionId!)).toBeNull();
  });

  it('keeps the previous effective revision on failed updates and retries the same operation', async () => {
    const { catalog, store } = fixture();
    const { item, version } = await published();
    const plan = await store.createPlan(owner, input(item.id, version.id), testHost);
    const first = await store.commit(owner, plan.id, 'first');
    const claim = await store.claimPreparation(30000, await testScope(store, owner));
    await store.completePreparation(
      claim!.id,
      claim!.attempt,
      testReceipt(claim!, evidence),
      await testScope(store, owner)
    );
    const previous = await store.get(owner, first.installation.id);
    const next = await catalog.appendVersion(publisher, item.id, {
      label: '2',
      artifactDigest: evidence.reference,
      manifest
    });
    await catalog.publish(publisher, item.id, next.id, 1);
    const update = await store.createPlan(owner, input(item.id, next.id), testHost);
    const accepted = await store.commit(owner, update.id, 'update');
    const pending = await store.claimPreparation(30000, await testScope(store, owner));
    expect(
      await store.failPreparation(
        pending!.id,
        pending!.attempt,
        'download_failed',
        await testScope(store, owner)
      )
    ).toBe(true);
    expect((await store.get(owner, first.installation.id))?.effectiveRevisionId).toBe(
      previous?.effectiveRevisionId
    );
    expect((await store.getOperation(owner, accepted.operation.id))?.phase).toBe('failed');
    expect((await store.retry(owner, accepted.operation.id)).id).toBe(accepted.operation.id);
    const retried = await store.claimPreparation(30000, await testScope(store, owner));
    await store.completePreparation(
      retried!.id,
      retried!.attempt,
      testReceipt(retried!, evidence),
      await testScope(store, owner)
    );
    const updated = await store.get(owner, first.installation.id);
    expect(updated?.effectiveRevisionId).not.toBe(previous?.effectiveRevisionId);
    expect((await store.getRevision(owner, previous!.effectiveRevisionId!))?.planId).toBe(plan.id);
    expect(await store.list(owner)).toHaveLength(1);
  });

  it('rechecks the graph when preparation finishes, rather than activating a revoked version', async () => {
    const { catalog, store } = fixture();
    const { item, version } = await published();
    const plan = await store.createPlan(owner, input(item.id, version.id), testHost);
    const accepted = await store.commit(owner, plan.id, 'install');
    const claim = await store.claimPreparation(30000, await testScope(store, owner));
    await catalog.revokeVersion(publisher, item.id, version.id, 1);
    await expect(
      store.completePreparation(
        claim!.id,
        claim!.attempt,
        testReceipt(claim!, evidence),
        await testScope(store, owner)
      )
    ).rejects.toMatchObject({ code: 'app_store_version_revoked' });
    expect((await store.get(owner, accepted.installation.id))?.effectiveRevisionId).toBeNull();
    expect(
      await store.failPreparation(
        claim!.id,
        claim!.attempt,
        'version_revoked',
        await testScope(store, owner)
      )
    ).toBe(true);
    await expect(store.retry(owner, claim!.id)).rejects.toMatchObject({
      code: 'app_store_version_revoked'
    });
  });

  it('fences immediately on disable, requires cleanup acknowledgment and prepares enable before admission', async () => {
    const { store } = fixture();
    const { installation } = await ready();
    expect(
      await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner))
    ).not.toBeNull();
    const disabled = await store.control(owner, installation.id, {
      action: 'disable',
      expectedRevision: 1,
      idempotencyKey: 'disable'
    });
    expect(disabled.operation).toMatchObject({ action: 'disable', planId: null, phase: 'pending' });
    expect(disabled.installation).toMatchObject({
      desiredState: 'disabled',
      realizationState: 'pending',
      controlRevision: 2
    });
    expect(
      await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner))
    ).toBeNull();
    await expect(
      store.control(other, installation.id, {
        action: 'enable',
        expectedRevision: 2,
        idempotencyKey: 'steal'
      })
    ).rejects.toMatchObject({ code: 'app_store_not_found' });
    const cleanup = (await store.claimPreparation(30000, await testScope(store, owner)))!;
    await store.completePreparation(
      cleanup.id,
      cleanup.attempt,
      testReceipt(cleanup, evidence),
      await testScope(store, owner)
    );
    expect((await store.get(owner, installation.id))?.realizationState).toBe('disabled');
    const enabled = await store.control(owner, installation.id, {
      action: 'enable',
      expectedRevision: 2,
      idempotencyKey: 'enable'
    });
    expect(enabled.installation.realizationState).toBe('pending');
    expect(
      await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner))
    ).toBeNull();
    const prepare = (await store.claimPreparation(30000, await testScope(store, owner)))!;
    expect(prepare.action).toBe('enable');
    await store.completePreparation(
      prepare.id,
      prepare.attempt,
      testReceipt(prepare, evidence),
      await testScope(store, owner)
    );
    expect(
      await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner))
    ).not.toBeNull();
    expect(
      await store.control(owner, installation.id, {
        action: 'disable',
        expectedRevision: 1,
        idempotencyKey: 'disable'
      })
    ).toEqual(disabled);
    await expect(
      store.control(owner, installation.id, {
        action: 'uninstall',
        expectedRevision: 1,
        idempotencyKey: 'disable'
      })
    ).rejects.toMatchObject({ code: 'app_store_idempotency_conflict' });
  });

  it('supersedes in-flight work on uninstall and retains all history through reinstall', async () => {
    const { store } = fixture();
    const { item, version, plan, installation } = await ready();
    const update = await store.createPlan(owner, input(item.id, version.id), testHost);
    const pending = await store.commit(owner, update.id, 'update');
    const stale = (await store.claimPreparation(30000, await testScope(store, owner)))!;
    const removed = await store.control(owner, installation.id, {
      action: 'uninstall',
      expectedRevision: 2,
      idempotencyKey: 'remove'
    });
    expect(removed.installation).toMatchObject({
      desiredState: 'uninstalling',
      realizationState: 'uninstalling',
      effectiveRevisionId: installation.effectiveRevisionId
    });
    expect(
      await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner))
    ).toBeNull();
    expect((await store.getOperation(owner, pending.operation.id))?.phase).toBe('superseded');
    expect(
      await store.completePreparation(
        stale.id,
        stale.attempt,
        testReceipt(stale, evidence),
        await testScope(store, owner)
      )
    ).toBe(false);
    expect(
      await store.renewPreparation(stale.id, stale.attempt, 30000, await testScope(store, owner))
    ).toBe(false);
    expect(
      await store.failPreparation(
        stale.id,
        stale.attempt,
        'late_failure',
        await testScope(store, owner)
      )
    ).toBe(false);
    await expect(store.retry(owner, stale.id)).rejects.toMatchObject({
      code: 'app_store_operation_stale'
    });
    const cleanup = (await store.claimPreparation(30000, await testScope(store, owner)))!;
    await store.completePreparation(
      cleanup.id,
      cleanup.attempt,
      testReceipt(cleanup, evidence),
      await testScope(store, owner)
    );
    expect(await store.get(owner, installation.id)).toMatchObject({
      desiredState: 'uninstalled',
      realizationState: 'uninstalled',
      effectiveRevisionId: null
    });
    expect((await store.getRevision(owner, installation.effectiveRevisionId!))?.planId).toBe(
      plan.id
    );
    const reinstall = await store.createPlan(owner, input(item.id, version.id), testHost);
    const accepted = await store.commit(owner, reinstall.id, 'reinstall');
    expect(accepted.installation.id).not.toBe(installation.id);
    expect(accepted.operation.action).toBe('install');
    expect(accepted.installation.controlRevision).toBe(1);
    expect((await store.get(owner, installation.id))?.desiredState).toBe('uninstalled');
    expect(await store.list(owner)).toHaveLength(2);
  });

  it('keeps effective binding on pending or failed updates, but distinguishes withdrawal and revocation', async () => {
    const { catalog, store } = fixture();
    const { item, version, installation } = await ready();
    const next = await catalog.appendVersion(publisher, item.id, {
      label: '2',
      artifactDigest: evidence.reference,
      manifest
    });
    await catalog.publish(publisher, item.id, next.id, 1);
    const update = await store.createPlan(owner, input(item.id, next.id), testHost);
    await store.commit(owner, update.id, 'update');
    expect(
      (await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner)))?.id
    ).toBe(installation.effectiveRevisionId);
    const claimed = (await store.claimPreparation(30000, await testScope(store, owner)))!;
    await store.failPreparation(
      claimed.id,
      claimed.attempt,
      'cannot_consume',
      await testScope(store, owner)
    );
    expect(
      (await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner)))?.id
    ).toBe(installation.effectiveRevisionId);
    await catalog.withdraw(publisher, item.id, 2);
    expect(
      (await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner)))?.id
    ).toBe(installation.effectiveRevisionId);
    await expect(
      store.createPlan(other, input(item.id, version.id), testHost)
    ).rejects.toMatchObject({
      code: 'app_store_not_found'
    });
    await catalog.revokeVersion(publisher, item.id, version.id, 3);
    expect(
      await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner))
    ).toBeNull();
  });

  it('does not bypass disabled admission with an update and uses only acknowledged configuration', async () => {
    const { store } = fixture();
    const configured = {
      ...manifest,
      configuration: [{ key: 'notify', kind: 'boolean' as const, required: true }]
    };
    const resource = await published(configured);
    const data = {
      ...input(resource.item.id, resource.version.id),
      configuration: [{ itemId: resource.item.id, values: { notify: false } }]
    };
    const plan = await store.createPlan(owner, data, testHost);
    const accepted = await store.commit(owner, plan.id, 'install');
    const first = (await store.claimPreparation(30000, await testScope(store, owner)))!;
    await store.completePreparation(
      first.id,
      first.attempt,
      testReceipt(first, evidence),
      await testScope(store, owner)
    );
    const previous = (await store.get(owner, accepted.installation.id))!;
    await store.control(owner, previous.id, {
      action: 'disable',
      expectedRevision: 1,
      idempotencyKey: 'disable'
    });
    const cleanup = (await store.claimPreparation(30000, await testScope(store, owner)))!;
    await store.completePreparation(
      cleanup.id,
      cleanup.attempt,
      testReceipt(cleanup, evidence),
      await testScope(store, owner)
    );
    const change = await store.createPlan(
      owner,
      {
        ...data,
        versionPolicy: 'follow-installed',
        configuration: [{ itemId: resource.item.id, values: { notify: true } }]
      },
      testHost
    );
    await store.commit(owner, change.id, 'configure');
    expect(
      await store.getAdmittedRevision(owner, previous.id, await testScope(store, owner))
    ).toBeNull();
    expect((await store.getRevision(owner, previous.effectiveRevisionId!))?.planId).toBe(plan.id);
    const consumer = (await store.claimPreparation(30000, await testScope(store, owner)))!;
    expect((await store.getPlan(owner, consumer.planId!))?.graph[0]?.settings).toEqual({
      notify: true
    });
    await store.completePreparation(
      consumer.id,
      consumer.attempt,
      testReceipt(consumer, {
        kind: 'domain',
        reference: 'consumer:configuration:ack'
      }),
      await testScope(store, owner)
    );
    const current = await store.getAdmittedRevision(
      owner,
      previous.id,
      await testScope(store, owner)
    );
    expect(current?.planId).toBe(change.id);
    expect(current?.evidence.reference).toBe('consumer:configuration:ack');
    expect((await store.get(owner, previous.id))?.versionPolicy).toBe('follow-installed');
  });

  it('rejects overlapping candidates and controls with stale revisions and invalid lease bounds', async () => {
    const { store } = fixture();
    const { item, version } = await published();
    const plan = await store.createPlan(owner, input(item.id, version.id), testHost);
    const accepted = await store.commit(owner, plan.id, 'install');
    const second = await store.createPlan(owner, input(item.id, version.id), testHost);
    await expect(store.commit(owner, second.id, 'overlap')).rejects.toMatchObject({
      code: 'app_store_operation_pending'
    });
    await expect(
      store.control(owner, accepted.installation.id, {
        action: 'disable',
        expectedRevision: 2,
        idempotencyKey: 'stale'
      })
    ).rejects.toMatchObject({ code: 'app_store_revision_conflict' });
    await expect(store.claimPreparation(999, await testScope(store, owner))).rejects.toMatchObject({
      code: 'app_store_invalid'
    });
    await expect(
      store.claimPreparation(300001, await testScope(store, owner))
    ).rejects.toMatchObject({
      code: 'app_store_invalid'
    });
    const claim = (await store.claimPreparation(1000, await testScope(store, owner)))!;
    fixture().setNow(new Date('2026-10-31T08:00:01Z'));
    expect(
      await store.renewPreparation(claim.id, claim.attempt, 1000, await testScope(store, owner))
    ).toBe(false);
    expect(
      await store.failPreparation(claim.id, claim.attempt, 'late', await testScope(store, owner))
    ).toBe(false);
  });

  it('protects sealed declarations without assuming all system apps are infrastructure', async () => {
    const { store } = fixture();
    const { installation } = await ready({ ...manifest, systemEssential: true });
    await expect(
      store.control(owner, installation.id, {
        action: 'disable',
        expectedRevision: 1,
        idempotencyKey: 'disable'
      })
    ).rejects.toMatchObject({ code: 'app_store_system_essential' });
    await expect(
      store.control(owner, installation.id, {
        action: 'uninstall',
        expectedRevision: 1,
        idempotencyKey: 'remove'
      })
    ).rejects.toMatchObject({ code: 'app_store_system_essential' });
    expect(
      await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner))
    ).not.toBeNull();
  });

  it('accepts owner private publications, rejects foreign private/drafts and separates owner kinds', async () => {
    const { catalog, store } = fixture();
    const item = await catalog.createItem(owner, {
      kind: 'plugin',
      name: 'Private',
      summary: '',
      publisherName: 'Local',
      visibility: 'owner'
    });
    const version = await catalog.appendVersion(owner, item.id, {
      label: '1',
      artifactDigest: evidence.reference,
      manifest
    });
    await expect(
      store.createPlan(owner, input(item.id, version.id), testHost)
    ).rejects.toMatchObject({
      code: 'app_store_unpublished'
    });
    await catalog.publish(owner, item.id, version.id, 0);
    await expect(
      store.createPlan(other, input(item.id, version.id), testHost)
    ).rejects.toMatchObject({
      code: 'app_store_not_found'
    });
    const plan = await store.createPlan(owner, input(item.id, version.id), testHost);
    const accepted = await store.commit(owner, plan.id, 'install');
    expect(await store.getPlan({ ...owner, kind: 'account' }, plan.id)).toBeNull();
    expect(await store.get({ ...owner, kind: 'account' }, accepted.installation.id)).toBeNull();
  });

  it('rejects conflicting dependency versions, undeclared per-item settings and oversized graphs', async () => {
    const { catalog, store } = fixture();
    const dependency = await published();
    const second = await catalog.appendVersion(publisher, dependency.item.id, {
      label: '2',
      artifactDigest: evidence.reference,
      manifest
    });
    await catalog.publish(publisher, dependency.item.id, second.id, 1);
    const root = await published({
      ...manifest,
      dependencies: [
        { itemId: dependency.item.id, versionId: dependency.version.id },
        { itemId: dependency.item.id, versionId: second.id }
      ]
    });
    await expect(
      store.createPlan(owner, input(root.item.id, root.version.id), testHost)
    ).rejects.toMatchObject({ code: 'app_store_dependency_invalid' });
    await expect(
      store.createPlan(
        owner,
        {
          ...input(dependency.item.id, second.id),
          configuration: [{ itemId: newEntityId(), values: {} }]
        },
        testHost
      )
    ).rejects.toMatchObject({ code: 'app_store_configuration_invalid' });
    await expect(
      store.createPlan(
        owner,
        {
          ...input(dependency.item.id, second.id),
          configuration: [
            { itemId: dependency.item.id, values: {} },
            { itemId: dependency.item.id, values: {} }
          ]
        },
        testHost
      )
    ).rejects.toMatchObject({ code: 'app_store_configuration_invalid' });
    let tail = dependency;
    for (let count = 1; count < 129; count++)
      tail = await published({
        ...manifest,
        dependencies: [{ itemId: tail.item.id, versionId: tail.version.id }]
      });
    await expect(
      store.createPlan(owner, input(tail.item.id, tail.version.id), testHost)
    ).rejects.toMatchObject({ code: 'app_store_dependency_invalid' });
  });

  it('requires a visible published head again when committing a tombstone reinstall', async () => {
    const { catalog, store } = fixture();
    const { item, version, installation } = await ready();
    await store.control(owner, installation.id, {
      action: 'uninstall',
      expectedRevision: 1,
      idempotencyKey: 'remove'
    });
    const cleanup = (await store.claimPreparation(30000, await testScope(store, owner)))!;
    await store.completePreparation(
      cleanup.id,
      cleanup.attempt,
      testReceipt(cleanup, evidence),
      await testScope(store, owner)
    );
    const plan = await store.createPlan(owner, input(item.id, version.id), testHost);
    expect(plan.installationId).toBeNull();
    expect(plan.requiresPublishedHead).toBe(true);
    await catalog.withdraw(publisher, item.id, 1);
    await expect(store.commit(owner, plan.id, 'reinstall')).rejects.toMatchObject({
      code: 'app_store_not_found'
    });
    expect((await store.get(owner, installation.id))?.desiredState).toBe('uninstalled');
  });

  it('does not give a failed first installation withdrawal resilience', async () => {
    const { catalog, store } = fixture();
    const { item, version } = await published();
    const plan = await store.createPlan(owner, input(item.id, version.id), testHost);
    const accepted = await store.commit(owner, plan.id, 'first');
    const attempt = (await store.claimPreparation(30000, await testScope(store, owner)))!;
    await store.failPreparation(
      attempt.id,
      attempt.attempt,
      'prepare_failed',
      await testScope(store, owner)
    );
    expect((await store.get(owner, accepted.installation.id))?.effectiveRevisionId).toBeNull();
    await catalog.withdraw(publisher, item.id, 1);
    await expect(store.retry(owner, attempt.id)).rejects.toMatchObject({
      code: 'app_store_not_found'
    });
    await expect(
      store.createPlan(owner, input(item.id, version.id), testHost)
    ).rejects.toMatchObject({
      code: 'app_store_not_found'
    });
    expect((await store.getOperation(owner, attempt.id))?.phase).toBe('failed');
  });

  it('rechecks the head when replacing a failed first installation intent', async () => {
    const { catalog, store } = fixture();
    const { item, version } = await published();
    const first = await store.createPlan(owner, input(item.id, version.id), testHost);
    const accepted = await store.commit(owner, first.id, 'first');
    const attempt = (await store.claimPreparation(30000, await testScope(store, owner)))!;
    await store.failPreparation(
      attempt.id,
      attempt.attempt,
      'prepare_failed',
      await testScope(store, owner)
    );
    const replacement = await store.createPlan(owner, input(item.id, version.id), testHost);
    expect(replacement.requiresPublishedHead).toBe(true);
    await catalog.withdraw(publisher, item.id, 1);
    await expect(store.commit(owner, replacement.id, 'replacement')).rejects.toMatchObject({
      code: 'app_store_not_found'
    });
    expect((await store.get(owner, accepted.installation.id))?.operationId).toBe(attempt.id);
  });

  it('requires a published head for a newly acquired version while preserving the exact effective version', async () => {
    const { catalog, store } = fixture();
    const { item, version, installation } = await ready();
    const next = await catalog.appendVersion(publisher, item.id, {
      label: '2',
      artifactDigest: evidence.reference,
      manifest
    });
    await catalog.publish(publisher, item.id, next.id, 1);
    const update = await store.createPlan(owner, input(item.id, next.id), testHost);
    expect(update.requiresPublishedHead).toBe(true);
    await catalog.withdraw(publisher, item.id, 2);
    await expect(store.commit(owner, update.id, 'update')).rejects.toMatchObject({
      code: 'app_store_not_found'
    });
    await expect(store.createPlan(owner, input(item.id, next.id), testHost)).rejects.toMatchObject({
      code: 'app_store_not_found'
    });
    const retained = await store.createPlan(owner, input(item.id, version.id), testHost);
    expect(retained.requiresPublishedHead).toBe(false);
    expect(
      (await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner)))?.id
    ).toBe(installation.effectiveRevisionId);
    await catalog.revokeVersion(publisher, item.id, version.id, 3);
    expect(
      await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner))
    ).toBeNull();
    await expect(store.commit(owner, retained.id, 'retained')).rejects.toMatchObject({
      code: 'app_store_version_revoked'
    });
  });

  it('does not extend effective graph withdrawal resilience to a new dependency during update', async () => {
    const { catalog, store } = fixture();
    const { item, installation } = await ready();
    const dependency = await published();
    const next = await catalog.appendVersion(publisher, item.id, {
      label: '2',
      artifactDigest: evidence.reference,
      manifest: {
        ...manifest,
        dependencies: [{ itemId: dependency.item.id, versionId: dependency.version.id }]
      }
    });
    await catalog.publish(publisher, item.id, next.id, 1);
    const update = await store.createPlan(owner, input(item.id, next.id), testHost);
    expect(update.requiresPublishedHead).toBe(true);
    await catalog.withdraw(publisher, dependency.item.id, 1);
    await expect(store.commit(owner, update.id, 'update')).rejects.toMatchObject({
      code: 'app_store_not_found'
    });
    await expect(store.createPlan(owner, input(item.id, next.id), testHost)).rejects.toMatchObject({
      code: 'app_store_not_found'
    });
    expect(
      (await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner)))?.id
    ).toBe(installation.effectiveRevisionId);
    await catalog.publish(publisher, dependency.item.id, dependency.version.id, 2);
    const accepted = await store.commit(owner, update.id, 'update');
    await catalog.withdraw(publisher, dependency.item.id, 3);
    expect(await store.claimPreparation(30000, await testScope(store, owner))).toBeNull();
    expect((await store.getOperation(owner, accepted.operation.id))?.phase).toBe('failed');
    await expect(store.retry(owner, accepted.operation.id)).rejects.toMatchObject({
      code: 'app_store_not_found'
    });
    await catalog.publish(publisher, dependency.item.id, dependency.version.id, 4);
    await store.retry(owner, accepted.operation.id);
    const consumed = (await store.claimPreparation(30000, await testScope(store, owner)))!;
    await store.completePreparation(
      consumed.id,
      consumed.attempt,
      testReceipt(consumed, evidence),
      await testScope(store, owner)
    );
    await catalog.withdraw(publisher, dependency.item.id, 5);
    expect(
      (await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner)))
        ?.planId
    ).toBe(update.id);
    await catalog.revokeVersion(publisher, dependency.item.id, dependency.version.id, 6);
    expect(
      await store.getAdmittedRevision(owner, installation.id, await testScope(store, owner))
    ).toBeNull();
  });
}

export function appStoreCatalogConformance(fixture: () => AppStoreFixture): void {
  const owner: AppStoreOwner = { kind: 'local-owner', id: newEntityId() };
  const other: AppStoreOwner = { kind: 'local-owner', id: newEntityId() };
  const input = {
    kind: 'external-app' as const,
    name: '飞书',
    summary: '日程与消息',
    publisherName: 'KeeCo',
    visibility: 'owner' as const
  };
  const release: AppStoreVersionInput = {
    label: '1.0.0',
    artifactDigest: `sha256:${'a'.repeat(64)}`,
    manifest: {
      schemaVersion: 1,
      hosts: ['desktop'],
      permissions: ['calendar.read'],
      capabilities: [
        {
          key: 'calendar',
          name: '日程读取',
          systemApp: 'calendar',
          role: 'source',
          operations: ['read-events']
        }
      ]
    }
  };

  it('separates private ownership, owner kind and public visibility from management', async () => {
    const { catalog } = fixture();
    const privateItem = await catalog.createItem(owner, input);
    expect(await catalog.getItem(other, privateItem.id)).toBeNull();
    expect(await catalog.getItem({ ...owner, kind: 'account' }, privateItem.id)).toBeNull();
    expect(await catalog.listItems(other)).toEqual([]);
    const publicItem = await catalog.createItem(owner, { ...input, visibility: 'public' });
    const version = await catalog.appendVersion(owner, publicItem.id, release);
    expect(await catalog.getItem(other, publicItem.id)).toBeNull();
    expect(await catalog.getVersion(other, publicItem.id, version.id)).toBeNull();
    await catalog.publish(owner, publicItem.id, version.id, 0);
    expect(await catalog.getItem(other, publicItem.id)).not.toBeNull();
    expect(await catalog.getVersion(other, publicItem.id, version.id)).toEqual(version);
    await expect(
      catalog.appendVersion(other, publicItem.id, { ...release, label: '2' })
    ).rejects.toMatchObject({ code: 'app_store_not_found' });
    await expect(catalog.withdraw(other, publicItem.id, 1)).rejects.toMatchObject({
      code: 'app_store_not_found'
    });
  });

  it('deduplicates identical version submissions without accepting changed immutable bytes', async () => {
    const { catalog } = fixture();
    const item = await catalog.createItem(owner, input);
    const [first, second] = await Promise.all([
      catalog.appendVersion(owner, item.id, release),
      catalog.appendVersion(owner, item.id, release)
    ]);
    expect(first).toEqual(second);
    await expect(
      catalog.appendVersion(owner, item.id, {
        ...release,
        artifactDigest: `sha256:${'b'.repeat(64)}`
      })
    ).rejects.toMatchObject({ code: 'app_store_version_conflict' });
    await expect(
      catalog.appendVersion(owner, item.id, {
        ...release,
        manifest: { ...release.manifest, permissions: ['calendar.write'] }
      })
    ).rejects.toMatchObject({ code: 'app_store_version_conflict' });
    expect(await catalog.getVersion(owner, item.id, first.id)).toEqual(first);
  });

  it('does not merge publishers or same-name entries by content digest', async () => {
    const { catalog } = fixture();
    const first = await catalog.createItem(owner, input);
    const second = await catalog.createItem(other, input);
    const a = await catalog.appendVersion(owner, first.id, release);
    const b = await catalog.appendVersion(other, second.id, release);
    expect(first.id).not.toBe(second.id);
    expect(a.id).not.toBe(b.id);
    await expect(catalog.publish(owner, first.id, b.id, 0)).rejects.toMatchObject({
      code: 'app_store_not_found'
    });
  });

  it('atomically fences concurrent release-head updates and retains historical versions', async () => {
    const { catalog } = fixture();
    const item = await catalog.createItem(owner, input);
    const a = await catalog.appendVersion(owner, item.id, release);
    const b = await catalog.appendVersion(owner, item.id, { ...release, label: '2.0.0' });
    const results = await Promise.allSettled([
      catalog.publish(owner, item.id, a.id, 0),
      catalog.publish(owner, item.id, b.id, 0)
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')[0]).toMatchObject({
      reason: { code: 'app_store_revision_conflict' }
    });
    expect((await catalog.getItem(owner, item.id))?.head.revision).toBe(1);
    expect(await catalog.getVersion(owner, item.id, a.id)).toEqual(a);
    expect(await catalog.getVersion(owner, item.id, b.id)).toEqual(b);
  });

  it('withdraws without deleting versions and revokes without silently falling back', async () => {
    const { catalog } = fixture();
    const item = await catalog.createItem(owner, { ...input, visibility: 'public' });
    const a = await catalog.appendVersion(owner, item.id, release);
    const b = await catalog.appendVersion(owner, item.id, { ...release, label: '2.0.0' });
    await catalog.publish(owner, item.id, a.id, 0);
    await catalog.publish(owner, item.id, b.id, 1);
    const revoked = await catalog.revokeVersion(owner, item.id, b.id, 2);
    expect(revoked.head).toEqual({ versionId: null, revision: 3 });
    expect(await catalog.getItem(other, item.id)).toBeNull();
    await expect(catalog.publish(owner, item.id, b.id, 3)).rejects.toMatchObject({
      code: 'app_store_version_revoked'
    });
    expect((await catalog.getItem(owner, item.id))?.head).toEqual(revoked.head);
    await catalog.publish(owner, item.id, a.id, 3);
    const withdrawn = await catalog.withdraw(owner, item.id, 4);
    expect(withdrawn.head).toEqual({ versionId: null, revision: 5 });
    expect(await catalog.getVersion(owner, item.id, a.id)).toEqual(a);
    expect((await catalog.getVersion(owner, item.id, b.id))?.revokedAt).not.toBeNull();
  });

  it('does not expose unpublished candidate versions through a public item', async () => {
    const { catalog } = fixture();
    const item = await catalog.createItem(owner, { ...input, visibility: 'public' });
    const a = await catalog.appendVersion(owner, item.id, release);
    await catalog.publish(owner, item.id, a.id, 0);
    const candidate = await catalog.appendVersion(owner, item.id, { ...release, label: '2.0.0' });
    expect(await catalog.getVersion(other, item.id, candidate.id)).toBeNull();
    expect(await catalog.getVersion(owner, item.id, candidate.id)).toEqual(candidate);
  });

  it('rejects invalid identities and unexpected fields before writing', async () => {
    const { catalog } = fixture();
    await expect(catalog.createItem({ ...owner, id: 'default' }, input)).rejects.toMatchObject({
      code: 'app_store_invalid'
    });
    await expect(
      catalog.createItem(owner, { ...input, token: 'not-a-setting' } as typeof input)
    ).rejects.toMatchObject({ code: 'app_store_invalid' });
    expect(await catalog.listItems(owner)).toEqual([]);
  });

  it('supports catalog and installation for every kind with owner-kind identity isolation', async () => {
    const { catalog, store } = fixture();
    const collision: AppStoreOwner = { kind: 'account', id: other.id };
    for (const kind of appStoreKinds) {
      const item = await catalog.createItem(owner, { ...input, kind, visibility: 'public' });
      const version = await catalog.appendVersion(owner, item.id, release);
      await catalog.publish(owner, item.id, version.id, 0);
      expect(isEntityId(item.id) && isEntityId(version.id)).toBe(true);
      expect(await catalog.listItems(other, kind)).toHaveLength(1);
      const data = {
        itemId: item.id,
        versionId: version.id,
        host: 'desktop' as const,
        versionPolicy: 'fixed' as const,
        configuration: []
      };
      const first = await store.createPlan(other, data, testHost),
        second = await store.createPlan(collision, data, testHost);
      const a = await store.commit(other, first.id, kind),
        b = await store.commit(collision, second.id, kind);
      expect(a.installation.id).not.toBe(b.installation.id);
      expect(await store.get(collision, a.installation.id)).toBeNull();
      expect(await store.getPlan(collision, first.id)).toBeNull();
      expect(await store.getOperation(collision, a.operation.id)).toBeNull();
    }
    expect(await catalog.listItems(other)).toHaveLength(8);
    expect(await store.list(other)).toHaveLength(8);
    expect(await store.list(collision)).toHaveLength(8);
  });
}
