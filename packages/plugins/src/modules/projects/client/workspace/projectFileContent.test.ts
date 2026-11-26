import { beforeEach, expect, it, vi } from 'vitest';
import { readProjectFile } from '@keeco/plugins/projects/client/projectApi';
import { readProjectFileContent } from './projectFileContent';
import { parseGitEntry } from './gitEntry';
vi.mock('@keeco/plugins/projects/client/projectApi', () => ({ readProjectFile: vi.fn() }));
beforeEach(() => vi.resetAllMocks());
const file = {
  path: 'src/a.ts',
  version: 3,
  digest: 'a',
  sizeBytes: 6,
  updatedAt: '',
  lifecycle: 'alive' as const
};
it('does not fetch subsequent pages of an unchanged file during update checks', async () => {
  vi.mocked(readProjectFile).mockResolvedValue({
    file,
    formatClass: 'text',
    text: 'abc',
    offset: 0,
    nextOffset: 3,
    totalCharacters: 10000
  });
  expect(await readProjectFileContent('project', 'src/a.ts', file)).toBeNull();
  expect(readProjectFile).toHaveBeenCalledTimes(1);
});
it('assembles a complete editable file while pinning later reads to the initial version', async () => {
  vi.mocked(readProjectFile)
    .mockResolvedValueOnce({
      file,
      formatClass: 'text',
      text: 'abc',
      offset: 0,
      nextOffset: 3,
      totalCharacters: 6
    })
    .mockResolvedValueOnce({
      file,
      formatClass: 'text',
      text: 'def',
      offset: 3,
      nextOffset: null,
      totalCharacters: 6
    });
  expect(await readProjectFileContent('project', 'src/a.ts')).toMatchObject({
    text: 'abcdef',
    nextOffset: null
  });
  expect(readProjectFile).toHaveBeenLastCalledWith('project', 'src/a.ts', 3, 3);
});
it('never enables full-file writes for truncated or inconsistent reads', async () => {
  vi.mocked(readProjectFile).mockResolvedValue({
    file,
    formatClass: 'text',
    text: 'abc',
    offset: 0,
    nextOffset: null,
    totalCharacters: 6
  });
  await expect(readProjectFileContent('project', 'src/a.ts')).rejects.toThrow('读取完整');
  vi.mocked(readProjectFile)
    .mockResolvedValueOnce({
      file,
      formatClass: 'text',
      text: 'abc',
      offset: 0,
      nextOffset: 3,
      totalCharacters: 6
    })
    .mockResolvedValueOnce({
      file: { ...file, version: 4 },
      formatClass: 'text',
      text: 'def',
      offset: 3,
      nextOffset: null,
      totalCharacters: 6
    });
  await expect(readProjectFileContent('project', 'src/a.ts')).rejects.toThrow('发生变化');
});
it('preserves honest binary metadata instead of editing a text substitution', async () => {
  const binary = { file, formatClass: 'binary' as const, contentLength: 6, note: '二进制文件' };
  vi.mocked(readProjectFile).mockResolvedValue(binary);
  expect(await readProjectFileContent('project', 'src/a.ts')).toEqual(binary);
});
it('distinguishes staged and working changes and decodes Git paths safely', () => {
  expect(parseGitEntry('MM src/a.ts')).toMatchObject({
    path: 'src/a.ts',
    staged: true,
    unstaged: true
  });
  expect(parseGitEntry('?? new file.md')).toMatchObject({ path: 'new file.md', untracked: true });
  expect(parseGitEntry('R  "old -> name" -> "new name"')).toMatchObject({
    path: 'new name',
    staged: true
  });
  expect(parseGitEntry(' M "\\344\\270\\255.md"')).toMatchObject({ path: '中.md' });
  expect(parseGitEntry(String.raw` M "😀\"draft.txt"`)).toMatchObject({ path: '😀"draft.txt' });
  expect(parseGitEntry(' M ../outside')).toBeNull();
});

it('rejects text pages with a different digest even when their version matches', async () => {
  vi.mocked(readProjectFile)
    .mockResolvedValueOnce({
      file,
      formatClass: 'text',
      text: 'abc',
      offset: 0,
      nextOffset: 3,
      totalCharacters: 6
    })
    .mockResolvedValueOnce({
      file: { ...file, digest: 'different' },
      formatClass: 'text',
      text: 'def',
      offset: 3,
      nextOffset: null,
      totalCharacters: 6
    });
  await expect(readProjectFileContent('project', file.path)).rejects.toThrow('发生变化');
});

it('rejects a page gap even when the concatenated text has the expected length', async () => {
  vi.mocked(readProjectFile)
    .mockResolvedValueOnce({
      file,
      formatClass: 'text',
      text: 'abc',
      offset: 0,
      nextOffset: 4,
      totalCharacters: 6
    })
    .mockResolvedValueOnce({
      file,
      formatClass: 'text',
      text: 'def',
      offset: 4,
      nextOffset: null,
      totalCharacters: 6
    });
  await expect(readProjectFileContent('project', file.path)).rejects.toThrow('分页无效');
  expect(readProjectFile).toHaveBeenCalledTimes(1);
});
