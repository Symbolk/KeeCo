import './terminalResource';
import type { TerminalTarget } from '@keeco/contracts';
import { useAuth } from '@keeco/shared/auth';
import { TerminalLauncher as LaunchControl } from '@keeco/plugins/user-terminal/client/TerminalLauncher';
import { resourceTab, type WorkspaceResourceTab } from '../workspaceResourceRegistry';
export function TerminalLauncher({
  target,
  onOpen
}: {
  target: TerminalTarget;
  onOpen: (tab: WorkspaceResourceTab) => boolean;
}) {
  const { user } = useAuth();
  if (user?.unavailableFeatures?.includes('userTerminals')) return null;
  return (
    <LaunchControl
      target={target}
      onOpen={(info) => onOpen(resourceTab('terminal', info.id, info.title))}
    />
  );
}
