import { useRef } from 'react';
import { createClientCorrelationToken } from '../../shared/api/idempotency';
import { apiQuery } from '@keeco/shared/api';
import { apiRequest } from '@keeco/shared/api';
import type { FileEntry } from './FileEntries';
import { useFileBrowserNavigation } from '../../shared/pluginUI/fileNavigation';
import type { FileSystemAction } from './FileSystemExplorer';

import { FILE_CATALOG_CHANGED } from '@keeco/shared/host/fileCatalogEvents';
export { FILE_CATALOG_CHANGED } from '@keeco/shared/host/fileCatalogEvents';
export function useFileCatalogOperation() {
  const navigation = useFileBrowserNavigation();
  const pending = useRef(new Map<string, { commandId: string; expectedVersion?: string }>());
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
    const operation = {
      action,
      ...(action === 'create-folder' ||
      action === 'create-file' ||
      action === 'copy' ||
      action === 'move'
        ? { parentId: parentId ?? null }
        : {}),
      ...(action === 'create-folder' || action === 'create-file' || action === 'rename'
        ? { name }
        : {}),
      ...(entry ? { source: { kind: entry.kind, id: entry.id } } : {})
    };
    const intent = JSON.stringify(operation);
    let command = pending.current.get(intent);
    if (!command) {
      command = { commandId: createClientCorrelationToken() };
      pending.current.set(intent, command);
    }
    let legacy = false;
    if (!command.expectedVersion) {
      try {
        command.expectedVersion = (
          await apiQuery<{ version: string }>('/api/v1/files/version')
        ).version;
      } catch (error) {
        if (error && typeof error === 'object' && 'status' in error && error.status === 404)
          legacy = true;
        else throw error;
      }
    }
    if (legacy) await apiRequest('/api/v1/files/operations', { body: operation });
    else {
      try {
        await apiRequest('/api/v1/files/commands', { body: { ...command, operation } });
      } catch (error) {
        // An ambiguous response never becomes a second create/copy. Read the original receipt first.
        const receipt = await apiQuery<unknown>(
          `/api/v1/files/commands/${encodeURIComponent(command.commandId)}`
        ).catch(() => undefined);
        if (!receipt) {
          if (
            receipt === null &&
            error &&
            typeof error === 'object' &&
            'status' in error &&
            error.status === 409
          )
            delete command.expectedVersion;
          throw error;
        }
      }
    }
    pending.current.delete(intent);
    window.dispatchEvent(new Event(FILE_CATALOG_CHANGED));
    await navigation?.afterMutation();
    return true;
  };
}
