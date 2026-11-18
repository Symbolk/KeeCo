import { SpectrumIcon } from '@keeco/shared/icons/SpectrumIcon';
import { Modal } from '@keeco/components/basic';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import type { MemoryLibraryRegistration } from '@keeco/plugins/builtin/memory/public';
import { StandardPluginManagement } from './StandardPluginManagement';

export function MemoryConnectionDialog({
  library,
  onClose
}: {
  library: MemoryLibraryRegistration;
  onClose(): void;
}) {
  return (
    <Modal
      open
      overlaySize="standard"
      mobileFullscreen
      className="memory-connection-modal"
      title={
        <span className="memory-connection-title">
          <SpectrumIcon name="memory" fitArtwork size={36} aria-hidden />
          <span>
            <small>{library.name}</small>
            {copy('独立记忆库连接设置')}
          </span>
        </span>
      }
      footer={null}
      onCancel={onClose}
    >
      <StandardPluginManagement
        packageKey={library.packageKey}
        packageId={library.packageId}
        installationId={library.installationId}
        memoryConnection
      />
    </Modal>
  );
}
