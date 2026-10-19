import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import type { SqliteDatabase } from '@keeco/storage/local';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';

/**
 * E-CEIL route wiring (A02 slice 34 — sources only, never executed during
 * development; A05 runs it at unified isolated verification).
 *
 * The identity domain is the single authority for the local actor's ceiling
 * facts: the entry resolves typed facts per request (URL-scoped preHandler
 * over SqliteAuthorityCeilingSource) and the session routes build the actor
 * ceiling from them. The behavioral proof is fail-closed — an account the
 * identity domain no longer vouches for (status flipped after bootstrap)
 * must answer the session surface with the typed 403 refusal code, while the
 * hand-built path (the historical shape, still the default for hosts without
 * a source) would have carried the stale tenant blindly. The actor resolver
 * caching {tenantId, userId} is EXACTLY the setup that makes the difference
 * observable: authentication passes, the ceiling refuses.
 */

describe('data: personal-local session ceiling (E-CEIL wiring)', () => {
  let directory: string;
  let runtime: PersonalLocalRuntime;
  let database: SqliteDatabase;
  let token: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-session-ceiling-'));
    await writeFile(
      join(directory, 'local.yaml'),
      [
        'logging:',
        '  level: silent',
        'identity:',
        '  mode: local-default',
        '  localOrigin: http://127.0.0.1',
        'personal:',
        `  dataRoot: ${join(directory, 'data')}`,
        ''
      ].join('\n'),
      'utf8'
    );
    const config = await loadConfig(join(directory, 'local.yaml'));
    runtime = await startPersonalLocal(config);
    const bootstrap = await runtime.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'session-ceiling-test'
    });
    token = bootstrap.login.token;
    // Test-only reach into the SAME owner database the composition mounted —
    // the account-status flip below is the scenario under test, not a bypass.
    database = (runtime.runtime.context as unknown as { sqliteDatabase: SqliteDatabase })
      .sqliteDatabase;
  });

  afterAll(async () => {
    await runtime?.close().catch(() => undefined);
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  // Lazy: `token` is assigned in beforeAll, so a value computed at collection
  // time would capture `undefined` and every request would carry
  // `keeco_session=undefined` (T1259 E-CEIL: 401 on every authenticated call).
  const auth = () => ({
    host: '127.0.0.1',
    origin: 'http://127.0.0.1',
    cookie: `keeco_session=${token}`
  });

  it('serves the session surface from typed ceiling facts while the account stands', async () => {
    const list = await runtime.app.inject({
      method: 'GET',
      url: '/api/v1/sessions',
      headers: auth()
    });
    expect(list.statusCode).toBe(200);
  });

  it('fail-closes with the typed refusal once the identity domain stops vouching for the account', async () => {
    // The scenario the typed refusal exists for: AUTHENTICATION still passes —
    // the account and its owner user stay active, so `accounts.resolve` and
    // the local actor resolver both answer — but the TENANT is no longer
    // active, so the ceiling source refuses `authority_tenant_inactive`. The
    // hand-built shape cannot produce this answer: it never reads the tenant
    // row. (Disabling the ACCOUNT itself is a different, earlier gate: the
    // account session no longer resolves, so the host answers 401 as an
    // unauthenticated request — the ceiling never runs. That is pinned
    // separately below.)
    await database.query("UPDATE identity_tenants SET status='disabled'", []);

    const refused = await runtime.app.inject({
      method: 'GET',
      url: '/api/v1/sessions',
      headers: auth()
    });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe('authority_tenant_inactive');
  });

  it('keeps the non-session surfaces on their own gates — the ceiling hook never widened', async () => {
    // Same inactive tenant, same cookie: the delegation transport surface
    // (not mounted on this A1 host) and the capability status route answer
    // their own answers — the ceiling preHandler is scoped to /api/v1/sessions.
    const status = await runtime.app.inject({
      method: 'GET',
      url: '/api/v1/system/local-runtime',
      headers: auth()
    });
    expect(status.statusCode).toBe(200);

    const delegated = await runtime.app.inject({
      method: 'POST',
      url: '/api/v1/delegation-orders',
      headers: auth(),
      payload: {}
    });
    // A1 default: the surface is not mounted at all — a 404, never a
    // ceiling-shaped 403 (and the malformed body would 400 first anyway).
    expect(delegated.statusCode).toBe(404);
  });

  it('answers an unauthenticated 401 once the ACCOUNT itself stops resolving', async () => {
    // The earlier gate: a disabled account session no longer authenticates, so
    // the ceiling never runs and the honest answer is 401 — never a stale
    // actor carried forward on a cached resolver.
    await database.query("UPDATE identity_accounts SET status='disabled'", []);
    const refused = await runtime.app.inject({
      method: 'GET',
      url: '/api/v1/sessions',
      headers: auth()
    });
    expect(refused.statusCode).toBe(401);
    expect(refused.json().error.code).toBe('AUTHENTICATION_REQUIRED');
  });
});
