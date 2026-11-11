import { useId, useState } from 'react';
import { Modal, Tooltip } from '@keeco/components/basic';
import { useOfficePreview } from '@keeco/plugins/builtin/office/client/OfficePreview';
import type { CallFile } from '../callFilePresentation';

export default function ToolFileLink({
  file,
  allowInlineContent = true,
  onOpenArtifact
}: {
  file: CallFile;
  allowInlineContent?: boolean;
  onOpenArtifact?: (resourceId: string, versionRef: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const office = useOfficePreview();
  if (file.reportId)
    return (
      <span className="sess-tool-report-links">
        <a
          className="sess-tool-file-link"
          href={`/api/v1/reports/${file.reportId}/preview`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {file.name}
        </a>
        <a className="sess-tool-file-link" href={`/api/v1/reports/${file.reportId}/download`}>
          下载 HTML
        </a>
      </span>
    );
  return (
    <>
      <Tooltip title={file.path} mouseEnterDelay={0.35}>
        <a
          className="sess-tool-file-link"
          href={`#${id}`}
          title={file.path}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (file.resourceId && file.versionRef && onOpenArtifact) {
              onOpenArtifact(file.resourceId, file.versionRef);
            } else if (file.documentId && office.officeWorkspaceAvailable) {
              office.openOfficePreview({ documentId: file.documentId, name: file.name });
            } else {
              setOpen(true);
            }
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {file.name}
        </a>
      </Tooltip>
      <Modal
        title={file.name}
        open={open}
        onCancel={() => setOpen(false)}
        footer={null}
        overlaySize="wide"
        className="sess-tool-file-preview"
      >
        <p className="sess-tool-file-path">{file.path}</p>
        <pre id={id}>
          {(allowInlineContent && file.content) || '本次操作未返回可预览的文件内容。'}
        </pre>
      </Modal>
    </>
  );
}
