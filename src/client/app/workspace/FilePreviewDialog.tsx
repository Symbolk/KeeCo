import { useCallback, useState } from 'react';
import { Modal } from '@keeco/components/basic';
import { OfficePreviewSurface } from '../../shared/agent/OfficePreview';
import { readAgentAttachmentBlob } from '../../shared/api/agentAttachments';
import { FileVisualPreview, filePreviewKind } from './FileVisualPreview';
import type { FileEntry } from './FileEntries';

export function FilePreviewDialog({
  entry,
  onClose,
  registerCloseGuard
}: {
  entry: FileEntry;
  onClose: () => void;
  registerCloseGuard: (guard: (() => boolean) | undefined) => void;
}) {
  const [failure, setFailure] = useState('');
  const kind = filePreviewKind(entry.name, entry.mediaType);
  const inlineSource =
    entry.kind === 'document' &&
    entry.preview !== undefined &&
    ['text', 'markdown', 'html', 'table'].includes(kind);
  const office =
    !inlineSource && (entry.kind === 'document' || ['word', 'sheet', 'slides'].includes(kind));
  const unsupported = !office && kind === 'other';
  const loadBlob = useCallback(
    (signal: AbortSignal) =>
      inlineSource
        ? Promise.resolve(new Blob([entry.preview!], { type: entry.mediaType }))
        : readAgentAttachmentBlob(entry.id, signal, 100 * 1024 * 1024),
    [entry.id, entry.mediaType, entry.preview, inlineSource]
  );
  const failed = failure || (unsupported ? '此文件格式目前无法渲染。' : '');
  return (
    <Modal
      open
      title={failed ? '无法渲染' : entry.name}
      width={failed ? 420 : 'min(94vw, 1280px)'}
      className="file-preview-dialog"
      footer={failed ? undefined : null}
      onCancel={onClose}
      onOk={onClose}
      okText="知道了"
      cancelButtonProps={{ style: { display: 'none' } }}
      mask={{ closable: false }}
      destroyOnHidden
    >
      {failed ? (
        <p>
          {entry.name}：{failed}
        </p>
      ) : (
        <div className="file-preview-stage">
          {office ? (
            <OfficePreviewSurface
              documentId={entry.kind === 'document' ? entry.id : undefined}
              attachmentId={entry.kind === 'attachment' ? entry.id : undefined}
              name={entry.name}
              onClose={onClose}
              agentEditing={false}
              registerCloseGuard={registerCloseGuard}
              onLoadFailure={setFailure}
              docked
            />
          ) : (
            <FileVisualPreview
              name={entry.name}
              mediaType={entry.mediaType}
              sizeBytes={entry.sizeBytes}
              loadBlob={loadBlob}
              onFailure={setFailure}
            />
          )}
        </div>
      )}
    </Modal>
  );
}
