import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema, loadConfig } from '@keeco/config';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import type { AgentPluginView, PluginAudience } from '@keeco/agent-platform';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P12c batch 6 b-4a wiring: the agent plugin catalog REST surface
 * (`GET /api/v1/plugins`, `GET /api/self/v1/plugins`). No catalog adapter
 * exists in this profile, so both endpoints prove the bounded nil-port branch
 * (503 plugin_catalog_unavailable) and the auth boundary (401).
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('agent plugin catalog wiring (PostgreSQL)', () => {
  async function appWithIdentity(): Promise<{
    server: FastifyInstance;
    cookie: () => Promise<string>;
  }> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const participationStore = new InMemoryIdentityStore();
    const identity = new IdentityService({
      store: participationStore,
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: 'viewer@example.com',
      displayName: 'Viewer',
      password: 'viewer-password-1'
    });
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    await mirrorDirectorySubjects(fileConfig.database, participationStore, 'local');
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    return {
      server: built.app,
      cookie: async () => {
        const login = await identity.login({
          email: 'viewer@example.com',
          password: 'viewer-password-1',
          ip: null,
          userAgent: null
        });
        if (!login.ok) throw new Error('test login failed');
        return `${config.identity.cookieName}=${login.sessionToken}`;
      }
    };
  }

  it('mounts real Cordis profile browse rows even when no business executor is composed', async () => {
    const { server, cookie } = await appWithIdentity();
    const session = await cookie();
    for (const url of ['/api/v1/plugins', '/api/self/v1/plugins']) {
      const response = await server.inject({ url, headers: { cookie: session } });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().data.length).toBeGreaterThan(20);
      expect(
        response.json().data.every((item: { cordisIdentity?: string }) => !!item.cordisIdentity)
      ).toBe(true);
      expect(
        response.json().data.filter((item: { selectable: boolean }) => item.selectable)
      ).toEqual([]);
    }
    const malformed = await server.inject({
      url: '/api/v1/plugins?limit=oops',
      headers: { cookie: session }
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json().error.code).toBe('plugin_catalog_query_invalid');
    expect((await server.inject({ url: '/api/v1/plugins' })).statusCode).toBe(401);
  });
});

/**
 * Route-level contract with a stub catalog: the audience shape, limit
 * pass-through and the {data:[…]} envelope. Uses a bare Fastify instance so
 * the stub can be injected (buildApp wires catalog=null in this profile).
 */
describe('agent plugin catalog route contract (stub catalog)', () => {
  async function stubServer(
    views: readonly AgentPluginView[],
    seen: PluginAudience[] = [],
    authorized = true
  ): Promise<FastifyInstance> {
    const { default: Fastify } = await import('fastify');
    const { registerAgentPluginRoutes } = await import('../apps/api/src/agent-plugins.js');
    const app = Fastify({ logger: false });
    cleanup.push(() => app.close());
    registerAgentPluginRoutes(app, {
      catalog: {
        listPlugins: async (audience, limit) => {
          seen.push({ ...audience });
          void limit;
          return views;
        }
      },
      authorize: async () => authorized,
      resolveActor: () => ({ tenantId: 't1', userId: 'u1', admin: false })
    });
    return app;
  }

  const VIEW: AgentPluginView = {
    installationHandle: 'inst-1',
    packageKey: 'keeco.office',
    packageVersion: '1.2.3',
    pluginKey: 'plugin-keeco-office-office-0123456789abcdef0123456789abcdef',
    displayName: 'Office',
    description: 'Office tools',
    projectionDigest: `sha256:${'a'.repeat(64)}`,
    policyReceiptDigest: `sha256:${'b'.repeat(64)}`,
    componentKey: 'office',
    componentKind: 'mcp_server',
    definitionRevisionDigest: `sha256:${'c'.repeat(64)}`,
    interfaceSchemaDigest: `sha256:${'d'.repeat(64)}`,
    operations: ['document.read'],
    protocol: 'mcp'
  };

  it('exposes authorized MCP tools independently from the Cordis plugin directory', async () => {
    const seen: PluginAudience[] = [];
    const app = await stubServer(
      [
        VIEW,
        { ...VIEW, pluginKey: 'cordis-office', protocol: 'builtin', componentKind: 'builtin' }
      ],
      seen
    );
    const response = await app.inject({ url: '/api/v1/agents/mcp-tools' });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual([VIEW]);
    expect(seen[0]).toMatchObject({ tenantId: 't1', userId: 'u1', includeAllScopes: true });
    const denied = await stubServer([VIEW], [], false);
    expect((await denied.inject({ url: '/api/v1/agents/mcp-tools' })).statusCode).toBe(403);
  });

  it('serves the AgentPluginView wire shape with the all-scopes audience', async () => {
    const seen: PluginAudience[] = [];
    const app = await stubServer([VIEW], seen);
    const response = await app.inject({ url: '/api/v1/plugins?limit=10' });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { data: Array<Record<string, unknown>> };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      installationHandle: 'inst-1',
      packageKey: 'keeco.office',
      componentKind: 'mcp_server',
      operations: ['document.read'],
      protocol: 'mcp'
    });
    const self = await app.inject({ url: '/api/self/v1/plugins' });
    expect(self.statusCode).toBe(200);
    const own = await app.inject({ url: '/api/v1/plugins?scope=own' });
    expect(own.statusCode).toBe(200);
    expect(own.json()).toEqual(self.json());
    expect(seen.map((audience) => audience.includeAllScopes)).toEqual([true, false, false]);
  });

  it('rejects a non-numeric limit with the legacy 400 code', async () => {
    const app = await stubServer([]);
    const response = await app.inject({ url: '/api/v1/plugins?limit=ten' });
    expect(response.statusCode).toBe(400);
    expect((response.json() as { error: { code: string } }).error.code).toBe(
      'plugin_catalog_query_invalid'
    );
    // Go strconv.Atoi accepts signs and leading zeros.
    const ok = await app.inject({ url: '/api/v1/plugins?limit=+05' });
    expect(ok.statusCode).toBe(200);
    const invalidScope = await app.inject({ url: '/api/v1/plugins?scope=other' });
    expect(invalidScope.statusCode).toBe(400);
  });

  it('does not expose the catalog without the matching directory permission', async () => {
    const seen: PluginAudience[] = [];
    const app = await stubServer([VIEW], seen, false);
    expect((await app.inject({ url: '/api/v1/plugins' })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/self/v1/plugins' })).statusCode).toBe(403);
    expect(seen).toEqual([]);
  });
});
