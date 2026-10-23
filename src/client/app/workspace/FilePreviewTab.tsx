import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useCallback, useState } from 'react';
import type { FileEntry } from './FileEntries';
import { FilePreviewContent, filePreviewPresentation } from './FilePreviewContent';
import { fileEntryKey } from './FileOpenContext';
import type { RegisterFileGuard } from './ProjectFileEditor';
import { FileTabActions } from '../../shared/agent/FileTabActions';
import { FileDownloadButton } from './FileDownloadButton';
import { Button } from '@keeco/components/basic/Controls';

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
  useInterfaceLanguage();
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const presentation = filePreviewPresentation(entry);
  const key = fileEntryKey(entry);
  const register = useCallback(
    (guard?: () => boolean | Promise<boolean>) => registerGuard?.(key, guard),
    [key, registerGuard]
  );
  return (
    <>
      {!presentation.office && (
        <FileTabActions container={actionsContainer} more={<FileDownloadButton entry={entry} />} />
      )}
      {failure ? (
        <div>
          <p role="alert" className="sess-muted">
            {entry.name}：{failure}
          </p>
          {presentation.kind !== 'other' && (
            <Button
              onClick={() => {
                setFailure('');
                setAttempt((value) => value + 1);
              }}
            >
              {interfaceCopy('重试文件预览')}
            </Button>
          )}
        </div>
      ) : (
        <FilePreviewContent
          key={attempt}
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
