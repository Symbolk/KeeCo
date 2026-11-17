import { expect, it } from 'vitest';
import { profileDocumentSource } from '../apps/api/src/memory-library-document-sources.js';
import { libraryAccess } from '../apps/api/src/memory-library-content.js';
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

it('offers only complete read views for partially admitted tool catalogs', () => {
  const scoped = (...names: string[]) =>
    libraryAccess(new Set(['operation_begin', 'operation_close', ...names]));
  expect(
    scoped('db_query_sql', 'graph_search_entities', 'kb_search', 'skill_get').sections
  ).toEqual([]);
  expect(scoped('db_query_sql', 'db_list_tables')).toEqual({
    sections: ['experiences'],
    createExperience: false,
    saveSkill: false
  });
  expect(scoped('graph_schema', 'graph_search_entities', 'graph_neighbors').sections).toEqual([
    'graph'
  ]);
  expect(scoped('kb_list_documents', 'kb_search').sections).toEqual(['passages']);
  expect(scoped('skill_list', 'skill_get').sections).toEqual(['skills']);
  expect(
    libraryAccess(new Set(['memory_recall', 'db_list_tables', 'db_query_sql'])).sections
  ).toEqual(['memories']);
});

it('uses remote Windows separators and refuses a different profile or a nonstandard store', async () => {
  const fixed = 'keeper';
  const lookup = (path: string, database: string) => async (tool: string) =>
    tool === 'raw_file_read' ? { path } : { rows: [[database]] };

  expect(
    await profileDocumentSource(
      fixed,
      'notes/page.md',
      ['uploads/readme.md'],
      lookup(String.raw`C:\lib\data\profiles\keeper\uploads\readme.md`, '')
    )
  ).toBe(String.raw`C:\lib\data\profiles\keeper\notes\page.md`);
  expect(
    await profileDocumentSource(
      fixed,
      'notes/page.md',
      [],
      lookup('', String.raw`D:\lib\storage\keeper\demo.db`)
    )
  ).toBe(String.raw`D:\lib\data\profiles\keeper\notes\page.md`);
  for (const database of [
    '/lib/storage/other/demo.db',
    '/tmp/custom.db',
    'storage/keeper/demo.db'
  ]) {
    await expect(
      profileDocumentSource(
        fixed,
        'uploads/page.md',
        [],
        lookup('/lib/data/profiles/other/uploads/page.md', database)
      )
    ).rejects.toThrow('library_unavailable');
  }
});
