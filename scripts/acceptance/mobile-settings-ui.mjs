/* global document, innerWidth, innerHeight, getComputedStyle -- Playwright browser callbacks. */
// Shared-component presentation checks; temporary Vite entry, isolated browser,
// all business requests intercepted. This does not emulate a native bridge.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve, join, basename } from 'node:path';
import { chromium, webkit } from 'playwright';

const evidence = resolve('.local/mobile-settings-ui');
await mkdir(evidence, { recursive: true });
const entry = await mkdtemp(resolve('src/client/.mobile-settings-ui-'));
const report = { presentationOnly: true, databaseAccess: false, checks: [], errors: [] };
const source = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App, ComponentsProvider, Input } from '@keeco/components/basic';
import { SettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { NavigationIcon } from '@keeco/shared/icons/NavigationIcon';
import { settingsGroups } from '../app/settings/settingsNavigation';
import ProfileDeviceConnections from '../app/pages/ProfileDeviceConnections';
import ProfileDevicesSection from '../app/pages/ProfileDevicesSection';
import '@keeco/components/basic/reset.css';
import '@keeco/components/basic/foundations.css';
import '../app/styles.css';
import { setupI18n } from '../shared/domain/i18n';
setupI18n();
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function Example() {
  const location = useLocation();
  const section = new URLSearchParams(location.search).get('section') || 'about';
  const items = settingsGroups.flatMap(group => group.items)
    .filter(item => ['general', 'account', 'devices', 'about'].includes(item.id))
    .map(item => ({
      ...item,
      href: location.pathname + '?section=' + item.id,
      icon: <NavigationIcon name={item.navigationIcon} active={item.id === section} size={17} />
    }));
  return <div style={{ height: '100dvh', display: 'flex', minWidth: 0 }}>
    <SettingsLayout title="设置" navigationLabel="设置分类" searchLabel="搜索设置" emptyLabel="没有匹配的设置项"
      groups={[{ label: '设置', items }]} activeId={section} toolbarRef={() => {}}>
      {section === 'devices' ? <><ProfileDeviceConnections /><ProfileDevicesSection /></> :
        section === 'account' ? <Input aria-label="账号名称" defaultValue="default" /> :
        section === 'general' ? <Input.Search aria-label="搜索配置" /> :
        <><h2>关于 KeeCo</h2><p>版本信息暂不可用</p><a href="#download">下载应用</a></>}
    </SettingsLayout>
  </div>;
}
createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={client}><ComponentsProvider><App><BrowserRouter><Example /></BrowserRouter></App></ComponentsProvider></QueryClientProvider>
);
`;
let browser;
try {
  await writeFile(
    join(entry, 'index.html'),
    '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"></head><body><div id="root"></div><script type="module" src="./entry.tsx"></script></body></html>'
  );
  await writeFile(join(entry, 'entry.tsx'), source);
  for (const [name, engine] of [
    ['chromium', chromium],
    ['webkit', webkit]
  ]) {
    browser = await engine.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true
    });
    await context.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (!path.startsWith('/api/')) return route.continue();
      if (path === '/api/v1/account/connection')
        return route.fulfill({ json: { mode: 'local', connections: [] } });
      return route.fulfill({ status: 503, json: { error: '设备信息暂时无法加载，请稍后重试。' } });
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => report.errors.push(String(error)));
    page.on('console', (event) => {
      if (event.type() === 'error') (report.consoleErrors ??= []).push(event.text());
    });
    await page.goto('http://127.0.0.1:5173/' + basename(entry) + '/index.html');
    const nav = page.getByRole('navigation', { name: '设置分类' });
    await nav.waitFor();
    for (const size of [
      { width: 320, height: 640 },
      { width: 390, height: 844 },
      { width: 844, height: 390 }
    ]) {
      await page.setViewportSize(size);
      for (const label of ['版本与帮助', '我的设备', '账号', '常规']) {
        await nav.getByRole('link', { name: label, exact: true }).click();
        await page.getByRole('heading', { name: label, level: 1, exact: true }).waitFor();
        // Wait for failed queries to exercise the real error and retry layouts.
        if (label === '我的设备')
          await page.getByText('设备信息暂时无法加载', { exact: true }).waitFor();
        const geometry = await page.evaluate(() => {
          const panel = document.querySelector('.settings-layout-panel');
          const nav = document.querySelector('.settings-layout-sidebar');
          const rect = nav.getBoundingClientRect();
          return {
            width: innerWidth,
            height: innerHeight,
            pageWidth: document.documentElement.scrollWidth,
            panelWidth: panel.clientWidth,
            contentWidth: panel.scrollWidth,
            navTop: rect.top,
            navBottom: rect.bottom,
            panelBottom: panel.getBoundingClientRect().bottom
          };
        });
        assert.ok(geometry.pageWidth <= size.width, JSON.stringify(geometry));
        assert.ok(geometry.contentWidth <= geometry.panelWidth + 1, JSON.stringify(geometry));
        assert.ok(
          geometry.navBottom <= size.height + 1 && geometry.navTop >= geometry.panelBottom - 1,
          JSON.stringify(geometry)
        );
        for (const link of await nav.getByRole('link').all()) {
          const box = await link.boundingBox();
          assert.ok(box && box.x >= 0 && box.x + box.width <= size.width + 1 && box.height >= 44);
        }
        const input = page.getByRole('textbox');
        if (await input.count()) {
          for (const scale of [12 / 14, 18 / 14]) {
            await page.evaluate(
              (value) =>
                document.documentElement.style.setProperty(
                  '--keeco-font-size-scale',
                  String(value)
                ),
              scale
            );
            assert.ok(
              await input.first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize) >= 16)
            );
          }
          await page.evaluate(() =>
            document.documentElement.style.removeProperty('--keeco-font-size-scale')
          );
        }
        await page.screenshot({
          path: join(evidence, name + '-' + size.width + '-' + encodeURIComponent(label) + '.png')
        });
      }
      report.checks.push(
        name +
          ' ' +
          size.width +
          ': four bottom destinations, contained content/errors, editable font floor'
      );
    }
    await nav.getByRole('link', { name: '我的设备', exact: true }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: '我的设备', level: 1, exact: true }).waitFor();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.evaluate(() => document.documentElement.classList.add('theme-dark'));
    await page.screenshot({ path: join(evidence, name + '-dark.png') });
    await page.setViewportSize({ width: 1280, height: 900 });
    assert.ok(
      (await nav.boundingBox()).x < (await page.locator('.settings-layout-panel').boundingBox()).x
    );
    report.checks.push(name + ': keyboard navigation and desktop sidebar');
    await context.close();
    await browser.close();
    browser = undefined;
  }
  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (error) {
  report.failure = String(error.stack ?? error);
  const page = browser?.contexts()[0]?.pages()[0];
  if (page) {
    report.visibleText = await page.locator('body').innerText();
    await page.screenshot({ path: join(evidence, 'failure.png') });
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
  await rm(entry, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
