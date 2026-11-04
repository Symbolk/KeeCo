import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import { SqliteCredentialStore, credentialKey } from '@keeco/credentials';
import {
  AppStoreError,
  publicationBinding,
  SqliteAppStoreCatalog,
  SqliteAppStoreInstallations,
  SqliteAppStoreCredentialReferences
} from '@keeco/app-store';
import { ConnectionManagementGate, SqliteConnectionCoreStore } from '@keeco/connections';
import type { Principal } from '@keeco/contracts';
import { httpAppDescription } from '@keeco/plugins/composition';
import { AppStoreHttpHost } from '../packages/plugins/dist/composition/app-store-http-host.js';
import { NativeAppStoreSource } from '../packages/plugins/dist/composition/app-store-native.js';
import { LocalAppStoreCredentialAuthority } from '../apps/api/src/app-store-credential-authority.js';

// Actual SQLite preparation, original connection/credential records and metadata authority.
// The host probe and authorization decision are controlled protocol inputs; no model or external HTTP call.
async function fixture(withReplacement = false) {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-http-host-'));
  const path = join(directory, 'isolated.sqlite');
  const owner = { kind: 'local-owner' as const, id: newEntityId() };
  const target = { kind: 'local-device' as const, host: 'desktop' as const, hostId: newEntityId() };
  const principal: Extract<Principal, { kind: 'local-owner' }> = {
    kind: 'local-owner',
    ownerId: owner.id,
    deviceId: target.hostId,
    scope: { tenantId: newEntityId(), userId: newEntityId() },
    proof: { kind: 'loopback', channel: 'trusted-host', verifiedAt: new Date().toISOString() }
  };
  const box = new SecretsBox({ masterKey: generateMasterKey() });
  const state = {
    incarnation: newEntityId(),
    version: '2.0.0',
    available: true,
    allowed: true,
    beforeCredential: undefined as (() => Promise<void>) | undefined
  };
  const readers: ReturnType<typeof vi.spyOn>[] = [];
  let observing = false;
  async function open() {
    const db = await SqliteDatabase.open(path);
    const catalog = await SqliteAppStoreCatalog.open(db);
    const installations = await SqliteAppStoreInstallations.open(db);
    const core = new SqliteConnectionCoreStore(db);
    await core.migrate();
    const credentials = await SqliteCredentialStore.open(db, box);
    if (observing) readers.push(vi.spyOn(credentials, 'readRecord'));
    const references = await SqliteAppStoreCredentialReferences.open(db);
    const management = new ConnectionManagementGate({
      store: core,
      authorization: {
        async authorize(request) {
          expect(request.principal).toEqual(principal);
          expect(request.action).toBe('connection.update');
          expect(request.resource.scope).toEqual(principal.scope);
          return state.allowed
            ? {
                effect: 'allow',
                decisionId: newEntityId(),
                policyVersion: 'isolated',
                expiresAt: null,
                obligations: []
              }
            : { effect: 'deny', decisionId: newEntityId(), reason: 'fixture authority revoked' };
        }
      }
    });
    const authority = new LocalAppStoreCredentialAuthority({
      store: references,
      credentials,
      core,
      catalog,
      management,
      principal: async (requested) =>
        requested.kind === owner.kind && requested.id === owner.id ? principal : null
    });
    const host = new AppStoreHttpHost(catalog, installations, {
      owner,
      target,
      probe: async () => {
        if (!state.available) throw new AppStoreError('app_store_host_unavailable');
        return { incarnation: state.incarnation, version: state.version };
      },
      credential: async (requested, itemId, secretRef) => {
        await state.beforeCredential?.();
        const reference = await authority.resolve(requested, {
          itemId,
          configurationKey: 'credential',
          secretRef
        });
        return {
          secretRef: reference.id,
          connectionId: reference.recordId,
          tenantId: reference.tenantId
        };
      }
    });
    return { db, catalog, installations, core, credentials, references, authority, host };
  }
  let current = await open();
  const reserved = await current.catalog.reserveSource(owner, httpAppDescription());
  const source = new NativeAppStoreSource(current.catalog);
  const evidence = await source.verify(
    await publicationBinding(current.catalog, owner, reserved.item.id, reserved.version.id)
  );
  if (!evidence) throw new Error('shipped HTTP source was not admitted');
  await current.catalog.publishAdmitted(
    owner,
    reserved.item.id,
    reserved.version.id,
    reserved.item.head.revision,
    {
      id: newEntityId(),
      acceptedAt: new Date().toISOString(),
      evidence
    }
  );
  const connectionId = newEntityId();
  await current.core.insertConnection({
    connectionId,
    tenantId: principal.scope.tenantId,
    userId: principal.scope.userId,
    providerId: 'http-request',
    providerAppId: null,
    externalAccountId: null,
    authMethod: 'secret-input',
    grantedScopes: ['http.request'],
    enabledOperations: [],
    status: 'active',
    credentialRevision: 1,
    expiresAt: null
  });
  const address = credentialKey('connection', connectionId);
  await current.credentials.modifyRecord(principal.scope.tenantId, address, () => ({
    kind: 'bearer',
    audience: 'https://isolated.example',
    token: 'isolated-http-host-fixture'
  }));
  const replacementConnectionId = newEntityId();
  if (withReplacement) {
    await current.core.insertConnection({
      ...(await current.core.connectionOf(connectionId))!,
      connectionId: replacementConnectionId
    });
    await current.credentials.modifyRecord(
      principal.scope.tenantId,
      credentialKey('connection', replacementConnectionId),
      () => ({
        kind: 'bearer',
        audience: 'https://replacement.example',
        token: 'isolated-replacement'
      })
    );
  }
  // Initial fixture creation legitimately uses the store's read-modify-write API.
  // Observe all reference issuance, preparation and consumption after that setup.
  observing = true;
  readers.push(vi.spyOn(current.credentials, 'readRecord'));
  const decrypt = vi.spyOn(box, 'decrypt');
  const ref = await current.authority.issue(principal, reserved.item.id, connectionId);
  const input = {
    itemId: reserved.item.id,
    versionId: reserved.version.id,
    host: 'desktop' as const,
    versionPolicy: 'fixed' as const,
    configuration: [{ itemId: reserved.item.id, values: { credential: ref } }]
  };
  return {
    owner,
    target,
    principal,
    state,
    input,
    connectionId,
    replacementConnectionId,
    address,
    ref,
    get current() {
      return current;
    },
    async commit() {
      await current.host.requireSupported(owner, input, target);
      const plan = await current.installations.createPlan(owner, input, target);
      const result = await current.installations.commit(owner, plan.id, newEntityId());
      return { ...result, plan };
    },
    async restart() {
      await current.host.dispose();
      await current.db.close();
      state.incarnation = newEntityId();
      current = await open();
    },
    async close() {
      try {
        await current.host.dispose();
        expect(decrypt).not.toHaveBeenCalled();
        for (const reader of readers) expect(reader).not.toHaveBeenCalled();
      } finally {
        await current.db.close();
        await rm(directory, { recursive: true, force: true });
      }
    }
  };
}

