// Presentation-only browser checks. All /api requests are intercepted; no business database is accessed.
/* global localStorage, window, MutationObserver, document, innerWidth */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright';
import { newEntityId } from '@keeco/ids';
const evidence = resolve('.local/model-failure-ui');
await mkdir(evidence, { recursive: true });
const account = newEntityId(),
  tenant = newEntityId(),
  project = newEntityId(),
  session = newEntityId();
const now = new Date().toISOString();
const projects = [
  {
    id: project,
    name: 'KeeCo',
    description: '',
    lifecycle: 'active',
    revision: 1,
    sessionCount: 1,
    updatedAt: now,
    createdAt: now
  }
];
const run = newEntityId();
const sessions = [
  {
    id: session,
    title: '模型失败恢复',
    revision: 1,
    controlRevision: 0,
    policyRevision: 1,
    stopEpoch: 0,
    mainRunId: run,
    createdAt: now,
    projectId: project,
    lifecycle: 'open',
    updatedAt: now
  }
];
const report = {
  presentationOnly: true,
  databaseAccess: false,
  checks: [],
  errors: [],
  unsupported: []
};
let timelinePage;
let mcpReads = 0;
let mcpHealthy = false;
let failed = false;
let toolThenModelFailure = false;
let failureDetailReads = 0;
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true
  });
  await context.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!path.startsWith('/api/')) return route.continue();
    let body;
    if (path === '/api/public/v1/auth-mode') body = { mode: 'managed' };
    else if (path.endsWith('/me'))
      body = {
        accountId: account,
        id: account,
        tenantId: tenant,
        displayName: '验收用户',
        email: '',
        roles: [],
        productSurface: 'application',
        unavailableFeatures: ['loginPresence']
      };
    else if (path === '/api/v1/mcp/input-requests') {
      mcpReads++;
      if (!mcpHealthy) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return route.fulfill({
          status: 503,
          json: { error: { code: 'unavailable', message: 'Unavailable' } }
        });
      }
      return route.fulfill({ json: { data: [] } });
    } else if (path === '/api/v1/projects')
      body = { available: true, localFoldersAvailable: false, projects };
    else if (path === `/api/v1/projects/${project}/sessions`) body = { sessions };
    else if (path === `/api/v1/projects/${project}`) body = { project: projects[0] };
    else if (path === '/api/v1/sessions') body = { sessions };
    else if (path === `/api/v1/sessions/${session}`)
      body = {
        session: sessions[0],
        role: 'owner',
        liveRun: failed && ++failureDetailReads > 1 ? null : { runId: run, status: 'running' },
        inputs: [],
        eventHead: failed ? 2 : 0
      };
    else if (path === `/api/v1/sessions/${session}/items`)
      body = failed
        ? {
            items: [
              ...(toolThenModelFailure
                ? [
                    {
                      itemId: 'tool:' + run,
                      sessionId: session,
                      kind: 'call',
                      parentItemId: null,
                      revision: 1,
                      throughCursor: '1',
                      audience: 'members',
                      payload: {
                        runId: run,
                        sourceInputSeq: 1,
                        tool: 'agent_creator_catalog_skill_research_browser_web',
                        status: 'failed',
                        receipt: { reason: 'native_tool_pin_required' }
                      }
                    }
                  ]
                : []),
              {
                itemId: 'run:' + run,
                sessionId: session,
                kind: 'agent_message',
                parentItemId: null,
                revision: 1,
                throughCursor: '2',
                audience: 'members',
                payload: {
                  runId: run,
                  status: 'failed',
                  lastEventType: 'run.settled',
                  failure: {
                    code: toolThenModelFailure
                      ? 'connected_model_unavailable'
                      : 'provider_authentication_failed'
                  }
                }
              }
            ],
            through: 2,
            hasMore: false,
            policyRevision: 1
          }
        : (timelinePage ??= {
            items: [
              {
                itemId: newEntityId(),
                sessionId: session,
                kind: 'user_message',
                parentItemId: null,
                revision: 1,
                throughCursor: '0',
                audience: 'members',
                payload: { text: '请回答这个问题。', inputSeq: 1 }
              },
              {
                itemId: newEntityId(),
                sessionId: session,
                kind: 'agent_message',
                parentItemId: null,
                revision: 1,
                throughCursor: '0',
                audience: 'members',
                payload: {
                  text: '先前回复的内容。',
                  answeringInputSeq: 1
                }
              }
            ],
            through: 0,
            hasMore: false,
            policyRevision: 1
          });
    else if (path === `/api/v1/sessions/${session}/events`)
      return route.fulfill({
        contentType: 'text/event-stream',
        body: ': presentation fixture\n\n'
      });
    else if (path === `/api/v1/sessions/${session}/creations`) body = { creations: [] };
    else if (path === `/api/v1/sessions/${session}/optimizations`) body = { optimizations: [] };
    else if (path === `/api/v1/sessions/${session}/members`) body = { members: [] };
    else if (path === '/api/v1/search/query')
      body = {
        items: [
          {
            ...sessions[0],
            kind: 'session',
            category: 'sessions',
            href: `/session/${session}`,
            excerpt: '',
            location: 'KeeCo',
            matchedField: 'title'
          }
        ],
        unavailable: [],
        hasMore: false
      };
    else if (path === '/api/v1/connections') body = { connections: [] };
    else {
      report.unsupported.push(path);
      return route.fulfill({ status: 503, json: { error: 'UI acceptance: service not supplied' } });
    }
    return route.fulfill({ json: body });
  });
  await context.addInitScript(
    ({ account, tenant, session }) =>
      localStorage.setItem(`keeco.session.pins.${tenant}:${account}`, JSON.stringify([session])),
    { account, tenant, session }
  );
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => report.errors.push(String(error)));
  page.on('console', (entry) => {
    if (entry.type() === 'error' && !entry.text().includes('Failed to load resource')) {
      (report.consoleErrors ??= []).push(entry.text());
    }
  });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    failed = false;
    toolThenModelFailure = false;
    mcpHealthy = false;
    mcpReads = 0;
    failureDetailReads = 0;
    await page.goto('http://127.0.0.1:5173/session/' + session);
    const retry = page.getByRole('button', { name: '重试', exact: true });
    await retry.waitFor();
    const alert = page.getByRole('alert').filter({ hasText: '无法读取插件' });
    await alert.evaluate((element) => {
      window.failurePanelRemoved = false;
      window.failurePanelObserver = new MutationObserver(() => {
        if (!element.isConnected) window.failurePanelRemoved = true;
      });
      window.failurePanelObserver.observe(document.body, { childList: true, subtree: true });
    });
    await page.waitForTimeout(3200);
    assert.equal(mcpReads, 1);
    assert.equal(await page.evaluate(() => window.failurePanelRemoved), false);
    await retry.focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    assert.equal(await retry.isDisabled(), true);
    assert.equal(await alert.isVisible(), true);
    await page.waitForTimeout(500);
    assert.equal(mcpReads, 2);
    assert.equal(await page.evaluate(() => window.failurePanelRemoved), false);
    await page.screenshot({ path: join(evidence, 'stable-retry-' + width + '.png') });
    await page.evaluate(() => window.failurePanelObserver.disconnect());
    mcpHealthy = true;
    await retry.focus();
    await page.keyboard.press('Enter');
    await alert.waitFor({ state: 'detached' });
    const recoveredReads = mcpReads;
    await page.waitForTimeout(1200);
    assert.ok(mcpReads > recoveredReads);
    const composer = page.locator('.sess-composer textarea').filter({ visible: true });
    await composer.fill('保留下一条未发送的问题');
    await composer.blur();
    await page.waitForTimeout(500);
    failed = true;
    await page.reload();
    await page.getByText('模型服务认证失败', { exact: true }).waitFor();
    await page.waitForFunction(
      () => !document.querySelector('.sess-header')?.textContent.includes('处理中')
    );
    assert.ok(failureDetailReads >= 2);
    assert.equal(await page.getByRole('button', { name: '停止', exact: true }).count(), 0);
    assert.equal(await composer.inputValue(), '保留下一条未发送的问题');
    assert.equal(await alert.count(), 0);
    const endedReads = mcpReads;
    await page.waitForTimeout(3200);
    assert.equal(mcpReads, endedReads);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false
    );
    await page.screenshot({ path: join(evidence, 'model-failed-' + width + '.png') });
    report.checks.push(
      width +
        'px: stable error, stopped polling, keyboard retry, recovery, settled run releases Stop and preserves draft'
    );
    toolThenModelFailure = true;
    await page.reload();
    await page.getByText('本次调用未匹配到可执行工具，未执行该操作。', { exact: true }).waitFor();
    await page.getByText('模型服务未能完成回复，未返回具体错误。', { exact: false }).waitFor();
    assert.equal(
      await page.locator('.sess-tool-status').evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= innerWidth;
      }),
      true
    );
    assert.equal(await composer.inputValue(), '保留下一条未发送的问题');
    assert.equal(await page.getByText(/当前记录没有具体失败原因/).count(), 0);
    const copy = page.getByRole('button', { name: '复制问题信息', exact: true });
    await copy.focus();
    assert.equal(await copy.evaluate((element) => element === document.activeElement), true);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false
    );
    await page.screenshot({ path: join(evidence, 'tool-then-model-failed-' + width + '.png') });
    report.checks.push(
      width +
        'px: separate tool refusal and model failure, draft retained, keyboard diagnostic access'
    );
  }
  assert.equal(report.errors.length, 0, report.errors.join('\n'));
  report.passed = true;
} catch (error) {
  const page = browser.contexts()[0]?.pages()[0];
  if (page) {
    await page.screenshot({ path: join(evidence, 'failure.png') });
    report.visibleText = await page.locator('body').innerText();
    report.mcpReads = mcpReads;
  }
  report.failure = String(error.stack ?? error);
  process.exitCode = 1;
} finally {
  await browser.close();
  report.cleaned = true;
  report.unsupported = [...new Set(report.unsupported)];
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
