import { memoryConnectionPresentation } from '@keeco/plugins/memory/client/catalogManagement';
import { MemoryConnectionDialog as PluginDialog } from '@keeco/plugins/memory/client/MemoryConnectionDialog';
import type { MemoryLibraryRegistration } from '@keeco/plugins/memory/public';
import { StandardPluginManagement } from './StandardPluginManagement';

// The host supplies its installation and credential controls inside the plugin dialog.
export function MemoryConnectionDialog({
  library,
  onClose
}: {
  library: MemoryLibraryRegistration;
  onClose(): void;
}) {
  return (
    <PluginDialog library={library} onClose={onClose}>
      <StandardPluginManagement
        packageKey={library.packageKey}
        packageId={library.packageId}
        installationId={library.installationId}
        connectionPresentation={memoryConnectionPresentation}
      />
    </PluginDialog>
  );
}
