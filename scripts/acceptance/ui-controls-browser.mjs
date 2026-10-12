// Isolated, client-only control review. Business API requests are rejected.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import http from 'node:http';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
const suffix = randomBytes(8).toString('hex');
const schema = `ui_controls_${suffix}`;
const directory = mkdtempSync(resolve(tmpdir(), 'keeco-ui-controls-'));
const stem = `.ui-controls-${suffix}`;
const html = resolve('src/client', `${stem}.html`);
const entry = resolve('src/client', `${stem}.tsx`);
let pool, server, closing;
async function close() {
  if (closing) return closing;
  closing = (async () => {
    server?.closeAllConnections();
    if (server?.listening) await new Promise((done) => server.close(done));
    try {
      if (pool) await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await pool?.end();
      rmSync(directory, { recursive: true, force: true });
      rmSync(html, { force: true });
      rmSync(entry, { force: true });
    }
    console.log(JSON.stringify({ cleaned: true, schema }));
  })();
  return closing;
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => void close().then(() => process.exit(0)));
try {
  const config = await loadConfig(resolve('.local/test-database.yaml'));
  if (!config.database) throw new Error('Dedicated test database required');
  pool = createPool({ ...config.database, schema }, () => {});
  await pool.query(`CREATE SCHEMA "${schema}"`);
  writeFileSync(
    html,
    `<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/${stem}.tsx"></script></html>`
  );
  writeFileSync(
    entry,
    `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App, Button, ComponentsProvider as ConfigProvider, Input, InputNumber, Select, Space, SaveButton, theme } from '@keeco/components/basic';
import { AgentInputComposer, DesktopDock, ApplicationWindow, ApplicationTitlebar, WindowControls } from '@keeco/components/advanced';
import '@keeco/components/mobile';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { ConfirmActionButton } from '@keeco/components/basic/ConfirmActionButton';
import { CatalogViewControls } from '@keeco/components/basic/CatalogViewControls';
import './admin/styles.css';
import './app/styles.css';
function Review() {
 const [dark,setDark]=useState(false), [query,setQuery]=useState(''), [count,setCount]=useState(0), [sort,setSort]=useState('default');
 return <ConfigProvider theme={{ algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm, token:{ colorPrimary:'#7c3aed',controlHeight:38,borderRadius:8 } }} button={{color:'default',variant:'text'}}>
 <App><main className={'self-theme '+(dark?'theme-dark':'')} style={{padding:20,minHeight:'100vh',color:dark?'#eee':'#222',background:dark?'#111827':'#fff'}}>
 <h1>KeeCo 共享组件 · basic / advanced</h1><Button onClick={()=>setDark(!dark)}>切换主题</Button>
 <div style={{display:'grid',gap:16,maxWidth:650}}>
 <Input aria-label="普通输入" placeholder="输入内容"/><Input.Password aria-label="密码" placeholder="密码"/>
 <Input.TextArea aria-label="文本域" placeholder="多行输入" rows={3}/>
 <Input disabled value="禁用输入"/><Input status="error" placeholder="校验错误"/><Input status="warning" placeholder="校验警告"/>
 <InputNumber aria-label="数字" defaultValue={3}/>
 <Select aria-label="可搜索下拉框" showSearch options={[{value:'one',label:'选项一'},{value:'two',label:'选项二'}]} defaultValue="one"/>
 <Select disabled aria-label="禁用下拉框" options={[{value:'one',label:'选项一'}]} value="one"/>
 <CatalogViewControls label="目录" sort={sort} sortOptions={[{value:'default',label:'默认排序'},{value:'name',label:'按名称排序'}]} onSortChange={setSort} layout="list" onLayoutChange={()=>{}}/>
 <UnifiedSearchInput aria-label="即时搜索" value={query} onChange={setQuery}/>
 <UnifiedSearchInput aria-label="提交搜索" value={query} onChange={setQuery} onSearch={()=>setCount(count+1)}/>
 <UnifiedSearchInput aria-label="禁用搜索" disabled value="禁用内容" onSearch={()=>setCount(count+1)}/>
 <Space wrap><Button type="text" autoInsertSpace={false}>复制</Button><SaveButton/>
 <ConfirmActionButton onConfirm={()=>setCount(count+1)}>删除条目</ConfirmActionButton>
 <ConfirmActionButton confirmTitle="退出当前账号？" onConfirm={()=>setCount(count+1)}>退出登录</ConfirmActionButton></Space>
 <output aria-label="已确认操作次数">{count}</output>
 </div><h2>高级组件</h2>
 <AgentInputComposer value={query} onValueChange={setQuery} onSubmit={()=>setCount(n=>n+1)} features={{voice:false,model:false,permission:false,agents:false,files:false,runtimeModes:false,extensions:false}} placeholder="共享 Agent 输入组件"/>
 <div className="desktop-workspace workspace-web" style={{position:'relative',height:350,minHeight:350,marginTop:20,overflow:'hidden'}}>
 <ApplicationWindow windowId="preview" title="组件预览" visible active bounds={{x:0,y:0}} style={{top:12,left:110,right:12,bottom:12}} titlebar={<ApplicationTitlebar name="应用窗口" controls={<WindowControls style="web" closeLabel="关闭预览窗口" minimizeLabel="收起预览窗口" onClose={()=>{}} onMinimize={()=>{}}/>}/> }>
 <p style={{padding:20}}>窗口标题栏、内容和 Dock 由高级组件统一维护。</p></ApplicationWindow>
 <DesktopDock items={[{id:'files',label:'文件',icon:<span>文</span>,active:true,running:true,onActivate:()=>{}},{id:'settings',label:'设置',icon:<span>设</span>,onActivate:()=>{}}]}/>
 </div></main></App></ConfigProvider>;
}
createRoot(document.getElementById('root')!).render(<Review/>);
`
  );
  server = http.createServer((req, res) => {
    if (req.method !== 'GET' || req.url?.startsWith('/api/')) {
      res.writeHead(403);
      res.end('Business APIs are disabled in this review.');
      return;
    }
    res.setHeader('Set-Cookie', `keeco_${schema}=isolated; Path=/; HttpOnly; SameSite=Lax`);
    const upstream = http.request(
      {
        hostname: '127.0.0.1',
        port: 5173,
        path: req.url === '/' ? `/${stem}.html` : req.url,
        method: 'GET',
        headers: { host: '127.0.0.1:5173' }
      },
      (response) => {
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(res);
      }
    );
    upstream.on('error', () => {
      res.writeHead(502);
      res.end('Start the workspace Vite server.');
    });
    upstream.end();
  });
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(4327, '127.0.0.1', done);
  });
  console.log(JSON.stringify({ url: 'http://127.0.0.1:4327', schema, clientOnly: true }));
} catch (error) {
  console.error(error.message);
  await close();
  process.exitCode = 1;
}
