// Design-only rendering and front-scope interactions; no business calls.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { scenarios } from './scenarios.mjs';
const dir = path.dirname(fileURLToPath(import.meta.url));
const ids = new Set(scenarios.map((s) => s.id));
const screens = path.join(dir, 'screens');
fs.mkdirSync(screens, { recursive: true });
for (const file of fs.readdirSync(screens))
  if (file.endsWith('.png') && !ids.has(file.slice(0, -4))) fs.unlinkSync(path.join(screens, file));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1700, height: 1200 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.route(/^https?:/, (r) => r.abort());
await page.goto(pathToFileURL(path.join(dir, 'index.html')).href);
await page.evaluate(() => document.fonts.ready);
const audit = [],
  missing = [];
for (const s of scenarios) {
  await page.evaluate((id) => window.ATLAS.draw(id), s.id);
  audit.push(
    await page.locator('#viewport .kc-app').evaluate((el) => ({
      id: el.dataset.scene,
      width: el.offsetWidth,
      scrollWidth: el.scrollWidth,
      contentOverflow: [...el.querySelectorAll('.content')].some(
        (x) => x.scrollWidth > x.clientWidth + 2
      ),
      modalOverflow: [...el.querySelectorAll('.modal')].some(
        (x) => x.scrollWidth > x.clientWidth + 2
      )
    }))
  );
  for (const target of await page
    .locator('#viewport [data-go]')
    .evaluateAll((els) => els.map((x) => x.dataset.go)))
    if (!ids.has(target)) missing.push({ from: s.id, target });
  await page.locator('#viewport .kc-app').screenshot({ path: path.join(screens, s.id + '.png') });
}
async function state() {
  return page.locator('#viewport .kc-app').getAttribute('data-scene');
}
await page.evaluate(() => window.ATLAS.draw('V01'));
await page.locator('#viewport').getByRole('button', { name: '发布', exact: true }).click();
const published = await state();
await page.locator('#viewport').getByRole('button', { name: '查看商店页面', exact: true }).click();
const store = await state();
await page.locator('#viewport').getByRole('button', { name: '安装', exact: true }).click();
const confirmation = await state();
await page.locator('#viewport .modal').getByRole('button', { name: '安装', exact: true }).click();
const ready = await state();
await page.locator('#viewport').getByRole('button', { name: '打开', exact: true }).click();
const handoff =
  (await state()) === 'V05' && (await page.locator('#notes').innerText()).includes('装配系统');
await page.evaluate(() => window.ATLAS.draw('U05'));
const noAgentDelegation = !(await page.locator('#viewport .content').innerText()).includes(
  '日程助手'
);
await page.evaluate(() => window.ATLAS.draw('U01'));
await page.locator('#viewport [data-catalog-search]').fill('飞书');
const searchRows = await page.locator('#viewport .store-product:visible').count();
await page.locator('#viewport [data-catalog-search]').fill('不存在的应用');
const noOrphanActions = (await page.locator('#viewport .store-row-end:visible').count()) === 0;
await page.evaluate(() => window.ATLAS.draw('S56'));
const destructiveDisabled = await page.locator('#viewport .requires-confirmation').isDisabled();
await page.locator('#viewport [data-confirm]').check();
const destructiveEnabled = await page.locator('#viewport .requires-confirmation').isEnabled();
await page.keyboard.press('Escape');
const escape = (await page.locator('#viewport .modal').count()) === 0;
await page.evaluate(() => window.ATLAS.draw('M01'));
await page.locator('#viewport [data-mobile-nav]').click();
const mobileNav = (await page.locator('#viewport .mobile-open').count()) === 1;
await page.selectOption('#theme-select', 'dark');
const dark = (await page.locator('#viewport .kc-app').getAttribute('data-theme')) === 'dark';
const result = {
  scope: 'storefront-prerequisites-only',
  errors,
  scenes: audit,
  missingTargets: missing,
  interactions: {
    published,
    store,
    confirmation,
    ready,
    handoff,
    noAgentDelegation,
    searchRows,
    noOrphanActions,
    destructiveDisabled,
    destructiveEnabled,
    escape,
    mobileNav,
    dark
  }
};
fs.writeFileSync(path.join(dir, 'verification.json'), JSON.stringify(result, null, 2));
fs.writeFileSync(
  path.join(dir, 'navigation-verification.json'),
  JSON.stringify(
    { scope: result.scope, missingTargets: missing, interactions: result.interactions },
    null,
    2
  )
);
fs.rmSync(path.join(dir, 'list-verification.json'), { force: true });
await browser.close();
const overflow = audit.filter(
  (s) => s.scrollWidth > s.width + 2 || s.contentOverflow || s.modalOverflow
);
console.log(
  JSON.stringify({
    scenes: scenarios.length,
    errors,
    missing,
    overflow,
    interactions: result.interactions
  })
);
if (
  errors.length ||
  missing.length ||
  overflow.length ||
  !handoff ||
  !noAgentDelegation ||
  searchRows !== 1 ||
  !noOrphanActions ||
  !destructiveDisabled ||
  !destructiveEnabled ||
  !escape ||
  !mobileNav ||
  !dark
)
  process.exit(1);
