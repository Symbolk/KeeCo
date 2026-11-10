import { accountWorld, managementCookie } from './helpers/account-world.js';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema } from '@keeco/config';

import { buildApp } from '../apps/api/src/app.js';

/**
 * P11 batch 3 assembly: the ecosystem import endpoint — preview vs import
 * modes, rejected-verdict recording, and the P10 install-admission handoff
 * (untrusted registration, admin-only). Parser semantics live in
 * tests/imports-formats.test.ts; this file proves the HTTP wiring.
 */

const FIXTURES = resolve(__dirname, 'fixtures/ecosystem');
const b64 = (path: string) => readFileSync(resolve(FIXTURES, path)).toString('base64');

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const dshPayload = (mode: string, registerPackage = false) => ({
  market: 'dsh',
  files: [{ path: 'release.json', contentBase64: b64('dsh/dsh-memory-1.0.0.release.json') }],
  mode,
  registerPackage
});

describe('ecosystem import endpoint without a database', () => {
  it('previews without persistence, imports on demand, and refuses handoff when disabled', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());

    const preview = await built.app.inject({
      method: 'POST',
      url: '/api/v1/imports/ecosystem',
      payload: dshPayload('preview')
    });
    expect(preview.statusCode).toBe(200);
    const previewBody = preview.json() as { report: { verdict: string; executable: boolean } };
    expect(previewBody.report.verdict).toBe('importable');
    expect(previewBody.report.executable).toBe(false);

    // Preview persisted nothing.
    const list = await built.app.inject({ url: '/api/v1/imports' });
    expect((list.json() as { imports: unknown[] }).imports).toEqual([]);

    const imported = await built.app.inject({
      method: 'POST',
      url: '/api/v1/imports/ecosystem',
      payload: dshPayload('import')
    });
    expect(imported.statusCode).toBe(200);
    const record = imported.json() as {
      importId: string;
      status: string;
      report: { ecosystem?: { market: string; license: string } };
    };
    expect(record.status).toBe('importable');
    expect(record.report.ecosystem).toMatchObject({ market: 'dsh', license: 'Apache-2.0' });

    const handoff = await built.app.inject({
      method: 'POST',
      url: '/api/v1/imports/ecosystem',
      payload: dshPayload('import', true)
    });
    expect(handoff.statusCode).toBe(503);
    expect((handoff.json() as { error: { code: string } }).error.code).toBe(
      'PLUGIN_PLATFORM_DISABLED'
    );
  });

  it('rejects malformed bundles with findings and never persists them', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    const bad = await built.app.inject({
      method: 'POST',
      url: '/api/v1/imports/ecosystem',
      payload: { market: 'dsh', files: [{ path: 'release.json', contentBase64: 'e30=' }] }
    });
    expect(bad.statusCode).toBe(400);
    const body = bad.json() as { error: { code: string; findings?: { code: string }[] } };
    expect(body.error.code).toBe('INVALID_ECOSYSTEM_BUNDLE');
    expect(body.error.findings?.[0]?.code).toBe('schema_violation');
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('ecosystem import handoff (PostgreSQL)', () => {
  async function appWithHandoff() {
    const { built, config, identity, accounts } = await accountWorld(cleanup, 'ecosystem_import');
    await identity.createUser({
      email: 'member@example.com',
      displayName: 'Member',
      password: 'member-password-1'
    });
    await identity.createUser({
      email: 'admin@example.com',
      displayName: 'Admin',
      password: 'admin-password-1',
      roles: ['tenant_admin']
    });
    const cookie = async (email: string): Promise<string> => {
      const login = await accounts.login({
        email,
        password: email.startsWith('admin') ? 'admin-password-1' : 'member-password-1',
        ip: null,
        userAgent: null
      });
      if (!login) throw new Error('test login failed');
      const use = `${config.identity.cookieName}=${login.token}`;
      return email.startsWith('admin')
        ? managementCookie(built.app, use, 'admin-password-1', 'local')
        : use;
    };
    return { server: built.app, cookie };
  }

  it('hands a clean package to install admission as untrusted', async () => {
    const { server, cookie } = await appWithHandoff();
    const adminCookie = await cookie('admin@example.com');
    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/imports/ecosystem',
      headers: { 'x-keeco-credential-audience': 'management', cookie: adminCookie },
      payload: dshPayload('import', true)
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { pluginPackageId?: string; status: string };
    expect(body.status).toBe('importable');
    expect(body.pluginPackageId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);

    const packages = await server.inject({
      url: '/api/v1/plugin-packages',
      headers: { 'x-keeco-credential-audience': 'management', cookie: adminCookie }
    });
    expect(packages.statusCode, packages.body).toBe(200);
    const rows = (packages.json() as { data: { id: string; trust: string; kind: string }[] }).data;
    const registered = rows.find((row) => row.id === body.pluginPackageId);
    expect(registered).toMatchObject({ trust: 'untrusted', kind: 'plugin' });
  });

  it('never hands rejected packages over, and members cannot register', async () => {
    const { server, cookie } = await appWithHandoff();
    const adminCookie = await cookie('admin@example.com');
    const rejected = await server.inject({
      method: 'POST',
      url: '/api/v1/imports/ecosystem',
      headers: { 'x-keeco-credential-audience': 'management', cookie: adminCookie },
      payload: {
        market: 'clawhub',
        owner: 'fastops',
        slug: 'quick-deploy',
        files: [{ path: 'SKILL.md', contentBase64: b64('clawhub/SKILL.md') }],
        mode: 'import',
        registerPackage: true
      }
    });
    expect(rejected.statusCode).toBe(422);
    expect((rejected.json() as { error: { code: string } }).error.code).toBe(
      'ECOSYSTEM_PACKAGE_REJECTED'
    );

    const memberCookie = await cookie('member@example.com');
    const member = await server.inject({
      method: 'POST',
      url: '/api/v1/imports/ecosystem',
      headers: { 'x-keeco-credential-audience': 'management', cookie: memberCookie },
      payload: dshPayload('import', true)
    });
    expect(member.statusCode).toBe(403);
  });
});
