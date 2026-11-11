import './terminalResource';
import TerminalContent from '@keeco/plugins/builtin/user-terminal/client/TerminalPanel';
import { useWorkspaceTabVisible } from '../WorkspaceTabVisibility';
import { useAppSitePreferences } from '../../sitePreferences';
export default function TerminalPanel(props: { id: string; onTitle: (title: string) => void }) {
  const visible = useWorkspaceTabVisible();
  const appearance = useAppSitePreferences();
  return <TerminalContent {...props} visible={visible} {...appearance} />;
}
