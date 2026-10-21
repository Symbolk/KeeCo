import { apiRequest } from '@keeco/shared/api';
import type { FileEntry } from './FileEntries';
import { useFileBrowserNavigation } from './FileOpenContext';
import type { FileSystemAction } from './FileSystemExplorer';

export const FILE_CATALOG_CHANGED = 'keeco-file-catalog-changed';
export function useFileCatalogOperation() {
  const navigation = useFileBrowserNavigation();
  return async (
    action: FileSystemAction,
    entry?: FileEntry,
    parentId?: string | null,
    name?: string
  ) => {
    if (
      ['rename', 'move', 'delete'].includes(action) &&
      navigation &&
      !(await navigation.beforeMutation(entry))
    )
      return false;
    await apiRequest('/api/v1/files/operations', {
      body: {
        action,
        parentId: parentId ?? null,
        name,
        ...(entry ? { source: { kind: entry.kind, id: entry.id } } : {})
      }
    });
    window.dispatchEvent(new Event(FILE_CATALOG_CHANGED));
    await navigation?.afterMutation();
    return true;
  };
}
