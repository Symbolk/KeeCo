import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useState } from 'react';
import { Modal } from '@keeco/components/basic';
import { Button } from '@keeco/components/basic/Controls';
import { FilePreviewContent, filePreviewPresentation } from './FilePreviewContent';
import type { FileEntry } from './FileEntries';
import { FileDownloadButton } from './FileDownloadButton';

export function FilePreviewDialog({
  entry,
  onClose,
  registerCloseGuard
}: {
  entry: FileEntry;
  onClose: () => void;
  registerCloseGuard: (guard: (() => boolean | Promise<boolean>) | undefined) => void;
}) {
  useInterfaceLanguage();
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const { kind, office } = filePreviewPresentation(entry);
  const unsupported = !office && kind === 'other';
  const failed = failure || (unsupported ? interfaceCopy('此文件格式目前无法渲染。') : '');
  return (
    <Modal
      open
      title={failed ? interfaceCopy('无法渲染') : entry.name}
      overlaySize={failed ? 'compact' : 'full'}
      className="file-preview-dialog"
      footer={failed ? undefined : null}
      onCancel={onClose}
      onOk={onClose}
      okText={interfaceCopy('知道了')}
      cancelButtonProps={{ style: { display: 'none' } }}
      mask={{ closable: false }}
      destroyOnHidden
    >
      {!office ? <FileDownloadButton entry={entry} /> : null}
      {failed ? (
        <div>
          <p role="alert">
            {entry.name}：{failed}
          </p>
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
        </div>
      ) : (
        <div className="file-preview-stage">
          <FilePreviewContent
            key={attempt}
            entry={entry}
            onClose={onClose}
            registerCloseGuard={registerCloseGuard}
            onFailure={setFailure}
          />
        </div>
      )}
    </Modal>
  );
}
