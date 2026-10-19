import { expect, it } from 'vitest';
import { workspaceTabFileType } from './workspaceTabFileType';

it.each([
  ['DOCX', 'word'],
  ['xlsx', 'sheet'],
  ['pptx', 'slides'],
  ['pdf', 'pdf'],
  ['html', undefined]
])(
  'preserves the %s file type for current documents and named snapshots',
  (extension, expected) => {
    const name = `发布方案.${extension}`;
    expect(
      workspaceTabFileType({
        key: 'current',
        kind: 'document',
        title: '发布方案',
        file: { name, documentId: 'document' }
      })
    ).toBe(expected);
    expect(
      workspaceTabFileType({
        key: 'snapshot',
        kind: 'artifact',
        title: `${name} · 快照 v2`,
        resourceId: 'document',
        versionRef: 'v2'
      })
    ).toBe(expected);
  }
);

it('does not strip unrelated filename content as if it were snapshot metadata', () => {
  expect(
    workspaceTabFileType({
      key: 'snapshot',
      kind: 'artifact',
      title: '预算.xlsx · 快照 v2.txt',
      resourceId: 'document',
      versionRef: 'v2'
    })
  ).toBeUndefined();
});
