// Isolated persistence and real browser navigation; no model calls or substitutes.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-title-stream-'));
const evidence = resolve(process.argv[2] ?? '.local/session-title-stream-browser');
await mkdir(evidence, { recursive: true });
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  modelCalls: 0,
  checks: [],
  pageErrors: []
};
let host, browser, page;
try {
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${socket.address().port}`;
  await new Promise((done) => socket.close(done));
  const key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port: Number(new URL(origin).port) },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: 'isolated_title_stream'
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'error' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'isolated-title-stream',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-title-stream', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const boot = await context.request.post(origin + '/api/v1/auth/local-default', {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(boot.status(), 200);
  const post = async (path, data, status = 201) => {
    const response = await context.request.post(origin + path, { headers: { origin }, data });
    assert.equal(response.status(), status, `${path}: ${await response.text()}`);
    return response.json();
  };
  const project = (
    await post(
      '/api/v1/projects',
      {
        name: '标题事件项目',
        description: '',
        commandKey: 'title-project'
      },
      200
    )
  ).project;
  const created = await post('/api/v1/sessions', {
    title: '初始标题',
    commandKey: 'title-session',
    projectId: project.id
  });
  const sessionId = created.sessionId ?? created.session?.id ?? created.id;
  assert.ok(sessionId, 'Session creation returns its authoritative ID');
  const path = `/api/v1/sessions/${sessionId}`;
  const rename = async (title) => {
    const detailResponse = await context.request.get(origin + path);
    assert.equal(detailResponse.status(), 200);
    const detail = await detailResponse.json();
    const response = await context.request.patch(origin + path, {
      headers: { origin },
      data: { title, expectedRevision: detail.session.revision }
    });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  let historyReads = 0;
  page.on('request', (request) => {
    if (request.method() === 'GET' && new URL(request.url()).pathname === '/api/v1/sessions')
      historyReads++;
  });
  await page.goto(origin);
  const skip = page.getByRole('button', { name: '先看看工作台', exact: true });
  if (await skip.isVisible().catch(() => false)) await skip.click();
  await page.locator('.sess-project-tree-item').filter({ hasText: '标题事件项目' }).waitFor();

  // Hold the actual initial item request while the real backend commits a
  // rename. Fetch its real items only afterward, so their watermark covers
  // the title event although the earlier detail response does not.
  let releaseItems;
  const released = new Promise((resolve) => {
    releaseItems = resolve;
  });
  let itemsStarted;
  const started = new Promise((resolve) => {
    itemsStarted = resolve;
  });
  let held = false;
  await context.route(`**${path}/items?*`, async (route) => {
    if (held) return route.continue();
    held = true;
    itemsStarted();
    await released;
    const response = await route.fetch();
    report.initialItemWatermark = (await response.json()).through;
    await route.fulfill({ response });
  });
  const streamReady = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `${path}/events` &&
      response.headers()['content-type']?.includes('text/event-stream')
  );
  await page.getByRole('link', { name: '初始标题', exact: true }).click();
  await Promise.all([started, streamReady]);
  await rename('事件到达后的标题');
  const events = await context.request.get(origin + path + '/events');
  assert.equal(events.status(), 200);
  report.renameSequence = (await events.json()).events.find(
    (event) => event.type === 'session.renamed' && event.payload.title === '事件到达后的标题'
  )?.seq;
  assert.ok(report.renameSequence, 'Real durable tail contains the committed rename');
  // Two durable-tail beats let the established real SSE consumer receive it.
  await page.waitForTimeout(2200);
  releaseItems();
  const heading = page.locator('.sess-header-main');
  await heading.getByText('事件到达后的标题', { exact: true }).waitFor();
  await page.getByRole('link', { name: '事件到达后的标题', exact: true }).waitFor();
  assert.ok(Number(report.initialItemWatermark) >= Number(report.renameSequence));
  report.checks.push(
    'real title event survives initial item watermark; session heading and project navigation converge'
  );
  await page.screenshot({ path: join(evidence, 'desktop-title.png') });

  await rename('新的会话');
  await heading.getByText('新的会话', { exact: true }).waitFor();
  // Allow the event's navigation refresh to settle, then cross the old timer.
  await page.waitForTimeout(1000);
  const reads = historyReads;
  await page.waitForTimeout(16_000);
  assert.equal(historyReads, reads, 'Mounted title stream replaces the 15s placeholder list poll');
  report.checks.push('mounted session placeholder does not trigger the former 15s navigation poll');
  await page.setViewportSize({ width: 390, height: 844 });
  await rename('窄屏实时标题');
  await heading.getByText('窄屏实时标题', { exact: true }).waitFor();
  report.checks.push('390px title follows actual SSE without reloading the route');

  await context.setOffline(true);
  // APIRequestContext is separate from Chromium's offline emulation.
  await rename('断网期间修改的标题');
  await context.setOffline(false);
  await heading.getByText('断网期间修改的标题', { exact: true }).waitFor();
  await page.reload();
  await heading.getByText('断网期间修改的标题', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'mobile-restored.png') });
  report.checks.push('offline rename reconciles on reconnect and persists after reload');
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.failure = String(error.stack ?? error);
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
