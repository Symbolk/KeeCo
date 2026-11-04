/* global window, document, innerWidth, innerHeight, getComputedStyle */
// Real shared UI, synthetic request payloads, no API/database writes.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
const client = resolve('src/client');
const require = createRequire(join(client, 'package.json'));
const { createServer } = await import(require.resolve('vite'));
const output = resolve(process.argv[2] ?? '.local/interaction-controls');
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
import {AskQuestionResult} from '${client}/app/genui/AskQuestion.tsx';
import ProcessDisclosure from '${client}/app/session/ProcessDisclosure.tsx';
import {ApprovalResult} from '${client}/app/genui/ApprovalResult.tsx';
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
const legacyQuestion={...question,payload:{question:'关于 AgentOS 这个 PPT，想确认几个方向，以便内容更贴合你的需求：1. **AgentOS 的定义**：你指的是 AI Agent 操作系统/平台的通用概念，还是某个具体产品（如某公司的 AgentOS）？2. **受众与场合**：是技术分享、产品介绍、学术报告，还是其他场景？3. **是否需要侧重特定模块**，比如架构设计、核心能力、应用场景、技术选型、未来发展等？如果没有特别要求，我将按“AI Agent OS 概念与技术全景”这一通用方向制作约 10 页 PPT，涵盖概念、架构、核心能力、应用场景等。',options:['按通用方向制作即可','我有具体产品/方向要求，稍后补充','侧重技术架构设计','侧重产品介绍与场景']}};
const answeredQuestions=[
 ['模板库在应用里的入口放哪？','放在商店可以，但是，插件是否可以作用于插件作用域？模板应该是和office插件统一的，安装了插件之后可用'],
 ['第一期模板支持哪些格式？','PPT、Word 和 Excel 一起做'],
 ['企业模板的发布和授权放在第几期？','模板应该属于资源'],
 ['下一步怎么推进？','先写设计文档并登记索引，确认后再实施（推荐）']
].map(([text,answer],index)=>({kind:'item',item:{...question,itemId:'sample-question-'+index,payload:{question:text,answer,status:'answered'}}}));
const request={type:'input_request',status:'pending',interactionId:'fixture-input',stepId:'fixture-step',agentName:'KeeCo',prompt:'选择需要验证的能力',options:['读取记忆','更新记忆','撤销授权'],selectionMode:'multiple',expectedVersion:1,deadline:'2099-01-01T00:00:00Z'};
function Fixture(){
 const [mode,setMode]=useState('approval'),[dark,setDark]=useState(false),[long,setLong]=useState(false),[inline,setInline]=useState(false),[value,setValue]=useState(''),[pending,setPending]=useState(false);
 window.setControls=(state)=>{setMode(state.mode??'approval');setDark(state.dark??false);setLong(state.long??false);setInline(state.inline??false);setPending(state.pending??false)};
 const fail=async()=>{throw new Error('提交失败，请重试。')};
 return <ComponentsProvider theme={{algorithm:dark?theme.darkAlgorithm:theme.defaultAlgorithm}}><App><main className="sess-root" style={{height:'100dvh',padding:16,boxSizing:'border-box',background:dark?'#15171c':'#f6f7f9','--tlaic-color-bg-container':dark?'#1e2026':'#fff','--tlaic-color-text-body':dark?'#e8e9ec':'#22252b','--tlaic-color-text-secondary':dark?'#a6abb5':'#656b75','--tlaic-color-split':dark?'#373b44':'#e4e6ea','--tlaic-color-primary':dark?'#94aaff':'#3264d6','--app-text':dark?'#e8e9ec':'#22252b','--app-text-secondary':dark?'#a6abb5':'#656b75'}}><div style={{width:'100%',maxWidth:760,alignSelf:'flex-start',margin:'40px auto',padding:16,background:dark?'#1e2026':'#fff',borderRadius:16}}>
 {mode==='approval'||mode==='question'?<InteractionDock key={mode} presentation={inline?"inline":"attached"} allowPersistentPermission={false} approvals={mode==='approval'?[{...approval,fileChange:{before,after:long?after+'\\n'+('长内容核对 <script>请保持纯文本</script>\\n'.repeat(100)):after}}]:[]} questions={mode==='question'?[long?legacyQuestion:question]:[]} onAnswer={fail} onDecideApproval={fail}/>:null}
 {mode==='results'?<><AskQuestionResult question="这份 AgentOS 演示文稿需要面向技术团队还是产品团队？" answer="技术团队，侧重架构设计。" answered/>{['approved','rejected','cancelled'].map(status=><ApprovalResult key={status} items={[]} item={{itemId:status,sessionId:'fixture-session',kind:'call',payload:{tool:'office.create',runId:'fixture-run',callId:status,status:'succeeded',approval:{status,requestDigest:'fixture-digest',decidedBy:'fixture-human'},receipt:{parameters:{title:'AgentOS 概念与技术全景',format:'pptx'}}}}}/>)}</>:null}
 {mode==='question-results'?<ProcessDisclosure inline={answeredQuestions} items={[]} renderEntry={entry=><AskQuestionResult key={entry.item.itemId} {...entry.item.payload} answered/>}/>:null}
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
    for (const dark of [false, true]) {
      await page.evaluate((dark) => window.setControls({ inline: true, dark }), dark);
      await page.getByRole('button', { name: '仅本次允许' }).focus();
      assert.equal(
        await page.locator('.sess-dock').evaluate((element) => getComputedStyle(element).overflow),
        'visible'
      );
      assert.equal(
        await page
          .locator('.sess-dock')
          .evaluate((element) => getComputedStyle(element).backgroundColor),
        'rgba(0, 0, 0, 0)'
      );
      await page.screenshot({
        animations: 'disabled',
        path: join(output, `approval-inline-${dark ? 'dark' : 'light'}-${width}.png`)
      });
    }
    await page.evaluate(() => window.setControls({}));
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
    const rows = await page.locator('.keeco-review-preview').evaluateAll((elements) =>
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
    await page.screenshot({
      animations: 'disabled',
      path: join(output, `question-compact-${width}.png`)
    });
    const first = page.getByRole('radio', { name: '记忆读取与授权' });
    await first.focus();
    await page.keyboard.press('Space');
    assert.equal(await first.isChecked(), true);
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.getByRole('radio', { name: '协作任务交接' }).isChecked(), true);
    await page.getByRole('textbox', { name: '其他' }).fill('先验证授权失败后的恢复');
    await page.getByRole('button', { name: '回答', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: '提交失败' }).waitFor();
    assert.equal(
      await page.getByRole('textbox', { name: '其他' }).inputValue(),
      '先验证授权失败后的恢复'
    );
    await page.screenshot({ animations: 'disabled', path: join(output, `question-${width}.png`) });
    await page.evaluate(() => window.setControls({ mode: 'question', long: true, dark: true }));
    await page.waitForTimeout(300);
    const answerButton = page.getByRole('button', { name: '回答', exact: true });
    const answerVisible = () =>
      answerButton.evaluate((button) => {
        const rect = button.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return rect.top >= 0 && rect.bottom <= innerHeight && !!hit && button.contains(hit);
      });
    assert.equal(await answerVisible(), true);
    assert.equal(
      await page.getByRole('textbox', { name: '其他' }).evaluate((input) => {
        const rect = input.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return rect.top >= 0 && rect.bottom <= innerHeight && !!hit && input.contains(hit);
      }),
      true
    );
    assert.equal(
      await page
        .locator('.sess-question-text')
        .innerText()
        .then((text) => text.includes('**')),
      false
    );
    await page.locator('.sess-dock-question-body').evaluate((body) => {
      body.scrollTop = 0;
    });
    assert.equal(await answerVisible(), true);
    await page.screenshot({
      animations: 'disabled',
      path: join(output, `question-legacy-${width}.png`)
    });
    await page.locator('.sess-dock-question-body').evaluate((body) => {
      body.scrollTop = body.scrollHeight;
    });
    assert.equal(await answerVisible(), true);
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
    for (const dark of [false, true]) {
      await page.evaluate((dark) => window.setControls({ mode: 'results', dark }), dark);
      await page.locator('.sess-interaction-result').first().waitFor();
      assert.equal(await page.locator('.sess-interaction-result').count(), 4);
      assert.equal(await page.locator('.sess-question-receipt .sess-interaction-kind').count(), 0);
      const layouts = await page.locator('.sess-approval-receipt').evaluateAll((elements) =>
        elements.map((element) => {
          const title = element
            .querySelector('.sess-interaction-result-title')
            .getBoundingClientRect();
          const label = element.querySelector('.sess-interaction-kind').getBoundingClientRect();
          return (
            title.right <= label.left &&
            Math.abs(title.top - label.top) < 2 &&
            label.right <= element.getBoundingClientRect().right
          );
        })
      );
      assert(layouts.every(Boolean));
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({
        animations: 'disabled',
        path: join(output, `results-${dark ? 'dark' : 'light'}-${width}.png`)
      });
      await page.evaluate((dark) => window.setControls({ mode: 'question-results', dark }), dark);
      const group = page.locator('.sess-question-results');
      await group.waitFor();
      assert.equal(await group.count(), 1);
      assert.equal(await group.locator('.sess-question-receipt').count(), 4);
      assert.equal(await group.locator('.sess-interaction-kind').count(), 0);
      const rows = await group.evaluate((element) =>
        [...element.children].map((row, index) => {
          const title = row.querySelector('.sess-question-receipt-title');
          const answer = row.querySelector('.sess-question-receipt-answer');
          const style = getComputedStyle(row);
          return {
            below: answer.getBoundingClientRect().top >= title.getBoundingClientRect().bottom,
            separator:
              index === 0 ? style.borderTopWidth === '0px' : style.borderTopWidth === '1px',
            overflow: row.scrollWidth > row.clientWidth,
            questionSize: parseFloat(getComputedStyle(title).fontSize),
            answerSize: parseFloat(getComputedStyle(answer).fontSize)
          };
        })
      );
      assert(
        rows.every(
          (row) => row.below && row.separator && !row.overflow && row.questionSize < row.answerSize
        )
      );
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await group.screenshot({
        animations: 'disabled',
        path: join(output, `question-summary-${dark ? 'dark' : 'light'}-${width}.png`)
      });
    }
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
