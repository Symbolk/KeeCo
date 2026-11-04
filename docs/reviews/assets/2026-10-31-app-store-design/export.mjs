import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { scenarios } from './scenarios.mjs';
const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '../../../..');
fs.mkdirSync(path.join(root, 'tmp/pdfs/keeco-store'), { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1456, height: 1120 },
  deviceScaleFactor: 1
});
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(pathToFileURL(path.join(dir, 'index.html')).href + '?print=1');
await page.evaluate(() => document.fonts.ready);
await page.emulateMedia({ media: 'print' });
const sheets = await page.locator('.sheet').count();
await page.pdf({
  path: path.join(root, 'output/pdf/keeco-app-store-design-atlas.pdf'),
  printBackground: true,
  preferCSSPageSize: true,
  tagged: true,
  outline: true
});
await page
  .locator('.sheet')
  .first()
  .screenshot({ path: path.join(dir, 'pdf-first-page.png') });
await page.emulateMedia({ media: 'screen' });
const contactPaths = [];
for (let start = 0; start < scenarios.length; start += 12) {
  const entries = scenarios.slice(start, start + 12);
  const content = `<!doctype html><html lang="zh"><meta charset="utf-8"><style>body{margin:0;background:#eef0f3;font-family:-apple-system,'PingFang SC',sans-serif;padding:24px}main{display:grid;grid-template-columns:repeat(4,320px);gap:20px}figure{margin:0;background:white;padding:8px}img{width:304px;height:209px;object-fit:contain;object-position:top}figcaption{font-size:12px;line-height:20px;margin-top:8px;color:#171717}</style><main>${entries.map((s) => `<figure><img src="data:image/png;base64,${fs.readFileSync(path.join(dir, 'screens', s.id + '.png')).toString('base64')}"><figcaption>${s.id} · ${s.title}</figcaption></figure>`).join('')}</main></html>`;
  await page.setViewportSize({ width: 1388, height: 900 });
  await page.setContent(content);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  const out = path.join(
    root,
    'tmp/pdfs/keeco-store',
    `contact-${String(start / 12 + 1).padStart(2, '0')}.png`
  );
  await page.screenshot({ path: out, fullPage: true });
  contactPaths.push(out);
}
console.log(
  JSON.stringify({
    sheets,
    errors,
    pdf: 'output/pdf/keeco-app-store-design-atlas.pdf',
    contactSheets: contactPaths.length
  })
);
await browser.close();
