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
    alias: { '@keeco/shared': resolve('src/client/shared') },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' }
  });
  const script = bundle.outputFiles.find((file) => file.path.endsWith('.js'))!.text;
  const css = bundle.outputFiles.find((file) => file.path.endsWith('.css'))!.text;
  server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(
      `<!doctype html><meta charset="utf-8"><style>${css}\nbody{margin:0}*{box-sizing:border-box}</style><div id="root"></div><script>${script}</script>`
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
