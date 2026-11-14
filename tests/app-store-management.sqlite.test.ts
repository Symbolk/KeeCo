import { testHost, testScope } from './helpers/app-store-preparation.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, afterEach, it, expect } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { appStorePlanInputSchema, type AppStoreItemInput } from '@keeco/contracts';
import {
  AppStoreError,
  SqliteAppStoreCatalog,
  SqliteAppStoreInstallations,
  AppStoreManagementService
} from '../packages/app-store/dist/index.js';
let directory: string, db: SqliteDatabase;
let catalog: SqliteAppStoreCatalog, service: AppStoreManagementService;
const owner = { kind: 'account' as const, id: newEntityId() };
const itemInput = {
  kind: 'skill' as const,
  name: 'Calendar',
  summary: 'Schedule',
  publisherName: 'KeeCo',
  visibility: 'public' as const
};
const versionInput = {
  label: '1',
  artifactDigest: `sha256:${'a'.repeat(64)}`,
  manifest: {
    schemaVersion: 1 as const,
    hosts: ['desktop' as const],
    capabilities: [],
    permissions: []
  }
};
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'store-management-'));
  db = await SqliteDatabase.open(join(directory, 'store.sqlite'));
  catalog = await SqliteAppStoreCatalog.open(db);
  service = new AppStoreManagementService(catalog, await SqliteAppStoreInstallations.open(db), {});
});
afterEach(async () => {
  await db?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});
it('does not expose owner drafts in browsing and fails closed without publication proof', async () => {
  const item = await service.createItem(owner, itemInput);
  const version = await service.appendVersion(owner, item.id, versionInput);
  expect(await service.browse(owner, {})).toEqual([]);
  await expect(service.publish(owner, item.id, version.id, 0)).rejects.toMatchObject({
    code: 'app_store_unavailable'
  });
  expect((await catalog.getItem(owner, item.id))?.head.versionId).toBeNull();
});
it('does not infer protocol exclusion or a trusted brand from an external application name', async () => {
  service = new AppStoreManagementService(catalog, await SqliteAppStoreInstallations.open(db), {
    publication: { verify: async (binding) => policyEvidence(binding) }
  });
  for (const name of ['飞书', 'HTTP 服务']) {
    const item = await service.createItem(owner, { ...itemInput, kind: 'external-app', name });
    const version = await service.appendVersion(owner, item.id, versionInput);
    await service.publish(owner, item.id, version.id, 0);
    const detail = await service.detail(owner, item.id);
    expect(detail.brandKey).toBeUndefined();
    expect(detail.catalogListed).toBeUndefined();
  }
  expect(
    (await service.browse(owner, { category: 'external-app' })).map(({ item }) => item.name)
  ).toEqual(['飞书', 'HTTP 服务']);
});
it('rejects user-selected sealed infrastructure before version append', async () => {
  const item = await service.createItem(owner, itemInput);
  await expect(
    service.appendVersion(owner, item.id, {
      ...versionInput,
      manifest: { ...versionInput.manifest, systemEssential: true }
    })
  ).rejects.toMatchObject({ code: 'app_store_forbidden' });
});

it('projects the current supported host without assuming desktop on mobile', async () => {
  let available = true;
  const target = {
    kind: 'local-device' as const,
    host: 'mobile' as const,
    hostId: testHost.hostId
  };
  service = new AppStoreManagementService(catalog, await SqliteAppStoreInstallations.open(db), {
    publication: { verify: async (binding) => policyEvidence(binding) },
    host: {
      resolve: async (_owner, host) => (available && host === 'mobile' ? target : null),
      requireSupported: async (_owner, input, resolved) => {
        expect(input.host).toBe('mobile');
        expect(resolved).toEqual(target);
      }
    }
  });
  const item = await service.createItem(owner, itemInput);
  const version = await service.appendVersion(owner, item.id, {
    ...versionInput,
    manifest: { ...versionInput.manifest, hosts: ['desktop', 'mobile', 'web'] }
  });
  await service.publish(owner, item.id, version.id, 0);
  expect(await service.detail(owner, item.id)).toMatchObject({
    installAvailable: true,
    installationHosts: ['mobile']
  });
  available = false;
  expect(await service.detail(owner, item.id)).toMatchObject({
    installAvailable: false,
    installationHosts: []
  });
});

