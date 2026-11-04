// Product-path verification of the isolated design atlas. No business requests.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
const dir = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1700, height: 1200 } });
await page.route(/^https?:/, (r) => r.abort());
await page.goto(pathToFileURL(path.join(dir, 'index.html')).href);
const checks = {};
const board = page.locator('#viewport');
const draw = (id) => page.evaluate((id) => window.ATLAS.draw(id), id);
const scene = () => board.locator('.kc-app').getAttribute('data-scene');
await draw('U01');
await board.locator('[data-catalog-search]').fill('飞书');
await board.locator('.store-product .list-row').filter({ hasText: '飞书' }).click();
checks.searchOpensDetail = (await scene()) === 'U02';
await board.getByRole('button', { name: '返回', exact: true }).click();
checks.searchAndFocusRestored =
  (await scene()) === 'U01' &&
  (await board.locator('[data-catalog-search]').inputValue()) === '飞书' &&
  (await page.evaluate(() => document.activeElement.classList.contains('list-row')));
await board.locator('[data-catalog-search]').fill('没有这个应用');
checks.emptyResult = await board.locator('[data-directory-empty]').isVisible();
await board.locator('[data-clear-directory]').click();
checks.clearResult = (await board.locator('.store-product:visible').count()) === 7;
await board.locator('[data-source-filter]').selectOption('KeeCo 内置');
checks.sourceFilter = (await board.locator('.store-product:visible').count()) === 1;
await draw('U03');
await board.locator('[data-install-filter]').selectOption('需处理');
checks.attentionFilter = (await board.locator('.store-product:visible').count()) === 3;
await board.locator('.store-product .list-row').filter({ hasText: '飞书' }).first().click();
await board.getByRole('button', { name: '返回', exact: true }).click();
checks.installedFilterRestored =
  (await scene()) === 'U03' &&
  (await board.locator('[data-install-filter]').inputValue()) === '需处理';
await draw('S01');
await board.locator('.content').evaluate((el) => (el.scrollTop = el.scrollHeight));
const before = await board.locator('.content').evaluate((el) => el.scrollTop);
await board.locator('.store-product .list-row').filter({ hasText: '通知' }).click();
await board.getByRole('button', { name: '返回', exact: true }).click();
checks.scrollRestored =
  (await scene()) === 'S01' &&
  Math.abs((await board.locator('.content').evaluate((el) => el.scrollTop)) - before) < 2;
await draw('U02');
await board.getByText('日程与消息预览', { exact: true }).click();
checks.onlySupportedPreviews = (await board.locator('[data-preview="documents"]').count()) === 0;
await board.locator('[data-preview="messages"]').click();
checks.messagePreview = await board
  .locator('[data-preview-body]')
  .innerText()
  .then((t) => t.includes('送达目的地'));
await board.getByRole('button', { name: '安装', exact: true }).click();
await page.keyboard.press('Escape');
checks.cancelReturnsToSameDetail =
  (await scene()) === 'U02' &&
  (await page.evaluate(() => document.activeElement.textContent.trim() === '安装'));
await board.locator('.content').evaluate((el) => (el.scrollTop = el.scrollHeight));
checks.desktopActionStaysVisible = await board
  .getByRole('button', { name: '安装', exact: true })
  .evaluate((el) => {
    const a = el.getBoundingClientRect(),
      b = el.closest('.kc-app').getBoundingClientRect();
    return a.top >= b.top && a.bottom <= b.bottom;
  });
await draw('V06');
await board.locator('.content').evaluate((el) => (el.scrollTop = el.scrollHeight));
checks.mobileActionStaysVisible = await board
  .getByRole('button', { name: '安装', exact: true })
  .evaluate((el) => {
    const a = el.getBoundingClientRect(),
      b = el.closest('.kc-app').getBoundingClientRect();
    return a.top >= b.top && a.bottom <= b.bottom;
  });
await draw('U02');
checks.dataDecisionInFirstScreen = await board
  .locator('.product-facts')
  .evaluate(
    (el) =>
      el.getBoundingClientRect().bottom <= el.closest('.kc-app').getBoundingClientRect().bottom
  );
await page.selectOption('#theme-select', 'dark');
const previews = path.join(dir, 'review-previews');
fs.mkdirSync(previews, { recursive: true });
await board.locator('.kc-app').screenshot({ path: path.join(previews, 'detail-dark.png') });
await draw('V06');
await board.locator('.content').evaluate((el) => (el.scrollTop = el.scrollHeight));
await board
  .locator('.kc-app')
  .screenshot({ path: path.join(previews, 'mobile-detail-bottom.png') });
const failures = Object.entries(checks)
  .filter(([, ok]) => !ok)
  .map(([name]) => name);
fs.writeFileSync(
  path.join(dir, 'product-verification.json'),
  JSON.stringify({ checks, failures }, null, 2)
);
console.log(JSON.stringify({ checks, failures }));
await browser.close();
if (failures.length) process.exit(1);
