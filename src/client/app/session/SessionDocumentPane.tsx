import { DocumentNavigationGuard } from '../../shared/agent/DocumentNavigationGuard';
import { useOfficePreview } from '../../shared/agent/OfficePreview';
import { OfficePreviewDock } from '../../shared/agent/OfficePreview';
import { useDocumentCollaborationSync } from './DocumentCollaborationSync';
import type { OfficePreviewResize } from '../../shared/agent/OfficePreview';

export function SessionDocumentPane({
  resize,
  editable,
  actionsContainer,
  canLeaveWorkspace,
  files
}: {
  resize?: OfficePreviewResize;
  editable: boolean;
  actionsContainer?: HTMLElement | null;
  canLeaveWorkspace?: () => boolean | Promise<boolean>;
  files?: import('../../shared/agent/OfficePreview').PreviewFile[];
}) {
  const office = useOfficePreview();
  const sync = useDocumentCollaborationSync();
  return (
    <>
      <DocumentNavigationGuard
        active={Boolean(office.officeFile) || Boolean(canLeaveWorkspace)}
        canLeave={async () =>
          (await (canLeaveWorkspace?.() ?? true)) &&
          (await (office.canLeaveOfficeDocument?.() ?? true))
        }
        flush={office.officeFile?.documentId || office.officeDocumentId ? sync.saveNow : undefined}
      />
      <OfficePreviewDock
        files={files}
        resize={resize}
        agentEditing={editable && sync.ready}
        actionsContainer={actionsContainer}
      />
    </>
  );
}
