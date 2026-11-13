import { expect, it } from 'vitest';
import { workspaceTabFileName, workspaceTabFileType } from './workspaceTabFileType';

it('uses the actual project path and removes only the matching snapshot label for artwork', () => {
  expect(
    workspaceTabFileName({
      key: 'source',
      kind: 'project-file',
      title: '入口',
      projectId: 'project',
      path: 'src/main.tsx'
    })
  ).toBe('src/main.tsx');
  expect(
    workspaceTabFileName({
      key: 'snapshot',
      kind: 'artifact',
      title: '说明.md · 快照 v2',
      resourceId: 'document',
      versionRef: 'v2'
    })
  ).toBe('说明.md');
});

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
