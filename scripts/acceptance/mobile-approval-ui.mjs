/* global window, document, innerWidth */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

// Real shared card and HTTP-to-native adapter; the native owner is a protocol
// fixture. No daily database, attachments, credentials or cookies are touched.
const client = resolve('src/client');
const require = createRequire(join(client, 'package.json'));
const { createServer } = await import(require.resolve('vite'));
const output = resolve('.local/mobile-approval-debug');
await mkdir(output, { recursive: true });
const fixture = await mkdtemp(resolve('.local/mobile-approval-ui-'));
const report = { passed: false, cleaned: false, checks: [], errors: [], nativeDeviceTested: false };
let server, browser;
try {
  const entry = join(fixture, 'entry.tsx');
  await writeFile(
    entry,
    `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {setupI18n} from '${client}/shared/i18n.ts';
import InteractionDock from '${client}/app/genui/InteractionDock.tsx';
import {decideRunApproval} from '${client}/app/genui/api.ts';
import '@keeco/components/basic/reset.css';
import '${client}/app/styles.css';
import '${client}/app/session/session.css';
await setupI18n('zh-CN');
const approval={itemId:'fixture-document-call',runId:'019a0000-0000-7000-8000-000000000001',callId:'provider-document-call',requestDigest:'a'.repeat(64),action:'创建文档',target:'AgentOS汇报.pptx',category:'edit',mode:'on_demand',changes:[],more:0};
window.__calls=[]; window.__fail=true;
window.__keecoNativeBridge={request:async envelope=>{
  const {key,operation,payload}=envelope;
  let result;
  if(operation==='host.describe') result={protocol:{major:1,minor:4},platformLabel:'android',capabilities:{verified_mobile_runtime:true,local_sqlite:true,os_secure_storage:true}};
  else if(operation==='run.approval.decide') {
    window.__calls.push(payload);
    await new Promise(resolve=>setTimeout(resolve,150));
    result=window.__fail?{ok:false,status:409,code:'fixture_retry',message:'确认未送达，请重试。'}:{outcome:'decided'};
  } else throw new Error('Unexpected fixture operation: '+operation);
  return {kind:'result',protocol:{major:1,minor:4},key,result};
}};
function App(){
  const [pending,setPending]=useState(true);
  return <main className="sess-root" style={{maxWidth:700,margin:'24px auto',padding:16,display:'block'}}>
    <InteractionDock questions={[]} approvals={pending?[approval]:[]} onAnswer={()=>{}}
      onDecideApproval={async(request,decision,offerDigest)=>{
        await decideRunApproval(request.runId,request.callId,{requestDigest:request.requestDigest,decision,offerDigest});
        setPending(false);
      }}/>
    <textarea aria-label="消息草稿" defaultValue="继续生成演示文稿"/>
    {!pending&&<p role="status">本次确认已提交</p>}
  </main>;
}
createRoot(document.getElementById('root')).render(<App/>);
`
  );
  const html = `<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:system-ui}*{box-sizing:border-box}textarea{width:100%;margin-top:16px}</style></head><body><div id="root"></div><script type="module" src="/@fs/${entry}"></script></body></html>`;
  server = await createServer({
    configFile: resolve('src/client/vite.config.ts'),
    root: client,
    cacheDir: join(fixture, 'cache'),
    plugins: [
      {
        name: 'mobile-approval-fixture',
        configureServer(vite) {
          vite.middlewares.use('/__approval', async (_req, res) => {
            res.setHeader('Content-Type', 'text/html');
            res.end(await vite.transformIndexHtml('/__approval', html));
          });
        }
      }
    ],
    server: {
      host: '127.0.0.1',
      port: 25839,
      strictPort: true,
      watch: null,
      fs: { allow: [resolve('.')] }
    }
  });
  await server.listen();
  const origin = server.resolvedUrls.local[0].replace(/\/$/, '');
  browser = await chromium.launch();
  for (const width of [1280, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => report.errors.push(error.message));
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      return url.origin !== origin || url.pathname.startsWith('/api/')
        ? route.abort()
        : route.continue();
    });
    await page.goto(`${origin}/__approval`);
    const allow = page.getByRole('button', { name: '仅本次允许', exact: true });
    await allow.waitFor();
    for (const button of [allow, page.getByRole('button', { name: '拒绝', exact: true })]) {
      const box = await button.boundingBox();
      assert.ok(
        box && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 844
      );
    }
    await page.screenshot({ path: join(output, `approval-${width}-pending.png`) });
    await allow.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('alert').waitFor();
    assert.equal(await page.getByRole('alert').textContent(), '确认未送达，请重试。');
    assert.equal(
      await page.getByRole('textbox', { name: '消息草稿' }).inputValue(),
      '继续生成演示文稿'
    );
    await page.screenshot({ path: join(output, `approval-${width}-retry.png`) });
    await page.evaluate(() => {
      window.__fail = false;
    });
    await allow.click();
    await page.getByRole('status').waitFor();
    const calls = await page.evaluate(() => window.__calls);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], calls[1]);
    assert.equal(calls[1].decision, 'approved');
    assert.equal(Object.hasOwn(calls[1], 'offerDigest'), false);
    assert.equal(
      await page.getByRole('textbox', { name: '消息草稿' }).inputValue(),
      '继续生成演示文稿'
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true
    );
    await page.screenshot({ path: join(output, `approval-${width}-submitted.png`) });
    await page.reload();
    const reject = page.getByRole('button', { name: '拒绝', exact: true });
    await reject.waitFor();
    await page.evaluate(() => {
      window.__fail = false;
    });
    await reject.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('status').waitFor();
    assert.equal(await page.evaluate(() => window.__calls[0].decision), 'rejected');
    report.checks.push(
      `${width}px: allow, reject, keyboard, failed submission retry, draft preserved`
    );
    await context.close();
  }
  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (error) {
  report.errors.push(String(error));
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
  await rm(fixture, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(output, 'ui-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
