import { readProjectFile } from '../session/projectApi';

/** Full-file saves are allowed only after every page has been read at one version. */
export async function readProjectFileContent(projectId: string, path: string) {
  const first = await readProjectFile(projectId, path);
  if (first.formatClass === 'binary') return first;
  let text = first.text;
  let offset = first.nextOffset;
  while (offset !== null) {
    const page = await readProjectFile(projectId, path, offset, first.file.version);
    if (
      page.formatClass !== 'text' ||
      page.file.version !== first.file.version ||
      page.offset !== offset
    )
      throw new Error('文件在读取期间发生变化，请重新打开。');
    if (page.nextOffset !== null && page.nextOffset <= offset)
      throw new Error('文件分页无效，未启用编辑。');
    text += page.text;
    offset = page.nextOffset;
  }
  if (text.length !== first.totalCharacters) throw new Error('文件尚未读取完整，未启用编辑。');
  return { ...first, text, nextOffset: null };
}
