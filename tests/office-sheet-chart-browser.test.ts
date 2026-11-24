import { XlsxFormatEngine } from '../packages/plugins/src/modules/office/service/src/xlsx-format.js';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { build } from 'esbuild';
import { chromium, type Browser } from 'playwright';
import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { resolve } from 'node:path';

let browser: Browser;
let server: Server;
let origin: string;

beforeAll(async () => {
  const bundle = await build({
    entryPoints: ['tests/fixtures/office-sheet-chart.tsx'],
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
    conditions: ['browser'],
    alias: {
      '@keeco/components': resolve('src/client/components'),
      '@keeco/shared': resolve('src/client/shared'),
      '@keeco/plugins/documents/client/api/office': resolve(
        'packages/plugins/src/modules/office/client/api/office.ts'
      )
    },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' }
  });
  const editorCss = await readFile(
    'packages/plugins/src/modules/office/client/OfficeEditor.css',
    'utf8'
  );
  const suiteCss = await readFile(
    'packages/plugins/src/modules/office/client/OfficeSuite.css',
    'utf8'
  );
  const controlCss = await readFile(
    'packages/plugins/src/modules/office/client/styles/OfficeEditor.css',
    'utf8'
  );
  const engine = new XlsxFormatEngine();
  const filled = engine.apply(engine.create('图表', 'briefing').document, [
    {
      type: 'setRangeValues',
      sheetId: 's1',
      range: 'E11:F14',
      values: [
        ['Item', 'Value'],
        ['Apple', 10],
        ['Banana', 20],
        ['Orange', 15]
      ]
    }
  ]).document;
  const saved = engine.apply(filled, [
    { type: 'insertChart', sheetId: 's1', range: 'E11:F14', chartType: 'column' }
  ]);
  const document = {
    documentId: 'chart',
    version: 1,
    digest: 'chart',
    format: 'xlsx',
    result: { inspect: engine.inspect(saved.document).metadata }
  };
  const initialDocument = { ...document, result: { inspect: engine.inspect(filled).metadata } };
  const html = `<style>${controlCss}\n${editorCss.replace(/@import[^;]+;/g, '')}\n${suiteCss}\nhtml,body,#root{width:100%;height:100%;margin:0}.office-grid-editor{width:100%;height:100%}</style><div id="root"></div><script>window.initialDocument=${JSON.stringify(initialDocument).replaceAll('<', '\\u003c')};window.chartDocument=${JSON.stringify(document).replaceAll('<', '\\u003c')};</script><script>${bundle.outputFiles[0]!.text}</script>`;
  server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(html);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test address');
  origin = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ headless: true });
});

afterAll(async () => {
  await browser?.close();
  if (server)
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
});

test('renders a persisted E11:F14 chart beside the cells with visible chart pixels', async () => {
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  try {
    const page = await context.newPage();
    await page.goto(origin);
    const address = page.getByRole('textbox', { name: '跳转到单元格', exact: true });
    await address.fill('E11:F14');
    await address.press('Enter');
    await page.locator('[data-control="sheet-menu"]').click();
    await page.getByRole('menuitem', { name: '插入', exact: true }).click();
    await page.getByRole('menuitem', { name: '图表', exact: true }).click();
    await page.getByRole('menuitem', { name: '柱形图', exact: true }).click();
    const chart = page.getByRole('img', { name: 'Chart 1', exact: true });
    await chart.waitFor();
    await chart.evaluate(async (image: HTMLImageElement) => {
      await image.decode();
    });
    const pixels = await chart.evaluate((image: HTMLImageElement) => {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let colored = 0;
      for (let i = 0; i < rgba.length; i += 4) {
        if (
          rgba[i + 3]! > 128 &&
          Math.max(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!) -
            Math.min(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!) >
            35
        )
          colored++;
      }
      const bounds = image.getBoundingClientRect();
      return { colored, x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
    });
    expect(pixels.colored).toBeGreaterThan(1000);
    expect(pixels.width).toBe(560);
    expect(pixels.height).toBe(300);
    const anchor = await page.locator('[data-focus-cell="G11"]').boundingBox();
    expect(anchor).not.toBeNull();
    expect(Math.abs(pixels.x - anchor!.x)).toBeLessThan(3);
    expect(Math.abs(pixels.y - anchor!.y)).toBeLessThan(3);
    await page.locator('[data-control="sheet-menu"]').click();
    await page.getByRole('menuitem', { name: '视图', exact: true }).click();
    await page.getByRole('menuitem', { name: '显示比例', exact: true }).click();
    await page.getByRole('menuitem', { name: '50%', exact: true }).click();
    const scaled = await chart.boundingBox();
    expect(scaled?.width).toBe(280);
    expect(scaled?.height).toBe(150);
    const scaledAnchor = await page.locator('[data-focus-cell="G11"]').boundingBox();
    expect(Math.abs(scaled!.x - scaledAnchor!.x)).toBeLessThan(3);
    expect(Math.abs(scaled!.y - scaledAnchor!.y)).toBeLessThan(3);
    await page.reload();
    await page.getByRole('img', { name: 'Chart 1', exact: true }).waitFor();
  } finally {
    await context.close();
  }
});
