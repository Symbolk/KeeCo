/**
 * Interactive A07 Web acceptance using the real account/management/store authority.
 * Prerequisites: Node 24, current workspace packages already built, isolated PG
 * config in .local/test-database.yaml, and a running local UI upstream.
 * Start: node --import tsx scripts/acceptance/app-store-track-a-enterprise-host.ts
 *        [.local/evidence-directory] [http://127.0.0.1:5173]
 * Stop: SIGINT/SIGTERM to the PID in host.json; inspect cleanup.json afterwards.
 * No backend build, model request, external message, scanner or auth replacement.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { access, mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';

const help = `Usage: node --import tsx scripts/acceptance/app-store-track-a-enterprise-host.ts [evidence-directory] [ui-upstream]
Defaults: .local/app-store-track-a-enterprise http://127.0.0.1:5173
Requires Node 24, existing workspace builds and .local/test-database.yaml.
Creates a private PostgreSQL schema, attachments directory and cookie namespace.
Login with the temporary credentials in credentials.json (mode 0600); no browser session is preselected.
One enterprise allows store management; the other has management access but no app-store.manage.
For GET failure/recovery, put exact app-store API paths in faults.json; restore [] afterwards.
Stop with SIGINT/SIGTERM using the PID in host.json. Cleanup removes the schema, attachments and credentials.
Do not SIGKILL: cleanup cannot run after a forced process termination.
No model/provider calls; startup checks do not prove browser acceptance.`;

if (process.argv.includes('--help')) console.log(help);
else await main();

async function main() {
  const evidence = resolve(process.argv[2] ?? '.local/app-store-track-a-enterprise');
  const withinLocal = relative(resolve('.local'), evidence);
  assert.ok(
    withinLocal && withinLocal !== '..' && !withinLocal.startsWith(`..${sep}`),
    'Evidence must be in a dedicated directory beneath .local'
  );
  const upstream = process.argv[3] ?? 'http://127.0.0.1:5173';
  assert.match(upstream, /^http:\/\/127\.0\.0\.1:\d+$/, 'UI upstream must be loopback');
  assert.equal(process.versions.node.split('.')[0], '24', 'Node 24 is required');
  await access(resolve('.local/test-database.yaml'));
  await mkdir(evidence, { recursive: true, mode: 0o700 });
  // Never overwrite another running host's credentials or resource receipts.
  const lockPath = join(evidence, 'host.lock');
  const lock = await open(lockPath, 'wx', 0o600);
  await lock.writeFile(String(process.pid));
  await lock.close();
  const cleanup: (() => Promise<unknown>)[] = [];
  let credentialsWritten = false;
  let stage = 'dependencies';
  let stopping = false;
  let stop!: () => void;
  const stopped = new Promise<void>((done) => {
    stop = done;
  });
  const requestStop = () => {
    stopping = true;
    stop();
  };
  process.once('SIGINT', requestStop);
  process.once('SIGTERM', requestStop);
  const report = {
    ready: false,
    isolated: true,
    realWeb: true,
    browserVerified: false,
    modelCalls: 0,
    externalCalls: 0,
    checks: [] as { name: string; status: number }[],
    failure: null as { stage: string; code: string } | null
  };
  const status = (name: string, response: { statusCode: number }, expected: number) => {
    report.checks.push({ name, status: response.statusCode });
    assert.equal(response.statusCode, expected, name);
    assert.ok(!stopping, 'Startup interrupted');
  };
  try {
    // This harness registers cleanup before migrations/buildApp, including partial failures.
    const { accountWorld, accountCookie } = await import('../../tests/helpers/account-world.js');
    const { newEntityId } = await import('@keeco/ids');
    const { generateMasterKey } = await import('@keeco/secrets');
    stage = 'isolated-schema-and-web-composition';
    const world = await accountWorld(cleanup, 'store_a_enterprise', {
      secrets: { masterKey: generateMasterKey() },
      dev: { ui: { upstream } }
    });
    assert.ok(!stopping, 'Startup interrupted');
    const password = randomBytes(32).toString('base64url');
    const email = `store-${randomBytes(8).toString('hex')}@example.test`;
    stage = 'account-registration';
    const registered = await world.app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password }
    });
    status('register-account', registered, 201);
    const accountId = registered.json<{ accountId: string }>().accountId;
    const loggedIn = await world.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password }
    });
    status('login-account', loggedIn, 200);
    const cookie = accountCookie(loggedIn);
    const enterprises = [
      {
        id: newEntityId(),
        memberId: newEntityId(),
        name: '商店管理验收企业',
        role: 'tenant_admin',
        storeAllowed: true
      },
      {
        id: newEntityId(),
        memberId: newEntityId(),
        name: '无商店权限验收企业',
        role: 'license_admin',
        storeAllowed: false
      }
    ];
    stage = 'enterprise-membership-fixtures';
    // Trusted test setup writes only the harness's migrated temporary schema.
    // The real directory reads role/permission rows; no authorization callback is replaced.
    for (const enterprise of enterprises) {
      await world.pool.query(
        "INSERT INTO identity_tenants(id,name,kind,status) VALUES($1,$2,'organization','active')",
        [enterprise.id, enterprise.name]
      );
      await world.pool.query(
        `INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at)
         VALUES($1,$2,$3,'商店验收成员','active',$4,'!',now(),now())`,
        [enterprise.memberId, enterprise.id, email, JSON.stringify([enterprise.role])]
      );
      await world.pool.query(
        'INSERT INTO identity_account_memberships(user_id,account_id,tenant_id) VALUES($1,$2,$3)',
        [enterprise.memberId, accountId, enterprise.id]
      );
      const role = await world.pool.query(
        'INSERT INTO identity_user_roles(user_id,role_id) SELECT $1,id FROM identity_roles WHERE code=$2 AND NOT deleted RETURNING role_id',
        [enterprise.memberId, enterprise.role]
      );
      assert.equal(role.rowCount, 1, 'Expected real seeded role');
    }
    const path = '/api/v1/plugin-resources/management/items';
    const headers = { cookie, origin: 'http://localhost' };
    stage = 'real-management-permission-checks';
    status('anonymous-denied', await world.app.inject({ url: path }), 401);
    const scopes = await world.app.inject({ url: '/api/v1/auth/management-session', headers });
    status('read-management-scopes', scopes, 200);
    const candidates = scopes.json<{ scopes: { tenantId: string }[]; active: unknown }>();
    assert.equal(candidates.active, null, 'Start in personal use without a management credential');
    for (const enterprise of enterprises)
      assert.ok(candidates.scopes.some((scope) => scope.tenantId === enterprise.id));
    const input = {
      kind: 'skill',
      name: '个人商店草稿',
      summary: '',
      publisherName: '隔离验收',
      visibility: 'owner'
    };
    const personal = await world.app.inject({ method: 'POST', url: path, headers, payload: input });
    status('personal-draft-create', personal, 200);
    assert.deepEqual(personal.json().owner, { kind: 'account', id: accountId });
    const draftIds = { personal: personal.json().id as string, enterprise: '' };
    for (const enterprise of enterprises) {
      const url = `${path}?enterpriseId=${enterprise.id}`;
      status('enterprise-without-management-denied', await world.app.inject({ url, headers }), 403);
      const issued = await world.app.inject({
        method: 'POST',
        url: '/api/v1/auth/management-session',
        headers,
        payload: { tenantId: enterprise.id, password }
      });
      status(`management-credential-${enterprise.role}`, issued, 200);
      const managementHeaders = {
        ...headers,
        cookie: `${cookie}; ${accountCookie(issued)}`,
        'x-keeco-credential-audience': 'management'
      };
      const expected = enterprise.storeAllowed ? 200 : 403;
      status(
        `store-read-${enterprise.role}`,
        await world.app.inject({ url, headers: managementHeaders }),
        expected
      );
      const created = await world.app.inject({
        method: 'POST',
        url,
        headers: managementHeaders,
        payload: { ...input, name: '企业商店草稿' }
      });
      status(`store-write-${enterprise.role}`, created, expected);
      if (enterprise.storeAllowed) {
        assert.deepEqual(created.json().owner, { kind: 'enterprise', id: enterprise.id });
        draftIds.enterprise = created.json().id;
      }
      status(
        'personal-read-with-management-cookie',
        await world.app.inject({
          url: `${path}/${draftIds.personal}`,
          headers: managementHeaders
        }),
        200
      );
      status(
        'revoke-preflight-management-credential',
        await world.app.inject({
          method: 'DELETE',
          url: '/api/v1/auth/management-session',
          headers: managementHeaders
        }),
        200
      );
    }
    stage = 'browser-host';
    await writeFile(join(evidence, 'faults.json'), '[]\n');
    // Failure-only transport interception, confined to this disposable listener.
    const handlers = world.app.server.listeners('request');
    world.app.server.removeAllListeners('request');
    world.app.server.on('request', async (request, response) => {
      let faults: unknown = [];
      try {
        faults = JSON.parse(await readFile(join(evidence, 'faults.json'), 'utf8'));
      } catch {
        /* Invalid/missing failure controls cannot fabricate success. */
      }
      const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
      if (
        request.method === 'GET' &&
        pathname.startsWith('/api/v1/plugin-resources/') &&
        Array.isArray(faults) &&
        faults.includes(pathname)
      ) {
        response.writeHead(503, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { code: 'isolated_transport_unavailable' } }));
        return;
      }
      for (const handler of handlers) handler.call(world.app.server, request, response);
    });
    assert.ok(!stopping, 'Startup interrupted');
    const origin = await world.app.listen({ port: 0, host: '127.0.0.1' });
    await writeFile(join(evidence, 'credentials.json'), JSON.stringify({ email, password }), {
      mode: 0o600,
      flag: 'wx'
    });
    credentialsWritten = true;
    await writeFile(
      join(evidence, 'host.json'),
      JSON.stringify(
        {
          origin,
          pid: process.pid,
          schema: world.config.database!.schema,
          attachments: world.directory,
          cookieName: world.config.identity.cookieName,
          accountId,
          enterprises,
          draftIds,
          isolated: true,
          defaultTarget: 'personal'
        },
        null,
        2
      )
    );
    await writeFile(join(evidence, 'instructions.txt'), help + '\n');
    report.ready = true;
    await writeFile(join(evidence, 'preflight.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ origin, evidence, ready: true, browserVerified: false }));
    await stopped;
  } catch (error) {
    // Database/HTTP errors can contain connection strings or payloads: do not log them.
    const candidate =
      error && typeof error === 'object' && 'code' in error ? String(error.code) : 'setup_failed';
    report.failure = {
      stage,
      code: /^[A-Za-z0-9_]+$/.test(candidate) ? candidate : 'setup_failed'
    };
    process.exitCode = 1;
    await writeFile(join(evidence, 'preflight.json'), JSON.stringify(report, null, 2));
    console.error(JSON.stringify({ ready: false, evidence, failure: report.failure }));
  } finally {
    const failures: string[] = [];
    for (const [index, dispose] of [...cleanup].reverse().entries()) {
      try {
        await dispose();
      } catch {
        failures.push(`resource-${index}`);
      }
    }
    if (credentialsWritten) await rm(join(evidence, 'credentials.json'), { force: true });
    await writeFile(
      join(evidence, 'cleanup.json'),
      JSON.stringify(
        {
          cleaned: failures.length === 0,
          isolated: true,
          modelCalls: 0,
          externalCalls: 0,
          failures
        },
        null,
        2
      )
    );
    await rm(lockPath, { force: true });
    process.removeListener('SIGINT', requestStop);
    process.removeListener('SIGTERM', requestStop);
    if (failures.length) process.exitCode = 1;
  }
}
