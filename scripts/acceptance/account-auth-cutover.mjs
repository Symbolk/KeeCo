import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { loadConfig, configSchema } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  AccountIdentityService,
  LoginThrottle,
  hashPassword,
  hashSessionToken
} from '@keeco/identity';
import { newEntityId } from '@keeco/ids';
import { buildApp } from '../../apps/api/dist/app.js';
import {
  planAccountAuthCutover,
  applyAccountAuthCutover
} from '../identity/account-auth-cutover.mjs';
import { dropTestSchema } from './drop-test-schema.mjs';
const schema = 'auth_cutover_' + randomBytes(5).toString('hex'),
  root = mkdtempSync(resolve(tmpdir(), 'keeco-auth-cutover-'));
const report = { at: new Date().toISOString(), schema, checks: [], cleanup: {} };
console.log(JSON.stringify({ schema, root, at: report.at }));
const check = (ok, name) => {
  if (!ok) throw Error(name);
  report.checks.push(name);
};
let pool, app, accounts;
const site = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<title>Account cutover</title><p>isolated</p>');
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const url = 'http://127.0.0.1:' + site.address().port;
try {
  const { database } = await loadConfig('.local/test-database.yaml');
  pool = createPool({ ...database, schema }, () => {});
  await migrate(pool, resolve('migrations'), schema);
  const config = configSchema.parse({
    database: { ...database, schema },
    identity: { cookieName: 'cutover_' + schema },
    artifacts: { directory: resolve(root, 'attachments') },
    secrets: { masterKey: randomBytes(32).toString('base64') },
    logging: { level: 'silent' },
    browserUse: {
      launchRoot: resolve(root, 'browser'),
      headless: true,
      nodeId: newEntityId(),
      authorityDomain: 'cutover-test',
      devServices: [{ host: '127.0.0.1', port: site.address().port, label: 'isolated' }]
    }
  });
  mkdirSync(resolve(root, 'browser'));
  app = (await buildApp(config)).app;
  await app.listen({ host: '127.0.0.1', port: 0 });
  const apiOrigin = 'http://127.0.0.1:' + app.server.address().port;
  accounts = new AccountIdentityService(pool, {
    sessionTtlMs: 600000,
    rememberMeTtlMs: 600000,
    throttle: new LoginThrottle({ maxAttempts: 10, lockoutMs: 60000 })
  });
  const api = async (method, path, token, data) => {
    const r = await fetch(apiOrigin + path, {
      method,
      headers: {
        cookie: config.identity.cookieName + '=' + token,
        ...(data ? { 'content-type': 'application/json' } : {})
      },
      ...(data ? { body: JSON.stringify(data) } : {})
    });
    return { status: r.status, body: await r.json() };
  };
  const fixtures = [];
  for (const kind of ['personal', 'organization']) {
    const created = await accounts.register({
      email: kind + '@cutover.test',
      password: 'Valid-personal-12345',
      displayName: kind,
      ip: null,
      userAgent: null
    });
    const id = created.login.principal.authentication.accountId;
    const {
      rows: [owner]
    } = await pool.query('SELECT owner_user_id FROM identity_accounts WHERE id=$1', [id]);
    const {
      rows: [session]
    } = await pool.query('SELECT device_id FROM identity_account_sessions WHERE id=$1', [
      created.login.principal.session.id
    ]);
    await pool.query('UPDATE identity_tenants SET kind=$1 WHERE id=$2', [kind, created.tenantId]);
    await pool.query('UPDATE identity_users SET password_hash=$1 WHERE id=$2', [
      kind === 'personal' ? await hashPassword('Valid-personal-12345') : '1'.repeat(64),
      owner.owner_user_id
    ]);
    await pool.query('DELETE FROM identity_account_sessions WHERE account_id=$1', [id]);
    await pool.query('DELETE FROM identity_account_credentials WHERE account_id=$1', [id]);
    await pool.query("UPDATE identity_accounts SET authentication_mode='legacy' WHERE id=$1", [id]);
    const token = randomBytes(32).toString('hex');
    await pool.query(
      `INSERT INTO identity_sessions(id,user_id,tenant_id,token_hash,remember_me,created_at,expires_at,device_id) VALUES($1,$2,$3,$4,false,now(),now()+interval '1 hour',$5)`,
      [
        newEntityId(),
        owner.owner_user_id,
        created.tenantId,
        hashSessionToken(token),
        session.device_id
      ]
    );
    fixtures.push({ id, userId: owner.owner_user_id, token, kind });
  }
  check(
    (await api('GET', '/api/v1/me', fixtures[0].token)).status === 401,
    'old cookie refused without account fallback'
  );
  const plan = await planAccountAuthCutover(pool);
  check(
    plan.accounts.length === 2 && plan.conflictingEmails.length === 0,
    'migration inventory identifies exact accounts'
  );
  let rejected = false;
  try {
    await applyAccountAuthCutover(pool, 'wrong-plan');
  } catch {
    rejected = true;
  }
  check(
    rejected && (await planAccountAuthCutover(pool)).digest === plan.digest,
    'changed plan refuses without mutation'
  );
  const applied = await applyAccountAuthCutover(pool, plan.digest);
  check(
    applied.accountIdsUnchanged && applied.ownerReferencesUnchanged,
    'cutover preserves account and business references'
  );
  check(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM identity_accounts WHERE authentication_mode='legacy'"
      )
    ).rows[0].n === 0,
    'no legacy account mode remains'
  );
  check(
    (await pool.query('SELECT count(*)::int AS n FROM identity_sessions WHERE revoked_at IS NULL'))
      .rows[0].n === 0,
    'old sessions revoked'
  );
  check(
    (await api('GET', '/api/v1/me', fixtures[0].token)).status === 401,
    'old cookie remains refused after migration'
  );
  const login = await api('POST', '/api/v1/auth/login', '', {
    email: 'personal@cutover.test',
    password: 'Valid-personal-12345'
  });
  check(
    login.status === 200 && login.body.accountId === fixtures[0].id,
    'personal password returns same account through new login'
  );
  const modern = await accounts.login({
    email: 'personal@cutover.test',
    password: 'Valid-personal-12345',
    ip: null,
    userAgent: null
  });
  const resource = await api('POST', '/api/v1/interactions/resources', modern.token, {
    kind: 'browser',
    url
  });
  check(resource.status === 201, 'new account proof opens real browser');
  const stop = await api(
    'POST',
    '/api/v1/interactions/' + resource.body.resourceId + '/stop',
    modern.token,
    { reason: 'acceptance' }
  );
  check(stop.body.stopConfirmed, 'new account proof closes real browser');
  const recovered = await accounts.resetPasswordByOperator(
    'personal@cutover.test',
    'Local-recovery-12345'
  );
  check(
    recovered.accountId === fixtures[0].id,
    'trusted local recovery preserves account ID without Feishu'
  );
  check(
    (await accounts.resolve(modern.token)) === null,
    'local recovery revokes previous account sessions'
  );
  const recoveredLogin = await api('POST', '/api/v1/auth/login', '', {
    email: 'personal@cutover.test',
    password: 'Local-recovery-12345'
  });
  check(
    recoveredLogin.status === 200 && recoveredLogin.body.accountId === fixtures[0].id,
    'independent password login works with Feishu disabled'
  );
  check(
    (
      await pool.query(
        'SELECT count(*)::int n FROM identity_account_external_identities WHERE account_id=$1',
        [fixtures[0].id]
      )
    ).rows[0].n === 0,
    'local recovery creates no external identity binding'
  );
  const retired = await pool.query(
    'SELECT password_hash FROM identity_account_credentials WHERE account_id=$1',
    [fixtures[1].id]
  );
  check(
    retired.rows[0].password_hash === 'unusable:retired-credential',
    'enterprise shared weak password not promoted'
  );
  const feishu = await accounts.authenticateFeishu(
    {
      clientId: 'isolated-client',
      openId: 'isolated-subject',
      externalOrg: 'isolated-org',
      email: 'organization@cutover.test',
      displayName: 'Isolated'
    },
    { ip: null, userAgent: null },
    { kind: 'login', autoLinkEmail: true }
  );
  check(
    feishu.login.principal.authentication.accountId === fixtures[1].id,
    'fresh verified Feishu subject binds existing account without replacement'
  );
  check(
    (await api('GET', '/api/v1/me', feishu.login.token)).body.accountId === fixtures[1].id,
    'Feishu uses new session across app APIs'
  );
  await accounts.setInitialPassword(feishu.login.principal.authentication, 'New-independent-12345');
  check(
    Boolean(
      await accounts.login({
        email: 'organization@cutover.test',
        password: 'New-independent-12345',
        ip: null,
        userAgent: null
      })
    ),
    'fresh Feishu proof establishes independent adaptive password'
  );
  const revokedToken = feishu.login.token;
  await accounts.logout(revokedToken);
  check(
    (await api('POST', '/api/v1/interactions/resources', revokedToken, { kind: 'browser', url }))
      .status === 401,
    'revoked new session cannot create resources'
  );
  const next = await planAccountAuthCutover(pool);
  check(next.accounts.length === 0, 'cutover is idempotent');
  let oldInsertRefused = false;
  try {
    await pool.query("UPDATE identity_accounts SET authentication_mode='legacy' WHERE id=$1", [
      fixtures[0].id
    ]);
  } catch {
    oldInsertRefused = true;
  }
  check(oldInsertRefused, 'database rejects new legacy mode');
  report.passed = true;
} catch (e) {
  report.error = String(e.stack ?? e);
  process.exitCode = 1;
  console.error(report.error);
} finally {
  accounts?.close();
  await accounts?.drain();
  await app?.close();
  if (pool) {
    await dropTestSchema(pool, schema);
    await pool.end();
    report.cleanup.schemaDropped = true;
  }
  rmSync(root, { recursive: true, force: true });
  report.cleanup.directoryRemoved = true;
  await new Promise((r) => site.close(r));
  mkdirSync('.local/acceptance', { recursive: true });
  writeFileSync(
    '.local/acceptance/account-auth-cutover.json',
    JSON.stringify(report, null, 2) + '\n'
  );
  console.log(JSON.stringify(report));
}
