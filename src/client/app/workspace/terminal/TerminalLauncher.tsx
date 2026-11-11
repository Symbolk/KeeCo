import './terminalResource';
import type { TerminalTarget } from '@keeco/contracts';
import { TerminalLauncher as LaunchControl } from '@keeco/plugins/builtin/user-terminal/client/TerminalLauncher';
import { resourceTab, type WorkspaceResourceTab } from '../workspaceResourceRegistry';
export function TerminalLauncher({
  target,
  onOpen
}: {
  target: TerminalTarget;
  onOpen: (tab: WorkspaceResourceTab) => boolean;
}) {
  return (
    <LaunchControl
      target={target}
      onOpen={(info) => onOpen(resourceTab('terminal', info.id, info.title))}
    />
  );
}
