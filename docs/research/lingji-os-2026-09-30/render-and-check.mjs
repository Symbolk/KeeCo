import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(
  '/Users/zhpeng/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/'
);
const { chromium } = require('playwright');
const sharp = require('sharp');
const root = new URL('./', import.meta.url);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const reports = [];
for (const [name, w, h] of [
  ['lingji-os-architecture', 3200, 3440],
  ['lingji-os-positioning', 2000, 1570]
]) {
  await page.setViewportSize({ width: w, height: Math.min(h, 1000) });
  const svg = await fs.readFile(new URL(name + '.svg', root), 'utf8');
  await page.setContent(
    '<!doctype html><meta charset="utf-8"><style>body{margin:0}svg{display:block}</style>' + svg
  );
  await page.evaluate(() => document.fonts.ready);
  const geometry = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('[data-box]')];
    const overflows = [];
    for (const g of boxes) {
      const [x, y, w, h] = g.getAttribute('data-box').split(',').map(Number);
      for (const t of g.querySelectorAll('text')) {
        const b = t.getBBox();
        if (b.x < x + 8 || b.x + b.width > x + w - 8 || b.y < y + 8 || b.y + b.height > y + h - 8)
          overflows.push({
            text: t.textContent,
            box: g.id,
            bounds: { x: b.x, y: b.y, w: b.width, h: b.height },
            container: [x, y, w, h]
          });
      }
    }
    const texts = [...document.querySelectorAll('svg text')].map((t) => ({
      text: t.textContent,
      b: t.getBBox()
    }));
    const collisions = [];
    for (let i = 0; i < texts.length; i++)
      for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i].b,
          b = texts[j].b;
        const dx = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const dy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        if (dx > 3 && dy > 3) collisions.push([texts[i].text, texts[j].text]);
      }
    return { textCount: texts.length, boxCount: boxes.length, overflows, collisions };
  });
  await page.screenshot({ path: fileURLToPath(new URL(name + '.png', root)), fullPage: true });
  await sharp(fileURLToPath(new URL(name + '.png', root)))
    .resize({ width: 1400 })
    .toFile(fileURLToPath(new URL(name + '-preview.png', root)));
  reports.push({ name, w, h, ...geometry });
}
await page.setViewportSize({ width: 1440, height: 1000 });
await page.goto(new URL('index.html', root).href);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.getByRole('button', { name: '详细架构总图', exact: true }).click();
await page.getByRole('button', { name: '放大', exact: true }).click();
const zoom = await page.locator('#percent').textContent();
const selected = await page.locator('#architecture').getAttribute('aria-pressed');
const download = await page.locator('#download').getAttribute('href');
await page.getByRole('button', { name: '适合宽度', exact: true }).click();
await page.getByRole('button', { name: '定位叙事图', exact: true }).click();
await page.screenshot({ path: fileURLToPath(new URL('viewer-check.png', root)), fullPage: true });
await fs.writeFile(
  new URL('visual-check.json', root),
  JSON.stringify(
    {
      checkedAt: new Date().toISOString(),
      diagrams: reports,
      viewer: {
        errors,
        zoomAfterPlus: zoom,
        selectedArchitecture: selected,
        downloadAfterSwitch: download
      }
    },
    null,
    2
  ) + '\n'
);
console.log(
  JSON.stringify({ diagrams: reports, viewer: { errors, zoom, selected, download } }, null, 2)
);
await browser.close();
