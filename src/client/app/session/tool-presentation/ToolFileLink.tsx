import { useId, useState, type ReactNode } from 'react';
import { Modal, Tooltip } from '@keeco/components/basic';
import { useOfficePreview } from '@keeco/plugins/documents/client/OfficePreview';
import { useProjectOpen } from '@keeco/shared/pluginUI/fileNavigation';
import type { CallFile } from '../callFilePresentation';

export default function ToolFileLink({
  file,
  leading,
  label,
  hint,
  allowInlineContent = true,
  onOpenArtifact
}: {
  file: CallFile;
  /** A glyph before the name, where the row shows no leading glyph of its own. */
  leading?: ReactNode;
  /** What the link reads as, when the row names more than the file's name: its path and lines. */
  label?: string | undefined;
  /** Replaces the path in the hover title, as the line range a read returned. */
  hint?: string | undefined;
  allowInlineContent?: boolean;
  onOpenArtifact?: (resourceId: string, versionRef: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const office = useOfficePreview();
  const project = useProjectOpen();
  const path = hint ?? file.path;
  const text = label ?? file.name;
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
      <Tooltip title={path} mouseEnterDelay={0.35}>
        <a
          className="sess-tool-file-link"
          href={`#${id}`}
          title={path}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (file.resourceId && file.versionRef && onOpenArtifact) {
              onOpenArtifact(file.resourceId, file.versionRef);
            } else if (file.documentId && office.officeWorkspaceAvailable) {
              office.openOfficePreview({ documentId: file.documentId, name: file.name });
            } else if (
              file.projectChangePath &&
              project?.sessionProjectId &&
              project.openProjectChange
            ) {
              project.openProjectChange(project.sessionProjectId, file.projectChangePath);
            } else {
              setOpen(true);
            }
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {leading}
          {text}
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
