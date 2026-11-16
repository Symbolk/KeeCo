// Real local host, SQLite, authorized HTTP/SSE and browser. Controlled process facts;
// this checks the protocol and UI, not model quality or an external provider.
/* global window, document, innerWidth -- Playwright page.evaluate callbacks run in the browser. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createProcessPublisher, SessionItemProjection } from '@keeco/session';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-conversation-flow-'));
const evidence = resolve(process.argv[2] ?? '.local/conversation-flow');
await mkdir(evidence, { recursive: true });
const port = await allocateLoopbackPort();
const origin = `http://127.0.0.1:${port}`;
const cookieName = `conversation_${randomBytes(6).toString('hex')}`;
const key = randomBytes(32);
const config = configSchema.parse({
  server: { port },
  personal: {
    dataRoot: join(root, 'data'),
    externalAgents: { codex: null, claudeCode: null, opencode: null, zcode: null, workbuddy: null }
  },
  artifacts: { directory: join(root, 'attachments') },
  identity: { mode: 'local-default', localOrigin: origin, cookieName },
  logging: { level: 'silent' }
});
const options = {
  admissionRuns: true,
  staticRoot: resolve('dist/client'),
  hostKey: {
    id: 'conversation-flow',
    state: async () => 'available',
    current: async () => ({ keyId: 'conversation-flow', key }),
    historical: async () => null,
    close: async () => {}
  }
};
const report = {
  passed: false,
  cleaned: false,
  isolated: true,
  modelCalls: 0,
  checks: [],
  pageErrors: []
};
let host, browser, page;
async function observePage(page) {
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.addLocatorHandler(
    page.getByRole('dialog').filter({ hasText: '欢迎使用 KeeCo' }),
    async (dialog) => {
      await dialog.getByRole('button', { name: /close|关闭/i }).click();
    }
  );
}
try {
  host = await startPersonalLocal(config, options);
  const login = await host.owners.bootstrap({ ip: null, userAgent: 'conversation-flow' });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([{ name: cookieName, value: login.token, url: origin }]);
  const read = async (path) => {
    const response = await context.request.get(origin + path);
    assert.equal(response.status(), 200, path);
    return response.json();
  };
  const me = await read('/api/v1/me');
  const scope = { tenantId: me.scope.tenantId },
    sessionId = newEntityId(),
    operationId = newEntityId();
  let store = host.runtime.context.personalLocalSessions.store;
  await store.createSession({
    ...scope,
    sessionId,
    workspaceId: config.runtime.workspaceId,
    ownerType: 'human',
    ownerId: me.scope.userId,
    title: '过程链路隔离验收',
    now: new Date()
  });
  const assemblyId = newEntityId(),
    reviewId = newEntityId();
  const startedAt = new Date().toISOString();
  const publisher = createProcessPublisher(store, {
    scope,
    sessionId,
    actor: { type: 'service', id: 'conversation-flow' },
    audience: 'owner',
    generation: 0,
    kinds: ['review', 'application.assembly'],
    itemIds: [assemblyId, reviewId]
  });
  const revisions = new Map();
  const events = new Map();
  const publish = async (itemId, process, eventId = newEntityId()) => {
    const revision = events.get(eventId) ?? (revisions.get(itemId) ?? 0) + 1;
    revisions.set(itemId, revision);
    events.set(eventId, revision);
    await publisher.publish([
      {
        revision,
        eventId,
        itemId,
        now: new Date(),
        process: {
          version: 1,
          kind: 'review',
          role: 'progress',
          groupId: operationId,
          startedAt,
          ...process
        }
      }
    ]);
    await new SessionItemProjection({ store }).advance(scope, sessionId);
  };
  await publish(assemblyId, {
    kind: 'application.assembly',
    title: '装配核验能力',
    status: 'succeeded',
    summary: '已准备本次核验所需能力。'
  });
  await publish(reviewId, { title: '核对资料', status: 'running', summary: '正在读取授权资料。' });
  const first = (await read(`/api/v1/sessions/${sessionId}/items`)).items;
  assert.equal(first.length, 2);
  assert.equal(first.find((row) => row.itemId === reviewId).process.status, 'running');
  page = await context.newPage();
  await observePage(page);
  await page.goto(origin + `/session/${sessionId}`);
  await page.getByRole('button', { name: /操作组/ }).click();
  const review = page.locator(`[data-process-item-id="${reviewId}"]`);
  await review.getByText('进行中', { exact: true }).waitFor();
  await page.evaluate((id) => {
    window.__conversationNode = document.querySelector(`[data-process-item-id="${id}"]`);
  }, reviewId);
  await publish(reviewId, {
    title: '核对资料',
    status: 'waiting',
    summary: '请确认统计范围。',
    nextStep: '请确认是否包含未结算项目。'
  });
  await review.getByText('等待处理', { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(
      (id) =>
        window.__conversationNode === document.querySelector(`[data-process-item-id="${id}"]`),
      reviewId
    ),
    true
  );
  await review.getByText('请确认是否包含未结算项目。', { exact: true }).waitFor();
  report.checks.push('authorized_HTTP_and_SSE_preserve_node_identity_and_open_state');
  const completed = {
    title: '核对资料',
    status: 'succeeded',
    summary: '已完成三份资料核验。',
    endedAt: new Date().toISOString()
  };
  const eventId = newEntityId();
  revisions.set(reviewId, 4); // Version 4 is deliberately delayed until after terminal version 5.
  await publish(reviewId, completed, eventId);
  await publish(reviewId, completed, eventId);
  await page.locator('.sess-process-group[data-state="succeeded"]').waitFor();
  assert.equal(await review.count(), 1);
  assert.equal((await read(`/api/v1/sessions/${sessionId}/items`)).items.length, 2);
  const process = page.locator('.sess-process-group[data-state="succeeded"]');
  await process.waitFor();
  const eventWindow = await read(`/api/v1/sessions/${sessionId}/items?conversation=1`);
  const stored = await store.listEvents(scope, sessionId, {});
  assert(eventWindow.conversationEvents.length > 0);
  for (const event of eventWindow.conversationEvents) {
    const source = stored.events.find((row) => row.eventId === event.eventId);
    assert(source);
    assert.equal(event.seq, String(source.seq));
    assert.equal(event.type, source.type);
  }
  report.checks.push('DSH_window_uses_persisted_event_id_sequence_and_type');
  report.checks.push('terminal_checkpoint_is_idempotent_and_chat_converges');
  await assert.rejects(publish(reviewId, { ...completed, summary: 'conflicting retry' }, eventId), {
    code: 'event_identity_conflict'
  });
  await publisher.publish([
    {
      eventId: newEntityId(),
      itemId: reviewId,
      revision: 4,
      now: new Date(),
      process: {
        version: 1,
        kind: 'review',
        role: 'progress',
        title: '核对资料',
        groupId: operationId,
        startedAt,
        status: 'running',
        summary: '迟到的旧工作进展。'
      }
    }
  ]);
  await new SessionItemProjection({ store }).advance(scope, sessionId);
  assert.equal(
    (await read(`/api/v1/sessions/${sessionId}/items`)).items.find((row) => row.itemId === reviewId)
      .process.status,
    'succeeded'
  );
  await process.waitFor();
  publisher.dispose();
  await assert.rejects(publish(reviewId, completed), { code: 'permission_denied' });
  report.checks.push('bound_publisher_conflict_late_delivery_and_disposal');
  await page.reload();
  await page.getByRole('button', { name: /操作组/, expanded: true }).waitFor();
  await page
    .locator(`[data-process-item-id="${reviewId}"]`)
    .getByText('已完成', { exact: true })
    .waitFor();
  await page.screenshot({ path: join(evidence, 'desktop-chat.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: join(evidence, 'mobile-chat.png') });
  await page.close();
  page = undefined;
  await host.close();
  host = await startPersonalLocal(config, options);
  store = host.runtime.context.personalLocalSessions.store;
  await new SessionItemProjection({ store }).rebuild(scope, sessionId);
  const recovered = (await read(`/api/v1/sessions/${sessionId}/items`)).items;
  assert.equal(recovered.length, 2);
  assert.equal(recovered.find((row) => row.itemId === reviewId).process.summary, completed.summary);
  page = await context.newPage();
  await observePage(page);
  await page.goto(origin + `/session/${sessionId}`);
  await page.getByRole('button', { name: /操作组/ }).click();
  await page
    .locator(`[data-process-item-id="${reviewId}"]`)
    .getByText('已完成', { exact: true })
    .waitFor();
  const anonymous = await browser.newContext();
  assert.equal(
    (await anonymous.request.get(origin + `/api/v1/sessions/${sessionId}/items`)).status(),
    401
  );
  await anonymous.close();
  report.checks.push('reload_restart_SQLite_rebuild_and_anonymous_denial');
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  process.exitCode = 1;
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
} finally {
  await browser?.close();
  await host?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
