import { MessageSquare, PanelRightOpen } from 'lucide-react';
import { Button } from '@keeco/components/basic/Controls';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';

/** Compact navigation reuses the existing tabs; the conversation stays mounted. */
export function SessionViewSwitch({
  workspaceActive,
  onConversation,
  onWorkspace
}: {
  workspaceActive: boolean;
  onConversation?: () => void;
  onWorkspace?: () => void;
}) {
  useInterfaceLanguage();
  const label = workspaceActive ? interfaceCopy('对话') : interfaceCopy('打开工作区');
  const onClick = workspaceActive ? onConversation : onWorkspace;
  return (
    <Button
      htmlType="button"
      className="sess-icon-button"
      aria-label={label}
      title={label}
      disabled={!onClick}
      onClick={onClick}
    >
      {workspaceActive ? <MessageSquare size={20} /> : <PanelRightOpen size={20} />}
    </Button>
  );
}
