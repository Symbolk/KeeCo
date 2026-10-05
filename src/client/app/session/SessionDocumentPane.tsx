import { DocumentNavigationGuard } from '../../shared/agent/DocumentNavigationGuard';
import { useOfficePreview } from '../../shared/agent/OfficePreview';
import { OfficePreviewDock } from '../../shared/agent/OfficePreview';
import { useDocumentCollaborationSync } from './DocumentCollaborationSync';
import type { OfficePreviewResize } from '../../shared/agent/OfficePreview';

export function SessionDocumentPane({
  resize,
  editable
}: {
  resize?: OfficePreviewResize;
  editable: boolean;
}) {
  const office = useOfficePreview();
  const sync = useDocumentCollaborationSync();
  return (
    <>
      <DocumentNavigationGuard
        active={Boolean(office.officeFile)}
        canLeave={office.canLeaveOfficeDocument ?? (() => true)}
        flush={sync.saveNow}
      />
      <OfficePreviewDock resize={resize} agentEditing={editable && sync.ready} />
    </>
  );
}
