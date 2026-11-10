import assert from 'node:assert/strict';
import type { Page } from 'playwright';

/** Inspect actual rendered receipts and server-identified continuation messages. */
export async function verifyQuestionOrder(page: Page, messageIds: string[], required = true) {
  const result = await page.evaluate((ids) => {
    const receipts = [...document.querySelectorAll('.sess-question-receipt')];
    const messages = [...document.querySelectorAll('.sess-message[data-item-id]')].filter((node) =>
      ids.includes(node.getAttribute('data-item-id')!)
    );
    return {
      receipts: receipts.length,
      messages: messages.length,
      inSequence: receipts.every((receipt) => !!receipt.closest('[data-process-item-id]')),
      beforeContinuation: receipts.every((receipt) =>
        messages.every(
          (message) =>
            !!(receipt.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING)
        )
      )
    };
  }, messageIds);
  assert(result.receipts > 0, 'The real answer receipt is present');
  assert(result.inSequence, 'Answer receipts remain in the chronological process');
  if (required) assert(result.messages > 0, 'Real continuation content is rendered');
  assert(result.beforeContinuation, 'Every answer receipt precedes continuation content');
  return result;
}
