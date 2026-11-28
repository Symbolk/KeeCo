import type { ReactNode } from 'react';
import { Tooltip } from '@keeco/components/basic';
import { useOfficePreview } from '@keeco/plugins/documents/client/OfficePreview';
import { useProjectOpen } from '@keeco/shared/pluginUI/fileNavigation';
import type { CallFile } from '../callFilePresentation';

export default function ToolFileLink({
  file,
  leading,
  label,
  hint,
  project,
  onInspect,
  onOpenArtifact
}: {
  file: CallFile;
  /** A glyph before the name, where the row shows no leading glyph of its own. */
  leading?: ReactNode;
  /** What the link reads as, when the row names more than the file's name: its path and lines. */
  label?: string | undefined;
  /** Replaces the path in the hover title, as the line range a read returned. */
  hint?: string | undefined;
  project?: { id: string; changed: boolean } | undefined;
  onInspect: () => void;
  onOpenArtifact?: (resourceId: string, versionRef: string) => void;
}) {
  const office = useOfficePreview();
  const workspace = useProjectOpen();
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
    <Tooltip title={path} mouseEnterDelay={0.35}>
      <button
        type="button"
        className="sess-tool-file-link"
        title={path}
        onClick={(event) => {
          event.stopPropagation();
          if (file.resourceId && file.versionRef && onOpenArtifact) {
            onOpenArtifact(file.resourceId, file.versionRef);
          } else if (file.documentId && office.officeWorkspaceAvailable) {
            void office.openOfficePreview({ documentId: file.documentId, name: file.name });
          } else if (project && workspace) {
            if (project.changed && workspace.openProjectChange)
              workspace.openProjectChange(project.id, file.path);
            else workspace.openProjectFile(project.id, file.path, { preview: true });
          } else {
            onInspect();
          }
        }}
        onKeyDown={(event) => event.stopPropagation()}
      >
        {leading}
        <span>{text}</span>
      </button>
    </Tooltip>
  );
}
