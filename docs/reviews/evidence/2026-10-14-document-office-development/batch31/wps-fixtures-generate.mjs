// Batch 31: generate real docx fixtures for WPS Office open verification.
import { writeFileSync } from 'node:fs';
import { DocxFormatEngine } from '/Users/zhpeng/workspace/projects/code/company/KeeCo/.worktree/doc-office-dev/packages/office/dist/docx-format.js';
import { PNG } from '/Users/zhpeng/workspace/projects/code/company/KeeCo/.worktree/doc-office-dev/node_modules/pngjs/lib/png.js';

const engine = new DocxFormatEngine();

function blockIdOf(content, text) {
  const inspected = engine.inspect(content);
  const blocks = inspected.metadata['blocks'];
  const hit = blocks.find((b) => b['text'] === text);
  if (!hit) throw new Error(`block not found: ${text}`);
  return hit['blockId'];
}

function visiblePng(width = 160, height = 100) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (png.width * y + x) << 2;
      // Orange banner with a blue diagonal stripe: unmistakable at any zoom.
      png.data[idx] = 255 - Math.floor((y / height) * 60);
      png.data[idx + 1] = 140;
      png.data[idx + 2] = 30;
      png.data[idx + 3] = 255;
      if (Math.abs(x - y * (width / height)) < 18) {
        png.data[idx] = 30;
        png.data[idx + 1] = 90;
        png.data[idx + 2] = 255;
      }
    }
  }
  return PNG.sync.write(png);
}

const planOf = (title, texts) => ({
  kind: 'docx',
  title,
  replaceExisting: true,
  blocks: texts.map((text) => ({ type: 'paragraph', text }))
});

// 1. decorations.docx — 首页不同 + 奇偶不同 + 页眉页脚页码 + 分页（批24/25/27/28）
{
  const created = engine.create('页面家什核对', 'blank');
  const texts = [
    '第一页正文：本页应显示首页专用页眉。',
    '第二页正文：本页应显示偶数页专用页眉。',
    '第三页正文：本页应显示默认页眉。',
    '第四页正文：偶数页页眉应再次出现。'
  ];
  const composed = engine.compose(created.document, planOf('页面家什核对', texts));
  const ids = texts.map((t) => blockIdOf(composed.document, t));
  const edited = engine.apply(composed.document, [
    { type: 'setParagraphStyle', blockId: ids[1], pageBreakBefore: true },
    { type: 'setParagraphStyle', blockId: ids[2], pageBreakBefore: true },
    { type: 'setParagraphStyle', blockId: ids[3], pageBreakBefore: true },
    {
      type: 'setPageDecorations',
      header: { text: '默认页眉', align: 'center', pageNumbers: false },
      footer: { text: '', align: 'center', pageNumbers: true },
      differentFirstPage: true,
      firstHeader: { text: '首页专用页眉', align: 'center', pageNumbers: false },
      evenAndOddHeaders: true,
      evenHeader: { text: '偶数页专用页眉', align: 'center', pageNumbers: false },
      evenFooter: { text: '', align: 'center', pageNumbers: true }
    }
  ]);
  writeFileSync('/tmp/keeco-wps-check/decorations.docx', edited.document);
  console.log('decorations.docx bytes:', edited.document.length);
}

