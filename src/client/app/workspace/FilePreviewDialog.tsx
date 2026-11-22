import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { Modal } from '@keeco/components/basic';
import { Button } from '@keeco/components/basic/Controls';
import { FilePreviewContent, filePreviewPresentation } from './FilePreviewContent';
import type { FileEntry } from './FileEntries';
import { FileDownloadButton } from '@keeco/plugins/documents/client/FileDownloadButton';
import { FilePreviewFailure } from './FilePreviewTab';

export function FilePreviewDialog({
  entry,
  onClose,
  registerCloseGuard,
  source,
  purpose = 'file'
}: {
  purpose?: 'input' | 'file';
  source?: {
    read(signal: AbortSignal): Promise<Blob>;
    download(signal?: AbortSignal): Promise<void>;
  };
  entry: FileEntry;
  onClose: () => void;
  registerCloseGuard: (guard: (() => boolean | Promise<boolean>) | undefined) => void;
}) {
  useInterfaceLanguage();
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const presentation = filePreviewPresentation(entry);
  const { kind } = presentation;
  const office = presentation.office && !source;
  const unsupported = !office && kind === 'other';
  const failed = failure || (unsupported ? interfaceCopy('此文件格式目前无法渲染。') : '');
  return (
    <Modal
      open
      title={entry.name}
      overlaySize="full"
      className="file-preview-dialog"
      footer={null}
      onCancel={onClose}
      onOk={onClose}
      okText={interfaceCopy('知道了')}
      cancelButtonProps={{ style: { display: 'none' } }}
      mask={{ closable: false }}
      destroyOnHidden
    >
      {!office && purpose === 'file' ? (
        <FileDownloadButton entry={entry} download={source?.download} />
      ) : null}
      {failed ? (
        <FilePreviewFailure message={failed}>
          {!unsupported && (
            <Button
              onClick={() => {
                setFailure('');
                setAttempt((value) => value + 1);
              }}
            >
              {interfaceCopy('重试文件预览')}
            </Button>
          )}
        </FilePreviewFailure>
      ) : (
        <div className="file-preview-stage">
          <FilePreviewContent
            purpose={purpose}
            key={attempt}
            entry={entry}
            readBlob={source?.read}
            onClose={onClose}
            registerCloseGuard={registerCloseGuard}
            onFailure={setFailure}
          />
        </div>
      )}
    </Modal>
  );
}
