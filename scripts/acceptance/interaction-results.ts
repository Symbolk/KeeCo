import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Page } from 'playwright';

export async function verifyInteractionResults(page: Page, evidence: string, expected: number) {
  await page.getByLabel('授权结果', { exact: true }).first().waitFor();
  assert.equal(await page.locator('.sess-approval-receipt').count(), expected);
  assert.equal(await page.locator('.sess-question-receipt').count(), 1);
  const checks = [];
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const kind of ['question', 'approval']) {
      const card = page.locator(`.sess-${kind}-receipt`).first();
      await card.scrollIntoViewIfNeeded();
      const layout = await card.evaluate((element) => {
        const label = element.querySelector('.sess-interaction-kind');
        const title = element.querySelector('.sess-interaction-result-title')!;
        const answer = element.querySelector('.sess-interaction-result-answer')!;
        const box = element.getBoundingClientRect();
        const tag = label?.getBoundingClientRect();
        const heading = title.getBoundingClientRect();
        return {
          label: label?.textContent ?? null,
          result: answer.textContent,
          aligned: !tag || Math.abs(tag.top - heading.top) < 2,
          separated: !tag || heading.right <= tag.left,
          contained: !tag || (tag.right <= box.right && tag.left >= box.left),
          resultBelow:
            answer.getBoundingClientRect().top >=
            Math.max(heading.bottom, tag?.bottom ?? heading.bottom),
          overflow: document.documentElement.scrollWidth > innerWidth + 1
        };
      });
      assert.equal(layout.label, kind === 'question' ? null : '授权');
      if (kind === 'approval') assert.equal(layout.result, '已允许');
      assert(
        layout.aligned &&
          layout.separated &&
          layout.contained &&
          layout.resultBelow &&
          !layout.overflow,
        JSON.stringify(layout)
      );
      checks.push({ width, kind, ...layout });
      await card.screenshot({ path: join(evidence, `result-${kind}-${width}.png`) });
    }
    await page.screenshot({
      path: join(evidence, `interaction-results-${width}.png`),
      fullPage: true
    });
  }
  return checks;
}
