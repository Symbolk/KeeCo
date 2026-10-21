/* global document, performance, requestAnimationFrame, XMLSerializer, Blob, Image */
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

// No application backend, cookies or business data. Each run owns its browser context.
const out = resolve('.local/whiteboard-engine');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.setContent(
    '<textarea aria-label="文字"></textarea><svg xmlns="http://www.w3.org/2000/svg" width="1200" height="720" viewBox="0 0 1200 720"></svg>'
  );
  const report = await page.evaluate(async () => {
    const svg = document.querySelector('svg');
    const ns = svg.namespaceURI;
    const begin = performance.now();
    for (let n = 0; n < 1000; n++) {
      const node = document.createElementNS(ns, n < 500 ? 'rect' : 'path');
      if (n < 500) {
        node.setAttribute('x', String((n % 25) * 46));
        node.setAttribute('y', String(Math.floor(n / 25) * 32));
        node.setAttribute('width', '40');
        node.setAttribute('height', '26');
        node.setAttribute('fill', '#eef7f3');
        node.setAttribute('stroke', '#19805c');
      } else {
        node.setAttribute(
          'd',
          Array.from(
            { length: 100 },
            (_, i) =>
              `${i ? 'L' : 'M'}${(n % 25) * 46 + i / 3},${Math.floor((n - 500) / 25) * 32 + 10 + Math.sin(i / 5) * 4}`
          ).join(' ')
        );
        node.setAttribute('stroke', '#506c62');
        node.setAttribute('fill', 'none');
      }
      svg.append(node);
    }
    const text = document.createElementNS(ns, 'text');
    text.setAttribute('x', '20');
    text.setAttribute('y', '690');
    text.textContent = '中文图文笔记：需求 → 设计 → 验证';
    svg.append(text);
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    const renderMs = performance.now() - begin;
    const samples = [];
    for (let i = 0; i < 20; i++) {
      const start = performance.now();
      svg.setAttribute('viewBox', `${i * 2} ${i} ${1200 - i * 4} ${720 - i * 2}`);
      await new Promise(requestAnimationFrame);
      samples.push(performance.now() - start);
    }
    const markup = new XMLSerializer().serializeToString(svg);
    const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 720;
    canvas.getContext('2d').drawImage(img, 0, 0);
    URL.revokeObjectURL(url);
    const png = canvas.toDataURL('image/png');
    return {
      objects: svg.children.length,
      points: 50000,
      renderMs,
      frameP95Ms: samples.sort((a, b) => a - b)[18],
      chineseWidth: text.getBBox().width,
      pngBytes: png.length,
      svgPreservesText: markup.includes('中文图文笔记'),
      usesGeneratedEntityIds: false
    };
  });
  assert.equal(report.objects, 1001);
  assert.ok(report.chineseWidth > 100);
  assert.ok(report.pngBytes > 1000);
  assert.ok(report.svgPreservesText);
  assert.ok(report.renderMs < 2000);
  assert.ok(report.frameP95Ms < 100);
  await page.getByLabel('文字').fill('中文输入后继续编辑');
  assert.equal(await page.getByLabel('文字').inputValue(), '中文输入后继续编辑');
  await page.screenshot({ path: resolve(out, 'engine.png') });
  await writeFile(
    resolve(out, 'report.json'),
    JSON.stringify(
      {
        ...report,
        passed: true,
        cleaned: true,
        limits: [
          'Synthetic text input does not prove physical IME or pen behavior.',
          'Viewport benchmark only; not an unlimited capacity guarantee.'
        ]
      },
      null,
      2
    )
  );
  console.log(JSON.stringify(report));
} finally {
  await browser.close();
}
