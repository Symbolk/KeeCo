// UI and real persistence only; no model calls or model substitutes.
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { newEntityId } from '@keeco/ids';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const evidence = resolve('.local/home-attention');
await mkdir(evidence, { recursive: true });
// Keep shutdown supervision outside the host event loop: a synchronous disposer
// must not prevent removal of this run's isolated database and attachments.
if (!process.env.KEECO_HOME_ATTENTION_CHILD) {
  const child = fork(fileURLToPath(import.meta.url), [], {
    env: { ...process.env, KEECO_HOME_ATTENTION_CHILD: '1' },
    stdio: ['inherit', 'inherit', 'inherit', 'ipc']
  });
  let finished, teardownTimer;
  child.on('message', (message) => {
    finished = message;
    teardownTimer = setTimeout(() => child.kill('SIGTERM'), 10000);
  });
  const outcome = await new Promise((done) =>
    child.once('exit', (code, signal) => done({ code, signal }))
  );
  clearTimeout(teardownTimer);
  if (!finished) throw new Error('UI acceptance exited before reporting its result');
  await rm(finished.root, { recursive: true, force: true });
  finished.report.cleaned = true;
  if (outcome.signal) finished.report.shutdownForced = outcome.signal;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(finished.report, null, 2));
  console.log(JSON.stringify(finished.report));
  process.exit(finished.report.passed ? 0 : 1);
}
const root = await mkdtemp(join(tmpdir(), 'keeco-home-attention-'));
let host, browser, page;
const report = { passed: false, cleaned: false, modelCalls: false, checks: [], pageErrors: [] };
try {
  const socket = createServer();
  await new Promise((done) => socket.listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`,
    key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `home_layout_${process.pid}`
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'home-attention',
        state: async () => 'available',
        current: async () => ({ keyId: 'home-attention', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const boot = await context.request.post(origin + '/api/v1/auth/local-default', {
    headers: {
      origin,
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.issueLocalBootstrapProof()
    },
    data: {}
  });
  assert.equal(boot.status(), 200);
  const api = async (path, data) => {
    const response =
      data === undefined
        ? await context.request.get(origin + path)
        : await context.request.post(origin + path, { headers: { origin }, data });
    assert.equal(response.status(), 200, `${path}: ${await response.text()}`);
    return response.json();
  };
  const me = await api('/api/v1/me');
  const store = host.runtime.context.personalLocalSessions.store;
  const ids = [];
  const questionId = newEntityId();
  for (let index = 0; index < 48; index++) {
    const sessionId = newEntityId();
    ids.push(sessionId);
    await store.createSession({
      tenantId: me.tenantId,
      sessionId,
      workspaceId: 'default',
      ownerType: 'human',
      ownerId: me.id,
      title: `性能验收会话 ${index + 1}`,
      now: new Date(Date.now() - (48 - index) * 1000)
    });
    for (let item = 0; item < 100; item++) {
      await store.foldItemEvent({ tenantId: me.tenantId }, sessionId, {
        itemId: newEntityId(),
        kind: 'agent_message',
        parentItemId: null,
        audience: 'members',
        throughSeq: item,
        payload: { text: '已归档的讨论记录。'.repeat(20) },
        now: new Date()
      });
    }
    if (index === 0)
      await store.foldItemEvent({ tenantId: me.tenantId }, sessionId, {
        itemId: questionId,
        kind: 'question',
        parentItemId: null,
        audience: 'members',
        throughSeq: 100,
        payload: { questionId, question: '这份报告发给谁？', status: 'open', blocking: 'session' },
        now: new Date()
      });
  }
  async function measure(mode) {
    const began = performance.now();
    let requests = 0,
      bytes = 0;
    const read = async (path) => {
      requests++;
      const response = await context.request.get(origin + path);
      assert.equal(response.status(), 200, `${path}: ${await response.text()}`);
      const text = await response.text();
      bytes += Buffer.byteLength(text);
      return JSON.parse(text);
    };
    let questions = [];
    if (mode === 'before') {
      const listing = await read('/api/v1/sessions?limit=50');
      for (let offset = 0; offset < listing.sessions.length; offset += 3) {
        await Promise.all(
          listing.sessions.slice(offset, offset + 3).map(async (session) => {
            await Promise.all([
              read(`/api/v1/sessions/${session.id}?limit=1000&pendingOnly=true`),
              (async () => {
                let before;
                for (;;) {
                  const result = await read(
                    `/api/v1/sessions/${session.id}/items?limit=1000${before === undefined ? '' : '&before=' + before}`
                  );
                  questions.push(
                    ...result.items
                      .filter((item) => item.kind === 'question' && item.payload.status === 'open')
                      .map((item) => item.itemId)
                  );
                  if (!result.hasMore) break;
                  before = result.before;
                }
              })()
            ]);
          })
        );
      }
    } else {
      let cursor;
      do {
        const result = await read(
          '/api/v1/session-attention' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')
        );
        assert.equal(result.failed, 0);
        questions.push(
          ...result.sessions.flatMap((session) =>
            session.items.filter((item) => item.kind === 'question').map((item) => item.itemId)
          )
        );
        cursor = result.nextCursor;
      } while (cursor);
    }
    assert.deepEqual([...new Set(questions)], [questionId]);
    return { ms: Math.round(performance.now() - began), requests, bytes };
  }
  report.dataset = { sessions: 48, historicalItems: 4800, pendingQuestions: 1 };
  report.before = [];
  report.after = [];
  for (let sample = 0; sample < 3; sample++) {
    report.before.push(await measure('before'));
    report.after.push(await measure('after'));
  }
  page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  const uiReads = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (
      path === '/api/v1/session-attention' ||
      /^\/api\/v1\/sessions\/[^/]+(?:\/items)?$/.test(path)
    )
      uiReads.push(path);
  });
  report.browser = [];
  for (const width of [1600, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    uiReads.length = 0;
    const began = performance.now();
    await page.goto(origin);
    await page.locator('.workspace-home').or(page.getByRole('dialog')).first().waitFor();
    if (await page.getByRole('dialog').isVisible()) {
      await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
    }
    await page
      .locator('.workspace-home')
      .getByRole('article', { name: '这份报告发给谁？' })
      .waitFor();
    const readyMs = Math.round(performance.now() - began);
    assert.ok(uiReads.includes('/api/v1/session-attention'));
    assert.ok(
      uiReads.every((path) => path === '/api/v1/session-attention'),
      JSON.stringify(uiReads)
    );
    assert.equal(await page.getByRole('button', { name: '查看进度' }).count(), 0);
    assert.equal(await page.locator('.home-attention-card blockquote').count(), 0);
    await page.screenshot({ animations: 'disabled', path: join(evidence, `home-${width}.png`) });
    report.browser.push({ width, readyMs, reads: [...uiReads] });
  }
  assert.deepEqual(report.pageErrors, []);
  report.checks.push(
    'Same pending question before/after; 48 sessions and 4800 persisted history items',
    'Desktop and narrow reload use filtered attention endpoint without session detail/history requests'
  );
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  console.error(report.error);
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  process.send?.({ root, report });
  host?.app.server.closeAllConnections();
  await host?.close();
}
