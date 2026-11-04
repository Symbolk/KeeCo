// Isolated drawing interaction checks; no external authorization or business calls.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
const dir = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1700, height: 1200 } });
await page.route(/^https?:/, (r) => r.abort());
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(pathToFileURL(path.join(dir, 'index.html')).href);
const board = page.locator('#viewport'),
  checks = {};
const draw = (id) => page.evaluate((id) => window.ATLAS.draw(id), id);
const scene = () => board.locator('.kc-app').getAttribute('data-scene');
await draw('U02');
checks.storeShowsFiveSupportedDomains = (await board.locator('.cap-relation').count()) === 5;
checks.preinstallDomainsReadOnly = (await board.locator('.cap-relations [data-go]').count()) === 0;
await board.getByText('其他领域 · 当前版本未提供', { exact: true }).click();
checks.preinstallUnsupportedReadOnly =
  (await board.locator('.unavailable-static').count()) === 7 &&
  (await board.locator('.unavailable-domains [data-go]').count()) === 0;
await draw('E01');
await board.locator('[data-domain-key="messages"]').click();
checks.domainOpensRelevantDetails =
  (await scene()) === 'E04' && (await board.locator('.content').innerText()).includes('应用身份');
await draw('E02');
checks.noImplicitPermissionSelection =
  (await board.locator('[data-cap-select]:checked').count()) === 0 &&
  (await board.locator('[data-cap-request]').isDisabled());
await board.locator('[data-cap-identity]').selectOption('用户身份');
checks.identityFilter = await board
  .locator('[data-cap-row]:visible')
  .evaluateAll((rows) => rows.length > 0 && rows.every((r) => r.dataset.identity === '用户身份'));
await board.locator('[data-cap-select="calendar-list"]').check();
await board.locator('[data-cap-request]').click();
checks.exactSelectionInRequest =
  (await scene()) === 'E07' &&
  (await board.locator('[data-request-item]').count()) === 1 &&
  !(await board.locator('[data-request-item]').innerText()).includes('event:read');
checks.confirmationInitiallyDisabled = await board.locator('.requires-confirmation').isDisabled();
await page.keyboard.press('Escape');
checks.cancelKeepsSelectionWithoutGrant =
  (await scene()) === 'E02' &&
  (await board.locator('[data-cap-select="calendar-list"]').isChecked()) &&
  (await board.locator('[data-cap-row]:visible').first().innerText()).includes('待用户授权');
await board.locator('[data-cap-query]').fill('不存在');
checks.emptyFilterHasRecovery = await board.locator('[data-cap-empty]').isVisible();
await board.locator('[data-cap-clear]').click();
checks.clearRestoresRows = (await board.locator('[data-cap-row]:visible').count()) === 8;
checks.nonUserPermissionsCannotBeBulkGranted =
  (await board.locator('[data-cap-select]:disabled').count()) === 6;
await draw('E15');
checks.noDefaultResources =
  (await board.locator('[data-cap-resource]:checked').count()) === 0 &&
  (await board.locator('[data-cap-resource-save]').isDisabled());
await board.locator('[data-cap-resource="项目周会"]').check();
await board.getByRole('button', { name: '取消', exact: true }).click();
await draw('E15');
checks.cancelDiscardsDraft = (await board.locator('[data-cap-resource]:checked').count()) === 0;
await board.locator('[data-cap-resource="我的日历"]').check();
await board.locator('[data-cap-resource-save]').click();
checks.saveDoesNotEnableSource =
  (await scene()) === 'E16' &&
  (await board.locator('.content').innerText()).includes('来源尚未开启');
await board.getByRole('button', { name: '管理日程来源', exact: true }).click();
checks.savedResourceVisible = await board
  .locator('.list-row')
  .filter({ hasText: '飞书' })
  .innerText()
  .then((t) => t.includes('我的日历') && t.includes('未开启'));
await board.locator('[data-cap-enable]').click();
checks.explicitSourceEnable = await board
  .locator('.list-row')
  .filter({ hasText: '飞书' })
  .innerText()
  .then((t) => t.includes('已开启'));
await draw('E15');
checks.savedScopeRestored =
  (await board.locator('[data-cap-resource="我的日历"]').isChecked()) &&
  (await board.locator('[data-cap-resource]:checked').count()) === 1;
await draw('E06');
checks.unsupportedHasNoAuthorizationAction =
  (await board.getByRole('button', { name: /申请|授权|开启/ }).count()) === 0;
await draw('E13');
checks.mobileKeepsSystemTargets = (await board.locator('.domain-target:visible').count()) === 5;
const failures = Object.entries(checks)
  .filter(([, ok]) => !ok)
  .map(([name]) => name);
fs.writeFileSync(
  path.join(dir, 'capability-verification.json'),
  JSON.stringify({ scope: 'design-only', checks, failures, errors }, null, 2)
);
console.log(JSON.stringify({ checks, failures, errors }));
await browser.close();
if (failures.length || errors.length) process.exit(1);