afterEach(() => vi.restoreAllMocks());

it('prepares the immutable explicit HTTP reference through the original ledger with the real connector entry ID', async () => {
  const f = await fixture();
  try {
    const pending = await f.commit();
    expect(pending.installation.admissionOpen).toBe(false);
    await expect(f.current.host.resolve(f.owner, pending.installation.id)).rejects.toThrow();
    await f.current.host.tick();
    const ready = await f.current.host.resolve(f.owner, pending.installation.id);
    expect(ready.credential).toEqual({
      secretRef: f.ref.secretRef,
      connectionId: f.connectionId,
      tenantId: f.principal.scope.tenantId
    });
    expect(ready.plan.id).toBe(pending.plan.id);
    expect(ready.plan.graph[0]!.settings).toEqual({ credential: f.ref });
    expect(ready.revision.evidence.preparation).toMatchObject({
      owner: f.owner,
      target: f.target,
      installationId: pending.installation.id,
      implementations: [
        {
          entryId: 'keeco-connectors-http-request',
          name: '@keeco/plugins/builtin/connectors/http-request/connector',
          version: '2.0.0',
          abi: 'keeco-http-application-v1',
          incarnation: f.state.incarnation
        }
      ]
    });
    expect(
      (await f.current.installations.getOperation(f.owner, ready.installation.operationId))?.phase
    ).toBe('succeeded');
    expect(JSON.stringify(ready)).not.toContain('isolated-http-host-fixture');
  } finally {
    await f.close();
  }
});

