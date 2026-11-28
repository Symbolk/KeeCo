import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { expect, test } from 'vitest';

test('paints worksheet tab colors outside the grid in the status bar', async () => {
  const css = await readFile('packages/plugins/src/modules/office/client/OfficeSuite.css', 'utf8');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 640, height: 200 },
    deviceScaleFactor: 1
  });
  try {
    const page = await context.newPage();
    // Mirrors the portal placement checked by OfficeStructuredEditors.test.tsx.
    // Keep the status bar outside the grid, as in OfficeDocumentEditor.
    const html = `<style>body{margin:0;background:white}button{width:120px;height:32px;border:0;background:white;--keeco-radius-sm:2px;--keeco-color-primary:blue}${css}</style>
      <div class="office-grid-editor"></div><div class="office-sheet-status-tabs-slot">
      <div class="office-sheet-tabs tm-option-switch"><button role="tab" aria-selected="true">Data<span aria-hidden="true" class="office-sheet-tab-indicator" style="background-color:#DE3C36"></span></button></div></div>`;
    const redPixels = async () => {
      const png = await page.getByRole('tab').screenshot();
      return page.evaluate(async (encoded) => {
        const image = new Image();
        image.src = `data:image/png;base64,${encoded}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const rows: { y: number; count: number }[] = [];
        for (let y = 0; y < canvas.height; y++) {
          let count = 0;
          for (let x = 8; x < 112; x++) {
            const i = (y * canvas.width + x) * 4;
            if (data[i] === 222 && data[i + 1] === 60 && data[i + 2] === 54) count++;
          }
          if (count) rows.push({ y, count });
        }
        return rows;
      }, png.toString('base64'));
    };
    // Confirm that the previous ancestor-scoped rules fail the pixel criterion.
    const oldCss = css.replaceAll(
      '.office-sheet-tab-indicator',
      '.office-grid-editor .office-sheet-tab-indicator'
    );
    await page.setContent(html.replace(css, oldCss));
    await page.evaluate(() => document.fonts.ready);
    expect(await redPixels()).toEqual([]);
    // The straight bar is 2px high and 2px above the tab bottom.
    const bar = [
      { y: 28, count: 104 },
      { y: 29, count: 104 }
    ];
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    expect(await redPixels()).toEqual(bar);
    await page.getByRole('tab').evaluate((tab) => tab.setAttribute('aria-selected', 'false'));
    expect(await redPixels()).toEqual(bar);
    await page.getByRole('tab').evaluate((tab) => {
      tab.querySelector('.office-sheet-tab-indicator')?.remove();
    });
    expect(await redPixels()).toEqual([]);
  } finally {
    await context.close();
    await browser.close();
  }
});
