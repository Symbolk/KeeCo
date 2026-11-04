import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Page } from 'playwright';

/** Inspect the same actual pending Office approval in its two shared UI hosts. */
export async function verifyApprovalCardLayout(page: Page, evidence: string) {
  const sessionUrl = page.url();
  const origin = new URL(sessionUrl).origin;
  const checks = [];
  for (const surface of ['session', 'home']) {
    await page.goto(surface === 'home' ? origin : sessionUrl);
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      const card = page
        .locator(
          surface === 'home'
            ? '.home-pending-approval'
            : '.sess-composer .sess-dock[data-kind="approval"]'
        )
        .first();
      await card.waitFor();
      const approve = card.getByRole('button', { name: '仅本次允许', exact: true });
      await approve.waitFor();
      await approve.focus();
      await page.waitForTimeout(300);
      assert.match(await card.locator('.sess-dock-title').innerText(), /\.pptx\b/i);
      assert.equal(await card.locator('.sess-dock-changes').count(), 0);
      const layout = await card.evaluate((element) => {
        const dock = element.matches('.sess-dock') ? element : element.querySelector('.sess-dock')!;
        const composer = dock
          .closest('.agent-input-composer')
          ?.querySelector('.agent-home-composer');
        const buttons = [...element.querySelectorAll('button')].filter((button) =>
          ['拒绝', '仅本次允许', '允许本任务'].includes(button.textContent?.trim() ?? '')
        );
        return {
          buttons: buttons.map((button) => {
            const bounds = button.getBoundingClientRect();
            return {
              text: button.textContent,
              hit: button.contains(
                document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
              )
            };
          }),
          separate:
            !composer ||
            dock.getBoundingClientRect().bottom <= composer.getBoundingClientRect().top,
          background: getComputedStyle(element).backgroundColor,
          innerBackground: getComputedStyle(dock).backgroundColor,
          bottomBorder: getComputedStyle(dock).borderBottomWidth,
          overflow: document.documentElement.scrollWidth > innerWidth + 1
        };
      });
      assert(layout.buttons.length >= 2 && layout.buttons.every((button) => button.hit));
      assert(!layout.overflow);
      if (surface === 'session') {
        assert(layout.separate, JSON.stringify(layout));
        assert.equal(layout.bottomBorder, '1px');
      } else assert.equal(layout.innerBackground, 'rgba(0, 0, 0, 0)');
      checks.push({ surface, width, ...layout });
      await page.screenshot({
        path: join(evidence, `approval-layout-${surface}-${width}.png`),
        fullPage: true
      });
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(sessionUrl);
  return checks;
}
