import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import { expect } from 'vitest';

/** Connect the production session UI exclusively to the running isolated Harness. */
export async function verifyBusinessSessionUI(input: {
  root: string;
  uiPort: number;
  port: number;
  cookieName: string;
  token: string;
  sessionId: string;
  workflowId: string;
}) {
  const output = resolve('.local/business-session');
  await mkdir(output, { recursive: true });
  const errors: string[] = [];
  const report = { passed: false, cleaned: false, realModel: false, fullSessionUI: true, errors };
  const vite = await createServer({
    root: resolve('src/client'),
    configFile: resolve('src/client/vite.config.ts'),
    cacheDir: join(input.root, 'session-vite'),
    server: {
      host: '127.0.0.1',
      port: input.uiPort,
      strictPort: true,
      hmr: false,
      watch: null,
      proxy: {
        '/api': { target: `http://127.0.0.1:${input.port}`, changeOrigin: false, ws: true },
        '/platform-config.json': { target: `http://127.0.0.1:${input.port}`, changeOrigin: false },
        '/docs': { target: `http://127.0.0.1:${input.port}`, changeOrigin: false }
      }
    }
  });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let page: Page | undefined;
  try {
    await vite.listen();
    const origin = vite.resolvedUrls!.local[0]!;
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addCookies([{ name: input.cookieName, value: input.token, url: origin }]);
    page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}session/${input.sessionId}`);
    const workflowTab = page.getByRole('tab', { name: '自然语言能力草稿' });
    await workflowTab.waitFor({ timeout: 45000 });
    await workflowTab.click();
    await page.getByRole('button', { name: '导出技能', exact: true }).waitFor();
    expect(
      await page.getByLabel('能力草稿').getByText('业务结果已核验', { exact: true }).count()
    ).toBe(2);
    await page.screenshot({ path: join(output, 'session-desktop.png'), fullPage: true });
    await page.getByRole('tab', { name: '浏览器', exact: true }).click();
    const history = page.getByLabel('操作记录', { exact: true });
    await history.getByText('结果已核验', { exact: true }).first().waitFor();
    expect(await history.locator('li[data-status="verified"]').count()).toBe(4);
    await page.getByLabel('画面', { exact: true }).locator('img').waitFor();
    await page.screenshot({ path: join(output, 'browser-desktop.png'), fullPage: true });
    await workflowTab.click();
    await page.getByRole('button', { name: '在会话中修改', exact: true }).click();
    const composer = page.locator('textarea').filter({ visible: true }).last();
    await composer.waitFor();
    expect(await composer.inputValue()).toContain(input.workflowId);
    await page.reload();
    await workflowTab.waitFor();
    await workflowTab.click();
    await page.getByRole('button', { name: '导出技能', exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(output, 'session-mobile.png'), fullPage: true });
    expect(errors).toEqual([]);
    report.passed = true;
  } catch (error) {
    if (page) {
      await page.screenshot({ path: join(output, 'failure.png'), fullPage: true }).catch(() => {});
      await writeFile(
        join(output, 'failure.txt'),
        await page
          .locator('body')
          .innerText()
          .catch(() => 'page unavailable')
      );
    }
    throw error;
  } finally {
    await browser?.close();
    await vite.close();
    report.cleaned = true;
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
  }
}
