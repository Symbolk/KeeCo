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

test('adds triangle arrowheads to a shape outline and round-trips them', () => {
  const opened = openDocument(createPresentation('箭头'), testHost);
  const element = titleOf(opened);
  const result = applyCommands(
    opened,
    [
      {
        type: 'setElementStyle',
        elementId: element.elementId,
        lineColor: '#FF0000',
        lineHeadEnd: 'triangle',
        lineTailEnd: 'triangle'
      }
    ],
    testHost
  );
  expect(result.certificate.f2).toBe('pass');

  const reopened = openDocument(result.output, testHost);
  const view = viewOf(reopened, element.elementId);
  expect(view.lineHeadEnd).toBe('triangle');
  expect(view.lineTailEnd).toBe('triangle');
  const native = reopened.model.slides[0]!.elements.find(
    (item) => item.elementId === element.elementId
  )!;
  const ln = elementsByNs(parseXml(reopened.parts.get(native.partName)!), NS.drawing, 'ln')[0]!;
  expect(attr(elementsByNs(ln, NS.drawing, 'headEnd')[0]!, 'type')).toBe('triangle');
  expect(attr(elementsByNs(ln, NS.drawing, 'tailEnd')[0]!, 'type')).toBe('triangle');
});

test('clearing an arrowhead with none removes only that end', () => {
  const opened = openDocument(createPresentation('清除'), testHost);
  const element = titleOf(opened);
  const withArrows = applyCommands(
    opened,
    [
      {
        type: 'setElementStyle',
        elementId: element.elementId,
        lineColor: '#123456',
        lineHeadEnd: 'triangle',
        lineTailEnd: 'triangle'
      }
    ],
    testHost
  );
  const reopened = openDocument(withArrows.output, testHost);
  const next = titleOf(reopened);
  const result = applyCommands(
    reopened,
    [{ type: 'setElementStyle', elementId: next.elementId, lineHeadEnd: 'none' }],
    testHost
  );
  expect(result.certificate.f2).toBe('pass');
  const view = viewOf(openDocument(result.output, testHost), next.elementId);
  expect(view.lineHeadEnd).toBeUndefined();
  expect(view.lineTailEnd).toBe('triangle');
  expect(view.lineColor).toBe('#123456');
});

test('an arrowhead-only change keeps an existing outline colour and width', () => {
  const opened = openDocument(createPresentation('保留'), testHost);
  const element = titleOf(opened);
  const styled = applyCommands(
    opened,
    [{ type: 'setElementStyle', elementId: element.elementId, lineColor: '#00FF00', lineWidthPt: 3 }],
    testHost
  );
  const reopened = openDocument(styled.output, testHost);
  const next = titleOf(reopened);
  const result = applyCommands(
    reopened,
    [{ type: 'setElementStyle', elementId: next.elementId, lineTailEnd: 'triangle' }],
    testHost
  );
  expect(result.certificate.f2).toBe('pass');
  const view = viewOf(openDocument(result.output, testHost), next.elementId);
  expect(view.lineColor).toBe('#00FF00');
  expect(view.lineWidthPt).toBe(3);
  expect(view.lineTailEnd).toBe('triangle');
});

test('rejects an unknown arrowhead type', () => {
  const opened = openDocument(createPresentation('校验'), testHost);
  const element = titleOf(opened);
  const bad = {
    type: 'setElementStyle',
    elementId: element.elementId,
    lineTailEnd: 'circle'
  } as unknown as DocumentCommand;
  expect(() => validateCommands([bad])).toThrow();
});