it.each(['reference', 'connection', 'credential-record', 'management'] as const)(
  'refuses consumption after %s revocation without copying or deleting the installation history',
  async (boundary) => {
    const f = await fixture();
    try {
      const pending = await f.commit();
      await f.current.host.tick();
      const ready = await f.current.host.resolve(f.owner, pending.installation.id);
      if (boundary === 'reference') await f.current.authority.revoke(f.principal, f.ref.secretRef);
      else if (boundary === 'connection')
        await f.current.core.updateConnection(f.connectionId, { status: 'revoked' });
      else if (boundary === 'credential-record')
        await f.current.credentials.deleteRecord(f.principal.scope.tenantId, f.address);
      else f.state.allowed = false;
      await expect(f.current.host.resolve(f.owner, pending.installation.id)).rejects.toThrow();
      expect((await f.current.installations.getRevision(f.owner, ready.revision.id))?.planId).toBe(
        pending.plan.id
      );
      expect(await f.current.installations.list(f.owner)).toHaveLength(1);
      expect((await f.current.references.get(f.owner, f.ref.secretRef))?.recordId).toBe(
        f.connectionId
      );
    } finally {
      await f.close();
    }
  }
);

it('fails actual preparation when the credential reference was revoked after plan commit', async () => {
  const f = await fixture();
  try {
    const pending = await f.commit();
    await f.current.authority.revoke(f.principal, f.ref.secretRef);
    await f.current.host.tick();
    expect(
      (await f.current.installations.getOperation(f.owner, pending.installation.operationId))?.phase
    ).toBe('failed');
    expect(
      (await f.current.installations.get(f.owner, pending.installation.id))?.admissionOpen
    ).toBe(false);
    await expect(f.current.host.resolve(f.owner, pending.installation.id)).rejects.toThrow();
  } finally {
    await f.close();
  }
});

