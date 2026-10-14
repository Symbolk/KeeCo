import { FileText, Image as ImageIcon } from 'lucide-react';
import { apiQuery } from '@keeco/shared/api';
import { ApplicationIcon } from './applications';

export type FileEntry = {
  id: string;
  name: string;
  kind: 'folder' | 'document' | 'attachment';
  mediaType: string;
  sizeBytes: number;
  version: number | null;
  updatedAt: string;
  preview?: string;
};
export type FileList = {
  directoriesReady: boolean;
  ancestors: { id: string; name: string }[];
  hasMore: boolean;
  data: FileEntry[];
};
export type RecentFileEntry = FileEntry & {
  parentId: string | null;
  folderName: string | null;
};
export function readFileDirectory(parentId: string, offset: number, signal: AbortSignal) {
  return apiQuery<FileList>('/api/v1/files', {
    query: { parentId: parentId || undefined, offset },
    signal
  });
}
export function readRecentFiles(signal: AbortSignal) {
  return apiQuery<{ data: RecentFileEntry[] }>('/api/v1/files/recent', { signal });
}
export function FileEntryArtwork({ entry }: { entry: FileEntry }) {
  if (entry.kind === 'folder')
    return <ApplicationIcon index={0} className="files-folder-artwork" />;
  return (
    <span className="files-document-artwork" aria-hidden="true">
      {entry.mediaType.startsWith('image/') ? <ImageIcon size={19} /> : <FileText size={19} />}
      <span>
        {entry.name.includes('.') ? entry.name.split('.').at(-1)?.slice(0, 5).toUpperCase() : 'DOC'}
      </span>
    </span>
  );
}
