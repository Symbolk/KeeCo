import { afterAll, beforeAll, expect, test } from 'vitest';
import { build } from 'esbuild';
import { chromium, type Browser } from 'playwright';
import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';

let browser: Browser;
let server: Server;
let origin: string;
beforeAll(async () => {
  const bundle = await build({
    entryPoints: ['tests/fixtures/ppt-text-editor.tsx'],
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    conditions: ['browser'],
    define: { 'process.env.NODE_ENV': '"production"' }
  });
  const css = await readFile('packages/plugins/src/builtin/office/client/OfficeEditor.css', 'utf8');
  const html = `<style>${css}\nbody{margin:0}.office-ppt-scene{width:100%;height:100%}.office-ppt-text-caret{visibility:hidden}output{display:none}</style><div id="root"></div><script>${bundle.outputFiles[0]!.text}</script>`;
  server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(html);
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
  if (server)
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
});

test('keeps identical painted pixels and text nodes when toggling editing across scales and anchors', async () => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    for (const [scale, anchor, rotation] of [
      [0.5, 't', 0],
      [1, 'ctr', 0],
      [1.5, 'b', 0],
      [1, 't', 15]
    ] as const) {
      await page.goto(`${origin}/?scale=${scale}&anchor=${anchor}&rotation=${rotation}`);
      await page.locator('.office-ppt-scene text').first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      const board = page.locator('.office-ppt-board');
      const before = await board.screenshot();
      await page.evaluate(() =>
        Object.assign(window, {
          originalNodes: [...document.querySelectorAll('.office-ppt-scene text')]
        })
      );
      await page.locator('#toggle').click();
      await page.locator('[data-office-text-editor]').waitFor();
      expect(await board.screenshot()).toEqual(before);
      expect(
        await page.evaluate(() => {
          const previous = (window as unknown as { originalNodes: Element[] }).originalNodes;
          return [...document.querySelectorAll('.office-ppt-scene text')].every(
            (node, index) => node === previous[index]
          );
        })
      ).toBe(true);
      await page.locator('#toggle').click();
      expect(await board.screenshot()).toEqual(before);
    }
  } finally {
    await context.close();
  }
});

test('uses SVG hit geometry, keeps native undo through acknowledgement, and paints IME drafts', async () => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(origin);
    await page.locator('#toggle').click();
    const input = page.locator('[data-office-text-editor]');
    await input.waitFor();
    const before = await page.locator('#draft').textContent();
    await page.keyboard.insertText('新增');
    await expect.poll(() => page.locator('#draft').textContent()).toBe(`${before}新增`);
    await page.locator('#ack').click();
    await input.focus();
    await page.keyboard.press('Control+z');
    await expect.poll(() => page.locator('#draft').textContent()).toBe(before);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.imeSetComposition', {
      text: '输入法',
      selectionStart: 3,
      selectionEnd: 3
    });
    await expect.poll(() => page.locator('#composition').textContent()).toBe('true');
    await expect
      .poll(async () =>
        (await page.locator('.office-ppt-scene tspan[data-text-start]').allTextContents()).join('')
      )
      .toContain('输入法');
    await cdp.send('Input.insertText', { text: '输入法' });
    await expect.poll(() => page.locator('#composition').textContent()).toBe('false');
    await page.locator('#select').click();
    await expect.poll(() => page.locator('.office-ppt-text-selection polygon').count()).toBe(2);
    // Click a painted character, not the transparent input buffer's layout.
    const first = page.locator('.office-ppt-scene tspan[data-text-start]').first();
    const point = await first.evaluate((span) => {
      const text = span as SVGTSpanElement;
      const p = text.getStartPositionOfChar(0);
      const m = text.getScreenCTM()!;
      return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f - 5 };
    });
    await page.mouse.click(point.x, point.y);
    expect(await page.evaluate(() => document.getSelection()?.isCollapsed)).toBe(true);
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.insertText('X');
    await expect.poll(() => page.locator('#draft').textContent()).toContain('X');
  } finally {
    await context.close();
  }
});

test('copies and cuts logical text, pastes plain paragraphs, and preserves undo', async () => {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  try {
    const page = await context.newPage();
    await page.goto(origin);
    await page.locator('#toggle').click();
    const before = await page.locator('#draft').textContent();
    await page.locator('#select').click();
    await page.keyboard.press('Control+c');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('中文');
    await page.keyboard.press('Control+x');
    await expect.poll(() => page.locator('#draft').textContent()).toBe(before!.slice(2));
    await page.keyboard.press('Control+z');
    await expect.poll(() => page.locator('#draft').textContent()).toBe(before);
    await page.locator('#select').click();
    await page.evaluate(() => navigator.clipboard.writeText('粘贴\n\n尾段'));
    await page.keyboard.press('Control+v');
    await expect
      .poll(() => page.locator('#draft').textContent())
      .toBe(`粘贴\n\n尾段${before!.slice(2)}`);
    await page.keyboard.press('Control+z');
    await expect.poll(() => page.locator('#draft').textContent()).toBe(before);
  } finally {
    await context.close();
  }
});
