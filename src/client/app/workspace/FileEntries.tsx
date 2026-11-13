import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { apiQuery } from '@keeco/shared/api';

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
export function FileEntryArtwork({ entry, size = 24 }: { entry: FileEntry; size?: 24 | 48 }) {
  return (
    <FileTypeIcon
      name={entry.name}
      mediaType={entry.mediaType}
      folder={entry.kind === 'folder'}
      size={size}
    />
  );
}
