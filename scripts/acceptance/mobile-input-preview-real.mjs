/* global document, innerWidth, window, getComputedStyle -- browser assertions. */
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve, join, basename } from 'node:path';
import { chromium } from 'playwright';
import { createMobileNativeBridgeHost } from '../../apps/mobile/host/native-bridge-host.ts';

/** Real attachment storage and shared UI. No model behavior occurs in this flow. */
export async function acceptMobileInputPreview({ invoke, engine, evidence, report }) {
  const entry = await mkdtemp(resolve('src/client/.mobile-input-real-'));
  const requests = [],
    errors = [];
  let browser;
  const operations = Object.fromEntries(
    [
      'attachment.begin',
      'attachment.append',
      'attachment.commit',
      'attachment.cancel',
      'attachment.metadata',
      'attachment.read.open',
      'attachment.read',
      'attachment.read.close',
      'office.read',
      'result.read',
      'result.release'
    ].map((operation) => [
      operation,
      async (request) => {
        requests.push({ operation, payload: request.payload });
        // Keep uploaded content out of the trace; the source files are supplied explicitly.
        if (operation === 'attachment.append') requests[requests.length - 1] = { operation };
        // Native carriers cross a JSON boundary; preserve it for values from the bare VM.
        return JSON.parse(JSON.stringify(await invoke(operation, request.payload)));
      }
    ])
  );
  assert.equal(engine.state(), 'ready');
  const bridge = createMobileNativeBridgeHost({
    capabilities: {
      verified_mobile_runtime: engine.state() === 'ready',
      local_sqlite: true,
      private_files: true
    },
    platformLabel: 'isolated-browser',
    operations
  });
  try {
    await writeFile(
      join(entry, 'index.html'),
      '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="./entry.tsx"></script></body></html>'
    );
    await writeFile(
      join(entry, 'entry.tsx'),
      `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ComponentsProvider } from '@keeco/components/basic';
import { AgentInputComposer } from '@keeco/components/advanced/AgentInputComposer';
import { SessionAttachmentPreview } from '../app/session/SessionAttachment';
import { FileOpenProvider } from '@keeco/shared/pluginUI/fileNavigation';
import { uploadAgentAttachment } from '../shared/api/agentAttachments';
import { setupI18n } from '../shared/domain/i18n';
import '@keeco/components/basic/reset.css';
import '@keeco/components/basic/foundations.css';
import '../app/styles.css';
setupI18n();
window.__keecoNativeBridge={request:request=>window.__liveInputRequest(request)};
window.__workspaceOpens=0;
function Input() {
  const [value,setValue]=useState('');
  const [attachments,setAttachments]=useState([]);
  const [preview,setPreview]=useState(null);
  return <FileOpenProvider openFile={()=>{window.__workspaceOpens++;return true;}}>
    <AgentInputComposer value={value} onValueChange={setValue} onSubmit={()=>{throw new Error('This acceptance must not submit a model request');}}
      features={{files:true,suggestions:false,extensions:false,runtimeModes:false,agents:false,quickCommands:false,permission:false,model:false,voice:false,submit:false}}
      attachments={attachments} onFilesSelected={async files=>{
        for (const file of files) {
          const attachment=await uploadAgentAttachment(file);
          setAttachments(previous=>[...previous,{localId:attachment.id,name:attachment.name,mediaType:attachment.mediaType,sizeBytes:attachment.sizeBytes,state:'ready',attachment}]);
        }
      }} onAttachmentPreview={setPreview} onAttachmentRemove={id=>setAttachments(previous=>previous.filter(item=>item.localId!==id))}/>
    {preview && <SessionAttachmentPreview purpose="input" attachment={preview} onClose={()=>setPreview(null)}/>}
  </FileOpenProvider>;
}
createRoot(document.getElementById('root')).render(<ComponentsProvider><Input/></ComponentsProvider>);
`
    );
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.route('**/api/**', (route) =>
      new URL(route.request().url()).pathname.startsWith('/api/') ? route.abort() : route.continue()
    );
    await context.exposeFunction('__liveInputRequest', async (request) => {
      const result = await bridge.handle(request);
      if (request.operation === 'office.read')
        await writeFile(join(evidence, 'office-response.json'), JSON.stringify(result, null, 2));
      return result;
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('http://127.0.0.1:5173/' + basename(entry) + '/index.html');
    const draft = '请根据这张界面截图和验收方案，检查手机上传附件的预览是否保留输入上下文。';
    await page.locator('textarea').fill(draft);
    const files = [
      { kind: 'image', path: process.argv.find((arg) => arg.startsWith('--image='))?.slice(8) },
      { kind: 'word', path: process.argv.find((arg) => arg.startsWith('--word='))?.slice(7) }
    ];
    for (const file of files) {
      assert.ok(file.path, 'Supply --image= and --word= with actual input files');
      await page.locator('input[type=file][accept=""]').setInputFiles(resolve(file.path));
      const preview = page.getByRole('button', {
        name: '放大附件 ' + basename(file.path),
        exact: true
      });
      await preview.click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      if (file.kind === 'image') {
        const img = dialog.getByRole('img', { name: basename(file.path), exact: true });
        await img.waitFor();
        await img.evaluate((image) => image.decode());
      } else {
        await dialog.getByText('后台', { exact: false }).first().waitFor();
      }
      for (const width of [390, 320, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        await page.waitForFunction(() => {
          const dialog = document.querySelector('[role=dialog]');
          return (
            dialog &&
            getComputedStyle(dialog).opacity === '1' &&
            getComputedStyle(dialog).transform === 'none'
          );
        });
        assert.equal(
          await dialog.getByRole('button', { name: /下载|转发|相册|导出|编辑/ }).count(),
          0
        );
        assert.equal(await dialog.locator('textarea,[contenteditable="true"]').count(), 0);
        assert.equal(await dialog.getByRole('alert').count(), 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.screenshot({
          path: join(evidence, file.kind + '-' + width + '.png'),
          animations: 'disabled'
        });
      }
      await dialog.getByRole('button', { name: /Close|关闭/ }).click();
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('textarea').inputValue(), draft);
      assert.equal(await preview.count(), 1);
      assert.equal(await page.evaluate(() => window.__workspaceOpens), 0);
      await page.locator('textarea').fill(draft + ' 请继续。');
      await page.locator('textarea').fill(draft);
      await page
        .getByRole('button', { name: '移除附件 ' + basename(file.path), exact: true })
        .click();
      assert.equal(await preview.count(), 0);
      await page.setViewportSize({ width: 390, height: 844 });
    }
    assert.deepEqual(errors, []);
    assert.ok(requests.some((request) => request.operation === 'attachment.commit'));
    assert.ok(requests.some((request) => request.operation === 'office.read'));
    assert.ok(
      requests.every(
        (request) =>
          request.operation !== 'office.read' ||
          !['export', 'apply'].includes(request.payload.operation)
      )
    );
    report.checks.push(
      'Actual image and Word upload → read-only input preview → close → continue draft → explicit removal, at 390/320/1280px; no download/share/photo/save/edit actions, no workspace navigation'
    );
    report.scope = 'Input attachment preview; no model invocation required or claimed';
  } catch (error) {
    const page = browser?.contexts()[0]?.pages()[0];
    if (page) {
      await page.screenshot({ path: join(evidence, 'failure.png') });
      await writeFile(join(evidence, 'failure.txt'), await page.locator('body').innerText());
    }
    throw error;
  } finally {
    await browser?.close();
    await rm(entry, { recursive: true, force: true });
    await writeFile(join(evidence, 'requests.json'), JSON.stringify({ requests, errors }, null, 2));
  }
}
