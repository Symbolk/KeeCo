import { expect, it, vi } from 'vitest';
import { McpBoundaryError } from '@keeco/protocol-mcp';
import { profileDocumentSource } from '../apps/api/src/memory-library-document-sources.js';
import { libraryAccess } from '../apps/api/src/memory-library-content.js';
import {
  libraryReadSchema,
  projectLibraryContent
} from '@keeco/plugins/builtin/memory/library-content';

it('keeps catalog source spelling distinct while normalizing display paths', () => {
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
        doc('uploads/probe.md'),
        doc('notes/probe.md'),
        doc(String.raw`notes/field\probe.md`),
        doc('uploads/internal.md', 'tables'),
        ...rejected.map((path) => doc(path))
      ]
    })
  ).toEqual({
    view: 'documents',
    items: [
      { path: 'uploads/probe.md', source: windows, size: 8 },
      { path: 'uploads/probe.md', source: 'uploads/probe.md', size: 8 },
      { path: 'notes/probe.md', source: 'notes/probe.md', size: 8 },
      { path: String.raw`notes/field\probe.md`, source: String.raw`notes/field\probe.md`, size: 8 }
    ]
  });
  const search = (source: string) =>
    libraryReadSchema.safeParse({ view: 'passages', query: 'probe', source });
  expect(search(windows).data).toEqual({
    view: 'passages',
    query: 'probe',
    source: windows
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

it('derives absolute IDs only from a matching upload in the same remote profile', async () => {
  const windows = String.raw`C:\lib\data\profiles\keeper\uploads\readme.md`;
  const raw = vi.fn(async () => ({ path: windows }));
  const lookup = (source: string, uploads: string[]) =>
    profileDocumentSource('keeper', source, uploads, raw);
  expect(await lookup('notes/page.md', [])).toBeUndefined();
  expect(raw).not.toHaveBeenCalled();
  expect(await lookup(String.raw`notes\page.md`, [String.raw`uploads\readme.md`])).toBe(
    String.raw`C:\lib\data\profiles\keeper\notes\page.md`
  );
  expect(raw).toHaveBeenCalledWith('raw_file_read', {
    path: expect.stringMatching(/^\.keeco-lookup-[a-f0-9]{32}\/readme\.md$/),
    max_chars: 1
  });
  raw.mockResolvedValue({ path: '/lib/data/profiles/keeper/uploads/readme.md' });
  expect(await lookup('notes/page.md', ['uploads/readme.md'])).toBe(
    '/lib/data/profiles/keeper/notes/page.md'
  );
  expect(await lookup(String.raw`notes\page.md`, ['uploads/readme.md'])).toBeUndefined();
  expect(await lookup('notes/page.md', [String.raw`uploads\readme.md`])).toBeUndefined();
  raw.mockResolvedValue({
    path: '/lib/data/profiles/keeper/uploads/data/profiles/keeper/uploads/readme.md'
  });
  expect(await lookup('notes/page.md', ['uploads/readme.md'])).toBeUndefined();
  raw.mockResolvedValue({ path: '/lib/data/profiles/other/uploads/readme.md' });
  expect(await lookup('notes/page.md', ['uploads/readme.md'])).toBeUndefined();
});

it('uses a verifiable upload of any format and stops probing when the tool is unavailable', async () => {
  const uploads = ['uploads/broken.pdf', 'uploads/wrong.xml', 'uploads/manual.html'];
  const read = vi
    .fn()
    .mockRejectedValueOnce(new McpBoundaryError('library_read_failed'))
    .mockResolvedValueOnce({ path: '/elsewhere/wrong.xml' })
    .mockResolvedValueOnce({ path: '/lib/data/profiles/keeper/uploads/manual.html' });
  expect(await profileDocumentSource('keeper', 'notes/page.md', uploads, read)).toBe(
    '/lib/data/profiles/keeper/notes/page.md'
  );
  expect(read).toHaveBeenCalledTimes(3);
  const denied = vi.fn().mockRejectedValue(new McpBoundaryError('library_unavailable'));
  expect(await profileDocumentSource('keeper', 'notes/page.md', uploads, denied)).toBeUndefined();
  expect(denied).toHaveBeenCalledTimes(1);
});

it('bounds file probes and reuses only unexpired roots from the same authorized profile', async () => {
  let now = 0;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  try {
    const scope = { owner: {}, connection: 'approved-revision-1' };
    const missing = vi.fn().mockRejectedValue(new McpBoundaryError('library_read_failed'));
    const uploads = Array.from({ length: 100 }, (_, index) => `uploads/file-${index}.md`);
    expect(
      await profileDocumentSource('keeper', 'notes/page.md', uploads, missing, scope)
    ).toBeUndefined();
    expect(missing).toHaveBeenCalledTimes(8);

    const read = vi.fn().mockResolvedValue({ path: '/lib/data/profiles/keeper/uploads/file-0.md' });
    expect(await profileDocumentSource('keeper', 'notes/page.md', uploads, read, scope)).toBe(
      '/lib/data/profiles/keeper/notes/page.md'
    );
    expect(await profileDocumentSource('keeper', 'notes/another.md', uploads, read, scope)).toBe(
      '/lib/data/profiles/keeper/notes/another.md'
    );
    expect(read).toHaveBeenCalledTimes(1);

    expect(
      await profileDocumentSource('different', 'notes/page.md', [], read, scope)
    ).toBeUndefined();
    expect(
      await profileDocumentSource('keeper', 'notes/page.md', [], read, {
        ...scope,
        connection: 'approved-revision-2'
      })
    ).toBeUndefined();
    expect(
      await profileDocumentSource('keeper', 'notes/page.md', [], read, {
        ...scope,
        owner: {}
      })
    ).toBeUndefined();
    now += 60_000;
    expect(await profileDocumentSource('keeper', 'notes/page.md', [], read, scope)).toBeUndefined();
  } finally {
    clock.mockRestore();
  }
});
