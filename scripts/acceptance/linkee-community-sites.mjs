// Run against Linkee-Community's --keeco-preview fixture. Both HTTPS names terminate on loopback.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as httpsServer } from 'node:https';
import { request as forward } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { chromium } from 'playwright';
import { connect } from 'node:tls';
import { setTimeout } from 'node:timers/promises';
import { Agent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const fixture = JSON.parse(await readFile(process.argv[2], 'utf8'));
const adminBuild = process.argv[3]?.startsWith('--') ? undefined : process.argv[3];
const authorizationOnly = process.argv.includes('--authorization-only');
const configured = process.argv.includes('--configured');
const loopback = /^http:\/\/127\.0\.0\.1:\d+$/;
if (configured) {
  assert.match(fixture.community, loopback);
  assert.match(fixture.admin, loopback);
} else {
  assert.match(fixture.local, loopback);
}
const hosts = { primary: 'ops.linkee.ac.cn', backup: 'ops.linkee.tlaic.ac.cn' };
const publisher = (site) => (configured ? fixture.admin : 'https://' + hosts[site]);
const dir = await mkdtemp(join(tmpdir(), 'keeco-sites-'));
const original = getGlobalDispatcher();
const suffix = randomBytes(5).toString('hex');
const hostKey = randomBytes(32);
let desktop,
  proxy,
  dispatcher,
  cookie,
  primaryOffline = false;
const listen = (server) =>
  new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const portProbe = createServer(),
  port = await listen(portProbe);
await new Promise((resolve) => portProbe.close(resolve));
const localOrigin = 'http://127.0.0.1:' + port;
async function startHost() {
  const host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      personal: { dataRoot: join(dir, 'data') },
      artifacts: { directory: join(dir, 'attachments') },
      identity: { mode: 'local-default', localOrigin, cookieName: 'linkee_' + suffix },
      pluginCommunity: {
        origin: configured ? fixture.community : 'https://linkee.ac.cn',
        ...(configured ? { publishOrigin: fixture.admin } : {}),
        identityKeyFile: fixture.identityKeyFile
      },
      logging: { level: 'error' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'acceptance',
        state: async () => 'available',
        current: async () => ({ keyId: 'acceptance', key: hostKey }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const login = await host.app.inject({
    method: 'POST',
    url: '/api/v1/auth/local-host',
    headers: {
      host: new URL(localOrigin).host,
      origin: localOrigin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof('desktop-session')
    }
  });
  assert.equal(login.statusCode, 200, login.statusCode !== 200 ? login.body : undefined);
  cookie = login.cookies.map((c) => c.name + '=' + c.value).join('; ');
  return host;
}
async function api(path, body) {
  const response = await desktop.app.inject({
    method: body ? 'POST' : 'GET',
    url: '/api/v1/' + path,
    headers: { host: new URL(localOrigin).host, origin: localOrigin, cookie },
    ...(body ? { payload: body } : {})
  });
  assert.ok(
    response.statusCode < 300,
    path + ' HTTP ' + response.statusCode + ' ' + (response.statusCode >= 300 ? response.body : '')
  );
  return response.json();
}
async function ops(site, path, token, body, method = body ? 'POST' : 'GET') {
  const origin = publisher(site);
  const r = await fetch(origin + '/api' + path, {
    method,
    headers: {
      origin,
      ...(token ? { authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'content-type': 'application/json' } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  assert.ok(r.ok, path + ' HTTP ' + r.status);
  return r.json();
}
async function login(site, name) {
  const redirect_uri = publisher(site) + '/oauth/callback';
  const verifier = randomBytes(32).toString('base64url');
  const auth = await ops(site, '/oauth/authorize', null, {
    username: name,
    password: fixture.password,
    redirect_uri,
    client_id: 'admin',
    response_type: 'code',
    state: randomBytes(24).toString('hex'),
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url')
  });
  assert.equal(new URL(auth.redirect_uri).origin, publisher(site));
  return (
    await ops(site, '/oauth/token', null, {
      grant_type: 'authorization_code',
      client_id: 'admin',
      redirect_uri,
      code: new URL(auth.redirect_uri).searchParams.get('code'),
      code_verifier: verifier
    })
  ).access_token;
}
const link = 'linkee-community',
  accounts = {};
const consent = { agreed: true, statementVersion: 'v1' };
// With a built admin bundle, exercise the real login and consent components on the loopback TLS fixture.
async function browserApproval(url, site) {
  const root = resolve(adminBuild);
  const browser = await chromium.launch();
  let page;
  const lifetime = new AbortController();
  try {
    page = await browser.newPage({
      viewport: site === 'backup' ? { width: 390, height: 844 } : { width: 1280, height: 840 }
    });
    page.setDefaultTimeout(20000);
    await page.route('**/*', async (route) => {
      const req = route.request(),
        resource = new URL(req.url());
      if (resource.origin !== url.origin) return route.abort();
      if (resource.pathname.startsWith('/api/')) {
        try {
          const response = await fetch(resource, {
            signal: lifetime.signal,
            method: req.method(),
            headers: { ...req.headers(), origin: url.origin },
            body: req.postDataBuffer() ?? undefined,
            redirect: 'manual'
          });
          if (response.headers.get('content-type')?.startsWith('text/event-stream')) {
            await response.body?.cancel();
            return route.fulfill({ status: 204 });
          }
          return await route.fulfill({
            status: response.status,
            contentType: response.headers.get('content-type') ?? 'application/json',
            body: Buffer.from(await response.arrayBuffer())
          });
        } catch (error) {
          if (!lifetime.signal.aborted) throw error;
          return;
        }
      }
      const path = resolve(root, '.' + resource.pathname);
      if (!path.startsWith(root + sep)) return route.abort();
      if (resource.pathname.startsWith('/admin/'))
        return route.fulfill({ path: join(root, 'index.html'), contentType: 'text/html' });
      try {
        await route.fulfill({ path });
      } catch {
        await route.fulfill({ status: 404, body: '' });
      }
    });
    async function signIn(destination, username) {
      await page.goto(destination, { waitUntil: 'domcontentloaded' });
      await page.getByRole('tab', { name: '密码登录' }).click();
      await page.getByPlaceholder('请输入手机号、用户名或邮箱').fill(username);
      await page.getByPlaceholder('请输入密码').fill(fixture.password);
      await page.getByRole('checkbox', { name: '我已阅读隐私政策并同意用户协议' }).check();
      await page.locator('button[type=submit]').click();
    }
    console.log('Checking browser login on ' + publisher(site));
    await signIn(url.href, 'member');
    await page.getByRole('heading', { name: '允许 KeeCo 连接你的社区账号？' }).waitFor();
    await page.getByRole('checkbox', { name: '投稿技能', exact: true }).check();
    await page.getByRole('checkbox', { name: '投稿插件和智能体', exact: true }).check();
    await page.getByRole('button', { name: '允许授权' }).focus();
    await page.keyboard.press('Enter');
    await page.getByText('已授权 KeeCo', { exact: true }).waitFor();
    await page.getByRole('link', { name: '查看我的授权' }).click();
    await page.getByRole('button', { name: '新建授权' }).click();
    const linkInput = page.getByRole('textbox', { name: 'KeeCo 授权链接' });
    await linkInput.fill(url.href);
    await linkInput.press('Enter');
    await page.getByText('已授权 KeeCo', { exact: true }).waitFor();
    if (site === 'primary' && authorizationOnly) {
      await page.evaluate(() => {
        globalThis.localStorage.clear();
        globalThis.sessionStorage.clear();
      });
      await page.context().clearCookies();
      await signIn(url.origin + '/admin/system/keeco-authorizations', 'admin');
      await page.getByRole('heading', { name: 'KeeCo 授权查询' }).waitFor();
      await page
        .getByRole('row')
        .filter({ hasText: 'member' })
        .filter({ hasText: '等待 KeeCo 接收' })
        .first()
        .waitFor();
    }
  } catch (error) {
    console.error(
      'Consent page ' + (page ? new URL(page.url()).pathname : 'unavailable'),
      (
        await page
          ?.locator('body')
          .innerText({ timeout: 2000 })
          .catch(() => '')
      )?.slice(-520)
    );
    throw error;
  } finally {
    lifetime.abort();
    await browser.close();
  }
}
async function authorize(site, owner) {
  const request = await api(link + '/authorize', {});
  const url = new URL(request.url);
  assert.equal(url.origin, publisher(site));
  const path = '/keeco/authorization/' + url.searchParams.get('keeco');
  assert.equal((await ops(site, path, owner)).state, 'pending');
  assert.ok((await api(link)).authorizationRequest);
  if (adminBuild) await browserApproval(url, site);
  else await ops(site, path, owner, { decision: 'approved' });
  const linked = await api(link);
  assert.equal(linked.authorizationRequest, null);
  assert.equal(linked.account.username, 'member');
  const row = (await ops(site, '/keeco/connections', owner)).find(
    (x) => !x.revokedAt && 'KeeCo用户<' + x.keecoUserId + '>' === linked.attribution
  );
  assert.ok(row);
  return { row, linked };
}
try {
  if (!configured) {
    const sans = Object.values(hosts)
      .map((host) => 'DNS:' + host)
      .join(',');
    await writeFile(
      join(dir, 'tls.cnf'),
      '[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=server\n[dn]\nCN=KeeCo local acceptance\n[server]\nsubjectAltName=' +
        sans +
        '\nbasicConstraints=CA:TRUE\n'
    );
    execFileSync(
      'openssl',
      [
        'req',
        '-new',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-config',
        join(dir, 'tls.cnf'),
        '-keyout',
        join(dir, 'key'),
        '-out',
        join(dir, 'cert')
      ],
      { stdio: 'ignore' }
    );
    const cert = await readFile(join(dir, 'cert'));
    proxy = httpsServer({ key: await readFile(join(dir, 'key')), cert }, (req, res) => {
      if (!Object.values(hosts).includes(req.headers.host)) {
        res.writeHead(404).end();
        return;
      }
      if (primaryOffline && req.headers.host === hosts.primary) {
        res.writeHead(503).end();
        return;
      }
      const upstream = forward(
        fixture.local + req.url,
        { method: req.method, headers: req.headers },
        (response) => {
          res.writeHead(response.statusCode, response.headers);
          response.pipe(res);
        }
      );
      res.on('close', () => upstream.destroy());
      upstream.on('error', () => res.writeHead(502).end());
      req.pipe(upstream);
    });
    const tlsPort = await listen(proxy);
    dispatcher = new Agent({
      connect(opts, callback) {
        if (!Object.values(hosts).includes(opts.hostname)) {
          callback(new Error('Fixture network is limited to the two ops names'));
          return;
        }
        const socket = connect(
          { host: '127.0.0.1', port: tlsPort, servername: opts.hostname, ca: cert },
          () => {
            socket.removeListener('error', failed);
            callback(null, socket);
          }
        );
        const failed = (error) => callback(error);
        socket.once('error', failed);
      }
    });
    setGlobalDispatcher(dispatcher);
  }
  desktop = await startHost();
  for (const site of configured ? ['primary'] : Object.keys(hosts)) {
    const owner = await login(site, 'member'),
      admin = await login(site, 'admin');
    accounts[site] = owner;
    primaryOffline = site === 'backup';
    const { row, linked } = await authorize(site, owner);
    assert.equal(linked.authorization.state, 'verified');
    assert.equal(linked.authorization.canPublish, true);
    assert.deepEqual(linked.authorization.scopes.toSorted(), [
      'account:read',
      'capabilities:submit',
      'market:read',
      'skills:publish'
    ]);
    await api(link + '/rotate', {});
    await ops(site, '/keeco/connections/' + row.id + '/renew', owner, {});
    assert.equal((await api(link)).authorization.state, 'verified');
    if (authorizationOnly) {
      const management = await ops(
        site,
        '/admin/keeco-connections?account=member&status=active',
        admin
      );
      assert.equal(management.items.find((item) => item.id === row.id)?.account, 'member');
      await ops(site, '/keeco/connections/' + row.id, owner, undefined, 'DELETE');
      assert.equal((await api(link)).account, null);
      await api(link + '/disconnect', {});
      console.log(
        'PASS desktop consent, scope query, renewal and revocation on ' + publisher(site)
      );
      continue;
    }
    async function moderate(id, status, reason) {
      const detail = await ops(site, '/capabilities/detail?id=' + id, owner);
      await ops(site, '/admin/skills/review', admin, {
        id,
        status,
        revision: detail.reviewRevision,
        reason
      });
      return detail;
    }
    for (const kind of ['plugin', 'agent']) {
      const body = {
        expectedPublisherId: linked.account.id,
        kind,
        key: 'accept.' + site + '.' + suffix + '.' + kind,
        sourceId: 'local.' + kind + '.' + suffix,
        name: 'Local ' + kind,
        protocol: kind === 'plugin' ? 'native' : 'agent',
        version: '1.0.0',
        summary: 'Local dual-site acceptance',
        authorization: consent
      };
      const first = await api(link + '/contributions', body);
      const reviewPath =
        link +
        '/contributions?' +
        new globalThis.URLSearchParams({ kind, sourceId: body.sourceId });
      assert.equal((await api(reviewPath)).review.reviewStatus, 'pending');
      const reason = '补充来源说明';
      const detail = await moderate(first.id, 'rejected', reason);
      assert.equal(detail.author, linked.attribution);
      assert.equal((await api(reviewPath)).review.reviewNote, reason);
      assert.equal(
        (await api(link + '/contributions', { ...body, summary: '补充后的来源说明' })).id,
        first.id
      );
      await moderate(first.id, 'approved', 'Local verification');
      const next = await api(link + '/contributions', { ...body, version: '1.1.0' });
      assert.equal(next.id, first.id);
      assert.equal(next.reviewStatus, 'pending');
      assert.equal((await api(reviewPath)).review.publishedVersion, '1.0.0');
      await moderate(next.id, 'approved', 'Local update verification');
      await ops(site, '/skills/delist', owner, { id: first.id });
      assert.equal((await api(reviewPath)).review.isListed, false);
    }
    const skill = await api('skill', {
      key: 'sites-' + site + '-' + suffix,
      name: 'Site ' + site,
      description: 'Local skill',
      instruction: 'Read the input and return a summary of the supplied document.'
    });
    const fields = {
      sourceKey: 'community',
      skillId: skill.id,
      revisionId: skill.latestRevisionId,
      slug: 'sites-' + site + '-' + suffix,
      version: '1.0.0',
      changelog: 'Initial version',
      tags: ['KeeCo'],
      compatibility: { operatingSystems: ['darwin'], clientTypes: ['desktop'] }
    };
    const preview = await api('skills/hub/contributions', fields);
    const sent = (
      await api('skills/hub/contributions', {
        ...fields,
        confirm: true,
        authorization: consent,
        expectedPublisherId: preview.data.publisherId
      })
    ).data;
    assert.equal(sent.reviewStatus, 'pending');
    assert.equal(
      (await api('skills/hub/contributions?skillId=' + skill.id)).review.reviewStatus,
      'pending'
    );
    assert.equal(
      (await ops(site, '/capabilities/detail?id=' + sent.remoteAssetId, owner)).author,
      linked.attribution
    );
    const skillReviewPath = 'skills/hub/contributions?skillId=' + skill.id;
    await moderate(sent.remoteAssetId, 'approved', 'Local skill verification');
    const update = {
      ...fields,
      version: '1.1.0',
      confirm: true,
      authorization: consent,
      expectedPublisherId: preview.data.publisherId
    };
    await api('skills/hub/contributions', update);
    await moderate(sent.remoteAssetId, 'rejected', '请补充技能更新记录');
    assert.equal((await api(skillReviewPath)).review.reviewNote, '请补充技能更新记录');
    assert.equal((await api(skillReviewPath)).review.publishedVersion, '1.0.0');
    await api('skills/hub/contributions', { ...update, changelog: '已补充技能更新说明' });
    await moderate(sent.remoteAssetId, 'approved', 'Local skill update verification');
    await ops(site, '/skills/delist', owner, { id: sent.remoteAssetId });
    assert.equal((await api(skillReviewPath)).review.isListed, false);
    await ops(site, '/keeco/connections/' + row.id, owner, undefined, 'DELETE');
    const disconnected = await api(link);
    assert.equal(disconnected.account, null);
    assert.equal(disconnected.reconnectRequired, true);
    await api(link + '/disconnect', {});
    console.log(
      'PASS desktop SQLite through ' +
        publisher(site) +
        ' consent/refresh/renewal/skill/plugin/agent/version/revocation'
    );
  }
  if (!configured) {
    primaryOffline = false;
    const { row: old } = await authorize('primary', accounts.primary);
    primaryOffline = true;
    const { row: next } = await authorize('backup', accounts.backup);
    await desktop.close();
    desktop = await startHost();
    assert.equal(new URL((await api(link)).settingsUrl).hostname, hosts.backup);
    primaryOffline = false;
    let revoked = false;
    for (let i = 0; i < 20 && !revoked; i++) {
      await api(link);
      await setTimeout(100);
      revoked = !!(await ops('primary', '/keeco/connections', accounts.primary)).find(
        (item) => item.id === old.id
      )?.revokedAt;
    }
    assert.ok(revoked);
    await api(link + '/disconnect', {});
    let backupRevoked = false;
    for (let i = 0; i < 20 && !backupRevoked; i++) {
      backupRevoked = !!(await ops('backup', '/keeco/connections', accounts.backup)).find(
        (item) => item.id === next.id
      )?.revokedAt;
      if (!backupRevoked) await setTimeout(100);
    }
    assert.ok(backupRevoked);
    console.log(
      'PASS primary outage, desktop restart, original issuer revocation and backup disconnect'
    );
  }
} finally {
  await desktop?.close();
  setGlobalDispatcher(original);
  await dispatcher?.close();
  proxy?.closeAllConnections();
  if (proxy) await new Promise((resolve) => proxy.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
