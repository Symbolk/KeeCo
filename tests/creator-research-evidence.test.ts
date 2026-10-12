import { expect, it } from 'vitest';
import { creatorResearchEvidence } from '../packages/execution-plane/src/creator-research-evidence.js';

it('lets the judge verify quoted text beyond page metadata, with truncation and read limits intact', () => {
  const output = {
    ok: true,
    body: '2026-09-22：基于 AI Agent 实现算子的编写、验证与优化',
    metadata: { title: '新闻', publishedAt: null },
    truncated: true,
    coverage: 'partial',
    limitation: 'only list page retrieved',
    retrievedAt: '2026-10-12T00:00:00Z',
    arbitrary: 'not evidence'
  };
  expect(creatorResearchEvidence('research.fetch', true, output)).toEqual({
    tool: 'research.fetch',
    invoked: true,
    ...Object.fromEntries(Object.entries(output).filter(([key]) => key !== 'arbitrary'))
  });
  expect(
    creatorResearchEvidence('report.html', true, {
      saved: true,
      name: '报告.html',
      artifactId: 'report',
      previewUrl: '/preview',
      downloadUrl: '/download'
    })
  ).toMatchObject({ saved: true, name: '报告.html', previewUrl: '/preview' });
  expect(
    creatorResearchEvidence('research.fetch', false, { error: 'research_source_out_of_scope' })
  ).toEqual({ tool: 'research.fetch', invoked: false, error: 'research_source_out_of_scope' });
});