it('checks host support independently of required installation configuration', async () => {
  let supported = true;
  const supportInput = appStorePlanInputSchema.pick({ itemId: true, versionId: true, host: true });
  service = new AppStoreManagementService(catalog, await SqliteAppStoreInstallations.open(db), {
    publication: { verify: async (binding) => policyEvidence(binding) },
    host: {
      resolve: async () => testHost,
      requireSupported: async (_owner, input) => {
        // A host capability probe accepts identity and target, never a fictitious
        // user configuration or version preference from a read-only detail view.
        supportInput.parse(input);
        if (!supported) throw new AppStoreError('app_store_host_unavailable');
      }
    }
  });
  const item = await service.createItem(owner, itemInput);
  const version = await service.appendVersion(owner, item.id, {
    ...versionInput,
    manifest: {
      ...versionInput.manifest,
      configuration: [{ key: 'language', kind: 'string', required: true }]
    }
  });
  await service.publish(owner, item.id, version.id, 0);
  expect(await service.detail(owner, item.id)).toMatchObject({ installAvailable: true });
  const command = {
    itemId: item.id,
    versionId: version.id,
    host: 'desktop' as const,
    versionPolicy: 'fixed' as const,
    configuration: []
  };
  await expect(service.createPlan(owner, command)).rejects.toMatchObject({
    code: 'app_store_configuration_invalid'
  });
  expect(
    (
      await service.createPlan(owner, {
        ...command,
        configuration: [{ itemId: item.id, values: { language: 'zh-CN' } }]
      })
    ).graph[0]?.settings
  ).toEqual({ language: 'zh-CN' });
  supported = false;
  expect(await service.detail(owner, item.id)).toMatchObject({ installAvailable: false });
  await expect(service.createPlan(owner, command)).rejects.toMatchObject({
    code: 'app_store_host_unavailable'
  });
});

