import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { apiQuery } from '@keeco/shared/api';
import { ApplicationIcon } from './applications';

import type { FileEntry } from '@keeco/shared/api/types/files';
export type { FileEntry } from '@keeco/shared/api/types/files';

export type FileList = {
  directoriesReady: boolean;
  access?: { manage: boolean; commands?: boolean };
  ancestors: { id: string; name: string }[];
  hasMore: boolean;
  data: FileEntry[];
};
export function readFileDirectory(
  parentId: string,
  offset: number,
  signal: AbortSignal,
  type: 'all' | 'document' | 'attachment' = 'all',
  query = ''
) {
  return apiQuery<FileList>('/api/v1/files', {
    query: { parentId: parentId || undefined, offset, type, query },
    signal
  });
}
export function FileEntryArtwork({ entry }: { entry: FileEntry }) {
  if (entry.kind === 'folder')
    return <ApplicationIcon index={0} className="files-folder-artwork" />;
  return (
    <span className="files-document-artwork" aria-hidden="true">
      <FileTypeIcon name={entry.name} />
      <span>
        {entry.name.includes('.') ? entry.name.split('.').at(-1)?.slice(0, 5).toUpperCase() : 'DOC'}
      </span>
    </span>
  );
}
