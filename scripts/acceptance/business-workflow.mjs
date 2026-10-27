// Production workspace component + real isolated browser/compiler/store. No daily data or real model.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { newEntityId } from '@keeco/ids';
import { createLocalAuthoringBrowser } from '../../apps/api/dist/local-authoring-browser.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-business-workspace-'));
const output = resolve('.local/business-workflow');
await mkdir(output, { recursive: true });
const report = {
  passed: false,
  cleaned: false,
  realModel: false,
  fullSessionUI: false,
  checks: [],
  errors: []
};
let lane, vite, browser, page;
let healthy = false;
try {
  const actor = { tenantId: newEntityId(), userId: newEntityId(), sessionId: newEntityId() };
  const accountId = newEntityId();
  const port = createLocalAuthoringBrowser({
    authorize: async () => {},
    accountId: async () => accountId
  });
  const signal = AbortSignal.timeout(180000);
  lane = await port.open({
    actor,
    signal,
    policy: {
      tools: [
        'browser.open',
        'browser.observe',
        'browser.act',
        'business_web_workflow',
        'business_web_execute'
      ],
      maxToolCalls: 60,
      browserFixture: {
        html: '<!doctype html><input aria-label="客户"><button onclick="document.querySelector(\'[role=status]\').textContent=document.querySelector(\'input\').value">查询</button><output role="status" aria-label="查询结果">未查询</output>'
      }
    }
  });
  let sequence = 0;
  const call = (request) =>
    lane.invoke(
      request.operation === 'advance' ? 'business_web_execute' : 'business_web_workflow',
      request,
      `acceptance-${++sequence}`,
      signal
    );
  await lane.invoke('browser.open', {}, 'open', signal);
  const created = await call({
    operation: 'create',
    name: '客户订单查询',
    goal: '查询指定客户并核对结果',
    entryUrl: 'https://business.example/'
  });
  const id = created.workflow.id;
  const analysis = await call({ operation: 'inspect', id, paths: ['fixture.html'] });
  const target = { role: 'textbox', name: '客户' },
    result = { role: 'status', name: '查询结果' };
  const contract = {
    schema: 'keeco.business-web/v1',
    name: '客户订单查询',
    goal: '查询指定客户并核对结果',
    entryUrl: 'https://business.example/',
    parameters: [{ name: 'customer', description: '客户名称' }],
    steps: [
      {
        key: 'fill',
        title: '填写客户',
        kind: 'fill',
        target,
        value: { source: 'parameter', name: 'customer' },
        after: [{ target, value: { source: 'parameter', name: 'customer' } }]
      },
      {
        key: 'query',
        title: '查询客户订单',
        kind: 'click',
        target: { role: 'button', name: '查询' },
        after: [{ target: result }]
      }
    ]
  };
  let compiled = await call({
    operation: 'compile',
    id,
    expectedVersion: analysis.workflow.version,
    contract,
    evidenceIds: [analysis.workflow.analyses[0].id],
    criteria: [
      {
        title: '结果与客户一致',
        assertion: { target: result, value: { source: 'parameter', name: 'customer' } }
      }
    ]
  });
  for (const customer of ['甲公司', '乙公司']) {
    const start = await call({ operation: 'start', id, revision: 1, inputs: { customer } });
    for (let stepIndex = 0; stepIndex < 2; stepIndex++)
      await call({ operation: 'advance', id, executionId: start.executionId, stepIndex });
    compiled = await call({ operation: 'verify', id, executionId: start.executionId });
    assert.equal(compiled.workflow.executions.at(-1).status, 'passed');
  }
  report.checks.push(
    'real isolated browser: inspect HTML, compile immutable plan, execute two parameters and verify results'
  );
  await call({
    operation: 'compile',
    id,
    expectedVersion: compiled.workflow.version,
    contract: { ...contract, goal: '增加验证范围后的候选' },
    evidenceIds: [analysis.workflow.analyses[0].id],
    criteria: [
      {
        title: '结果与客户一致',
        assertion: { target: result, value: { source: 'parameter', name: 'customer' } }
      }
    ]
  });
  vite = await createServer({
    root: resolve('src/client'),
    configFile: resolve('src/client/vite.config.ts'),
    cacheDir: join(root, 'vite'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null, proxy: {} },
    plugins: [
      {
        name: 'business-workspace-acceptance',
        resolveId(id) {
          if (id === '/__workflow.tsx') return '\0workflow-acceptance';
        },
        load(moduleId) {
          if (moduleId !== '\0workflow-acceptance') return;
          return `import React from 'react';import{createRoot}from'react-dom/client';import Panel from '/app/session/BusinessWorkflowPanel.tsx';import{setupI18n}from'/shared/i18n.ts';setupI18n('zh-CN');createRoot(document.getElementById('root')).render(React.createElement(Panel,{id:${JSON.stringify(id)},onTitle:()=>{},onAsk:text=>{document.getElementById('composer').value=text;document.getElementById('composer').focus()}}));`;
        },
        configureServer(server) {
          server.middlewares.use(async (request, response, next) => {
            if (request.url?.startsWith('/api/')) {
              response.setHeader('content-type', 'application/json');
              if (!healthy) {
                response.statusCode = 409;
                response.end(JSON.stringify({ error: { message: '读取暂时失败' } }));
                return;
              }
              try {
                const url = new URL(request.url, 'http://localhost');
                const value = url.pathname.endsWith('/export')
                  ? await call({
                      operation: 'export',
                      id,
                      revision: Number(url.searchParams.get('revision'))
                    })
                  : await call({ operation: 'read', id });
                response.end(JSON.stringify(value));
              } catch {
                response.statusCode = 409;
                response.end(JSON.stringify({ error: { message: '当前版本尚未验证' } }));
              }
              return;
            }
            if (request.url !== '/__workflow') return next();
            response.setHeader('content-type', 'text/html');
            response.end(
              await server.transformIndexHtml(
                '/__workflow',
                '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>能力草稿隔离验收</title><style>body{margin:0;font:14px system-ui}#root{height:75vh}textarea{box-sizing:border-box;width:100%;height:20vh}</style><div id="root"></div><textarea id="composer" aria-label="会话修改输入"></textarea><script type="module" src="/__workflow.tsx"></script></html>'
              )
            );
          });
        }
      }
    ]
  });
  await vite.listen();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: 'zh-CN',
    acceptDownloads: true
  });
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => report.errors.push(error.message));
  await page.goto(`http://127.0.0.1:${vite.httpServer.address().port}/__workflow`);
  await page.getByRole('alert').waitFor();
  healthy = true;
  await page.getByRole('button', { name: '重试' }).focus();
  await page.keyboard.press('Enter');
  await page.getByText('增加验证范围后的候选', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: '导出技能', exact: true }).count(), 0);
  await page.getByRole('combobox', { name: '版本', exact: true }).selectOption('1');
  await page.getByText('查询指定客户并核对结果', { exact: true }).waitFor();
  await page.getByText('甲公司', { exact: true }).waitFor();
  await page.getByText('乙公司', { exact: true }).waitFor();
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出技能', exact: true }).click();
  const download = await downloadEvent;
  assert.equal(download.suggestedFilename(), 'SKILL.md');
  await download.saveAs(join(output, 'SKILL.md'));
  await page.getByRole('button', { name: '在会话中修改', exact: true }).focus();
  await page.keyboard.press('Enter');
  assert.match(await page.getByRole('textbox', { name: '会话修改输入' }).inputValue(), /版本 1/);
  await page.screenshot({ path: join(output, 'desktop.png') });
  report.checks.push(
    'keyboard retry, revision-specific results/export, exact draft context returned to composer'
  );
  await page.setViewportSize({ width: 390, height: 844 });
  const bounds = await page.getByRole('region', { name: '能力草稿' }).boundingBox();
  assert.ok(bounds && bounds.width <= 390);
  await page.screenshot({ path: join(output, 'mobile.png') });
  await page.reload();
  await page.getByRole('combobox', { name: '版本', exact: true }).selectOption('1');
  await page.getByText('乙公司', { exact: true }).waitFor();
  report.checks.push('390px layout and reload restore actual durable results');
  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (error) {
  report.failure = String(error);
  if (page) await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {});
} finally {
  await browser?.close();
  await vite?.close();
  await lane?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
}
console.log(JSON.stringify(report));
if (!report.passed) process.exitCode = 1;
