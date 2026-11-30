import assert from 'node:assert/strict';
import { join } from 'node:path';

// Invoked only inside application.mjs's disposable, authenticated host.
export async function verifySessionPermissionModes(page, origin, evidence) {
  const openLevels = async () => {
    await page.goto(origin + '/market/plugins?q=权限', { waitUntil: 'domcontentloaded' });
    await page.getByRole('link', { name: /^KeeCo 权限许可/ }).click();
    await page.getByRole('heading', { name: '执行权限级别', exact: true }).waitFor();
  };
  const change = page.getByRole('button', { name: '更改默认级别', exact: true });
  const dialog = page.getByRole('dialog', { name: '更改默认级别' });
  const openDialog = async () => {
    await change.focus();
    await page.keyboard.press('Enter');
    await dialog.waitFor();
  };
  const selected = () => dialog.getByRole('radio', { checked: true });
  const save = dialog.getByRole('button', { name: '保存', exact: true });

  await openLevels();
  await openDialog();
  assert.equal(await dialog.getByRole('radio').count(), 4);
  const original = await selected().getAttribute('aria-label');
  assert.ok(original);
  const first = (await dialog.getByRole('radio', { name: '始终询问', checked: true }).count())
    ? '自动审查'
    : '始终询问';
  await dialog.getByRole('radio', { name: first }).check();
  await save.click();
  await dialog.waitFor({ state: 'hidden' });
  await page.reload();
  await openDialog();
  assert.equal(await dialog.getByRole('radio', { name: first, checked: true }).count(), 1);
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await page.screenshot({ path: join(evidence, 'session-permission-desktop.png') });

  await page.setViewportSize({ width: 390, height: 960 });
  await openDialog();
  await dialog.getByRole('radio', { name: '完全访问' }).check();
  assert.equal(await save.isEnabled(), false);
  await page.screenshot({ path: join(evidence, 'session-permission-narrow.png') });
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await openDialog();
  await dialog.getByRole('radio', { name: original }).check();
  if (original === '完全访问')
    await dialog.getByRole('checkbox', { name: '我了解减少操作前的确认可能带来的风险。' }).check();
  await save.click();
  await dialog.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 1440, height: 960 });
}
