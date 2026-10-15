// Batch 42: generate real xlsx fixtures for WPS Office open verification
// (X-10 filter state, X-11 charts: bar/line/pie merged in one drawing,
// negative values, and a text cell leaving a cache gap).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { XlsxFormatEngine } from '/Users/zhpeng/workspace/projects/code/company/KeeCo/.worktree/doc-office-dev/packages/office/dist/xlsx-format.js';

const here = dirname(fileURLToPath(import.meta.url));
const engine = new XlsxFormatEngine();

// 1. filter-state.xlsx — X-10: value filter keeps 名字=甲 rows only.
{
  const created = engine.create('筛选核对');
  const applied = engine.apply(created.document, [
    { type: 'setTableCell', sheetId: 's1', cell: 'A1', value: '名字' },
    { type: 'setTableCell', sheetId: 's1', cell: 'B1', value: '数量' },
    { type: 'setTableCell', sheetId: 's1', cell: 'A2', value: '甲' },
    { type: 'setTableCell', sheetId: 's1', cell: 'B2', number: 1 },
    { type: 'setTableCell', sheetId: 's1', cell: 'A3', value: '乙' },
    { type: 'setTableCell', sheetId: 's1', cell: 'B3', number: 2 },
    { type: 'setTableCell', sheetId: 's1', cell: 'A4', value: '甲' },
    { type: 'setTableCell', sheetId: 's1', cell: 'B4', number: 3 },
    { type: 'setTableCell', sheetId: 's1', cell: 'A5', value: '丙' },
    { type: 'setTableCell', sheetId: 's1', cell: 'B5', number: 4 },
    { type: 'filterRange', sheetId: 's1', range: 'A1:B5', column: 1, values: ['甲'] }
  ]);
  const sheet = applied.metadata.sheets[0];
  console.log(
    'filter-state.xlsx:',
    JSON.stringify({ hiddenRows: sheet.hiddenRows, filter: sheet.filter, cells: sheet.cells.length })
  );
  if (JSON.stringify(sheet.hiddenRows) !== '[3,5]')
    throw new Error(`unexpected hiddenRows: ${JSON.stringify(sheet.hiddenRows)}`);
  writeFileSync(join(here, 'filter-state.xlsx'), applied.document);
}

// 2. charts.xlsx — X-11: bar (2 series incl. a negative), line, pie on one
// sheet (one drawing part), text cell '缺' in C4 leaves a cache gap.
{
  const created = engine.create('图表核对');
  const applied = engine.apply(created.document, [
    { type: 'setTableCell', sheetId: 's1', cell: 'A1', value: '品类' },
    { type: 'setTableCell', sheetId: 's1', cell: 'B1', value: '数量' },
    { type: 'setTableCell', sheetId: 's1', cell: 'C1', value: '金额' },
    { type: 'setTableCell', sheetId: 's1', cell: 'A2', value: '甲' },
    { type: 'setTableCell', sheetId: 's1', cell: 'B2', number: 3 },
    { type: 'setTableCell', sheetId: 's1', cell: 'C2', number: 30 },
    { type: 'setTableCell', sheetId: 's1', cell: 'A3', value: '乙' },
    { type: 'setTableCell', sheetId: 's1', cell: 'B3', number: 5 },
    { type: 'setTableCell', sheetId: 's1', cell: 'C3', number: -50 },
    { type: 'setTableCell', sheetId: 's1', cell: 'A4', value: '丙' },
    { type: 'setTableCell', sheetId: 's1', cell: 'B4', number: 2 },
    { type: 'setTableCell', sheetId: 's1', cell: 'C4', value: '缺' },
    {
      type: 'insertChart',
      sheetId: 's1',
      anchor: 'E2',
      chartType: 'bar',
      title: '库存对比',
      categories: 'A2:A4',
      series: [
        { range: 'B2:B4', name: '数量' },
        { range: 'C2:C4', name: '金额' }
      ]
    },
    {
      type: 'insertChart',
      sheetId: 's1',
      anchor: 'E20',
      chartType: 'line',
      title: '数量趋势',
      categories: 'A2:A4',
      series: [{ range: 'B2:B4', name: '数量' }]
    },
    {
      type: 'insertChart',
      sheetId: 's1',
      anchor: 'N2',
      chartType: 'pie',
      categories: 'A2:A4',
      series: [{ range: 'B2:B4', name: '数量' }]
    }
  ]);
  const sheet = applied.metadata.sheets[0];
  console.log('charts.xlsx charts view:', JSON.stringify(sheet.charts, null, 2));
  if (sheet.charts.length !== 3) throw new Error('expected three charts');
  writeFileSync(join(here, 'charts.xlsx'), applied.document);
}

// 3. Re-import the written files from disk: the bytes WPS will open must read
// back through the engine with charts and filter state intact.
for (const name of ['filter-state.xlsx', 'charts.xlsx']) {
  const bytes = new Uint8Array(readFileSync(join(here, name)));
  const view = engine.inspect(bytes).metadata.sheets[0];
  console.log(
    `reimport ${name}:`,
    JSON.stringify({
      hiddenRows: view.hiddenRows,
      filter: view.filter,
      charts: (view.charts ?? []).map((chart) => chart.chartType)
    })
  );
}
