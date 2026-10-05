import { Context } from '@keeco/cordis';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import type { ExecutionTarget } from '@keeco/agent-runtime';
import { configSchema, loadConfig } from '@keeco/config';
import { composeExecutionWorker } from '@keeco/execution-plane';
import { standardMcpPluginKey } from '@keeco/protocol-mcp';
import { createPool, migrate } from '@keeco/storage';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../apps/api/src/app.js';
import { loopbackPeer } from './fixtures/mcp-installed/helpers.js';
import { cordisOfficeMount } from './helpers/cordis-office-mount.js';

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;
const pluginSchema = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
const mcpSchema = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json';

describePg('independent worker standard MCP ownership (PostgreSQL)', () => {
  it('recovers a released API-owned component and releases it on worker close', async () => {
    const loaded = await loadConfig(databaseConfig);
    if (!loaded.database) throw new Error('Integration database is not configured');
    const schema = `worker_mcp_${randomBytes(8).toString('hex')}`;
    const database = { ...loaded.database, schema };
    const pool = createPool(database, () => undefined);
    const artifactDir = mkdtempSync(resolve(tmpdir(), 'keeco-worker-mcp-'));
    const peer = await loopbackPeer();
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    let worker: Awaited<ReturnType<typeof composeExecutionWorker>> | undefined;
    try {
      await migrate(pool, resolve('migrations'), schema);
      const config = configSchema.parse({
        database,
        artifacts: { directory: artifactDir },
        secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' },
        logging: { level: 'silent' }
      });
      app = await buildApp(config);
      const registration = await app.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: {
          email: 'worker-mcp@example.test',
          password: 'worker-mcp-password-123'
        }
      });
      expect(registration.statusCode, registration.body).toBe(201);
      const rawCookie = registration.headers['set-cookie'];
      const cookie = (Array.isArray(rawCookie) ? rawCookie[0] : rawCookie)?.split(';')[0];
      if (!cookie) throw new Error('Registration did not create a session');
      const headers = { cookie };
      const packageKey = 'worker-mcp-probe';
      const imported = await app.app.inject({
        method: 'POST',
        url: '/api/v1/standard-plugins/imports',
        headers,
        payload: {
          idempotencyKey: 'worker-mcp-import',
          files: [
            {
              path: 'plugin.json',
              contentBase64: Buffer.from(
                JSON.stringify({ $schema: pluginSchema, name: packageKey, version: '1.0.0' })
              ).toString('base64')
            },
            {
              path: 'mcp.json',
              contentBase64: Buffer.from(
                JSON.stringify({
                  $schema: mcpSchema,
                  mcpServers: { remote: { type: 'streamable-http', url: peer.url } }
                })
              ).toString('base64')
            }
          ]
        }
      });
      expect(imported.statusCode, imported.body).toBe(200);
      const revision = imported.json().revision as { packageId: string; digest: string };
      const installed = await app.app.inject({
        method: 'POST',
        url: '/api/v1/standard-plugins/installations',
        headers,
        payload: { packageId: revision.packageId, idempotencyKey: 'worker-mcp-install' }
      });
      expect(installed.statusCode, installed.body).toBe(200);
      const installation = installed.json() as { id: string; controlVersion: number };
      const approved = await app.app.inject({
        method: 'POST',
        url: '/api/v1/mcp/approvals',
        headers,
        payload: {
          installationId: installation.id,
          componentId: 'mcp:remote',
          packageDigest: revision.digest,
          expectedRevision: null,
          url: peer.url,
          addresses: ['127.0.0.1'],
          allowPrivateNetwork: true,
          tools: ['whoami', 'echo'],
          headers: {}
        }
      });
      expect(approved.statusCode, approved.body).toBe(201);
      const enabled = await app.app.inject({
        method: 'POST',
        url: `/api/v1/standard-plugins/installations/${installation.id}/enable`,
        headers,
        payload: { expectedControlVersion: installation.controlVersion }
      });
      expect(enabled.statusCode, enabled.body).toBe(200);
      expect(enabled.json().observedState).toBe('active');
      await expect(
        pool.query(
          "UPDATE mcp_installed_bindings SET facts=jsonb_set(facts, '{ownerLeaseUntil}', to_jsonb('not-a-lease'::text))"
        )
      ).rejects.toThrow(/mcp_installed_binding_owner_lease/);

      await app.app.close();
      app = undefined;
      worker = await composeExecutionWorker({
        context: new Context(),
        config,
        mountOffice: cordisOfficeMount()
      });
      await worker.runOnce();

      // Inspect the real service's assembled target: it is the same target
      // admission and dispatch use, not a separate test-only capability list.
      const targets = (worker.service as unknown as { targets: ExecutionTarget[] }).targets;
      const capability = `plugin.${standardMcpPluginKey(packageKey, 'mcp:remote')}`;
      expect(targets.some((target) => target.canExecute(capability))).toBe(true);
      const described = targets
        .find((target) => target.canExecute(capability))
        ?.describeCapability(capability);
      expect(described).toMatchObject({ id: capability, sideEffect: 'external-unknown' });
      expect(peer.lists).toBeGreaterThanOrEqual(2);

      await worker.close();
      worker = undefined;
      const states = await pool.query<{ state: string }>(
        "SELECT facts->>'state' AS state FROM mcp_installed_bindings"
      );
      expect(states.rows).toEqual([{ state: 'suspended' }]);
      expect(await peer.connections()).toBe(0);
    } finally {
      await worker?.close();
      await app?.app.close();
      await peer.close();
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
      rmSync(artifactDir, { recursive: true, force: true });
    }
  }, 120_000);
});
