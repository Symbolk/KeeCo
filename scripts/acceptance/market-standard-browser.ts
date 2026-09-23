/**
 * Disposable real-browser fixture for the unchanged marketplace page.
 * Uses only .local/test-database.yaml, a random schema and a loopback API.
 * Ctrl+C closes the app and removes the schema and copied artifact bytes.
 *
 *   npx tsx scripts/acceptance/market-standard-browser.ts
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { buildApp } from '../../apps/api/src/app.js';

const port = 4312;
const pluginSchema = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
const mcpSchema = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json';

async function main(): Promise<void> {
  const loaded = await loadConfig(resolve('.local/test-database.yaml'));
  if (!loaded.database) throw new Error('Dedicated test database is required.');
  const schema = `market_browser_${randomBytes(8).toString('hex')}`;
  const database = { ...loaded.database, schema };
  const pool = createPool(database, () => undefined);
  const artifactDir = mkdtempSync(resolve(tmpdir(), 'keeco-market-browser-'));
  let migrated = false;
  let app: Awaited<ReturnType<typeof buildApp>>['app'] | undefined;
  try {
    await migrate(pool, resolve('migrations'), schema);
    migrated = true;
    const config = configSchema.parse({
      ...loaded,
      database,
      server: { host: '127.0.0.1', port },
      // Cookies ignore TCP ports. Keep this disposable tenant separate from
      // the authenticated shared app on 127.0.0.1:4310.
      identity: { ...loaded.identity, cookieName: `keeco_${schema}` },
      artifacts: { directory: artifactDir },
      secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' },
      logging: { level: 'silent' }
    });
    app = (await buildApp(config)).app;
    await app.listen({ host: '127.0.0.1', port });
    const call = async (
      method: 'GET' | 'POST',
      url: string,
      cookie = '',
      payload?: Record<string, unknown>,
      idempotencyKey?: string
    ) => {
      const response = await app!.inject({
        method,
        url,
        headers: {
          ...(cookie ? { cookie } : {}),
          ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {})
        },
        ...(payload === undefined ? {} : { payload })
      });
      if (response.statusCode >= 300)
        throw new Error(`${method} ${url}: ${response.statusCode} ${response.body}`);
      return response;
    };
    const email = 'market-browser-acceptance@example.test';
    const password = 'market-browser-acceptance-123';
    const registered = await call('POST', '/api/v1/auth/register', '', {
      email,
      password,
      displayName: 'Market Browser Acceptance'
    });
    const rawCookie = registered.headers['set-cookie'];
    const cookie = (Array.isArray(rawCookie) ? rawCookie[0] : rawCookie)?.split(';')[0];
    if (!cookie) throw new Error('Registration did not create a session.');
    // The disposable actor needs admission authority. This role exists only
    // in the random test schema; no shared identity or tenant is modified.
    const granted = await pool.query(
      `INSERT INTO identity_user_roles (user_id, role_id)
       SELECT u.id, r.id FROM identity_users u CROSS JOIN identity_roles r
       WHERE u.email=$1 AND r.code='system_admin'
       ON CONFLICT DO NOTHING`,
      [email]
    );
    if (granted.rowCount !== 1) throw new Error('Fixture admission role was not granted.');
    const packageKey = `market-browser-${randomBytes(4).toString('hex')}`;
    const files = [
      {
        path: 'plugin.json',
        contentBase64: Buffer.from(
          JSON.stringify({
            $schema: pluginSchema,
            name: packageKey,
            version: '1.0.0',
            description: 'Disposable browser market acceptance package.'
          })
        ).toString('base64')
      },
      {
        path: 'mcp.json',
        contentBase64: Buffer.from(
          JSON.stringify({
            $schema: mcpSchema,
            mcpServers: {
              probe: { type: 'streamable-http', url: 'https://example.invalid/mcp' }
            }
          })
        ).toString('base64')
      }
    ];
    const imported = (
      await call('POST', '/api/v1/standard-plugins/imports', cookie, {
        idempotencyKey: 'market-browser-standard-import',
        files
      })
    ).json();
    const revision = imported.revision as {
      packageId: string;
      packageKey: string;
      digest: string;
    };
    if (!revision || revision.packageKey !== packageKey)
      throw new Error('Standard package import did not preserve the package key.');
    const admitted = (
      await call(
        'POST',
        '/api/v1/plugin-market/imports',
        cookie,
        {
          sourceNamespace: 'enterprise',
          releaseId: 'market-browser-v1',
          admit: true,
          release: {
            schemaVersion: 'tlaic.plugin.release/v1',
            version: '1.0.0',
            product: {
              packageKey,
              name: 'Browser Market Probe',
              summary: 'Disposable standard MCP market fixture',
              protocol: 'mcp'
            },
            standardPackage: { packageId: revision.packageId, digest: revision.digest }
          }
        },
        'market-browser-admission'
      )
    ).json();
    if (admitted.decision !== 'approved') throw new Error('Market release was not admitted.');
    const entry = (
      await call(
        'GET',
        `/api/v1/plugin-market/catalog/entry?sourceNamespace=enterprise&packageKey=${packageKey}`,
        cookie
      )
    ).json();
    if (
      entry.document?.release?.catalogOnly !== false ||
      entry.document?.actions?.[0]?.executable !== true
    )
      throw new Error('Bound market release is not installable in the catalog.');
    console.log(
      JSON.stringify({
        ready: true,
        url: `http://127.0.0.1:${port}/market/plugin?id=${packageKey}&sourceId=enterprise`,
        email,
        password,
        schema,
        packageKey
      })
    );
    await new Promise<void>((done) => {
      process.once('SIGINT', () => done());
      process.once('SIGTERM', () => done());
    });
  } finally {
    try {
      await app?.close();
    } finally {
      try {
        if (migrated) await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await pool.end();
        rmSync(artifactDir, { recursive: true, force: true });
      }
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Market browser fixture failed.');
  process.exitCode = 1;
});
