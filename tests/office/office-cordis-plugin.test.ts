import { Context } from 'cordis';
import { describe, expect, test } from 'vitest';
import { InMemoryDocumentStore, type DocumentActor } from '@keeco/document';
import { createOfficePlugin, type AttachmentsPort } from '@keeco/office';
import type { PluginInstallationRecord, PluginPackageRecord } from '@keeco/plugin-platform';
import { CordisPluginActivator } from '../../apps/api/src/plugin-activator.js';
import {
  OFFICE_PACKAGE_DIGEST,
  OFFICE_PACKAGE_KEY,
  OFFICE_PACKAGE_NAMESPACE,
  OFFICE_PACKAGE_VERSION
} from '../../apps/api/src/first-party-office-package.js';

const actor: DocumentActor = { tenantId: 'tenant', userId: 'alice' };

function attachments(): AttachmentsPort {
  return {
    async read() {
      throw new Error('No attachment was supplied');
    },
    async publish(_actor, id, name) {
      return { id, name };
    }
  };
}

describe('Cordis Office plugin', () => {
  test('provides a real Document-backed service and confirms resource release', async () => {
    const root = new Context();
    const fiber = root.plugin(
      createOfficePlugin({
        store: new InMemoryDocumentStore(),
        attachments: attachments(),
        installationAuthorizer: { authorize: async () => true }
      })
    );
    await fiber;
    const office = root.office;
    try {
      const created = (await office.invoke(
        actor,
        'create',
        JSON.stringify({ format: 'pptx', title: 'Cordis Office' }),
        'cordis-create'
      )) as { documentId: string; version: number; format: string };
      expect(created).toMatchObject({ version: 1, format: 'pptx' });
      expect(created.documentId).toMatch(/^office-/u);
    } finally {
      await fiber.dispose();
    }
    expect(office.released).toBe(true);
    await expect(office.invoke(actor, 'capabilities', '{}', '')).rejects.toThrow('closed');
  });

  test('stops admission and waits for an in-flight call before disposal resolves', async () => {
    let authorize!: (allowed: boolean) => void;
    const admitted = new Promise<boolean>((resolve) => {
      authorize = resolve;
    });
    const root = new Context();
    const fiber = root.plugin(
      createOfficePlugin({
        store: new InMemoryDocumentStore(),
        attachments: attachments(),
        installationAuthorizer: { authorize: () => admitted }
      })
    );
    await fiber;
    const office = root.office;
    const call = office.invoke(actor, 'capabilities', '{}', '');
    await Promise.resolve();
    let disposed = false;
    const disposal = fiber.dispose().then(() => {
      disposed = true;
    });
    await Promise.resolve();
    expect(disposed).toBe(false);
    await expect(office.invoke(actor, 'capabilities', '{}', '')).rejects.toThrow('closed');
    authorize(false);
    await expect(call).rejects.toThrow();
    await disposal;
    expect(office.released).toBe(true);
  });

  test('lets an admitted creation finish compute before disposing its worker', async () => {
    let admit!: (allowed: boolean) => void;
    let authorizationStarted!: () => void;
    const admission = new Promise<boolean>((resolve) => {
      admit = resolve;
    });
    const started = new Promise<void>((resolve) => {
      authorizationStarted = resolve;
    });
    const root = new Context();
    const fiber = root.plugin(
      createOfficePlugin({
        store: new InMemoryDocumentStore(),
        attachments: attachments(),
        installationAuthorizer: {
          authorize() {
            authorizationStarted();
            return admission;
          }
        }
      })
    );
    await fiber;
    const office = root.office;
    const call = office.invoke(
      actor,
      'create',
      JSON.stringify({ format: 'pptx', title: 'Admitted creation' }),
      'admitted-create'
    );
    await started;
    let disposed = false;
    const disposal = fiber.dispose().then(() => {
      disposed = true;
    });
    await Promise.resolve();
    expect(disposed).toBe(false);
    admit(true);
    await expect(call).resolves.toMatchObject({ version: 1, format: 'pptx' });
    await disposal;
    expect(office.released).toBe(true);
  });

  test('tenant installation references the mounted Cordis service without owning its Fiber', async () => {
    const root = new Context();
    const activator = new CordisPluginActivator(root);
    const now = '2026-09-23T00:00:00.000Z';
    const pkg: PluginPackageRecord = {
      id: 'office-package',
      tenantId: 'tenant',
      sourceNamespace: OFFICE_PACKAGE_NAMESPACE,
      packageKey: OFFICE_PACKAGE_KEY,
      version: OFFICE_PACKAGE_VERSION,
      digest: OFFICE_PACKAGE_DIGEST,
      kind: 'tool',
      trust: 'trusted',
      manifest: {},
      dependencies: [],
      status: 'available',
      createdAt: now
    };
    const installation: PluginInstallationRecord = {
      id: 'office-installation',
      tenantId: 'tenant',
      packageId: pkg.id,
      scopeKind: 'tenant',
      scopeId: null,
      desiredState: 'enabled',
      observedState: 'active',
      controlVersion: 1,
      idempotencyKey: 'office-installation',
      activatedAt: now,
      revokedAt: null,
      revokeReason: null,
      lastError: null,
      createdAt: now,
      updatedAt: now
    };
    await expect(activator.activate(pkg, installation)).rejects.toThrow('unavailable');
    const fiber = root.plugin(
      createOfficePlugin({
        store: new InMemoryDocumentStore(),
        attachments: attachments(),
        installationAuthorizer: { authorize: async () => true }
      })
    );
    await fiber;
    const office = root.office;
    try {
      const handle = await activator.activate(pkg, installation);
      await handle.release();
      expect(office.released).toBe(false);
    } finally {
      await fiber.dispose();
    }
    expect(office.released).toBe(true);
  });
});
