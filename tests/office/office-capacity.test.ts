import { expect, test } from 'vitest';
import {
  applyCommands,
  composeDeck,
  createPresentation,
  openDocument,
  displayList,
  assertOfficeControlBudget,
  standardizeCommands,
  type DeckPlan
} from '@keeco/office-kernel';
import { createNodeHost } from '@keeco/office-kernel/node-host';
import { XlsxFormatEngine } from '../../packages/plugins/src/builtin/office/service/src/xlsx-format.js';
import {
  validateOutline,
  newGenerationState,
  writeGeneration,
  readGeneration
} from '../../packages/plugins/src/builtin/office/service/src/generation.js';
import { parseInvocation } from '../../packages/plugins/src/builtin/office/service/src/arguments.js';

const host = createNodeHost();
const title =
  'Resource-aware presentation generation preserves complete titles beyond sixty-four characters';

test('61 pages with notes compose, reopen and retain every title without a command-count ceiling', () => {
  const source = openDocument(createPresentation('容量验收'), host);
  const plan: DeckPlan = {
    title: '容量验收',
    designMode: 'newTheme',
    theme: 'tech',
    replaceExisting: true,
    slides: Array.from({ length: 61 }, (_, index) => ({
      clientRef: `page-${index}`,
      title: index === 0 ? title : `页面 ${index + 1}`,
      layout: 'cover',
      bullets: [`内容 ${index + 1}`],
      notes: `备注 ${index + 1}`
    }))
  };
  const commands = composeDeck(
    plan,
    undefined,
    source.model.slides.map((slide) => slide.slideId)
  );
  expect(commands.length).toBeGreaterThan(100);
  const result = applyCommands(source, commands, host);
  const saved = openDocument(result.output, host);
  expect(saved.model.slides).toHaveLength(61);
  for (const [index, slide] of saved.model.slides.entries()) {
    expect(slide.elements.map((element) => element.text).join('\n')).toContain(
      plan.slides[index]!.title
    );
    expect(
      displayList(saved.model, slide.slideId, saved.parts).items.filter((item) => item.overflow)
    ).toEqual([]);
  }
}, 120_000);

test('outline above 30 pages persists and recovers; native controls accept page 31 and long titles', () => {
  const outline = {
    title: '容量验收',
    designMode: 'newTheme',
    theme: 'tech',
    pages: Array.from({ length: 81 }, () => ({ title, purpose: '完整保留标题', layout: 'cover' }))
  };
  validateOutline(outline, []);
  const state = newGenerationState(outline, []);
  const content = writeGeneration(createPresentation('容量验收'), state);
  expect(readGeneration(content)).toEqual(state);
  expect(() =>
    parseInvocation('startgeneration', JSON.stringify({ documentId: 'document', outline }))
  ).not.toThrow();
  expect(() =>
    parseInvocation(
      'generatepage',
      JSON.stringify({
        documentId: 'document',
        generationId: state.id,
        pageIndex: 31,
        plan: { slides: [{ title }] }
      })
    )
  ).not.toThrow();
});

test('worksheet 41 can be added, inspected, edited and exported with all prior sheets intact', () => {
  const engine = new XlsxFormatEngine();
  const created = engine.create('容量验收');
  const added = engine.apply(
    created.document,
    Array.from({ length: 40 }, (_, i) => ({ type: 'addSheet', name: `工作表 ${i + 2}` }))
  );
  const sheets = added.metadata.sheets as Array<{ sheetId: string; name: string }>;
  expect(sheets).toHaveLength(41);
  const sheetId = sheets[40]!.sheetId;
  const edited = engine.apply(added.document, [
    { type: 'setTableCell', sheetId, cell: 'A1', value: '最后一张表的完整内容' }
  ]);
  const exported = engine.export(edited.document);
  const viewed = engine.inspect(exported.document, { sheetId, cell: 'A1' });
  expect(viewed.metadata.statistics).toMatchObject({ sheets: 41 });
  expect(JSON.stringify(viewed.metadata)).toContain('最后一张表的完整内容');
  expect((viewed.metadata.sheets as Array<{ name: string }>).map((sheet) => sheet.name)).toEqual(
    sheets.map((sheet) => sheet.name)
  );
}, 60_000);

test('continuation titles retain the whole title and actual overflow refuses without changing the source', () => {
  const commands = standardizeCommands([
    {
      type: 'insertSlide',
      clientRef: 'many',
      title,
      layout: 'bullets',
      bullets: Array.from({ length: 40 }, (_, i) => `正文 ${i}`)
    }
  ]);
  expect(commands.length).toBeGreaterThan(1);
  expect(commands[1]).toMatchObject({ title: title + '（续）' });
  const source = openDocument(createPresentation('原文'), host);
  expect(() =>
    applyCommands(
      source,
      [
        {
          type: 'insertSlide',
          clientRef: 'overflow',
          title: '完整标题'.repeat(500),
          layout: 'cover'
        }
      ],
      host,
      { singleSlide: true }
    )
  ).toThrow(/文本框/);
  expect(source.model.slides).toHaveLength(1);
});

test('submission resource checks depend on bytes rather than page count', () => {
  expect(() =>
    assertOfficeControlBudget(Array.from({ length: 1000 }, () => ({ title: '短标题' })))
  ).not.toThrow();
  expect(() => assertOfficeControlBudget({ title: '文'.repeat(400_000) })).toThrow(
    /字节.*不是文档页数/
  );
});
