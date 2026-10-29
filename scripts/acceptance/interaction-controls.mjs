/* global window, document, innerWidth, getComputedStyle */
// Real shared UI, synthetic request payloads, no API/database writes.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
const client = resolve('src/client');
const require = createRequire(join(client, 'package.json'));
const { createServer } = await import(require.resolve('vite'));
const output = resolve('.local/interaction-controls');
await mkdir(output, { recursive: true });
const fixture = await mkdtemp(resolve('.local/interaction-controls-fixture-'));
const report = {
  passed: false,
  cleaned: false,
  databaseAccess: false,
  syntheticContent: true,
  checks: [],
  errors: []
};
let server, browser;
try {
  const entry = join(fixture, 'entry.tsx');
  await writeFile(
    entry,
    `
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ComponentsProvider,App,theme,Disclosure} from '@keeco/components/basic';
import InteractionDock from '${client}/app/genui/InteractionDock.tsx';
import {AgentInputRequestCard} from '${client}/app/pages/AgentInputRequestCard.tsx';
import {PluginConfigEditor} from '@keeco/components/advanced/PluginConfigEditor';
import {setupI18n} from '${client}/shared/i18n.ts';
import '@keeco/components/basic/reset.css';
import '${client}/app/session/session.css';
await setupI18n('zh-CN');
const before='用中文汇报。';
const after='用中文汇报。\\n跨智能体协作约定：先运行检查，再汇报结果。';
const approval={itemId:'fixture-approval',runId:'fixture-run',callId:'fixture-call',requestDigest:'fixture-digest',action:'Codex · 更新记忆',target:'个人记忆',category:'edit',reason:'仅保存本次改动，后续获准的智能体可读取。记忆发生变化时，本次写入将被拒绝。',changes:[],more:0,fileChange:{before,after}};
const question={itemId:'fixture-question',sessionId:'fixture-session',kind:'question',revision:1,parentItemId:null,throughCursor:'fixture',audience:'members',payload:{question:'希望先验证哪一项？',options:['记忆读取与授权','协作任务交接'],responseMode:'respond'}};
const request={type:'input_request',status:'pending',interactionId:'fixture-input',stepId:'fixture-step',agentName:'KeeCo',prompt:'选择需要验证的能力',options:['读取记忆','更新记忆','撤销授权'],selectionMode:'multiple',expectedVersion:1,deadline:'2099-01-01T00:00:00Z'};
function Fixture(){
 const [mode,setMode]=useState('approval'),[dark,setDark]=useState(false),[long,setLong]=useState(false),[value,setValue]=useState(''),[pending,setPending]=useState(false);
 window.setControls=(state)=>{setMode(state.mode??'approval');setDark(state.dark??false);setLong(state.long??false);setPending(state.pending??false)};
 const fail=async()=>{throw new Error('提交失败，请重试。')};
 return <ComponentsProvider theme={{algorithm:dark?theme.darkAlgorithm:theme.defaultAlgorithm}}><App><main className="sess-root" style={{height:'100dvh',padding:16,boxSizing:'border-box',background:dark?'#15171c':'#f6f7f9','--tlaic-color-bg-container':dark?'#1e2026':'#fff','--tlaic-color-text-body':dark?'#e8e9ec':'#22252b','--tlaic-color-text-secondary':dark?'#a6abb5':'#656b75','--tlaic-color-split':dark?'#373b44':'#e4e6ea','--tlaic-color-primary':dark?'#94aaff':'#3264d6','--app-text':dark?'#e8e9ec':'#22252b','--app-text-secondary':dark?'#a6abb5':'#656b75'}}><div style={{width:'100%',maxWidth:760,alignSelf:'flex-start',margin:'40px auto',padding:16,background:dark?'#1e2026':'#fff',borderRadius:16}}>
 {mode==='approval'||mode==='question'?<InteractionDock key={mode} allowPersistentPermission={false} approvals={mode==='approval'?[{...approval,fileChange:{before,after:long?after+'\\n'+('长内容核对 <script>请保持纯文本</script>\\n'.repeat(100)):after}}]:[]} questions={mode==='question'?[question]:[]} onAnswer={fail} onDecideApproval={fail}/>:null}
 {mode==='form'?<><AgentInputRequestCard request={request} value={value} pending={pending} onChange={setValue} onSubmit={()=>{}} onSubmitAnswer={answer=>{window.submitted=answer}}/><PluginConfigEditor name="验证设置" schema={{type:'object',properties:{title:{type:'string',title:'任务名称'},enabled:{type:'boolean',title:'记录执行结果',description:'开启后保存本次任务的执行结果。'},level:{type:'string',title:'报告范围',enum:['摘要','完整记录']}}}} initialValue={{title:'协作验证',enabled:false,level:'摘要'}} onChange={v=>window.config=v} onValidityChange={()=>{}}/><Disclosure><Disclosure.Summary>历史记录</Disclosure.Summary><p>上次验证已完成。</p></Disclosure></>:null}
 </div></main></App></ComponentsProvider>
}
createRoot(document.getElementById('root')).render(<Fixture/>);
`
  );
  const html = `<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}</style></head><body><div id="root"></div><script type="module" src="/@fs/${entry}"></script></body></html>`;
  server = await createServer({
    configFile: resolve('src/client/vite.config.ts'),
    root: client,
    cacheDir: join(fixture, 'cache'),
    plugins: [
      {
        name: 'controls-fixture',
        configureServer(vite) {
          vite.middlewares.use('/__controls', async (_req, res) => {
            res.setHeader('Content-Type', 'text/html');
            res.end(await vite.transformIndexHtml('/__controls', html));
          });
        }
      }
    ],
    server: {
      host: '127.0.0.1',
      port: 0,
      strictPort: false,
      watch: null,
      fs: { allow: [resolve('.')] }
    }
  });
  await server.listen();
  const origin = server.resolvedUrls.local[0].replace(/\/$/, '');
  browser = await chromium.launch();
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 } }),
      page = await context.newPage();
    page.on('pageerror', (e) => report.errors.push(e.message));
    await context.route('**/*', (route) => {
      const u = new URL(route.request().url());
      return u.origin !== origin || u.pathname.startsWith('/api/')
        ? route.abort()
        : route.continue();
    });
    await page.goto(`${origin}/__controls`);
    await page.getByRole('button', { name: '仅本次允许' }).waitFor();
    assert.equal(await page.locator('.sess-dock details').count(), 0);
    assert.equal(
      await page.locator('.keeco-review-text').nth(1).textContent(),
      '用中文汇报。\n跨智能体协作约定：先运行检查，再汇报结果。'
    );
    await page.screenshot({ animations: 'disabled', path: join(output, `approval-${width}.png`) });
    await page
      .locator('.sess-dock')
      .screenshot({ animations: 'disabled', path: join(output, `approval-card-${width}.png`) });
    await page.getByRole('button', { name: '仅本次允许' }).click();
    await page.getByRole('alert').filter({ hasText: '提交失败' }).waitFor();
    assert.equal(await page.getByRole('button', { name: '仅本次允许' }).isEnabled(), true);
    await page.evaluate(() => window.setControls({ long: true, dark: true }));
    const preview = page.getByRole('button', { name: '修改后，查看全文' });
    const full = page.locator('.keeco-review-full:visible');
    await preview.hover();
    await full.waitFor();
    assert.match(await full.textContent(), /长内容核对 <script>/);
    assert.equal(await full.locator('script').count(), 0);
    await full.hover();
    assert.equal(await full.isVisible(), true);
    await page.screenshot({
      animations: 'disabled',
      path: join(output, `review-dark-${width}.png`)
    });
    await page.mouse.move(0, 0);
    await full.waitFor({ state: 'hidden' });
    await preview.focus();
    await full.waitFor();
    await page.keyboard.press('Escape');
    await full.waitFor({ state: 'hidden' });
    assert.equal(await preview.evaluate((el) => el === document.activeElement), true);
    await preview.click();
    await full.waitFor();
    await page.getByRole('button', { name: '拒绝', exact: true }).focus();
    await page.keyboard.press('Escape');
    // Clicking outside dismisses a tap-opened preview without submitting anything.
    await page.locator('.sess-dock-head').click();
    await full.waitFor({ state: 'hidden' });
    const rows = await page
      .locator('.keeco-review-preview')
      .evaluateAll((elements) =>
        elements.map((el) => ({
          x: el.getBoundingClientRect().x,
          y: el.getBoundingClientRect().y,
          height: el.getBoundingClientRect().height
        }))
      );
    assert.equal(rows[0].x, rows[1].x);
    assert.ok(rows[1].y >= rows[0].y + rows[0].height);
    assert.ok(rows.every((row) => row.height <= 56));
    await page.evaluate(() => window.setControls({ mode: 'question' }));
    const first = page.getByRole('radio', { name: '记忆读取与授权' });
    await first.focus();
    await page.keyboard.press('Space');
    assert.equal(await first.isChecked(), true);
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.getByRole('radio', { name: '协作任务交接' }).isChecked(), true);
    await page.getByRole('textbox', { name: '其他回答' }).fill('先验证授权失败后的恢复');
    await page.getByRole('button', { name: '回答', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: '提交失败' }).waitFor();
    assert.equal(
      await page.getByRole('textbox', { name: '其他回答' }).inputValue(),
      '先验证授权失败后的恢复'
    );
    await page.screenshot({ animations: 'disabled', path: join(output, `question-${width}.png`) });
    await page.evaluate(() => window.setControls({ mode: 'form' }));
    await page.getByRole('checkbox', { name: '读取记忆' }).check();
    await page.getByRole('checkbox', { name: '撤销授权' }).check();
    await page.getByRole('textbox', { name: '补充说明', exact: true }).fill('保留失败记录');
    await page.getByRole('button', { name: '确认继续' }).click();
    assert.match(await page.evaluate(() => window.submitted), /读取记忆、撤销授权：保留失败记录/);
    const toggle = page.getByRole('switch', { name: '记录执行结果' });
    await toggle.focus();
    await page.keyboard.press('Space');
    assert.equal(await toggle.isChecked(), true);
    assert.equal(await page.evaluate(() => window.config.enabled), true);
    await page.getByRole('textbox', { name: '任务名称' }).fill('键盘验证');
    const combo = page.getByRole('combobox', { name: '报告范围' });
    await combo.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => window.config.title), '键盘验证');
    assert.equal(await page.evaluate(() => window.config.level), '完整记录');
    await page.keyboard.press('Escape');
    await page.getByRole('textbox', { name: '任务名称' }).click();
    const summary = page.locator('summary').filter({ hasText: '历史记录' });
    await summary.focus();
    await page.keyboard.press('Enter');
    await page.getByText('上次验证已完成。', { exact: true }).waitFor();
    assert.equal(await summary.evaluate((e) => e.getBoundingClientRect().height >= 44), true);
    assert.equal(await summary.evaluate((e) => getComputedStyle(e).listStyleType === 'none'), true);
    await page.keyboard.press('Space');
    assert.equal(await summary.evaluate((e) => e.parentElement.open), false);
    await page.screenshot({ animations: 'disabled', path: join(output, `form-${width}.png`) });
    await page.evaluate(() => window.setControls({ mode: 'form', dark: true, pending: true }));
    assert.equal(await page.getByRole('checkbox', { name: '读取记忆' }).isDisabled(), true);
    await page.screenshot({ animations: 'disabled', path: join(output, `form-dark-${width}.png`) });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true
    );
    report.checks.push({
      width,
      approval: 'visible exact content and recoverable error',
      reading: 'stacked compact text, hover/focus/click full content, Escape dismissal',
      forms: 'single/multi choice, text, switch, select, disabled, keyboard disclosure',
      overflow: false
    });
    await context.close();
  }
  assert.deepEqual(report.errors, []);
  report.passed = true;
} finally {
  await browser?.close();
  await server?.close();
  await rm(fixture, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
}
console.log(JSON.stringify(report, null, 2));
