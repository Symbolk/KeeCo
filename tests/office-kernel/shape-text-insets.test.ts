import { expect, test } from 'vitest';
import { createPresentation } from '../../packages/plugins/src/modules/office/kernel/src/create.js';
import {
  applyCommands,
  inspectDocument,
  openDocument
} from '../../packages/plugins/src/modules/office/kernel/src/document.js';
import { validateCommands } from '../../packages/plugins/src/modules/office/kernel/src/validate-command.js';
import type { DocumentCommand } from '../../packages/plugins/src/modules/office/kernel/src/protocol.js';
import {
  parseXml,
  elementsByNs,
  attr,
  NS
} from '../../packages/plugins/src/modules/office/kernel/src/xml.js';
import { testHost } from './host.js';

function titleOf(opened: ReturnType<typeof openDocument>) {
  return opened.model.slides[0]!.elements.find(
    (element) => element.kind === 'shape' && element.capability === 'editableVerified'
  )!;
}
function viewOf(opened: ReturnType<typeof openDocument>, elementId: string) {
  return inspectDocument(opened).slides[0]!.elements.find((item) => item.elementId === elementId)!;
}
function bodyPr(opened: ReturnType<typeof openDocument>, elementId: string) {
  const native = opened.model.slides[0]!.elements.find((item) => item.elementId === elementId)!;
  const txBody = elementsByNs(parseXml(opened.parts.get(native.partName)!), NS.presentation, 'txBody')[0]!;
  return elementsByNs(txBody, NS.drawing, 'bodyPr')[0]!;
}

test('sets wide and none text-body insets and round-trips them', () => {
  const opened = openDocument(createPresentation('边距'), testHost);
  const element = titleOf(opened);
  const wide = applyCommands(
    opened,
    [{ type: 'setElementStyle', elementId: element.elementId, textInsets: 'wide' }],
    testHost
  );
  expect(wide.certificate.f2).toBe('pass');
  const reopenedWide = openDocument(wide.output, testHost);
  expect(viewOf(reopenedWide, element.elementId).textInsetsEmu).toEqual({
    left: 182880,
    top: 91440,
    right: 182880,
    bottom: 91440
  });
  expect(attr(bodyPr(reopenedWide, element.elementId), 'lIns')).toBe('182880');

  const next = titleOf(reopenedWide);
  const none = applyCommands(
    reopenedWide,
    [{ type: 'setElementStyle', elementId: next.elementId, textInsets: 'none' }],
    testHost
  );
  expect(none.certificate.f2).toBe('pass');
  const reopenedNone = openDocument(none.output, testHost);
  expect(viewOf(reopenedNone, next.elementId).textInsetsEmu).toEqual({
    left: 0,
    top: 0,
    right: 0,
    bottom: 0
  });
});

test('narrow insets are the PowerPoint default padding', () => {
  const opened = openDocument(createPresentation('窄边距'), testHost);
  const element = titleOf(opened);
  const result = applyCommands(
    opened,
    [{ type: 'setElementStyle', elementId: element.elementId, textInsets: 'narrow' }],
    testHost
  );
  expect(result.certificate.f2).toBe('pass');
  expect(viewOf(openDocument(result.output, testHost), element.elementId).textInsetsEmu).toEqual({
    left: 91440,
    top: 45720,
    right: 91440,
    bottom: 45720
  });
});

test('rejects an unknown text-inset preset', () => {
  const opened = openDocument(createPresentation('校验'), testHost);
  const element = titleOf(opened);
  const bad = {
    type: 'setElementStyle',
    elementId: element.elementId,
    textInsets: 'huge'
  } as unknown as DocumentCommand;
  expect(() => validateCommands([bad])).toThrow();
});
