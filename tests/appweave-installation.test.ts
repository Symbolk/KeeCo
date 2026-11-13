import { describe, it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { admitDeclarativeApplicationVersion } from '../apps/api/src/application-mcp-runtime.js';

describe('shipped AppWeave lifecycle', () => {
  it('preserves installation and selected version across publication and explicit upgrade', async () => {
    const root = await mkdtemp(join(tmpdir(), 'weave-install-'));
    const key = randomBytes(32);
    const config = configSchema.parse({
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      browserUse: { launchRoot: join(root, 'browser'), headless: true },
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_weave'
      },
      logging: { level: 'error' }
    });
    const options = {
      admissionRuns: true,
      userTerminalHome: join(root, 'home'),
      hostKey: {
        id: 'test-weave',
        state: async () => 'available' as const,
        current: async () => ({ keyId: 'test-weave', key }),
        historical: async () => null,
        close: async () => {}
      }
    };
    let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
    let id: string | undefined;
    let originalVersion: string | undefined;
    let nextVersion: string | undefined;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        host = await startPersonalLocal(config, options);
        expect(host.runtime.context.dataApplicationHost?.service).toBeDefined();
        expect(host.runtime.composition.healthIssues(['keeco-data-chat'])).toEqual([]);
        const current = (await host.owners.current())!;
        const owner = { kind: 'local-owner' as const, id: current.ownerId };
        const apps = host.runtime.context.appStore.applications;
        const item = (await apps.catalog.list(owner)).find((row) => row.key === 'lingji.appweave');
        expect(item).toBeDefined();
        const installations = (await apps.installations.list(owner)).filter(
          (row) => row.appId === item!.id
        );
        expect(installations).toHaveLength(1);
        expect(installations[0]!.observedState).toBe('ready');
        if (id) expect(installations[0]!.id).toBe(id);
        id = installations[0]!.id;
        originalVersion ??= installations[0]!.requestedVersionId;
        expect(installations[0]!.requestedVersionId).toBe(
          attempt === 2 ? nextVersion : originalVersion
        );
        const bindings = await apps.installations.connections.list(owner, id);
        expect(bindings.map((row) => row.key).sort()).toEqual([
          'appweave-browser',
          'appweave-engine'
        ]);
        const capabilities = await apps.capabilities(owner, id, 'session');
        expect(capabilities.length).toBeGreaterThan(10);
        if (attempt === 0) {
          const upload = await apps.readVersionPackage(owner, item!.id, originalVersion);
          const changed = {
            files: upload.files.map((file) =>
              file.path === 'app.yaml'
                ? {
                    ...file,
                    base64: Buffer.from(
                      Buffer.from(file.base64, 'base64')
                        .toString('utf8')
                        .replace(/^version: .+$/m, 'version: 99.0.0')
                    ).toString('base64')
                  }
                : file
            )
          };
          const release = await apps.importPersonalPackage(owner, changed);
          nextVersion = release.version.id;
          await admitDeclarativeApplicationVersion(apps, owner, item!.id, nextVersion);
          await apps.catalog.publish(owner, item!.id, nextVersion, item!.publication.revision);
        } else if (attempt === 1) {
          await apps.changeInstallationVersion(
            owner,
            id,
            installations[0]!.controlRevision,
            nextVersion!,
            installations[0]!.configuration
          );
        }
        await host.close();
        host = undefined;
      }
    } finally {
      await host?.close();
      await rm(root, { recursive: true, force: true });
    }
  }, 90000);
});
