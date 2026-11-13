import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ConversationContentButton } from '@keeco/components/advanced/ConversationContent';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useMemo, type ReactNode } from 'react';
import { FileDiff, X } from 'lucide-react';
import { useOfficePreview } from '@keeco/plugins/builtin/office/client/OfficePreview';
import { ArtifactCard } from './ArtifactCard';
import { isOlderArtifactVersion } from '../../shared/domain/artifactPayload';
import type { SessionItemView } from './types';

export function SessionChangesCard({
  artifacts,
  children,
  hidden = false,
  onOpen,
  onClose,
  onOpenWorkingFile
}: {
  artifacts: SessionItemView[];
  children?: ReactNode;
  hidden?: boolean;
  onOpen: (resourceId: string, versionRef: string, mode?: 'snapshot') => void;
  onClose: () => void;
  onOpenWorkingFile: () => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const office = useOfficePreview();
  const files = useMemo(() => {
    const latest = new Map<string, SessionItemView>();
    for (const item of artifacts) {
      const payload = item.payload as { resourceId?: string; versionRef?: string } | null;
      if (!payload?.resourceId) continue;
      const previous = latest.get(payload.resourceId)?.payload as
        { versionRef?: string } | undefined;
      if (!isOlderArtifactVersion(payload.versionRef, previous?.versionRef)) {
        latest.set(payload.resourceId, item);
      }
    }
    return [...latest.values()];
  }, [artifacts]);
  useEffect(() => {
    if (hidden) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [hidden, onClose]);
  return (
    <section
      id="session-file-changes"
      className="sess-changes-card"
      hidden={hidden}
      data-authoring={Boolean(children) || undefined}
      aria-label={interfaceCopy('产物与变更')}
    >
      <header>
        <h2>
          <FileDiff size={17} aria-hidden />
          {interfaceCopy('产物与变更')}
        </h2>
        <ControlButton
          htmlType="button"
          className="sess-icon-button"
          aria-label={interfaceCopy('收起产物与变更')}
          onClick={onClose}
        >
          <X size={16} />
        </ControlButton>
      </header>
      {children}
      {office.officeFile ? (
        <div className="sess-changes-working-file">
          <p>{interfaceCopy('当前文档')}</p>
          <ConversationContentButton
            kind="working-file"
            onClick={() => {
              office.openOfficePreview(office.officeFile!);
              onOpenWorkingFile();
              onClose();
            }}
          >
            <FileTypeIcon name={office.officeFile.name} size={24} />
            <span>{office.officeFile.name}</span>
          </ConversationContentButton>
        </div>
      ) : null}
      {files.length ? (
        <div className="sess-changes-files">
          <p>{interfaceCopy('会话文件')}</p>
          {files.map((item) => (
            <ArtifactCard compact key={item.itemId} item={item} onOpen={onOpen} />
          ))}
        </div>
      ) : !office.officeFile && !children ? (
        <p className="sess-muted">{interfaceCopy('还没有产物或变更')}</p>
      ) : null}
    </section>
  );
}
