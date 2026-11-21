/* global Notification, localStorage, atob, PushManager, navigator, document, innerWidth, self */
// These globals occur only inside Playwright's browser / Service Worker evaluation callbacks.
import assert from 'node:assert/strict';
import { randomBytes, createECDH } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import webPush from 'web-push';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { defaultCompanionSettings } from '@keeco/contracts';
import { NotificationService, PgNotificationStore } from '@keeco/plugins/notifications';
import { buildApp } from '../../apps/api/dist/app.js';

const controlled = process.argv.includes('--controlled-subscription');
const cloudSettings = process.argv.includes('--cloud-settings');
const root = await mkdtemp(join(tmpdir(), 'keeco-push-browser-'));
const schema = `push_browser_${randomBytes(8).toString('hex')}`;
const evidence = resolve(
  cloudSettings
    ? '.local/companion-cloud-settings'
    : controlled
      ? '.local/companion-web-push-controlled'
      : '.local/companion-web-push-real'
);
const report = { passed: false, cleaned: false, controlled, checks: [] };
let pool, app, context, browser;
const originalSend = webPush.sendNotification;
const payloads = [];
try {
  await mkdir(evidence, { recursive: true });
  const source = await loadConfig('.local/test-database.yaml');
  if (!source.database) throw new Error('Independent test database required');
  const connection = new URL(source.database.connectionString);
  connection.searchParams.set('options', `-c search_path=${schema} -c transaction_timeout=30s`);
  const database = { ...source.database, schema, connectionString: connection.href };
  pool = createPool(database, () => {});
  await migrate(pool, resolve('migrations'), schema);
  const vapid = webPush.generateVAPIDKeys(),
    privateKeyFile = join(root, 'vapid');
  await writeFile(privateKeyFile, vapid.privateKey, { mode: 0o600 });
  if (controlled)
    webPush.sendNotification = async (_subscription, payload) => {
      payloads.push(JSON.parse(String(payload)));
      return { statusCode: 201, headers: {}, body: '' };
    };
  const config = configSchema.parse({
    database,
    ...(cloudSettings ? { companionWorkerAuthority: 'isolated-browser-worker' } : {}),
    artifacts: { directory: join(root, 'attachments') },
    identity: { cookieName: `keeco_${schema}` },
    logging: { level: 'silent' },
    runtime: { leaseTtlMs: 2000 },
    secrets: { masterKey: randomBytes(32).toString('base64') },
    notificationPush: {
      subject: 'mailto:acceptance@example.test',
      publicKey: vapid.publicKey,
      privateKeyFile
    },
    dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
  });
  ({ app } = await buildApp(config));
  await app.listen({ host: '127.0.0.1', port: 0 });
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const browserOptions = {
    headless: !process.argv.includes('--headed'),
    ...(process.argv.includes('--chrome') ? { channel: 'chrome' } : {}),
    ...(controlled
      ? {}
      : {
          ignoreDefaultArgs: [
            '--disable-background-networking',
            '--disable-component-extensions-with-background-pages'
          ]
        })
  };
  if (controlled) {
    browser = await chromium.launch(browserOptions);
    context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  } else {
    context = await chromium.launchPersistentContext(join(root, 'browser-profile'), {
      ...browserOptions,
      viewport: { width: 1280, height: 900 }
    });
  }
  await context.grantPermissions(['notifications'], { origin });
  if (controlled)
    await context.addInitScript(
      ({ key, p256dh, auth }) => {
        const storage = 'isolated-push-subscription';
        const read = () =>
          localStorage.getItem(storage) === 'on'
            ? {
                endpoint: 'https://fcm.googleapis.com/fcm/send/isolated-browser',
                expirationTime: null,
                keys: { p256dh, auth }
              }
            : null;
        const wrap = (value) =>
          value
            ? {
                ...value,
                options: {
                  applicationServerKey: Uint8Array.from(
                    atob(key.replace(/-/g, '+').replace(/_/g, '/')),
                    (c) => c.charCodeAt(0)
                  ).buffer
                },
                toJSON: () => value,
                unsubscribe: async () => {
                  localStorage.removeItem(storage);
                  return true;
                }
              }
            : null;
        PushManager.prototype.getSubscription = async () => wrap(read());
        PushManager.prototype.subscribe = async () => {
          localStorage.setItem(storage, 'on');
          return wrap(read());
        };
      },
      {
        key: vapid.publicKey,
        p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
        auth: randomBytes(16).toString('base64url')
      }
    );
  const registered = await context.request.post(origin + '/api/v1/auth/register', {
    data: { email: 'browser-push@example.test', password: 'isolated-browser-push-password-123' }
  });
  assert.equal(registered.status(), 201, await registered.text());
  const settings = defaultCompanionSettings();
  settings.notifications.channels = ['in-app', 'system'];
  if (cloudSettings) settings.continuous = true;
  const saved = await context.request.post(origin + '/api/v1/personal-companion/settings', {
    headers: { origin },
    data: { expectedRevision: 0, settings }
  });
  assert.equal(saved.status(), 200, await saved.text());
  const ensured = await context.request.post(origin + '/api/v1/personal-companion', {
    headers: { origin },
    data: {}
  });
  assert.equal(ensured.status(), 200, await ensured.text());
  const sessionId = (await ensured.json()).companion.sessionId;
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(origin + '/settings/companion');
  const onboarding = page.getByRole('dialog', { name: '开始使用 KeeCo' });
  await onboarding.waitFor({ state: 'visible', timeout: 2500 }).catch(() => {});
  if (await onboarding.isVisible())
    await onboarding.getByRole('button', { name: '先看看工作台' }).click();
  if (cloudSettings) {
    const receive = page.getByRole('switch', { name: '接收其他设备的持续目标' });
    await receive.click();
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await page.getByText('已保存', { exact: true }).waitFor();
    assert.equal(
      (await (await context.request.get(origin + '/api/v1/personal-companion/settings')).json())
        .record.settings.acceptMigratedGoals,
      true
    );
    await page.reload();
    assert.equal(await receive.getAttribute('aria-checked'), 'true');
    report.checks.push(
      'cloud receive setting saves through authenticated API and restores after reload'
    );
  }
  await page.getByRole('button', { name: '启用浏览器通知', exact: true }).click();
  try {
    await page
      .getByRole('button', { name: '停用浏览器通知', exact: true })
      .waitFor({ timeout: 80000 });
  } catch (error) {
    report.browserState = (await page.locator('body').innerText()).slice(-1800);
    report.pushStatus = await (
      await context.request.get(origin + '/api/self/v1/notifications/push')
    ).json();
    report.browserSubscription = await page.evaluate(async () => ({
      permission: Notification.permission,
      binding: localStorage.getItem('keeco.notification-push-binding'),
      registrations: await Promise.all(
        (await navigator.serviceWorker.getRegistrations()).map(async (r) => ({
          scope: r.scope,
          subscription: !!(await r.pushManager.getSubscription())
        }))
      )
    }));
    throw error;
  }
  report.checks.push(
    'browser action registers encrypted subscription through the real authenticated API'
  );
  await page.reload();
  await page.getByRole('button', { name: '停用浏览器通知', exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const disable = page.getByRole('button', { name: '停用浏览器通知', exact: true });
  await disable.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '启用浏览器通知', exact: true }).waitFor();
  assert.equal((await pool.query('SELECT id FROM notification_push_subscriptions')).rows.length, 0);
  await page.getByRole('button', { name: '启用浏览器通知', exact: true }).click();
  await disable.waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: join(evidence, 'narrow.png'), fullPage: true });
  report.checks.push('reload restores registration; keyboard revoke and re-enable work at 390px');
  // Keep a non-application page solely as a DevTools transport after closing the application UI.
  const observer = await context.newPage();
  await observer.goto(origin + '/health/live');
  const cdp = await context.newCDPSession(observer);
  let registrations = [];
  cdp.on('ServiceWorker.workerRegistrationUpdated', (event) => {
    registrations.push(...event.registrations);
  });
  await cdp.send('ServiceWorker.enable');
  const deadline = Date.now() + 15000;
  while (!registrations.some((r) => r.scopeURL === origin + '/') && Date.now() < deadline)
    await new Promise((done) => setTimeout(done, 100));
  const registration = registrations.find((r) => r.scopeURL === origin + '/');
  assert(registration);
  const worker = context
    .serviceWorkers()
    .find((worker) => worker.url().endsWith('/keeco-notifications-sw.js'));
  assert(worker);
  await worker.evaluate(() => {
    self.notificationErrors = [];
    self.notificationObservations = [];
    self.addEventListener('push', () => self.notificationObservations.push('push_received'));
    const show = self.registration.showNotification.bind(self.registration);
    self.registration.showNotification = async (...args) => {
      self.notificationObservations.push('show_requested');
      try {
        const result = await show(...args);
        self.notificationObservations.push('show_resolved');
        return result;
      } catch (error) {
        self.notificationErrors.push(String(error?.message ?? error));
        throw error;
      }
    };
    self.addEventListener('unhandledrejection', (event) => {
      self.notificationErrors.push(String(event.reason?.message ?? event.reason));
    });
  });
  await page.close();
  const owner = (
    await pool.query('SELECT owner_id,tenant_id FROM sessions WHERE id=$1', [sessionId])
  ).rows[0];
  const notification = await new NotificationService(new PgNotificationStore(pool)).create({
    tenantId: owner.tenant_id,
    userId: owner.owner_id,
    title: '验收私有正文',
    body: '不应出现在系统通知中',
    level: 'warning',
    actionLabel: '查看目标',
    actionRoute: `/session/${sessionId}?panel=goals`,
    sourceKey: `companion:goal:${newEntityId()}:1`
  });
  const end = Date.now() + 30000;
  while (Date.now() < end) {
    const row = (
      await pool.query('SELECT status FROM notification_push_deliveries WHERE notification_id=$1', [
        notification.id
      ])
    ).rows[0];
    if (row?.status === 'accepted') break;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.equal(
    (
      await pool.query('SELECT status FROM notification_push_deliveries WHERE notification_id=$1', [
        notification.id
      ])
    ).rows[0]?.status,
    'accepted'
  );
  if (controlled) {
    assert.equal(payloads.length, 1);
    await cdp.send('ServiceWorker.deliverPushMessage', {
      origin,
      registrationId: registration.registrationId,
      data: JSON.stringify(payloads[0])
    });
  }
  const until = Date.now() + 20000;
  let notices = [];
  while (Date.now() < until) {
    notices = await worker.evaluate(async () =>
      (await self.registration.getNotifications()).map((n) => ({
        title: n.title,
        body: n.body,
        tag: n.tag
      }))
    );
    if (notices.length) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  report.notificationState = await worker.evaluate(() => ({
    permission: Notification.permission,
    errors: self.notificationErrors,
    observations: self.notificationObservations
  }));
  assert.deepEqual(notices, [
    { title: '考拉', body: '有新的结果或待处理事项', tag: `companion:${notification.id}` }
  ]);
  report.checks.push('application page closed; worker notification exists with generic content');
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : 'acceptance failed';
  process.exitCode = 1;
} finally {
  webPush.sendNotification = originalSend;
  await context?.close();
  await browser?.close();
  await app?.close();
  if (pool) {
    const tables = (
      await pool.query('SELECT tablename FROM pg_tables WHERE schemaname=$1', [schema])
    ).rows;
    for (let i = 0; i < tables.length; i += 16)
      await pool.query(
        'DROP TABLE IF EXISTS ' +
          tables
            .slice(i, i + 16)
            .map((row) => `"${schema}"."${row.tablename.replaceAll('"', '""')}"`)
            .join(',') +
          ' CASCADE'
      );
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await pool.end();
  }
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
