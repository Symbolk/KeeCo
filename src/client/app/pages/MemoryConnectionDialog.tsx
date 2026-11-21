import type { MemoryLibraryRegistration } from '@keeco/plugins/memory/public';
import { MemoryConnectionDialog as PluginDialog } from '@keeco/plugins/memory/client/MemoryConnectionDialog';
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
        memoryConnection
      />
    </PluginDialog>
  );
}
