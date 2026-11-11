import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useCallback, useState } from 'react';
import type { FileEntry } from './FileEntries';
import { FilePreviewContent, filePreviewPresentation } from './FilePreviewContent';
import { fileEntryKey } from '../../shared/pluginUI/fileNavigation';
import type { RegisterFileGuard } from '@keeco/plugins/builtin/projects/client/workspace/ProjectFileEditor';
import { FileTabActions } from '@keeco/plugins/builtin/office/client/FileTabActions';
import { FileDownloadButton } from '@keeco/plugins/builtin/office/client/FileDownloadButton';
import { Button } from '@keeco/components/basic/Controls';
import { useFileReadOnlyPresentation } from '../../shared/hooks/useFileReadOnlyPresentation';

/** Non-editable files share the exact renderer used by the Files application. */
export function FilePreviewTab({
  entry,
  onClose,
  onReturn,
  actionsContainer,
  registerGuard
}: {
  entry: FileEntry;
  onClose: () => void;
  onReturn?: () => void;
  actionsContainer: HTMLElement | null;
  registerGuard?: RegisterFileGuard;
}) {
  useInterfaceLanguage();
  const readOnly = useFileReadOnlyPresentation();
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
      {readOnly && !presentation.office && (
        <p className="file-preview-mode">{interfaceCopy('只读')}</p>
      )}
      {!presentation.office && !failure && (
        <FileTabActions container={actionsContainer} more={<FileDownloadButton entry={entry} />} />
      )}
      {failure ? (
        <div className="file-preview-failure">
          {readOnly ? <p>{interfaceCopy('只读')}</p> : null}
          <p role="alert" className="sess-muted">
            {failure}
          </p>
          <Button onClick={onReturn ?? onClose}>{interfaceCopy('返回文件列表')}</Button>
          {!failure.startsWith(interfaceCopy('访问权限已撤销')) &&
            presentation.kind !== 'other' && (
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
