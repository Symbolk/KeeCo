// Isolated local API + current workspace Vite. Only model output is an explicit UI protocol fixture.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-agenda-text-'));
const evidence = resolve('.local/meeting-agenda-text');
const report = {
  passed: false,
  cleaned: false,
  checks: [],
  limits: [
    'Model response is a protocol fixture; real model quality, Feishu OAuth, Tencent credentials and CLI/MCP authorization are not exercised.'
  ]
};
let host, browser, page;
try {
  await mkdir(evidence, { recursive: true });
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: { mode: 'local-default', localOrigin: origin, cookieName: 'isolated_agenda_text' },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      hostKey: {
        id: 'isolated-agenda-text',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-agenda-text', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const bootstrap = await host.accounts.localDefault({
    ip: '127.0.0.1',
    userAgent: 'isolated-agenda-text'
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    timezoneId: 'Asia/Shanghai'
  });
  await context.addCookies([
    { name: 'isolated_agenda_text', value: bootstrap.login.token, url: origin }
  ]);
  page = await context.newPage();
  page.setDefaultTimeout(12000);
  let parseCount = 0;
  await page.route('**/api/v1/meeting-agenda', async (route) => {
    const request = route.request();
    if (request.method() === 'POST' && request.postDataJSON()?.action === 'parse-invitation') {
      parseCount++;
      if (parseCount === 1)
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ message: '隔离模型暂不可用' })
        });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          draft: {
            provider: 'tencent-meeting',
            title: '隔离产品评审',
            startsAt: '2026-10-25T06:00:00Z',
            endsAt: '2026-10-25T07:00:00Z',
            joinUrl: 'https://meeting.tencent.com/s/isolatedReview'
          }
        })
      });
    }
    await route.continue();
  });
  await page.goto(origin + '/session/agenda');
  await page.getByRole('button', { name: '文本生成日程', exact: true }).waitFor();
  const setup = page.getByRole('dialog', { name: '开始使用 KeeCo' });
  await setup.waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
  if (await setup.isVisible()) await setup.getByRole('button', { name: '先看看工作台' }).click();
  await page.getByRole('tab', { name: '日程来源' }).click();
  assert.equal(await page.getByRole('button', { name: '连接飞书会议' }).count(), 1);
  assert.equal(await page.getByRole('button', { name: '连接腾讯会议' }).count(), 1);
  assert.equal(await page.getByText('系统日历', { exact: true }).count(), 0);
  await page.getByRole('button', { name: '连接腾讯会议' }).click();
  await page.getByLabel('日历同步密码', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: '日程列表' }).click();
  await page.getByRole('button', { name: '文本生成日程', exact: true }).click();
  const invitation = '明天下午两点产品评审 https://meeting.tencent.com/s/isolatedReview';
  await page.getByLabel('会议邀请', { exact: true }).fill(invitation);
  await page.getByRole('button', { name: '解析日程', exact: true }).click();
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByLabel('会议邀请', { exact: true }).inputValue(), invitation);
  await page.getByRole('button', { name: '解析日程', exact: true }).click();
  await page.getByLabel('会议主题', { exact: true }).waitFor();
  await page.getByLabel('会议主题', { exact: true }).fill('隔离验收已核对');
  await page.screenshot({ path: join(evidence, 'desktop-draft.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(evidence, 'narrow-draft.png') });
  const dialogWidth = await page
    .getByRole('dialog')
    .evaluate((element) => element.getBoundingClientRect().width);
  assert.ok(dialogWidth <= 390);
  await page.getByRole('button', { name: '保存日程', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: '文本生成日程' }).waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: '隔离验收已核对', exact: true }).waitFor();
  const snapshot = await page.evaluate(async () => (await fetch('/api/v1/meeting-agenda')).json());
  assert.equal(snapshot.events.length, 1);
  assert.equal(snapshot.sources.length, 1);
  assert.match(snapshot.events[0].id, /^[a-f0-9-]{14}7/);
  assert.equal(snapshot.events[0].title, '隔离验收已核对');
  await page.reload();
  await page.getByRole('heading', { name: '隔离验收已核对', exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'narrow-card.png') });
  report.checks.push(
    'only two meeting sources',
    'Tencent credential input',
    'parse failure preserves text',
    'draft review',
    '390px dialog',
    'keyboard save',
    'real isolated persistence',
    'reload restores card'
  );
  report.passed = true;
} catch (error) {
  report.error = String(error);
  if (page) {
    report.visibleText = (await page.locator('body').innerText()).slice(-4500);
    await page.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
