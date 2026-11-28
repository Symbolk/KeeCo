import { afterAll, beforeAll, expect, test } from 'vitest';
import { build } from 'esbuild';
import { chromium, type Browser } from 'playwright';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { resolve } from 'node:path';

let browser: Browser;
let server: Server;
let origin: string;

beforeAll(async () => {
  const bundle = await build({
    entryPoints: ['tests/fixtures/kee-composer.tsx'],
    bundle: true,
    write: false,
    outfile: 'fixture.js',
    format: 'iife',
    jsx: 'automatic',
    conditions: ['browser'],
    loader: { '.svg': 'dataurl', '.png': 'dataurl' },
    alias: {
      '@keeco/shared': resolve('src/client/shared'),
      '@keeco/components': resolve('src/client/components')
    },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' }
  });
  const script = bundle.outputFiles.find((file) => file.path.endsWith('.js'))!.text;
  const css = bundle.outputFiles.find((file) => file.path.endsWith('.css'))!.text;
  server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}\nbody{margin:0}*{box-sizing:border-box}</style><div id="root"></div><script>${script}</script>`
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test address');
  origin = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ headless: true });
});

afterAll(async () => {
  await browser?.close();
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function resolveCssColor(page: import('playwright').Page, expression: string) {
  return page.evaluate((value) => {
    const probe = document.createElement('span');
    probe.style.color = value;
    document.querySelector('.kee-home')!.append(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    return resolved;
  }, expression);
}

test.each(['light', 'dark'])(
  'Kee %s composer uses one focus surface without outlining the textarea',
  async (mode) => {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 600 },
      deviceScaleFactor: 1
    });
    try {
      await page.goto(`${origin}/?mode=${mode}`);
      const input = page.getByRole('textbox', { name: 'message' });
      await input.waitFor();
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.compatMode)).toBe('CSS1Compat');

      const composer = page.locator('.agent-input-composer');
      expect(await composer.getAttribute('data-mobile')).toBeNull();

      const surface = page.locator('.agent-home-composer');
      const unfocusedBorder = await surface.evaluate((el) => getComputedStyle(el).borderTopColor);

      await input.focus();
      await input.fill('测试输入');
      // The rounded composer owns focus feedback; the inner textarea must not draw another box.
      expect(await input.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
      expect(await input.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px');
      await expect
        .poll(() => surface.evaluate((el) => getComputedStyle(el).borderTopColor))
        .not.toBe(unfocusedBorder);

      await page.keyboard.press('Tab');
      const add = page.getByRole('button', { name: '添加' });
      expect(await add.evaluate((el) => el === document.activeElement)).toBe(true);
      expect(await add.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');

      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      const summary = page.locator('.keeco-disclosure-summary');
      expect(await summary.evaluate((el) => el === document.activeElement)).toBe(true);
      expect(await summary.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
      const primaryColor = await resolveCssColor(page, 'var(--ant-color-primary)');
      const keeInkColor = await resolveCssColor(page, 'var(--kee-ink)');
      expect(primaryColor).not.toBe(keeInkColor);
      expect(await summary.evaluate((el) => getComputedStyle(el).outlineColor)).toBe(primaryColor);

      const selectedOption = page.getByRole('option', { name: '已选项' });
      const plainOption = page.getByRole('option', { name: '普通项' });
      expect(await selectedOption.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
      await plainOption.hover();
      expect(await plainOption.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');

      await page.keyboard.press('Tab');
      expect(await selectedOption.evaluate((el) => el === document.activeElement)).toBe(true);
      expect(await selectedOption.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe(
        'solid'
      );
      expect(await selectedOption.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');
      expect(await selectedOption.evaluate((el) => getComputedStyle(el).outlineOffset)).toBe(
        '-2px'
      );
      expect(await selectedOption.evaluate((el) => getComputedStyle(el).outlineColor)).toBe(
        primaryColor
      );

      await input.focus();
      await page.keyboard.press('Shift+Tab');
      const outside = page.locator('#outside');
      expect(await outside.evaluate((el) => el === document.activeElement)).toBe(true);
      expect(await outside.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
      expect(await outside.evaluate((el) => getComputedStyle(el).outlineColor)).toBe(keeInkColor);
      await expect
        .poll(() => surface.evaluate((el) => getComputedStyle(el).borderTopColor))
        .toBe(unfocusedBorder);
      expect(await input.inputValue()).toBe('测试输入');
    } finally {
      await page.close();
    }
  }
);

test.each(['light', 'dark'])(
  'Kee %s composer keeps compact [data-mobile] focus styling at 390x844',
  async (mode) => {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1
    });
    try {
      await page.goto(`${origin}/?mode=${mode}`);
      const input = page.getByRole('textbox', { name: 'message' });
      await input.waitFor();
      await page.evaluate(() => document.fonts.ready);

      const composer = page.locator('.agent-input-composer');
      expect(await composer.getAttribute('data-mobile')).toBe('');

      const surface = page.locator('.agent-home-composer');
      const unfocusedBorder = await surface.evaluate((el) => getComputedStyle(el).borderTopColor);

      await input.focus();
      expect(await input.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
      expect(await input.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('6px');
      await expect
        .poll(() => surface.evaluate((el) => getComputedStyle(el).borderTopColor))
        .not.toBe(unfocusedBorder);

      await page.keyboard.press('Shift+Tab');
      expect(await page.locator('#outside').evaluate((el) => el === document.activeElement)).toBe(
        true
      );
      await expect
        .poll(() => surface.evaluate((el) => getComputedStyle(el).borderTopColor))
        .toBe(unfocusedBorder);
    } finally {
      await page.close();
    }
  }
);

test.each([
  { label: 'desktop', viewport: { width: 1280, height: 600 }, expectedMobile: null },
  { label: 'compact [data-mobile]', viewport: { width: 390, height: 844 }, expectedMobile: '' }
])(
  'Kee composer shows forced-colors outer outline without outlining the textarea ($label)',
  async ({ viewport, expectedMobile }) => {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
      forcedColors: 'active'
    });
    const page = await context.newPage();
    try {
      await page.goto(`${origin}/?mode=light`);
      const input = page.getByRole('textbox', { name: 'message' });
      await input.waitFor();
      await page.evaluate(() => document.fonts.ready);

      const composer = page.locator('.agent-input-composer');
      expect(await composer.getAttribute('data-mobile')).toBe(expectedMobile);

      const surface = page.locator('.agent-home-composer');
      expect(await surface.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');

      await input.focus();
      expect(await input.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
      await expect
        .poll(() => surface.evaluate((el) => getComputedStyle(el).outlineStyle))
        .toBe('solid');
      expect(await surface.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');

      await page.keyboard.press('Tab');
      const add = page.getByRole('button', { name: '添加' });
      expect(await add.evaluate((el) => el === document.activeElement)).toBe(true);
      expect(await add.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
      expect(await add.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');
      await expect
        .poll(() => surface.evaluate((el) => getComputedStyle(el).outlineStyle))
        .toBe('none');

      const selectedOption = page.getByRole('option', { name: '已选项' });
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      expect(await selectedOption.evaluate((el) => el === document.activeElement)).toBe(true);
      expect(await selectedOption.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe(
        'solid'
      );
      expect(await selectedOption.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');
      expect(await selectedOption.evaluate((el) => getComputedStyle(el).outlineOffset)).toBe(
        '-2px'
      );

      await input.focus();
      await expect
        .poll(() => surface.evaluate((el) => getComputedStyle(el).outlineStyle))
        .toBe('solid');
      await page.keyboard.press('Shift+Tab');
      expect(await page.locator('#outside').evaluate((el) => el === document.activeElement)).toBe(
        true
      );
      await expect
        .poll(() => surface.evaluate((el) => getComputedStyle(el).outlineStyle))
        .toBe('none');
    } finally {
      await context.close();
    }
  }
);

test.each([
  { name: 'desktop', viewport: { width: 1280, height: 600 }, touch: false },
  { name: 'mobile', viewport: { width: 390, height: 640 }, touch: true }
])('the $name Add menu leaves the composer clickable', async ({ viewport, touch }) => {
  const page = await browser.newPage({ viewport, hasTouch: touch, isMobile: touch });
  try {
    await page.goto(origin + '/?add-menu');
    const input = page.getByRole('textbox', { name: 'message' });
    const trigger = page.locator('.agent-home-extension-trigger');
    const add = page.getByRole('listbox');
    await input.fill('未发送草稿');
    await trigger.click();
    await add.waitFor();

    expect((await add.boundingBox())!.y + (await add.boundingBox())!.height).toBeLessThan(
      (await input.boundingBox())!.y
    );
    expect(await input.evaluate((element) => element === document.activeElement)).toBe(true);
    if (!touch) {
      await page.keyboard.press('ArrowDown');
      const firstOption = add.getByRole('option').first();
      expect(await firstOption.evaluate((element) => element === document.activeElement)).toBe(
        true
      );
      expect(await add.getByRole('option', { name: '示例技能 34' }).count()).toBe(1);
      expect(
        await add
          .locator('.agent-home-palette-groups')
          .evaluate((el) => el.scrollHeight > el.clientHeight)
      ).toBe(true);
    }

    await input.click({ timeout: 3000 });
    await page.keyboard.press('End');
    await page.keyboard.insertText('继续输入');
    expect(await input.inputValue()).toBe('未发送草稿继续输入');
    await add.waitFor({ state: 'hidden' });
  } finally {
    await page.close();
  }
});
