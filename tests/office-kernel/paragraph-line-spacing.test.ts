import { expect, test } from 'vitest';
import { createPresentation } from '../../packages/plugins/src/builtin/office/kernel/src/create.js';
import {
  applyCommands,
  inspectDocument,
  openDocument
} from '../../packages/plugins/src/builtin/office/kernel/src/document.js';
import { testHost } from './host.js';

function titleOf(opened: ReturnType<typeof openDocument>) {
  return opened.model.slides[0]!.elements.find(
    (element) => element.kind === 'shape' && element.capability === 'editableVerified'
  )!;
}

test('PPT paragraph line spacing survives apply, save and reopen', () => {
  const opened = openDocument(createPresentation('行间距'), testHost);
  const element = titleOf(opened);
  const paragraphId = element.paragraphs[0]!.paragraphId;

  // The f2 certificate re-reads a:pPr after the write; lnSpc stores the
  // multiple as a:spcPct, so the postcondition must read spcPct, not spcPts.
  const spaced = applyCommands(
    opened,
    [{ type: 'setParagraphProps', elementId: element.elementId, paragraphId, lineSpacingPercent: 150 }],
    testHost
  );
  expect(spaced.certificate.f2).toBe('pass');

  const reopened = openDocument(spaced.output, testHost);
  const view = inspectDocument(reopened).slides[0]!.elements.find(
    (item) => item.elementId === element.elementId
  )!;
  expect(view.paragraphs[0]!.lineSpacing).toBe(1.5);
  expect(view.paragraphs[0]!.text).toBe(element.paragraphs[0]!.text);

  // Re-applying the same multiple stays a passing no-op, and a different
  // multiple rewrites the stored value.
  const again = applyCommands(
    reopened,
    [{ type: 'setParagraphProps', elementId: element.elementId, paragraphId, lineSpacingPercent: 150 }],
    testHost
  );
  expect(again.certificate.f2).toBe('pass');
  const doubled = applyCommands(
    reopened,
    [{ type: 'setParagraphProps', elementId: element.elementId, paragraphId, lineSpacingPercent: 200 }],
    testHost
  );
  expect(doubled.certificate.f2).toBe('pass');
  const doubledView = inspectDocument(
    openDocument(doubled.output, testHost)
  ).slides[0]!.elements.find((item) => item.elementId === element.elementId)!;
  expect(doubledView.paragraphs[0]!.lineSpacing).toBe(2);
});