// 2. table.docx — 表格 + 合并 + 列宽（批16–18）+ 表格内替换（批29）
{
  const created = engine.create('表格核对', 'blank');
  const composed = engine.compose(created.document, planOf('表格核对', ['表格上方段落。', '表格下方段落。']));
  const top = blockIdOf(composed.document, '表格上方段落。');
  const withTable = engine.apply(composed.document, [
    { type: 'insertTable', afterBlockId: top, rows: 3, columns: 3 }
  ]);
  // Cell paragraphs are t1c1..t1c9 in reading order; fill and merge the top row.
  const cells = [];
  for (let row = 1; row <= 3; row += 1) {
    for (let col = 1; col <= 3; col += 1) {
      cells.push(`第${row}行第${col}列`);
    }
  }
  const cellIds = cells.map((t) => blockIdOf(withTable.document, ''));
  // blockIdOf('') cannot disambiguate empty cells; address cells directly instead.
  const blocks = engine.inspect(withTable.document).metadata['blocks'];
  const tableCells = blocks.filter((b) => b['table'] === 't1');
  const commands = [];
  for (const [index, cell] of tableCells.entries()) {
    const row = Math.floor(index / 3) + 1;
    const col = (index % 3) + 1;
    commands.push({ type: 'setTextBody', blockId: cell['blockId'], text: `第${row}行第${col}列` });
  }
  // Column widths must be set while the grid is still regular (vMerge tables
  // refuse sizing edits by design), so: width first, merge second.
  commands.push({ type: 'setColumnWidth', tableId: 't1', column: 2, widthDxa: 2400 });
  commands.push({ type: 'mergeTableCells', tableId: 't1', fromRow: 2, fromColumn: 1, toRow: 2, toColumn: 2 });
  const edited = engine.apply(withTable.document, commands);
  const replaced = engine.apply(edited.document, [
    { type: 'replaceAllText', find: '第1行第1列', replacement: '表头角格', expectedMatches: 1 }
  ]);
  writeFileSync('/tmp/keeco-wps-check/table.docx', replaced.document);
  console.log('table.docx bytes:', replaced.document.length);
}

// 3. rich.docx — 字体/加粗斜体（批14）+ 多级列表（批15/22）+ 超链接（批19）+ 图片（批20）
{
  const created = engine.create('富内容核对', 'blank');
  const texts = [
    '富内容标题段。',
    '第一条编号项内容。',
    '第二条编号项内容。',
    '第一条的子项一。',
    '正文段落：包含超链接和图片的内容。',
    '结尾段落。'
  ];
  const composed = engine.compose(created.document, planOf('富内容核对', texts));
  const ids = texts.map((t) => blockIdOf(composed.document, t));
  const banner = visiblePng();
  const linked = engine.apply(
    composed.document,
    [
    { type: 'insertHyperlink', blockId: ids[4], start: 7, count: 3, url: 'https://example.com/keeco' },
    {
      type: 'insertImage',
      assetId: 'banner',
      name: '蓝斜条',
      afterBlockId: ids[4],
      widthPt: 120,
      heightPt: 75
    }
    ],
    undefined,
    new Map([['banner', banner]])
  );
  const styled = engine.apply(linked.document, [
    { type: 'setRunStyle', blockId: ids[0], bold: true, italic: true, fontSizePt: 18 },
    { type: 'setRunStyle', blockId: ids[5], fontEa: '楷体' },
    { type: 'setParagraphList', blockId: ids[1], list: 'decimal' },
    { type: 'setParagraphList', blockId: ids[2], list: 'decimal' },
    { type: 'setParagraphList', blockId: ids[3], list: 'decimal', level: 1 }
  ]);
  writeFileSync('/tmp/keeco-wps-check/rich.docx', styled.document);
  console.log('rich.docx bytes:', styled.document.length);
}

// 4. replace.docx — emoji 图词替换后的正文（批29）
{
  const created = engine.create('替换核对', 'blank');
  const composed = engine.compose(created.document, planOf('替换核对', ['前🇨🇳后：旗帜两侧不应出现问号。']));
  const edited = engine.apply(composed.document, [
    { type: 'replaceAllText', find: '🇨🇳', replacement: 'CN', expectedMatches: 1 }
  ]);
  writeFileSync('/tmp/keeco-wps-check/replace.docx', edited.document);
  console.log('replace.docx bytes:', edited.document.length);
}

console.log('assets banner png bytes:', visiblePng().length);
writeFileSync('/tmp/keeco-wps-check/banner.png', visiblePng());
