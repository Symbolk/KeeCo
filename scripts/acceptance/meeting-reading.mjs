/* global window, document, innerWidth, getComputedStyle */
// Real meeting reader with explicit synthetic content; no database or audio access.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
const client = resolve('src/client');
const require = createRequire(join(client, 'package.json'));
const { createServer } = await import(require.resolve('vite'));
const output = resolve('.local/meeting-reading');
await mkdir(output, { recursive: true });
const fixture = await mkdtemp(resolve('.local/meeting-reading-fixture-'));
const report = {
  passed: false,
  cleaned: false,
  syntheticContent: true,
  databaseAccess: false,
  checks: [],
  errors: []
};
let server, browser;
try {
  const entry = join(fixture, 'entry.tsx');
  await writeFile(
    entry,
    `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {App,ComponentsProvider,theme} from '@keeco/components/basic';
import {MeetingRecordPane} from '${resolve('packages/plugins/src/builtin/meeting/client/surfaces.tsx')}';
import {setupI18n} from '${client}/shared/i18n.ts';
import '@keeco/components/basic/reset.css';
import '${client}/app/session/session.css';
await setupI18n('zh-CN');
const sources = [
 {position:1,elapsedMs:1000,text:'这次先确定客户端试用安排。试用先覆盖离线回放，系统声音采集等权限验证完成再纳入。'},
 {position:2,elapsedMs:5000,text:'小林周五前排查配置保存失败；小周下次会前确认支持的音频格式。预算还没有审批。'},
 {position:3,elapsedMs:9000,text:'小林补齐测试记录、核对导出结果，并在下次会前整理试用反馈。'}
];
const point=(text,source=1,topic='客户端试用')=>({text,sources:[source],topic});
const digest={
 overview:[{text:'本轮先推进离线回放试用；系统声音采集仍需完成权限验证，预算尚待审批。',sources:[1,2]}],
 decisions:[point('先以离线回放作为本轮试用范围')],
 actions:[
 {...point('排查配置保存失败',2),owner:'小林',due:'周五前'},
 {...point('确认支持的音频格式',2),owner:'小周',due:'下次会前'},
 ...['补齐测试记录','核对导出结果','整理试用反馈'].map(text=>({...point(text,3),owner:'小林',due:'下次会前'}))
 ],
 questions:[point('预算尚未审批',2,'资源安排')],
 notes:[point('系统声音采集待权限验证后纳入试用')],
 requirements:[point('支持离线回放')],
 issues:[point('配置保存失败，原因待查',2)],
 risks:[],currentDiscussion:[]
};
const base={id:'fixture-meeting',sessionId:'fixture-session',version:1,status:'recording',createdAt:'2026-10-27T00:00:00Z',updatedAt:'2026-10-27T00:10:00Z',sources,digest,analysis:'idle',error:'',audioIds:[],feedback:[],processedThrough:3,revision:1,finalized:false,durationMs:600000,revisions:[]};
function Fixture(){
 const [record,setRecord]=useState(base); const [dark,setDark]=useState(false);
 window.setReadingState=(state)=>setRecord(state==='empty'?{...base,sources:[],digest:undefined}:state==='partial'?{...base,digest:{...digest,overview:[],decisions:[],actions:[],questions:[]}}:state==='failed'?{...base,analysis:'failed',error:'整理连接中断，已有内容已保留。'}:base);
 window.setReadingDark=setDark;
 return <ComponentsProvider theme={{algorithm:dark?theme.darkAlgorithm:theme.defaultAlgorithm}}><App>
 <main className="sess-root" style={{height:'100vh',maxWidth:800,margin:'auto', '--keeco-color-bg-container':dark?'#181a20':'#fff','--keeco-color-text-body':dark?'#e8e9ec':'#22252b','--keeco-color-text-secondary':dark?'#a6abb5':'#737981','--keeco-color-split':dark?'#373b44':'#e8eaed','--keeco-color-primary':dark?'#94aaff':'#3264d6'}}>
 <div style={{width:'100%',height:'100%'}}><MeetingRecordPane meeting={{record,elapsed:600000,interim:'',audioPending:0,setOpen:()=>{}}} /></div>
 </main></App></ComponentsProvider>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
`
  );
  const html = `<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#f2f3f5}</style></head><body><div id="root"></div><script type="module" src="/@fs/${entry}"></script></body></html>`;
  server = await createServer({
    configFile: resolve('src/client/vite.config.ts'),
    root: client,
    cacheDir: join(fixture, 'cache'),
    plugins: [
      {
        name: 'meeting-reading-fixture',
        configureServer(vite) {
          vite.middlewares.use('/__meeting_reading', async (_req, res) => {
            res.setHeader('Content-Type', 'text/html');
            res.end(await vite.transformIndexHtml('/__meeting_reading', html));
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
    const context = await browser.newContext({ viewport: { width, height: 1000 } });
    const page = await context.newPage();
    page.on('pageerror', (e) => report.errors.push(e.message));
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      return url.origin !== origin || url.pathname.startsWith('/api/')
        ? route.abort()
        : route.continue();
    });
    await page.goto(`${origin}/__meeting_reading`);
    await page.getByRole('heading', { name: '核心内容', exact: true }).waitFor();
    const headings = await page.getByRole('heading').allTextContents();
    assert.deepEqual(headings.slice(0, 4), ['核心内容', '已定事项', '下一步', '待确认']);
    assert.equal(await page.getByText('排查配置保存失败', { exact: true }).count(), 1);
    assert.equal(await page.getByText('整理试用反馈', { exact: true }).count(), 0);
    await page.screenshot({ path: join(output, `reading-${width}.png`) });
    await page.getByRole('button', { name: '展开全部下一步', exact: true }).focus();
    await page.keyboard.press('Enter');
    await page.getByText('整理试用反馈', { exact: true }).waitFor();
    const owner = page.getByRole('combobox', { name: '按负责人筛选待办' });
    await owner.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.getByText('排查配置保存失败', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(await page.getByText('排查配置保存失败', { exact: true }).count(), 0);
    const action = page
      .locator('li')
      .filter({ has: page.getByText('确认支持的音频格式', { exact: true }) });
    await action.locator('summary').click();
    await action.getByRole('button', { name: '定位转写 2', exact: true }).click();
    await page.getByRole('button', { name: '返回要点', exact: true }).click();
    await page.waitForFunction(() =>
      document.activeElement?.closest('li')?.textContent.includes('确认支持的音频格式')
    );
    assert.equal(await page.getByText('排查配置保存失败', { exact: true }).count(), 0);
    await page.getByRole('heading', { name: '客户端试用', exact: true }).scrollIntoViewIfNeeded();
    await page.getByText('支持离线回放', { exact: true }).waitFor();
    await page.screenshot({ path: join(output, `details-${width}.png`) });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true
    );
    assert.equal(
      await page
        .locator('.sess-meeting-pane-body')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true
    );
    await page.getByRole('tab', { name: 'AI 整理', exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    await page.getByRole('tab', { name: '原始转写', selected: true }).waitFor();
    await page.keyboard.press('Home');
    await page.getByRole('tab', { name: 'AI 整理', selected: true }).waitFor();
    await page.evaluate(() => window.setReadingDark(true));
    await page.waitForFunction(() => {
      const selector = document.querySelector('.sess-meeting-owner-filter');
      return selector && getComputedStyle(selector).color === 'rgba(255, 255, 255, 0.85)';
    });
    await page.locator('.sess-meeting-pane-body').evaluate((el) => (el.scrollTop = 0));
    await page.screenshot({ path: join(output, `dark-${width}.png`) });
    await page.evaluate(() => window.setReadingState('partial'));
    await page.getByRole('heading', { name: '客户端试用', exact: true }).waitFor();
    assert.equal(await page.getByRole('heading', { name: '已定事项', exact: true }).count(), 0);
    await page.evaluate(() => window.setReadingState('empty'));
    await page.getByText('暂无会议内容', { exact: true }).waitFor();
    assert.equal(await page.getByRole('heading').count(), 0);
    await page.evaluate(() => window.setReadingState('failed'));
    await page.getByRole('alert').filter({ hasText: '整理连接中断' }).waitFor();
    await page.getByRole('heading', { name: '核心内容', exact: true }).waitFor();
    report.checks.push(
      `${width}px: layered content, no duplicated actions, keyboard expansion/owner filter, exact evidence return, topic details, tabs, no overflow, dark theme, partial/empty/failed data`
    );
    await context.close();
  }
  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
  await rm(fixture, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
