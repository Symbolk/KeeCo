/* global document */
import assert from 'node:assert/strict';
import { join } from 'node:path';

// Invoked only inside application.mjs's disposable, authenticated host.
export async function verifyCapabilityModes(page, origin, evidence) {
  const capability = 'project.files.list';
  const read = async () => {
    const response = await page.request.get(origin + '/api/v1/account/capability-authorizations');
    assert.equal(response.status(), 200);
    return (await response.json()).capabilities.find((item) => item.id === capability);
  };
  const open = async () => {
    await page.goto(origin + '/authorizations', { waitUntil: 'domcontentloaded' });
    await page.getByRole('textbox', { name: '搜索系统能力' }).fill(capability);
    await page.locator('.cap-row').getByRole('combobox').waitFor();
  };
  await open();
  const initial = await read();
  assert.ok(initial?.canAuthorize, 'Isolated owner must be able to grant this project operation');
  let previous = initial;
  for (const [mode, label] of [
    ['allow', '持续允许'],
    ['deny', '停用'],
    ['ask', '使用时询问']
  ]) {
    const control = page.locator('.cap-row').getByRole('combobox');
    await control.click();
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith('/capability-settings/mode') &&
        response.request().method() === 'POST'
    );
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option-content')
      .getByText(label, { exact: true })
      .click();
    assert.equal((await saved).status(), 200);
    const current = await read();
    assert.equal(current.mode, mode);
    assert.equal(current.settingsRevision, previous.settingsRevision + 1);
    assert.equal(current.enabled, mode === 'allow');
    previous = current;
    await open();
    await page.waitForFunction(
      (label) => document.querySelector('.cap-row .ant-select')?.textContent?.includes(label),
      label
    );
  }
  const stale = await page.request.post(origin + '/api/v1/account/capability-settings/mode', {
    data: {
      capability,
      mode: 'allow',
      revision: initial.settingsRevision,
      definitionDigest: initial.definitionDigest
    }
  });
  assert.equal(stale.status(), 409);
  assert.equal((await read()).mode, 'ask');
  await page.screenshot({ path: join(evidence, 'authorization-mode-desktop.png') });
  await page.setViewportSize({ width: 390, height: 960 });
  const control = page.locator('.cap-row').getByRole('combobox');
  await control.focus();
  assert.equal(await control.evaluate((element) => element === document.activeElement), true);
  await page.screenshot({ path: join(evidence, 'authorization-mode-narrow.png') });
  await page.setViewportSize({ width: 1440, height: 960 });
}
