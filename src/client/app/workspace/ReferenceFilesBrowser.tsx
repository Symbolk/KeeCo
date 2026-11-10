import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { FileText, Folder } from 'lucide-react';
import { useState } from 'react';
import type { CollaborationReferenceItem } from '../pages/collaborationSideItems';
import { FileSystemExplorer, type FileSystemItem } from './FileSystemExplorer';

type Entry = FileSystemItem & { reference?: CollaborationReferenceItem; folderPath?: string };
/** Compatibility catalogs are read-only. Opening always opens the actual resource. */
export function ReferenceFilesBrowser({
  label,
  items,
  onOpen,
  onRefresh,
  onDownload
}: {
  label: string;
  items: CollaborationReferenceItem[];
  onOpen: (item: CollaborationReferenceItem) => void;
  onRefresh?: () => void | Promise<unknown>;
  onDownload?: (item: CollaborationReferenceItem) => void | Promise<unknown>;
}) {
  useInterfaceLanguage();
  const [folder, setFolder] = useState('');
  const [search, setSearch] = useState('');
  const folderParts = (value: string) =>
    value
      .split('/')
      .map((part) => part.trim())
      .filter(Boolean);
  const parts = folderParts(folder);
  const folders = new Map<string, Entry>();
  const files: Entry[] = [];
  for (const item of items) {
    const parent = folderParts(item.folderPath ?? '');
    if (!parts.every((part, index) => parent[index] === part)) continue;
    if (parent.length > parts.length && !search.trim()) {
      const path = parent.slice(0, parts.length + 1).join('/');
      folders.set(path, {
        id: `folder:${path}`,
        name: parent[parts.length]!,
        folder: true,
        folderPath: path,
        icon: <Folder size={40} />
      });
      continue;
    }
    if (
      search.trim() &&
      ![item.title, item.summary, ...(item.tags ?? [])]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase())
    )
      continue;
    files.push({
      id: item.id,
      name: item.title,
      reference: item,
      icon: <FileText size={34} />,
      modified: item.updatedAt
        ? new Date(item.updatedAt).toLocaleDateString(interfaceLocale())
        : undefined,
      type: item.mediaType?.split('/').at(-1),
      size: item.sizeBytes ? `${(item.sizeBytes / 1024).toFixed(1)} KB` : undefined
    });
  }
  return (
    <FileSystemExplorer
      label={label}
      items={[...folders.values(), ...files]}
      path={parts.map((name, index) => ({ id: parts.slice(0, index + 1).join('/'), name }))}
      onNavigate={setFolder}
      onOpen={(item) =>
        item.folder ? setFolder(item.folderPath!) : item.reference && onOpen(item.reference)
      }
      onRefresh={onRefresh}
      onDownload={onDownload ? (item) => item.reference && onDownload(item.reference) : undefined}
      toolbar={
        <UnifiedSearchInput
          type="search"
          aria-label={interfaceCopy('搜索{{v0}}', { v0: label })}
          placeholder={interfaceCopy('搜索文件')}
          value={search}
          onChange={(value) => setSearch(value)}
        />
      }
    />
  );
}
