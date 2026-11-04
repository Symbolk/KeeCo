import assert from 'node:assert/strict';
import type { Page } from 'playwright';

/** Observe actual DOM transitions after answering, without replacing admission or model calls. */
export async function observeAnswerQueue(page: Page) {
  const duplicateRows: string[] = [];
  await page.exposeFunction('__keecoAnswerQueueRow', (text: string) => duplicateRows.push(text));
  // Plain browser source avoids the TS runner's function-name helpers in serialized callbacks.
  const source = `(() => {
    const inspect = () => {
      for (const row of document.querySelectorAll('.sess-input-queue .sess-queue-row')) {
        if (row.getBoundingClientRect().height > 0) window.__keecoAnswerQueueRow(row.textContent || '');
      }
    };
    new MutationObserver(inspect).observe(document, {childList: true, subtree: true});
    inspect();
  })()`;
  await page.addInitScript({ content: source });
  await page.evaluate(source);
  return {
    async verify() {
      await page.waitForTimeout(50);
      assert.deepEqual(
        duplicateRows,
        [],
        'Question answers never appear as editable queued messages'
      );
      assert.equal(await page.locator('.sess-input-queue:visible .sess-queue-row').count(), 0);
      return { duplicateRows: duplicateRows.length, observingDomTransitions: true };
    }
  };
}
