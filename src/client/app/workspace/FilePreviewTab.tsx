import { useCallback, useState } from 'react';
import type { FileEntry } from './FileEntries';
import { FilePreviewContent, filePreviewPresentation } from './FilePreviewContent';
import { fileEntryKey } from './FileOpenContext';
import type { RegisterFileGuard } from './ProjectFileEditor';
import { FileTabActions } from '../../shared/agent/FileTabActions';
import { FileDownloadButton } from './FileDownloadButton';

/** Non-editable files share the exact renderer used by the Files application. */
export function FilePreviewTab({
  entry,
  onClose,
  actionsContainer,
  registerGuard
}: {
  entry: FileEntry;
  onClose: () => void;
  actionsContainer: HTMLElement | null;
  registerGuard?: RegisterFileGuard;
}) {
  const [failure, setFailure] = useState('');
  const key = fileEntryKey(entry);
  const register = useCallback(
    (guard?: () => boolean | Promise<boolean>) => registerGuard?.(key, guard),
    [key, registerGuard]
  );
  return (
    <>
      {!filePreviewPresentation(entry).office && (
        <FileTabActions container={actionsContainer} more={<FileDownloadButton entry={entry} />} />
      )}
      {failure ? (
        <p role="alert" className="sess-muted">
          {entry.name}：{failure}
        </p>
      ) : (
        <FilePreviewContent
          entry={entry}
          onClose={onClose}
          onFailure={setFailure}
          actionsContainer={actionsContainer}
          registerCloseGuard={register}
        />
      )}
    </>
  );
}
