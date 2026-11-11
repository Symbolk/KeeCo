/* global window, document, innerWidth */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { generatePeerCertificate } from '@keeco/connections';
import { deviceConnectionCard } from '@keeco/contracts';

// This fixture intercepts every API. It never connects to a business database or daily cookies.
const require = createRequire(resolve('src/client/package.json'));
const { createServer } = await import(require.resolve('vite'));
const { default: react } = await import(require.resolve('@vitejs/plugin-react'));
const client = resolve('src/client');
const output = resolve(process.argv[2] || '.local/profile-card-logo');
await mkdir(output, { recursive: true });
const fixture = await mkdtemp(resolve('.local/connection-card-ui-'));
const report = {
  passed: false,
  cleaned: false,
  checks: [],
  pageErrors: [],
  physicalCamera: false,
  apiFixture: true,
  modelCalls: 0
};
let server, browser;
try {
  const entry = join(fixture, 'entry.tsx');
  const auth = join(fixture, 'auth.ts');
  const host = join(fixture, 'host.ts');
  await writeFile(
    auth,
    `export const LOGIN_CONTINUE_PATH='/login/continue'; export const useAuth=()=>({status:'authenticated',user:{id:'member',accountId:'019f5aa0-1234-7000-8000-123456789abf',name:'本人',email:'me@example.test'}}); export const useCan=()=>false; export const useAuthChallenge=()=>({requestLogin:()=>{}});`
  );
  await writeFile(host, `export const withHostFeature=C=>C;`);
  await writeFile(
    entry,
    `
import {themePackagePalette} from '${client}/shared/theme.ts';
import {createComponentThemeStyle} from '${client}/components/basic/themeStyle.ts';
import {applyThemeToDocument} from '${client}/shared/themeDom.ts';
import '${client}/components/basic/reset.css';
import '${client}/components/basic/foundations.css';
let setFixtureTheme=()=>{}; window.__setTheme=(mode)=>{applyThemeToDocument(createComponentThemeStyle(themePackagePalette('default',mode),mode),mode);setFixtureTheme(mode);}; window.__setTheme('light');
import {AuthContext} from '${client}/shared/auth/AuthContext.tsx';
import {useAuth as fixtureAuth} from '${auth}';
import React from 'react'; import {ConfigProvider,theme} from 'antd'; import {createRoot} from 'react-dom/client'; import {MemoryRouter} from 'react-router-dom';
import ConnectionCardPage from '${client}/app/pages/ConnectionCardPage.tsx';
import {SettingsCenter} from '${client}/app/settings/SettingsCenter.tsx';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {setupI18n} from '${client}/shared/i18n.ts'; await setupI18n('zh-CN');
import {SystemScanDialog} from '${client}/shared/scan/SystemScanDialog.tsx';
import {MobileHomeActions} from '${client}/app/desktop/MobileHomeActions.tsx';
import '${client}/app/workspace/MobileNavigation.css';
import {AccountConnectionCode} from '${client}/app/pages/AccountConnectionCode.tsx';
import DeviceAuthorizationPage from '@keeco/plugins/builtin/connections/client/DeviceAuthorizationPage';
const view=new URLSearchParams(location.search).get('view');
function Fixture(){const [mode,setMode]=React.useState('light');setFixtureTheme=setMode;return <ConfigProvider theme={{algorithm:mode==='dark'?theme.darkAlgorithm:theme.defaultAlgorithm}}><AuthContext.Provider value={{...fixtureAuth(),refreshUser:async()=>null,logout:()=>{}}}><MemoryRouter initialEntries={['/profile']}><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>{(view==='card'||view==='cloud')?<SettingsCenter><ConnectionCardPage/></SettingsCenter>:<SystemScanDialog open startCamera={false} onClose={()=>{window.__closed=true}}/>}</QueryClientProvider></MemoryRouter></AuthContext.Provider></ConfigProvider>;} createRoot(document.getElementById('root')).render(<Fixture/>);
`
  );
  const html = `<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:system-ui;background:var(--app-surface);color:var(--app-text)}*{box-sizing:border-box}</style></head><body><div id="root"></div><script type="module" src="/@fs/${entry}"></script></body></html>`;
  server = await createServer({
    configFile: false,
    root: client,
    cacheDir: join(fixture, 'cache'),
    plugins: [
      react(),
      {
        name: 'isolated-scan',
        configureServer(vite) {
          vite.middlewares.use('/__scan', async (_req, res) => {
            res.setHeader('Content-Type', 'text/html');
            res.end(await vite.transformIndexHtml('/__scan', html));
          });
        }
      }
    ],
    optimizeDeps: {
      entries: [entry],
      include: [
        'antd',
        '@ant-design/icons',
        'i18next',
        'react-i18next',
        'lucide-react',
        'zod',
        'web-vitals'
      ]
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: [
        { find: /^@keeco\/shared\/auth$/, replacement: auth },
        { find: '@keeco/shared/host/HostFeatureBoundary', replacement: host },
        { find: /^@keeco\/components\/(.+)$/, replacement: `${client}/components/$1` },
        ...['api', 'branding', 'domain', 'hooks', 'sandbox', 'shell', 'telemetry', 'theme'].map(
          (name) => ({
            find: new RegExp(`^@keeco/shared/${name}$`),
            replacement: `${client}/shared/${name}/index.ts`
          })
        ),
        {
          find: '@keeco/shared/branding/provider',
          replacement: `${client}/shared/branding/provider/index.ts`
        },
        { find: /^@keeco\/shared\/(.+)$/, replacement: `${client}/shared/$1` }
      ]
    },
    server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [resolve('.')] } }
  });
  await server.listen();
  const origin = server.resolvedUrls.local[0].replace(/\/$/, '');

  const deviceId = '019f5aa0-1234-7000-8000-123456789abd';
  const phoneId = '019f5aa0-1234-7000-8000-123456789abe';
  const certificate = (await generatePeerCertificate(deviceId)).certificate;
  const peerCode = Buffer.from(
    JSON.stringify({
      version: 1,
      invitationId: '019f5aa0-1234-7000-8000-123456789abc',
      deviceId,
      secret: 'x'.repeat(43),
      certificate,
      endpoint: 'https://192.168.1.2:9000',
      expiresAt: '2030-01-01T00:00:00.000Z',
      label: '办公电脑'
    })
  ).toString('base64url');
  const cardCode = deviceConnectionCard(peerCode, 'https://company.example');
  browser = await chromium.launch({ headless: true });
  for (const alreadyConnected of [true, false]) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2
    });
    let linked = alreadyConnected,
      joined = false,
      approved = false;
    let computerPrepared = false,
      phonePrepared = false;
    const calls = [];
    await context.addInitScript((value) => {
      window.__keecoCodeScanner = {
        scan: async () => ({ status: 'scanned', value }),
        cancel: () => {}
      };
    }, cardCode);
    await context.route('**/*', async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const path = url.pathname;
      const issuer = (request.headers().referer || '').includes('view=card');
      calls.push({ path, issuer });
      const ok = (data) =>
        route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
      if (path === '/api/v1/account/login-methods')
        return ok({
          accountId: '019f5aa0-1234-7000-8000-123456789abf',
          passwordEnabled: false,
          localDefault: true,
          external: []
        });
      if (path === '/api/v1/account/connection')
        return ok({
          mode: 'local',
          connections:
            issuer || linked
              ? [
                  {
                    id: 'connection',
                    accountId: 'account',
                    baseUrl: 'https://company.example',
                    state: 'connected',
                    availability: 'available',
                    enterprises: [{ id: 'company', name: '示例企业' }]
                  }
                ]
              : []
        });
      if (path.endsWith('/authorization/start'))
        return ok({
          userCode: 'ABCD-1234-EFGH-5678',
          verificationUrl: 'https://company.example/device/authorize',
          expiresAt: '2030-01-01T00:00:00Z'
        });
      if (path.endsWith('/authorization/status'))
        return ok({ state: linked ? 'connected' : 'pending' });
      if (path.endsWith('/lan/status') || path.endsWith('/lan/prepare')) {
        if (path.endsWith('/prepare')) {
          if (issuer) computerPrepared = true;
          else phonePrepared = true;
        }
        return ok({
          available: true,
          listener: (issuer ? computerPrepared : phonePrepared) ? 'listening' : 'off',
          device: {
            deviceId: issuer ? deviceId : phoneId,
            label: issuer ? '办公电脑' : '我的手机'
          },
          settings: null,
          pairs: joined
            ? [
                {
                  id: 'pair',
                  peerDeviceId: issuer ? phoneId : deviceId,
                  label: issuer ? '我的手机' : '办公电脑',
                  direction: issuer ? 'incoming' : 'outgoing',
                  state: approved ? 'paired' : 'pending',
                  acknowledged: approved,
                  fingerprint: 'verified-fingerprint',
                  verificationCode: '12345 23456 34567 45678 56789'
                }
              ]
            : []
        });
      }
      if (path.endsWith('/invite'))
        return ok({ code: peerCode, expiresAt: '2030-01-01T00:00:00Z' });
      if (path.endsWith('/preview'))
        return ok({
          label: '办公电脑',
          fingerprint: 'verified-fingerprint',
          endpoint: 'https://192.168.1.2:9000',
          expiresAt: '2030-01-01T00:00:00Z'
        });
      if (path.endsWith('/join')) {
        joined = true;
        return ok({ pairingId: 'pair' });
      }
      if (path.endsWith('/decide')) {
        approved = JSON.parse(request.postData()).approve;
        return ok({ ok: true });
      }
      if (path.endsWith('/sync')) return ok({ ok: true });
      return route.fulfill({ status: 404, json: { error: 'Isolated API not configured' } });
    });
    const desktop = await context.newPage(),
      phone = await context.newPage();
    for (const page of [desktop, phone]) {
      page.setDefaultTimeout(15000);
      page.on('pageerror', (error) => report.pageErrors.push(error.message));
    }
    await desktop.setViewportSize({ width: 1280, height: 850 });
    await desktop.goto(`${origin}/__scan?view=card`);
    await desktop.getByText('办公电脑', { exact: true }).waitFor();
    assert.equal(await desktop.locator('.profile-card-account > summary').count(), 0);
    assert.equal(
      calls.some((call) => /\/lan\/(prepare|invite)$/.test(call.path)),
      false
    );
    await desktop.getByRole('button', { name: '添加设备', exact: true }).focus();
    await desktop.keyboard.press('Enter');
    await desktop.getByRole('heading', { name: '企业', exact: true }).waitFor();
    assert.equal(
      await desktop
        .getByRole('navigation', { name: '设置分类' })
        .getByRole('link', { name: '账号' })
        .count(),
      1
    );
    assert.equal(await desktop.getByRole('link', { name: '账号与企业', exact: true }).count(), 0);
    assert.equal(
      await desktop.getByRole('button', { name: '显示新的二维码', exact: true }).count(),
      0
    );
    await desktop.locator('.connection-qr image').waitFor();
    assert.equal(await desktop.getByRole('combobox').count(), 0);
    await desktop.screenshot({
      path: join(output, `desktop-card-${alreadyConnected}.png`),
      animations: 'disabled'
    });
    if (!joined)
      await desktop.locator('.connection-card-page').screenshot({
        path: join(output, `profile-overview-${alreadyConnected}.png`),
        animations: 'disabled'
      });
    await desktop.setViewportSize({ width: 1076, height: 710 });
    await desktop.screenshot({
      path: join(output, `reference-${alreadyConnected}.png`),
      animations: 'disabled'
    });
    for (const width of [390, 320]) {
      await desktop.setViewportSize({ width, height: 850 });
      assert.equal(
        await desktop.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true
      );
      const qrBox = await desktop.locator('.ant-qrcode').boundingBox();
      assert.ok(qrBox && qrBox.y + qrBox.height <= 850, 'QR visible in first viewport');
      await desktop.screenshot({
        path: join(output, `profile-${alreadyConnected}-${width}.png`),
        animations: 'disabled'
      });
      await desktop
        .locator('.ant-qrcode')
        .screenshot({ path: join(output, `qr-${alreadyConnected}-${width}.png`) });
    }
    await desktop.setViewportSize({ width: 1280, height: 850 });
    await desktop
      .locator('.ant-qrcode')
      .screenshot({ path: join(output, `qr-${alreadyConnected}.png`) });
    await phone.goto(`${origin}/__scan?view=peer`);
    await phone.getByRole('button', { name: '扫一扫', exact: true }).click();
    await phone.getByText('办公电脑', { exact: true }).waitFor();
    assert.equal(await phone.getByRole('checkbox').count(), alreadyConnected ? 0 : 1);
    await phone.getByRole('button', { name: '确认连接', exact: true }).click();
    if (!alreadyConnected) {
      await phone.getByRole('link', { name: '登录并确认' }).waitFor();
      assert.equal(joined, false);
      await phone.getByRole('link', { name: '登录并确认' }).scrollIntoViewIfNeeded();
      await phone.waitForFunction(
        () => !document.querySelector('[class*=zoom-enter], [class*=zoom-appear]')
      );
      await phone.screenshot({
        path: join(output, 'phone-authorization.png'),
        animations: 'disabled'
      });
      linked = true;
    }
    await phone.getByText('配对申请已发送，请在对方设备确认。', { exact: true }).waitFor();
    await desktop.getByRole('button', { name: '一致，允许连接' }).waitFor();
    await desktop.getByText('12345 23456 34567 45678 56789', { exact: true }).waitFor();
    await phone.getByText('12345 23456 34567 45678 56789', { exact: true }).waitFor();
    await phone.screenshot({
      path: join(output, `phone-verification-${alreadyConnected}.png`),
      animations: 'disabled'
    });
    await desktop.screenshot({
      path: join(output, `desktop-request-${alreadyConnected}.png`),
      animations: 'disabled'
    });
    await desktop.getByRole('button', { name: '一致，允许连接' }).click();
    await phone.getByText('设备已连接', { exact: true }).waitFor();
    await desktop.locator('.ant-qrcode').waitFor();
    assert.ok(calls.filter((call) => call.issuer && call.path.endsWith('/invite')).length >= 2);
    assert.equal(computerPrepared && phonePrepared, true);
    assert.equal(
      calls.some((call) => call.path.endsWith('/interfaces') || call.path.endsWith('/configure')),
      false
    );
    assert.equal(calls.filter((call) => call.path.endsWith('/join')).length, 1);
    assert.equal(
      calls.filter((call) => call.path.endsWith('/authorization/start')).length,
      alreadyConnected ? 0 : 1
    );
    await phone.goto(`${origin}/__scan?view=peer`);
    await phone.getByRole('button', { name: '扫一扫', exact: true }).click();
    await phone.getByText('设备已配对', { exact: true }).waitFor();
    assert.equal(computerPrepared && phonePrepared, true);
    assert.equal(
      calls.some((call) => call.path.endsWith('/interfaces') || call.path.endsWith('/configure')),
      false
    );
    assert.equal(calls.filter((call) => call.path.endsWith('/join')).length, 1);
    for (const width of [390, 320]) {
      await desktop.setViewportSize({ width, height: 850 });
      assert.equal(
        await desktop.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true
      );
      await desktop.screenshot({
        path: join(output, `card-${alreadyConnected}-${width}.png`),
        animations: 'disabled'
      });
    }
    report.checks.push({
      alreadyConnected,
      explicitPairingStart: true,
      verificationDigitsOnBothScreens: true,
      automaticNetwork: true,
      singlePairRequest: true,
      accountAuthorizationCount: alreadyConnected ? 0 : 1,
      approvalOnCard: true,
      automaticCardRenewal: true,
      repeatedScanReused: true
    });
    await context.close();
  }
  const cloud = await browser.newContext({
    viewport: { width: 1280, height: 850 },
    deviceScaleFactor: 2
  });
  const cloudCalls = [];
  await cloud.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://company.example') return route.abort();
    if (!url.pathname.startsWith('/api/'))
      return route.fulfill({
        response: await route.fetch({ url: origin + url.pathname + url.search })
      });
    cloudCalls.push(url.pathname);
    const ok = (data) => route.fulfill({ json: data });
    if (url.pathname === '/api/v1/account/connection')
      return ok({ mode: 'cloud', connections: [] });
    if (url.pathname === '/api/v1/account/login-methods')
      return ok({
        accountId: '019f5aa0-1234-7000-8000-123456789abf',
        passwordEnabled: true,
        localDefault: false,
        external: []
      });
    if (url.pathname === '/api/v1/account/contexts')
      return ok({
        accountId: '019f5aa0-1234-7000-8000-123456789abf',
        contexts: [
          {
            id: 'organization',
            tenantId: 'enterprise',
            kind: 'organization',
            name: '示例企业',
            state: 'active',
            requiresEnterpriseAuthentication: false
          },
          {
            id: 'pending',
            tenantId: 'team',
            kind: 'team',
            name: '待加入团队',
            state: 'invited',
            requiresEnterpriseAuthentication: true
          }
        ]
      });
    return route.fulfill({ status: 404, json: { error: 'Isolated API not configured' } });
  });
  const cloudPage = await cloud.newPage();
  cloudPage.on('pageerror', (error) => report.pageErrors.push(error.message));
  await cloudPage.goto('https://company.example/__scan?view=cloud');
  await cloudPage.locator('.profile-card-account > summary').click();
  await cloudPage.getByText('登录密码已设置', { exact: true }).waitFor();
  await cloudPage.locator('.profile-card-account > summary').click();
  await cloudPage.getByText('示例企业', { exact: true }).waitFor();
  await cloudPage.getByText('待加入', { exact: true }).waitFor();
  await cloudPage.locator('.connection-qr image').waitFor();
  assert.equal(
    cloudCalls.some((path) => path.includes('/lan/')),
    false
  );
  for (const width of [1280, 390, 320]) {
    await cloudPage.setViewportSize({ width, height: 850 });
    assert.equal(
      await cloudPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true
    );
    await cloudPage.screenshot({
      path: join(output, `cloud-${width}.png`),
      animations: 'disabled'
    });
    await cloudPage
      .locator('.connection-qr')
      .screenshot({ path: join(output, `cloud-qr-${width}.png`) });
  }
  await cloudPage.setViewportSize({ width: 1280, height: 900 });
  await cloudPage.evaluate(() => window.__setTheme('dark'));
  await cloudPage.screenshot({ path: join(output, 'cloud-dark.png'), animations: 'disabled' });
  await cloudPage.locator('.profile-card-account > summary').focus();
  await cloudPage.keyboard.press('Enter');
  await cloudPage.getByText('登录密码已设置', { exact: true }).waitFor();
  await cloudPage.keyboard.press('Enter');
  assert.equal(await cloudPage.locator('.profile-card-account').getAttribute('open'), null);
  await cloud.close();
  report.checks.push({
    cloudProfile: true,
    ownLoginMethods: true,
    membershipStates: true,
    noDeviceListener: true
  });
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} finally {
  await browser?.close();
  await server?.close();
  await rm(fixture, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
}
console.log(JSON.stringify(report));
