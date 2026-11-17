import { expect, it } from 'vitest';
import {
  libraryReadSchema,
  projectLibraryContent
} from '@keeco/plugins/builtin/memory/library-content';

it('uses the same safe catalog path for Windows and POSIX libraries', () => {
  const windows = String.raw`uploads\probe.md`;
  const rejected = [
    'uploads/../probe.md',
    String.raw`uploads\..\probe.md`,
    'uploads/..',
    'notes/.hidden',
    '/uploads/probe.md',
    String.raw`C:\uploads\probe.md`
  ];
  const doc = (path: string, kind = 'docs') => ({ path, kind, size: 8 });
  expect(
    projectLibraryContent('documents', {
      items: [
        doc(windows),
        doc('notes/probe.md'),
        doc('uploads/internal.md', 'tables'),
        ...rejected.map((path) => doc(path))
      ]
    })
  ).toEqual({
    view: 'documents',
    items: [
      { path: 'uploads/probe.md', size: 8 },
      { path: 'notes/probe.md', size: 8 }
    ]
  });
  const search = (source: string) =>
    libraryReadSchema.safeParse({ view: 'passages', query: 'probe', source });
  expect(search(windows).data).toEqual({
    view: 'passages',
    query: 'probe',
    source: 'uploads/probe.md'
  });
  for (const path of rejected) expect(search(path).success).toBe(false);
});
