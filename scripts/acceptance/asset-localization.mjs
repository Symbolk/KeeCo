// Real desktop and APIs with disposable SQLite, attachments, cookie, profile and keychain.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';
const require = createRequire(import.meta.url);
const root = await mkdtemp(join(tmpdir(), 'keeco-asset-localization-'));
const data = join(root, 'data');
const evidence = resolve('.local/asset-localization-acceptance');
const report = {
  isolated: true,
  installedPackage: false,
  checks: [],
  pageErrors: [],
  passed: false,
  cleaned: false
};
let host, page;
try {
  await mkdir(data, { recursive: true });
  await mkdir(evidence, { recursive: true });
  const port = await allocateLoopbackPort();
  const origin = `http://127.0.0.1:${port}`;
  const config = (await readFile('apps/desktop/resources/config.desktop.yaml', 'utf8'))
    .replaceAll('{{port}}', String(port))
    .replaceAll('{{dataRoot}}', data)
    .replace('cookieName: keeco_desktop', 'cookieName: keeco_asset_localization_acceptance');
  await writeFile(
    join(data, 'config.yaml'),
    config + '\ndev:\n  ui:\n    upstream: http://127.0.0.1:5173\n',
    { mode: 0o600 }
  );
  const launch = () =>
    _electron.launch({
      executablePath: require('electron'),
      args: [
        resolve('apps/desktop'),
        `--user-data-dir=${join(root, 'browser')}`,
        '--data-root',
        data,
        '--node-binary',
        process.execPath,
        '--no-tray',
        '--acceptance',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding'
      ],
      env: { ...process.env, NODE_OPTIONS: '', ELECTRON_RUN_AS_NODE: '' },
      timeout: 60000
    });
  const open = async () => {
    host = await launch();
    page = await host.firstWindow();
    page.setDefaultTimeout(20000);
    page.on('pageerror', (error) => report.pageErrors.push(String(error)));
    await page.waitForURL((url) => url.origin === origin && !url.pathname.includes('startup'), {
      timeout: 60000
    });
    await page.locator('nav').first().waitFor({ state: 'visible', timeout: 60000 });
    await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 940));
  };
  const chooseLanguage = async (label, option) => {
    const control = page.getByRole('combobox', { name: label, exact: true });
    await control.click();
    const id = await control.getAttribute('aria-controls');
    const options = page
      .locator(`[id="${id}"]`)
      .locator('xpath=ancestor::div[contains(@class, "ant-select-dropdown")][1]')
      .locator('.ant-select-item-option-content');
    assert.deepEqual(await options.allTextContents(), ['简体中文', 'English']);
    await options.filter({ hasText: new RegExp(`^${option}$`) }).click();
  };
  await open();
  await page.goto(origin + '/settings');
  await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
  const created = await page.request.post(origin + '/api/v1/skill', {
    headers: { origin, 'X-KeeCo-Client-App': 'app', 'X-KeeCo-Credential-Audience': 'management' },
    data: {
      key: 'acceptance.localized',
      name: { zh: '双语目录验收', en: 'Bilingual catalog check' },
      description: { zh: '核对双语内容', en: 'Verify bilingual content' },
      instruction: 'Read and verify authorized files.'
    }
  });
  assert.equal(created.status(), 201, await created.text());
  const skill = await created.json();
  await page.goto(origin + '/market/skills');
  await page.getByText('双语目录验收', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'catalog-zh.png') });
  await page.goto(origin + '/settings');
  await chooseLanguage('界面语言', 'English');
  await page.goto(origin + '/market/skills');
  await page.getByText('Bilingual catalog check', { exact: true }).waitFor();
  await page.getByText('Code development and verification', { exact: true }).waitFor();
  report.checks.push(
    'Two language choices; owned and newly created assets render in the selected language'
  );
  await page.goto(origin + `/market/skill?id=${skill.id}`);
  await page.getByRole('button', { name: 'Edit names and descriptions', exact: true }).click();
  await page.getByLabel('Name · English', { exact: true }).fill('Updated bilingual skill');
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await page.getByText('Updated bilingual skill', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'detail-en.png') });
  const after = await page.request.get(origin + `/api/v1/skill/detail?id=${skill.id}`);
  const saved = await after.json();
  assert.equal(saved.name.zh, '双语目录验收');
  assert.equal(saved.name.en, 'Updated bilingual skill');
  for (const field of ['nameZh', 'nameEn', 'descriptionZh', 'descriptionEn', 'originalText'])
    assert.equal(Object.hasOwn(saved, field), false);
  assert.equal(saved.latestRevisionId, skill.latestRevisionId);
  report.checks.push(
    'Shared editor saves English changes, preserves Chinese fields and does not rewrite the published revision'
  );
  await host.close();
  host = undefined;
  await open();
  await page.goto(origin + '/settings');
  await page.getByRole('combobox', { name: 'Interface language', exact: true }).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'en-US');
  await page.goto(origin + `/market/skill?id=${skill.id}`);
  await page.getByText('Updated bilingual skill', { exact: true }).waitFor();
  await page.goto(origin + '/settings');
  await chooseLanguage('Interface language', '简体中文');
  await page.goto(origin + `/market/skill?id=${skill.id}`);
  await page.getByText('双语目录验收', { exact: true }).waitFor();
  report.checks.push(
    'Full desktop restart restores language and asset edits; switching back restores the Chinese presentation'
  );
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack;
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await host?.close();
  await rm(root, { recursive: true, force: true });
  const name = `KeeCo Acceptance ${createHash('sha256').update(data).digest('hex').slice(0, 16)}`;
  const removed = spawnSync('security', ['delete-generic-password', '-s', `${name} Safe Storage`]);
  report.cleaned = removed.status === 0 || removed.status === 44;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
