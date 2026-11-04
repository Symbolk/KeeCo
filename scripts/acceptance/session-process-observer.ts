import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';

interface ProcessObservation {
  samples: number;
  reasoningSeen: boolean;
  proseSeen: boolean;
  failedSteps: string[];
  reordered: string[][];
  remounted: string[];
  lastOrder: string[];
}
type ObservedWindow = Window & { sessionProcessObservation: ProcessObservation };

/** Observe real browser output only; no responses or model events are substituted. */
export async function observeSessionProcess(page: Page) {
  await page.addInitScript(() => {
    const report: ProcessObservation = {
      samples: 0,
      reasoningSeen: false,
      proseSeen: false,
      failedSteps: [],
      reordered: [],
      remounted: [],
      lastOrder: []
    };
    (window as unknown as ObservedWindow).sessionProcessObservation = report;
    let previous = new Map<string, Element>();
    const observer = new MutationObserver(() => {
      const nodes = [...document.querySelectorAll('[data-process-item-id]')];
      const current = new Map(
        nodes.map((node) => [node.getAttribute('data-process-item-id')!, node])
      );
      const ids = [...current.keys()];
      const oldCommon = report.lastOrder.filter((id) => current.has(id));
      const newCommon = ids.filter((id) => previous.has(id));
      if (JSON.stringify(oldCommon) !== JSON.stringify(newCommon)) report.reordered.push(ids);
      for (const [id, node] of current) {
        if (previous.has(id) && previous.get(id) !== node && !report.remounted.includes(id))
          report.remounted.push(id);
        if (
          node.querySelector('.sess-tool-call[data-status="failed"]') &&
          !report.failedSteps.includes(id)
        )
          report.failedSteps.push(id);
      }
      report.reasoningSeen ||= !!document.querySelector('.sess-reasoning[open]');
      report.proseSeen ||= nodes.some(
        (node) =>
          !node.hasAttribute('data-final-answer') &&
          !!node.querySelector('.sess-message-bubble')?.textContent?.trim()
      );
      report.samples += 1;
      report.lastOrder = ids;
      previous = current;
    });
    observer.observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true
    });
  });
}

export async function verifySessionProcess(page: Page, evidence: string) {
  const observed = await page.evaluate(
    () => (window as unknown as ObservedWindow).sessionProcessObservation
  );
  await writeFile(join(evidence, 'process-observation.json'), JSON.stringify(observed, null, 2));
  assert(observed.samples > 5, 'Observed multiple actual streaming UI updates');
  assert(observed.reasoningSeen, 'Real model reasoning appeared during execution');
  assert(observed.proseSeen, 'Actual explanatory prose appeared in the process');
  assert(observed.failedSteps.length > 0, 'An actual failed tool remained a process step');
  assert.deepEqual(observed.reordered, [], 'Existing step order never reversed');
  assert.deepEqual(observed.remounted, [], 'Persisting previews never remounted existing steps');
  const toggle = page.getByRole('button', { name: /^处理过程/ }).last();
  assert.equal(
    await toggle.getAttribute('aria-expanded'),
    'true',
    'Settlement keeps the live process open'
  );
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await page
      .locator(`[data-process-item-id="${observed.failedSteps[0]}"]`)
      .evaluate((node) => node.scrollIntoView({ block: 'center' }));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: join(evidence, `process-${width}.png`), fullPage: true });
    await toggle.focus();
    await page.keyboard.press('Enter');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    for (const id of observed.failedSteps)
      assert(
        await page.locator(`[data-process-item-id="${id}"] .sess-tool-call`).isVisible(),
        'Failure remains readable when the process is folded'
      );
    assert(await page.locator('[data-final-answer="true"]').last().isVisible());
    await page.keyboard.press('Enter');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  }
  const before = await page
    .locator('[data-process-item-id]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-process-item-id')));
  await page.reload();
  await page.locator('[data-final-answer="true"]').last().waitFor();
  const after = await page
    .locator('[data-process-item-id]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-process-item-id')));
  assert.deepEqual(after, before, 'Reload preserves the persisted event order');
  for (const id of observed.failedSteps)
    assert(await page.locator(`[data-process-item-id="${id}"] .sess-tool-call`).isVisible());
  await page.screenshot({ path: join(evidence, 'process-reloaded.png'), fullPage: true });
  return { ...observed, keyboard: true, widths: [1440, 390, 320], reloadOrder: after };
}