import { policyEvidence } from './helpers/app-store-admission.js';
import type {
  AppStorePublicationEvidence,
  AppStorePublicationBinding
} from '../packages/app-store/dist/index.js';
async function withPolicy(change?: (e: AppStorePublicationEvidence) => void) {
  service = new AppStoreManagementService(catalog, await SqliteAppStoreInstallations.open(db), {
    publication: {
      async verify(binding: AppStorePublicationBinding) {
        const e = policyEvidence(binding);
        change?.(e);
        return e;
      }
    }
  });
  const item = await service.createItem(owner, itemInput),
    version = await service.appendVersion(owner, item.id, versionInput);
  return { item, version };
}
it('publishes bound durable proof and keeps draft management private', async () => {
  const { item, version } = await withPolicy();
  await service.publish(owner, item.id, version.id, 0);
  expect(await service.browse(owner, { search: 'schedule' })).toHaveLength(1);
  const proof = await service.admission(owner, item.id, 1);
  expect(proof?.evidence.binding.versionId).toBe(version.id);
  await db.close();
  db = await SqliteDatabase.open(join(directory, 'store.sqlite'));
  catalog = await SqliteAppStoreCatalog.open(db);
  expect(await catalog.getAdmission(owner, item.id, 1)).toEqual(proof);
  await expect(
    catalog.getAdmission({ ...owner, kind: 'local-owner' }, item.id, 1)
  ).rejects.toMatchObject({ code: 'app_store_not_found' });
});
it('projects mutation actions from provenance instead of category labels', async () => {
  const { item, version } = await withPolicy();
  expect(await service.managementDetail(owner, item.id)).toMatchObject({
    actions: {
      appendVersion: true,
      withdraw: true,
      revokeVersion: true,
      publishVersionIds: [version.id]
    }
  });
  const evidence = policyEvidence(await publicationBinding(catalog, owner, item.id, version.id));
  evidence.source = 'native-infrastructure';
  await catalog.publishAdmitted(owner, item.id, version.id, 0, {
    id: newEntityId(),
    acceptedAt: new Date().toISOString(),
    evidence
  });
  expect(await service.managementDetail(owner, item.id)).toMatchObject({
    actions: { appendVersion: false, withdraw: false, revokeVersion: false, publishVersionIds: [] }
  });
});
it('pages every matching publication beyond 100 entries without depending on a retained cursor row', async () => {
  service = new AppStoreManagementService(catalog, await SqliteAppStoreInstallations.open(db), {
    publication: { verify: async (binding) => policyEvidence(binding) }
  });
  const published: { itemId: string; versionId: string }[] = [];
  for (let index = 0; index < 103; index++) {
    const item = await service.createItem(owner, { ...itemInput, name: `Entry ${103 - index}` });
    const version = await service.appendVersion(owner, item.id, versionInput);
    await service.publish(owner, item.id, version.id, 0);
    published.push({ itemId: item.id, versionId: version.id });
  }
  const first = await service.browse(owner, { category: 'skill', search: 'Schedule', limit: 100 });
  expect(first.map((entry) => entry.item.id)).toEqual(
    published.slice(0, 100).map((entry) => entry.itemId)
  );
  const after = first.at(-1)!.item.id;
  await catalog.withdraw(owner, after, 1);
  const rest = await service.browse(owner, {
    category: 'skill',
    search: 'Schedule',
    limit: 100,
    after
  });
  expect(rest.map((entry) => entry.item.id)).toEqual(
    published.slice(100).map((entry) => entry.itemId)
  );
  expect(await service.browse(owner, { limit: 100, after: rest.at(-1)!.item.id })).toEqual([]);
  expect(await service.browse(owner, { search: 'No matching entry', after })).toEqual([]);
});
it('does not count foreign private or nonmatching publications toward page boundaries', async () => {
  service = new AppStoreManagementService(catalog, await SqliteAppStoreInstallations.open(db), {
    publication: { verify: async (binding) => policyEvidence(binding) }
  });
  const publish = async (publisher: typeof owner, input: AppStoreItemInput) => {
    const item = await service.createItem(publisher, input);
    const version = await service.appendVersion(publisher, item.id, versionInput);
    await service.publish(publisher, item.id, version.id, 0);
    return item.id;
  };
  const first = await publish(owner, itemInput);
  const foreign = { ...owner, id: newEntityId() };
  const hidden = await publish(foreign, { ...itemInput, visibility: 'owner' });
  await publish(owner, { ...itemInput, summary: 'Unrelated', name: 'Unrelated' });
  await publish(owner, { ...itemInput, kind: 'model' });
  const last = await publish(owner, itemInput);
  const query = { category: 'skill', search: 'Schedule', limit: 1 };
  expect((await service.browse(owner, query)).map((entry) => entry.item.id)).toEqual([first]);
  expect(
    (await service.browse(owner, { ...query, after: first })).map((entry) => entry.item.id)
  ).toEqual([last]);
  // A foreign cursor is only an ordering bound, never an alternate owner selector.
  expect(
    (await service.browse(owner, { ...query, after: hidden })).map((entry) => entry.item.id)
  ).toEqual([last]);
});
it.each([
  'revoked',
  'expired',
  'version',
  'manifest',
  'closure',
  'external-pending',
  'external-failed',
  'external-timeout',
  'external-unsupported',
  'external-expired',
  'third-party'
])('denies %s publication evidence before changing head', async (reason) => {
  const { item, version } = await withPolicy((e) => {
    if (reason === 'revoked') e.revoked = true;
    if (reason === 'expired' || reason === 'external-expired')
      e.expiresAt = new Date(0).toISOString();
    if (reason === 'version') e.binding = { ...e.binding, versionId: newEntityId() };
    if (reason === 'manifest')
      e.binding = { ...e.binding, manifestDigest: `sha256:${'b'.repeat(64)}` };
    if (reason === 'closure')
      e.binding = { ...e.binding, closureDigest: `sha256:${'c'.repeat(64)}` };
    if (reason.startsWith('external')) {
      e.source = 'external';
      e.scan = {
        outcome: reason.split('-')[1] as 'pending',
        reference: 'policy-scan',
        rulesVersion: 'rules1',
        completedAt: e.issuedAt,
        closureDigest: e.binding.closureDigest
      };
    }
    if (reason === 'third-party') e.containsThirdPartyExecutable = true;
  });
  await expect(service.publish(owner, item.id, version.id, 0)).rejects.toMatchObject({
    code: 'app_store_admission_denied'
  });
  expect((await catalog.getItem(owner, item.id))?.head.versionId).toBeNull();
  expect(await catalog.getAdmission(owner, item.id, 1)).toBeNull();
});
it('rejects a dependency revoked while the verifier runs', async () => {
  const dep = await withPolicy();
  await service.publish(owner, dep.item.id, dep.version.id, 0);
  const item = await service.createItem(owner, itemInput),
    version = await service.appendVersion(owner, item.id, {
      ...versionInput,
      manifest: {
        ...versionInput.manifest,
        dependencies: [{ itemId: dep.item.id, versionId: dep.version.id }]
      }
    });
  service = new AppStoreManagementService(catalog, await SqliteAppStoreInstallations.open(db), {
    publication: {
      async verify(binding) {
        await catalog.revokeVersion(owner, dep.item.id, dep.version.id, 1);
        return policyEvidence(binding);
      }
    }
  });
  await expect(service.publish(owner, item.id, version.id, 0)).rejects.toMatchObject({
    code: 'app_store_version_revoked'
  });
  expect((await catalog.getItem(owner, item.id))?.head.versionId).toBeNull();
});
it('rolls head and evidence back together when insertion fails', async () => {
  const { item, version } = await withPolicy();
  await db.transaction([
    {
      sql: `CREATE TRIGGER admission_failure BEFORE INSERT ON plugin_resource_publication_admissions BEGIN SELECT RAISE(ABORT,'deliberate_test_failure'); END`
    }
  ]);
  await expect(service.publish(owner, item.id, version.id, 0)).rejects.toThrow();
  expect((await catalog.getItem(owner, item.id))?.head.versionId).toBeNull();
  expect(await catalog.getAdmission(owner, item.id, 1)).toBeNull();
});
it('secret references fail closed and accepted commands replay without new authorization work', async () => {
  let allowed = true;
  const secretChecks: unknown[][] = [];
  const store = await SqliteAppStoreInstallations.open(db);
  service = new AppStoreManagementService(catalog, store, {
    publication: { verify: async (b) => policyEvidence(b) },
    secrets: {
      authorize: async (...args: unknown[]) => {
        secretChecks.push(args);
        return allowed;
      }
    }
  });
  const item = await service.createItem(owner, itemInput),
    version = await service.appendVersion(owner, item.id, {
      ...versionInput,
      manifest: {
        ...versionInput.manifest,
        configuration: [{ key: 'credential', kind: 'secret-reference', required: true }]
      }
    });
  await service.publish(owner, item.id, version.id, 0);
  const command = {
    itemId: item.id,
    versionId: version.id,
    host: 'desktop' as const,
    versionPolicy: 'fixed' as const,
    configuration: [{ itemId: item.id, values: { credential: { secretRef: newEntityId() } } }]
  };
  const plan = await service.createPlan(owner, command, testHost);
  expect(secretChecks[0]?.[2]).toEqual([
    {
      itemId: item.id,
      configurationKey: 'credential',
      secretRef: command.configuration[0]!.values.credential.secretRef
    }
  ]);
  allowed = false;
  await expect(service.commit(owner, plan.id, 'first')).rejects.toMatchObject({
    code: 'app_store_forbidden'
  });
  allowed = true;
  const result = await service.commit(owner, plan.id, 'first');
  allowed = false;
  expect(await service.commit(owner, plan.id, 'first')).toEqual(result);
  const claimed = await store.claimPreparation(1000, await testScope(store, owner));
  await store.failPreparation(
    claimed!.id,
    claimed!.attempt,
    'test_policy_failure',
    await testScope(store, owner)
  );
  await expect(service.retry(owner, result.operation.id)).rejects.toMatchObject({
    code: 'app_store_forbidden'
  });
  service = new AppStoreManagementService(catalog, store, {});
  await expect(service.createPlan(owner, command, testHost)).rejects.toMatchObject({
    code: 'app_store_unavailable'
  });
});
it('enterprise authorizer requires live account membership for every request', async () => {
  let allowed = true;
  const enterpriseId = newEntityId();
  service = new AppStoreManagementService(catalog, await SqliteAppStoreInstallations.open(db), {
    enterprise: { authorize: async () => allowed }
  });
  expect(await service.resolveOwner({ owner }, enterpriseId)).toEqual({
    kind: 'enterprise',
    id: enterpriseId
  });
  allowed = false;
  await expect(service.resolveOwner({ owner }, enterpriseId)).rejects.toMatchObject({
    code: 'app_store_forbidden'
  });
  await expect(
    service.resolveOwner({ owner: { ...owner, kind: 'local-owner' } }, enterpriseId)
  ).rejects.toMatchObject({ code: 'app_store_forbidden' });
});

