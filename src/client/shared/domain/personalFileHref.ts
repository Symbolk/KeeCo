import type { FileEntry } from '../api/types/files';

export function personalFileHref(entry: Pick<FileEntry, 'id' | 'kind' | 'parentId'>) {
  const params = new URLSearchParams({ section: 'self', fileKind: entry.kind, fileId: entry.id });
  if (entry.parentId) params.set('folderId', entry.parentId);
  return '/files?' + params;
}