it('reopens the same SQLite records and re-prepares for a new host incarnation', async () => {
  const f = await fixture();
  try {
    const pending = await f.commit();
    await f.current.host.tick();
    const original = await f.current.host.resolve(f.owner, pending.installation.id);
    const previous = f.state.incarnation;
    await f.restart();
    expect(f.state.incarnation).not.toBe(previous);
    await expect(f.current.host.resolve(f.owner, pending.installation.id)).rejects.toThrow();
    await f.current.host.tick();
    const recovered = await f.current.host.resolve(f.owner, pending.installation.id);
    expect(recovered.installation.id).toBe(original.installation.id);
    // Enable/recovery creates a new plan using the retained immutable settings.
    expect(recovered.plan.graph).toEqual(original.plan.graph);
    expect(recovered.plan.versionId).toBe(original.plan.versionId);
    expect(await f.current.installations.getPlan(f.owner, original.plan.id)).toEqual(original.plan);
    expect(recovered.credential).toEqual(original.credential);
    expect(recovered.revision.evidence.preparation?.implementations[0]?.incarnation).toBe(
      f.state.incarnation
    );
    expect(recovered.revision.id).not.toBe(original.revision.id);
    expect(await f.current.installations.getRevision(f.owner, original.revision.id)).toEqual(
      original.revision
    );
    expect(
      await f.current.core.listConnections(f.principal.scope.tenantId, f.principal.scope.userId)
    ).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it.each(['disable', 'uninstall'] as const)(
  'closes admission immediately on %s and completes cleanup with an unavailable provider and revoked reference',
  async (action) => {
    const f = await fixture();
    try {
      const pending = await f.commit();
      await f.current.host.tick();
      const ready = await f.current.host.resolve(f.owner, pending.installation.id);
      await f.current.installations.control(f.owner, ready.installation.id, {
        action,
        expectedRevision: ready.installation.controlRevision,
        idempotencyKey: action
      });
      await expect(f.current.host.resolve(f.owner, pending.installation.id)).rejects.toThrow();
      f.state.available = false;
      await f.current.authority.revoke(f.principal, f.ref.secretRef);
      await f.current.host.tick();
      const current = (await f.current.installations.get(f.owner, pending.installation.id))!;
      expect(current.admissionOpen).toBe(false);
      expect(
        (await f.current.installations.getOperation(f.owner, current.operationId))?.phase
      ).toBe('succeeded');
      expect((await f.current.core.connectionOf(f.connectionId))?.status).toBe('active');
      expect(
        await f.current.credentials.describeRecord(f.principal.scope.tenantId, f.address)
      ).toMatchObject({ configured: true });
      expect(await f.current.installations.getRevision(f.owner, ready.revision.id)).toEqual(
        ready.revision
      );
    } finally {
      await f.close();
    }
  }
);

it('rejects foreign ownership, a different target and an unsupported connector implementation version', async () => {
  const f = await fixture();
  try {
    await expect(
      f.current.host.requireSupported({ ...f.owner, id: newEntityId() }, f.input, f.target)
    ).rejects.toThrow();
    await expect(
      f.current.host.requireSupported(f.owner, f.input, { ...f.target, hostId: newEntityId() })
    ).rejects.toThrow();
    const pending = await f.commit();
    await f.current.host.tick();
    await expect(
      f.current.host.resolve({ ...f.owner, id: newEntityId() }, pending.installation.id)
    ).rejects.toMatchObject({ code: 'app_store_forbidden' });
    f.state.version = '1.0.0';
    await expect(f.current.host.resolve(f.owner, pending.installation.id)).rejects.toMatchObject({
      code: 'app_store_host_unavailable'
    });
  } finally {
    await f.close();
  }
});

it('does not accept preparation if the provider incarnation changes during credential validation', async () => {
  const f = await fixture();
  try {
    const pending = await f.commit();
    f.state.beforeCredential = async () => {
      f.state.incarnation = newEntityId();
    };
    await f.current.host.tick();
    expect(
      (await f.current.installations.getOperation(f.owner, pending.installation.operationId))?.phase
    ).toBe('failed');
    expect(
      (await f.current.installations.get(f.owner, pending.installation.id))?.admissionOpen
    ).toBe(false);
  } finally {
    await f.close();
  }
});

it('keeps an accepted credential configuration when a newly installed reference is revoked', async () => {
  const f = await fixture(true);
  try {
    const pending = await f.commit();
    await f.current.host.tick();
    const old = await f.current.host.binding(f.owner, pending.installation.id);
    const replacement = await f.current.authority.issue(
      f.principal,
      f.input.itemId,
      f.replacementConnectionId
    );
    expect(replacement.secretRef).not.toBe(f.ref.secretRef);
    const plan = await f.current.installations.createPlan(
      f.owner,
      {
        ...f.input,
        configuration: [{ itemId: f.input.itemId, values: { credential: replacement } }]
      },
      f.target
    );
    await f.current.installations.commit(f.owner, plan.id, 'replace-reference');
    await expect(
      f.current.host.assertBinding(f.owner, old.binding, f.connectionId)
    ).resolves.toMatchObject({ secretRef: f.ref.secretRef });
    await f.current.host.tick();
    expect(
      (await f.current.host.binding(f.owner, pending.installation.id)).credential.secretRef
    ).toBe(replacement.secretRef);
    await f.current.authority.revoke(f.principal, replacement.secretRef);
    await expect(f.current.host.binding(f.owner, pending.installation.id)).rejects.toThrow();
    await expect(
      f.current.host.assertBinding(f.owner, old.binding, f.connectionId)
    ).resolves.toMatchObject({ secretRef: f.ref.secretRef });
    await f.current.authority.revoke(f.principal, f.ref.secretRef);
    await expect(
      f.current.host.assertBinding(f.owner, old.binding, f.connectionId)
    ).rejects.toThrow();
  } finally {
    await f.close();
  }
});