import { publicationBinding } from '../packages/app-store/dist/index.js';
it('keeps native infrastructure management internal even after the current head is withdrawn', async () => {
  const { item, version } = await withPolicy();
  const binding = await publicationBinding(catalog, owner, item.id, version.id),
    evidence = policyEvidence(binding);
  evidence.source = 'native-infrastructure';
  await catalog.publishAdmitted(owner, item.id, version.id, 0, {
    id: newEntityId(),
    acceptedAt: new Date().toISOString(),
    evidence
  });
  await expect(
    service.appendVersion(owner, item.id, { ...versionInput, label: '2' })
  ).rejects.toMatchObject({ code: 'app_store_forbidden' });
  await expect(service.publish(owner, item.id, version.id, 1)).rejects.toMatchObject({
    code: 'app_store_forbidden'
  });
  await expect(service.withdraw(owner, item.id, 1)).rejects.toMatchObject({
    code: 'app_store_forbidden'
  });
  await expect(service.revoke(owner, item.id, version.id, 1)).rejects.toMatchObject({
    code: 'app_store_forbidden'
  });
  await catalog.withdraw(owner, item.id, 1);
  await expect(
    service.appendVersion(owner, item.id, { ...versionInput, label: '2' })
  ).rejects.toMatchObject({ code: 'app_store_forbidden' });
});
it('rechecks native protection inside the repository coordination boundary', async () => {
  const { item, version } = await withPolicy();
  const evidence = policyEvidence(await publicationBinding(catalog, owner, item.id, version.id));
  evidence.source = 'native-infrastructure';
  await catalog.publishAdmitted(owner, item.id, version.id, 0, {
    id: newEntityId(),
    acceptedAt: new Date().toISOString(),
    evidence
  });
  await expect(
    catalog.appendVersion(owner, item.id, { ...versionInput, label: '2' }, true)
  ).rejects.toMatchObject({ code: 'app_store_forbidden' });
  await expect(catalog.withdraw(owner, item.id, 1, true)).rejects.toMatchObject({
    code: 'app_store_forbidden'
  });
  await expect(catalog.revokeVersion(owner, item.id, version.id, 1, true)).rejects.toMatchObject({
    code: 'app_store_forbidden'
  });
});
it('requires an available enterprise management adapter', async () => {
  await expect(service.resolveOwner({ owner }, newEntityId())).rejects.toMatchObject({
    code: 'app_store_unavailable'
  });
  service = new AppStoreManagementService(catalog, await SqliteAppStoreInstallations.open(db), {
    enterprise: {
      authorize: async () => {
        throw new Error('private adapter failure');
      }
    }
  });
  await expect(service.resolveOwner({ owner }, newEntityId())).rejects.toMatchObject({
    code: 'app_store_unavailable'
  });
});
it('accepts external proof only with completed bound scan', async () => {
  const { item, version } = await withPolicy((e) => {
    e.source = 'external';
    e.scan = {
      outcome: 'passed',
      reference: 'policy-scan',
      rulesVersion: 'rules1',
      completedAt: e.issuedAt,
      closureDigest: e.binding.closureDigest
    };
  });
  await service.publish(owner, item.id, version.id, 0);
  expect((await service.admission(owner, item.id, 1))?.evidence.scan?.outcome).toBe('passed');
});
it('rejects unrecognized evidence payload fields rather than persist them', async () => {
  const { item, version } = await withPolicy((e) =>
    Object.assign(e, { unrecognizedPayload: 'not-a-credential' })
  );
  await expect(service.publish(owner, item.id, version.id, 0)).rejects.toMatchObject({
    code: 'app_store_admission_denied'
  });
  expect(await catalog.getAdmission(owner, item.id, 1)).toBeNull();
});
it('does not transfer publication identity through a matching publisher display name', async () => {
  const { item, version } = await withPolicy((e) => {
    e.subject = { kind: 'account', id: newEntityId() };
  });
  await expect(service.publish(owner, item.id, version.id, 0)).rejects.toMatchObject({
    code: 'app_store_admission_denied'
  });
});

