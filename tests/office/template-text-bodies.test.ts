import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { openDocument, inspectDocument, type DeckPlan } from '@keeco/office-kernel';
import { createNodeHost } from '@keeco/office-kernel/node-host';
import { pptxEngine } from '../../packages/plugins/src/builtin/office/service/src/formats-core.js';
import { OoxmlPackage } from '../../packages/plugins/src/builtin/office/service/src/ooxml-package.js';

it('fills all body frames of an actual template page atomically without changing page identities or styles', () => {
  const content = readFileSync(
    new URL(
      '../../packages/plugins/src/builtin/office/kernel/templates/weekly.pptx',
      import.meta.url
    )
  );
  const host = createNodeHost();
  const before = openDocument(content, host);
  const page = before.model.slides[1]!;
  const editable = page.elements.filter(
    (e) => e.kind === 'shape' && e.capability === 'editableVerified' && e.paragraphs.length
  );
  const title = editable.find((e) => /title/i.test(e.name))!;
  const bodies = editable.filter((e) => e !== title);
  expect(bodies).toHaveLength(2);
  const plan: DeckPlan = {
    title: 'Weekly',
    designMode: 'preserveTemplate',
    reuseTemplateSlides: true,
    slides: [
      {
        title: '目录',
        clientRef: 'page2',
        templateSlideId: page.slideId,
        titleElementId: title.elementId,
        textBodies: [
          { elementId: bodies[0]!.elementId, paragraphs: ['01 已知事实', '02 核验数据'] },
          { elementId: bodies[1]!.elementId, paragraphs: ['03 后续计划'] }
        ]
      }
    ]
  };
  const result = pptxEngine.compose(content, structuredClone(plan), host, { singleSlide: true });
  const after = inspectDocument(openDocument(result.document, host));
  expect(after.slides.map((s) => s.slideId)).toEqual(before.model.slides.map((s) => s.slideId));
  expect(new OoxmlPackage(result.document).styleDigests()).toEqual(
    new OoxmlPackage(content).styleDigests()
  );
  const text = JSON.stringify(after.slides[1]);
  expect(text).toContain('01 已知事实');
  expect(text).toContain('02 核验数据');
  expect(text).toContain('03 后续计划');
  for (const body of bodies) expect(text).not.toContain(body.paragraphs.at(-1)!.text);
  for (const elementId of [
    title.elementId,
    before.model.slides[0]!.elements[0]!.elementId,
    'missing'
  ]) {
    const invalid = structuredClone(plan);
    invalid.slides[0]!.textBodies![0]!.elementId = elementId;
    expect(() => pptxEngine.compose(content, invalid, host)).toThrow('textBodies target');
  }
  const duplicate = structuredClone(plan);
  duplicate.slides[0]!.textBodies![1]!.elementId = bodies[0]!.elementId;
  expect(() => pptxEngine.compose(content, duplicate, host)).toThrow(
    'unique inspected body targets'
  );
});
