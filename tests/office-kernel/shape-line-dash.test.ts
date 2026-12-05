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

test('sets an outline dash preset and round-trips it through spPr/ln', () => {
  const opened = openDocument(createPresentation('虚线'), testHost);
  const element = titleOf(opened);
  const result = applyCommands(
    opened,
    [
      {
        type: 'setElementStyle',
        elementId: element.elementId,
        lineColor: '#FF0000',
        lineDash: 'dash'
      }
    ],
    testHost
  );
  expect(result.certificate.f2).toBe('pass');

  const reopened = openDocument(result.output, testHost);
  expect(viewOf(reopened, element.elementId).lineDash).toBe('dash');
  const native = reopened.model.slides[0]!.elements.find(
    (item) => item.elementId === element.elementId
  )!;
  const ln = elementsByNs(parseXml(reopened.parts.get(native.partName)!), NS.drawing, 'ln')[0]!;
  const dash = elementsByNs(ln, NS.drawing, 'prstDash')[0]!;
  expect(attr(dash, 'val')).toBe('dash');
});

test('a dash-only change keeps an existing outline colour and width', () => {
  const opened = openDocument(createPresentation('保留'), testHost);
  const element = titleOf(opened);
  const styled = applyCommands(
    opened,
    [
      {
        type: 'setElementStyle',
        elementId: element.elementId,
        lineColor: '#00FF00',
        lineWidthPt: 2
      }
    ],
    testHost
  );
  const reopened = openDocument(styled.output, testHost);
  const next = titleOf(reopened);
  const result = applyCommands(
    reopened,
    [{ type: 'setElementStyle', elementId: next.elementId, lineDash: 'dot' }],
    testHost
  );
  expect(result.certificate.f2).toBe('pass');
  const view = viewOf(openDocument(result.output, testHost), next.elementId);
  expect(view.lineColor).toBe('#00FF00');
  expect(view.lineWidthPt).toBe(2);
  expect(view.lineDash).toBe('dot');
});

test('lineDash "solid" clears an existing dash', () => {
  const opened = openDocument(createPresentation('实线'), testHost);
  const element = titleOf(opened);
  const dashed = applyCommands(
    opened,
    [
      {
        type: 'setElementStyle',
        elementId: element.elementId,
        lineColor: '#123456',
        lineDash: 'lgDash'
      }
    ],
    testHost
  );
  const reopened = openDocument(dashed.output, testHost);
  const next = titleOf(reopened);
  expect(viewOf(reopened, next.elementId).lineDash).toBe('lgDash');
  const result = applyCommands(
    reopened,
    [{ type: 'setElementStyle', elementId: next.elementId, lineDash: 'solid' }],
    testHost
  );
  expect(result.certificate.f2).toBe('pass');
  expect(viewOf(openDocument(result.output, testHost), next.elementId).lineDash).toBeUndefined();
});

test('rejects an unknown dash preset', () => {
  const opened = openDocument(createPresentation('校验'), testHost);
  const element = titleOf(opened);
  const bad = {
    type: 'setElementStyle',
    elementId: element.elementId,
    lineDash: 'wavy'
  } as unknown as DocumentCommand;
  expect(() => validateCommands([bad])).toThrow();
});