it('projects only the declared direct type, not a dependency or application name', async () => {
  const { item, version } = await withPolicy();
  await service.publish(owner, item.id, version.id, 0);
  expect((await service.detail(owner, item.id)).compositionTypes).toEqual(['skill']);
  expect((await service.browse(owner, {}))[0]?.compositionTypes).toEqual(['skill']);
});

it('reports updates from effective installations without preparing or changing them', async () => {
  const { item, version } = await withPolicy();
  await service.publish(owner, item.id, version.id, 0);
  const revisionId = newEntityId(),
    planId = newEntityId();
  const records = [
    { itemId: item.id, effectiveRevisionId: revisionId, realizationState: 'ready' },
    { itemId: item.id, effectiveRevisionId: revisionId, realizationState: 'failed' },
    { itemId: item.id, effectiveRevisionId: null, realizationState: 'pending' }
  ];
  let installedVersion = version.id;
  const readOnlyInstallations = {
    list: async (subject: typeof owner) => (subject.id === owner.id ? records : []),
    getRevision: async () => ({ planId }),
    getPlan: async () => ({ itemId: item.id, versionId: installedVersion })
  } as unknown as ConstructorParameters<typeof AppStoreManagementService>[1];
  const updates = new AppStoreManagementService(catalog, readOnlyInstallations, {});
  expect(await updates.updates(owner)).toEqual({ itemIds: [] });
  const next = await service.appendVersion(owner, item.id, { ...versionInput, label: '2' });
  // A draft is not an update, and labels do not decide execution versions.
  expect(await updates.updates(owner)).toEqual({ itemIds: [] });
  await service.publish(owner, item.id, next.id, 1);
  expect(await updates.updates(owner)).toEqual({ itemIds: [item.id] });
  expect(installedVersion).toBe(version.id);
  expect(await updates.updates({ ...owner, id: newEntityId() })).toEqual({ itemIds: [] });
  installedVersion = next.id;
  expect(await updates.updates(owner)).toEqual({ itemIds: [] });
  installedVersion = version.id;
  records.forEach((record) => {
    record.realizationState = 'uninstalled';
  });
  expect(await updates.updates(owner)).toEqual({ itemIds: [] });
});
