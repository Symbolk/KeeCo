export type FileEntry = {
  id: string;
  name: string;
  kind: 'folder' | 'document' | 'attachment';
  mediaType: string;
  sizeBytes?: number;
  version: number | null;
  updatedAt?: string;
  preview?: string;
  parentId?: string | null;
};
