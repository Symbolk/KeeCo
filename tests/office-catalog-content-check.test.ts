import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { checkCatalogFile } from '../scripts/acceptance/office-catalog-cases.js';

describe('Office artifact acceptance content', () => {
  it('counts data in a referenced native chart, excluding orphan chart parts', () => {
    const bytes = zipSync({
      'ppt/slides/slide1.xml': strToU8('<a:t>Progress</a:t><c:chart r:id="chart1"/>'),
      'ppt/slides/_rels/slide1.xml.rels': strToU8(
        '<Relationships><Relationship Id="chart1" Target="../charts/chart1.xml"/></Relationships>'
      ),
      'ppt/charts/chart1.xml': strToU8(
        '<c:numCache><c:pt idx="0"><c:v>12</c:v></c:pt></c:numCache>'
      ),
      'ppt/charts/chart2.xml': strToU8(
        '<c:numCache><c:pt idx="0"><c:v>999</c:v></c:pt></c:numCache>'
      )
    });
    const task = {
      skill: 'builtin.office.report-pptx',
      format: 'pptx' as const,
      minutes: 1,
      prompt: '',
      requiredText: ['Progress', '12'],
      pages: 1
    };
    expect(checkCatalogFile(task, bytes)).toEqual([]);
    expect(checkCatalogFile({ ...task, requiredText: ['999'] }, bytes)).toEqual([
      '缺少任务内容：999'
    ]);
  });
});
