// Real desktop and APIs with disposable SQLite, attachments, cookie, profile and keychain.
/* global localStorage, window */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { electronBinary } from '../lib/electron-binary.mjs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-bilingual-followup-'));
const data = join(root, 'data');
const evidence = resolve('.local/bilingual-followup/acceptance');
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
    .replace('cookieName: keeco_desktop', 'cookieName: keeco_bilingual_followup_acceptance');
  await writeFile(
    join(data, 'config.yaml'),
    config + '\ndev:\n  ui:\n    upstream: http://127.0.0.1:5173\n',
    { mode: 0o600 }
  );
  const launch = () =>
    _electron.launch({
      executablePath: electronBinary(),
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
  const headers = {
    origin,
    'X-KeeCo-Client-App': 'app',
    'X-KeeCo-Credential-Audience': 'management'
  };
  const post = async (path, body) => {
    const response = await page.request.post(origin + path, { headers, data: body });
    assert.ok(response.ok(), path + ': ' + (await response.text()));
    return response.json();
  };
  const provider = (
    await post('/api/v1/model-providers?scope=own', {
      providerKey: 'bilingual',
      name: 'Isolated provider',
      baseUrl: 'https://example.invalid/v1',
      apiKey: 'isolated-unused-secret'
    })
  ).data;
  const model = (
    await post('/api/v1/models?scope=own', {
      providerId: provider.id,
      modelId: 'bilingual-chat',
      upstreamModelId: 'bilingual-chat',
      name: 'bilingual-chat',
      i18n: {
        defaultLocale: 'zh-CN',
        translations: { 'zh-CN': { name: '双语默认模型' }, en: { name: 'Bilingual default model' } }
      },
      protocol: 'openai.chat'
    })
  ).data;
  const speech = (
    await post('/api/v1/models?scope=own', {
      providerId: provider.id,
      modelId: 'bilingual-speech',
      upstreamModelId: 'paraformer-realtime-v2',
      name: 'bilingual-speech',
      i18n: {
        defaultLocale: 'zh-CN',
        translations: { 'zh-CN': { name: '双语转写模型' }, en: { name: 'Bilingual speech model' } }
      },
      protocol: 'dashscope.asr.realtime'
    })
  ).data;
  const preference = await post('/api/self/v1/models/default', { defaultModelId: model.id });
  assert.equal(preference.displayName, 'bilingual-chat');
  assert.equal(preference.i18n.translations.en.name, 'Bilingual default model');
  const choices = await (await page.request.get(origin + '/api/self/v1/asr-models')).json();
  const speechChoice = choices.models.find((item) => item.modelId === speech.id);
  assert.equal(speechChoice.name, 'bilingual-speech');
  assert.equal(speechChoice.i18n.translations.en.name, 'Bilingual speech model');
  report.checks.push(
    'Default and speech model APIs preserve both names; identifiers stay stable; no provider is invoked'
  );
  await page.goto(origin + '/settings');
  await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
  const created = await page.request.post(origin + '/api/v1/skill', {
    headers: { origin, 'X-KeeCo-Client-App': 'app', 'X-KeeCo-Credential-Audience': 'management' },
    data: {
      key: 'acceptance.localized',
      name: 'catalog-check',
      description: 'Standard catalog description',
      i18n: {
        defaultLocale: 'zh-CN',
        translations: {
          'zh-CN': { name: '双语目录验收', description: '核对双语内容' },
          en: { name: 'Bilingual catalog check', description: 'Verify bilingual content' }
        }
      },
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
  await page.getByRole('combobox', { name: 'Default model', exact: true }).waitFor();
  await page
    .locator('.app-settings-page')
    .getByText('Bilingual default model', { exact: false })
    .first()
    .waitFor();
  const menuLabels = await host.evaluate(({ Menu }) => {
    const walk = (items) =>
      items.flatMap((item) => [item.label, ...(item.submenu ? walk(item.submenu.items) : [])]);
    return walk(Menu.getApplicationMenu().items);
  });
  assert.ok(menuLabels.includes('Check for Updates…'));
  assert.ok(menuLabels.includes('Store'));
  assert.ok(!menuLabels.includes('检查更新…'));
  const savedHost = JSON.parse(
    await readFile(join(root, 'browser', 'desktop-settings.json'), 'utf8')
  );
  assert.equal(savedHost.language, 'en-US');
  report.checks.push(
    'English settings, default model label and native menu update; host language is persisted'
  );
  await page.goto(origin + '/market/skills');
  await page.getByText('Bilingual catalog check', { exact: true }).waitFor();

  report.checks.push(
    'Two language choices; owned and newly created assets render in the selected language'
  );
  await page.goto(origin + `/market/skill?id=${skill.id}`);
  await page.getByRole('button', { name: 'Edit names and descriptions', exact: true }).click();
  await page.getByLabel('Display name · English', { exact: true }).fill('Updated bilingual skill');
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await page.getByText('Updated bilingual skill', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'detail-en.png') });
  const after = await page.request.get(origin + `/api/v1/skill/detail?id=${skill.id}`);
  const saved = await after.json();
  assert.equal(saved.name, 'catalog-check');
  assert.equal(saved.i18n.translations['zh-CN'].name, '双语目录验收');
  assert.equal(saved.i18n.translations.en.name, 'Updated bilingual skill');
  for (const field of ['nameZh', 'nameEn', 'descriptionZh', 'descriptionEn', 'originalText'])
    assert.equal(Object.hasOwn(saved, field), false);
  assert.equal(saved.latestRevisionId, skill.latestRevisionId);
  report.checks.push(
    'Shared editor saves English changes, preserves Chinese fields and does not rewrite the published revision'
  );
  await page.evaluate(() => localStorage.removeItem('tlaic.language'));
  await host.close();
  host = undefined;
  await open();
  await page.goto(origin + '/settings');
  await page.getByRole('combobox', { name: 'Interface language', exact: true }).waitFor();
  await page
    .locator('.app-settings-page')
    .getByText('Bilingual default model', { exact: false })
    .first()
    .waitFor();
  assert.equal(await page.evaluate(() => window.keecoHost.getLanguage()), 'en-US');
  report.checks.push(
    'Full desktop restart restores host language after browser language storage is cleared, and restores bilingual default model'
  );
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
  const terminalEnvironment = await (
    await page.request.get(origin + '/api/v1/user-terminals/environment')
  ).json();
  report.terminalEnvironmentAvailable = terminalEnvironment.available ?? false;
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack;
  await page?.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await host?.close().catch(() => {});
  await rm(root, { recursive: true, force: true });
  const name = `KeeCo Acceptance ${createHash('sha256').update(data).digest('hex').slice(0, 16)}`;
  const removed = spawnSync('security', ['delete-generic-password', '-s', `${name} Safe Storage`]);
  report.cleaned = removed.status === 0 || removed.status === 44;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
